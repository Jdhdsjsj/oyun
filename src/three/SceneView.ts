/**
 * 3D sahne. Oyun durumunu okur ve çizer; durumu asla değiştirmez.
 * Oyuncunun sahnedeki hareketleri (kareye tıklama, nesne seçme) geri çağrılarla arayüze bildirilir.
 *
 * Neden doğrudan Three.js: sahnede az sayıda nesne ama her karede güncellenen çok sayıda küçük parça
 * (LED, pervane) var. Parçaları InstancedMesh ile elle yığınlamak çizim çağrısını birkaç düzineye indirir.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CONFIG, OBJECTS, objectDef, type ObjectTypeId, ROOMS, WALLS } from '../sim/config';
import { isRunning } from '../sim/capacity';
import type { Snapshot } from '../sim/engine';
import { lockedRooms } from '../sim/engine';
import { canPlace, footprintOf, objectAt, objectFootprint } from '../sim/grid';
import { heatColor } from '../sim/thermal';
import type { GameState, PlacedObject, Rot, ServerUnit } from '../sim/types';
import { mergeGeometries, PartBatch, type BatchMaterial } from './batch';
import {
  cellCenter, cellFromWorld, footprintCenter, objectBounds, pickObject, rayPlaneY, roomSize, rotationAngle,
  type Vec3,
} from './layout';
import { COLORS, fanSpecs, objectParts, serverVisuals, statusLeds, type LedSpec, type MatKey } from './parts';
import { SceneExtras, type ExtrasInfo } from './extras';
import { buildRoom, LIGHT_BAR_Y, type Room } from './room';
import { glowTexture, grilleTexture, warningTexture } from './textures';

export type Quality = 'auto' | 'high' | 'low';

export interface SceneCallbacks {
  /** Yerleştirme modunda bir kareye tıklandı. */
  onPlace(type: ObjectTypeId, x: number, z: number, rot: Rot): void;
  /** Bir nesne seçildi ya da boşluğa tıklanıp seçim kaldırıldı. */
  onSelect(id: number | null): void;
  /** İmlecin altındaki nesne değişti. */
  onHover(id: number | null): void;
  /** Sağ tık / Esc: yerleştirmeden çık. */
  onCancel(): void;
  onContextLost(): void;
}

export interface Overlays {
  grid: boolean;
  heat: boolean;
}

interface LedEntry {
  objId: number;
  role: 'status' | 'activity' | 'cooler' | 'pdu' | 'switch' | 'ups' | 'gen';
  server: ServerUnit | null;
  phase: number;
  index: number;
}

interface FanEntry {
  objId: number;
  base: THREE.Matrix4;
  angle: number;
  speed: number;
}

interface GlowEntry {
  objId: number;
}

export interface SceneDebug {
  drawCalls: number;
  triangles: number;
  pixelRatio: number;
  frameMs: number;
  shadows: boolean;
  objects: number;
}

const MAX_LEDS = 4096;
const MAX_FANS = 256;
const MAX_GLOWS = 256;
const MAX_WARNINGS = 48;

const tmpColor = new THREE.Color();
const tmpMatrix = new THREE.Matrix4();
const tmpMatrix2 = new THREE.Matrix4();
const tmpQuat = new THREE.Quaternion();
const tmpVec = new THREE.Vector3();
const tmpScale = new THREE.Vector3();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function compose(pos: readonly [number, number, number], size: readonly [number, number, number], rot?: readonly [number, number, number]): THREE.Matrix4 {
  if (rot) tmpQuat.setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
  else tmpQuat.identity();
  return new THREE.Matrix4().compose(tmpVec.set(pos[0], pos[1], pos[2]), tmpQuat, tmpScale.set(size[0], size[1], size[2]));
}

function objectMatrix(obj: Pick<PlacedObject, 'type' | 'x' | 'z' | 'rot'>): THREE.Matrix4 {
  const fp = footprintOf(obj.type, obj.x, obj.z, obj.rot) ?? { x: obj.x, z: obj.z, w: 1, d: 1 };
  const c = footprintCenter(fp);
  tmpQuat.setFromAxisAngle(Y_AXIS, rotationAngle(obj.rot));
  return new THREE.Matrix4().compose(tmpVec.set(c.x, 0, c.z), tmpQuat, tmpScale.set(1, 1, 1));
}

function buildRotorGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const hub = new THREE.CylinderGeometry(0.13, 0.13, 0.09, 16);
  parts.push(hub);
  const blades = 7;
  for (let k = 0; k < blades; k++) {
    const blade = new THREE.BoxGeometry(0.36, 0.014, 0.16);
    const m = new THREE.Matrix4()
      .makeRotationY((k / blades) * Math.PI * 2)
      .multiply(new THREE.Matrix4().makeTranslation(0.3, 0, 0))
      .multiply(new THREE.Matrix4().makeRotationX(0.5));
    blade.applyMatrix4(m);
    parts.push(blade);
  }
  const merged = mergeGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

export class SceneView {
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly controls: OrbitControls;
  private readonly room: Room;
  private readonly dynamic = new THREE.Group();
  private readonly batch: PartBatch;
  private readonly geometries: Record<string, THREE.BufferGeometry>;
  private readonly materials: Record<MatKey, BatchMaterial>;
  private readonly textures: THREE.Texture[] = [];
  private readonly extraDisposables: { dispose(): void }[] = [];

  private readonly ledMesh: THREE.InstancedMesh;
  private leds: LedEntry[] = [];
  private readonly fanMesh: THREE.InstancedMesh;
  private fans: FanEntry[] = [];
  private readonly glowMesh: THREE.InstancedMesh;
  private glows: GlowEntry[] = [];
  private readonly warnings: THREE.Sprite[] = [];
  /** Felaket görselleri: yangın alevleri ve ışığı, su baskınında oda zeminini kaplayan su. */
  private readonly fireGroup = new THREE.Group();
  /** Çalışan figürleri ve binanın dışındaki avlu. */
  private readonly extras = new SceneExtras();
  private readonly fireCones: THREE.Mesh[] = [];
  private readonly fireLight = new THREE.PointLight(0xff6a1f, 0, 9, 1.6);
  private floodMesh: THREE.Mesh | null = null;
  private warningTargets: { x: number; y: number; z: number }[] = [];

  private readonly heatMesh: THREE.Mesh;
  private readonly heatTexture: THREE.DataTexture;
  private readonly heatData: Uint8Array;
  private readonly gridLines: THREE.LineSegments;

  private readonly ghost = new THREE.Group();
  private readonly ghostBox: THREE.Mesh;
  private readonly ghostEdges: THREE.LineSegments;
  private readonly ghostBase: THREE.Mesh;
  private readonly ghostFront: THREE.Mesh;
  private readonly ghostMaterials: (THREE.MeshBasicMaterial | THREE.LineBasicMaterial)[] = [];
  private readonly radiusRing: THREE.LineLoop;
  private readonly selBox: THREE.LineSegments;
  private readonly selBase: THREE.Mesh;
  private readonly hoverBox: THREE.LineSegments;
  private readonly cursorTile: THREE.LineLoop;

  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly pointLights: THREE.PointLight[] = [];
  private readonly netLines: THREE.LineSegments;
  private netSignature = '';
  private readonly doorMesh: THREE.InstancedMesh;
  private readonly lockOverlays = new Map<string, THREE.Mesh>();
  private doors: { objId: number; base: THREE.Matrix4; w: number; h: number; d: number; angle: number }[] = [];
  private lightLevel = 1;
  private emergency = 0;
  private accent: number = COLORS.turquoise;
  private readonly walk = { on: false, x: 0, z: 0, yaw: 0, pitch: 0, keys: new Set<string>(), saved: null as { pos: THREE.Vector3; target: THREE.Vector3 } | null };
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly resizeObserver: ResizeObserver | null = null;
  private readonly cleanups: (() => void)[] = [];

  private state: GameState | null = null;
  private snap: Snapshot | null = null;
  private signature = '';
  private placement: { type: ObjectTypeId; rot: Rot; moveId: number | null } | null = null;
  private selectedId: number | null = null;
  private hoverId: number | null = null;
  private cursorCell: { x: number; z: number } | null = null;
  private keyboardCell: { x: number; z: number } = { x: Math.floor(CONFIG.grid.w / 2), z: Math.floor(CONFIG.grid.d / 2) };
  private usingKeyboard = false;
  private pointerInside = false;
  private pointerDirty = false;
  private down: { x: number; y: number; button: number } | null = null;
  private overlays: Overlays = { grid: true, heat: false };

  private quality: Quality = 'auto';
  private pixelScale = 1;
  private shadowsOn = true;
  private frameMs = 16;
  private slowFrames = 0;
  private time = 0;
  private ceilingOpacity = 1;
  private readonly reducedMotion: boolean;
  private disposed = false;

  constructor(private readonly container: HTMLElement, private readonly callbacks: SceneCallbacks) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.canvas = this.renderer.domElement;
    this.canvas.className = 'scene-canvas';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute(
      'aria-label',
      'Veri merkezi odası, 3D görünüm. Ok tuşlarıyla kareler arasında gez, Enter ile yerleştir ya da seç. Kamera: W A S D kaydırır, Q ve E döndürür, artı ve eksi yakınlaştırır.',
    );
    container.appendChild(this.canvas);

    this.reducedMotion =
      typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    this.renderer.setClearColor(0x060b16, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.3;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    this.scene.background = new THREE.Color(0x060b16);
    this.scene.fog = new THREE.Fog(0x060b16, 30, 78);

    const { width: W, depth: D } = roomSize();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.3, 200);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.dampingFactor = 0.12;
    this.controls.rotateSpeed = 0.6;
    this.controls.zoomSpeed = 0.9;
    this.controls.panSpeed = 0.9;
    this.controls.screenSpacePanning = false;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 64;
    this.controls.minPolarAngle = 0.12;
    this.controls.maxPolarAngle = 1.44;
    const onControlsChange = (): void => {
      // Kamera hedefi odanın dışına kaymasın; kaydırma her zaman odanın içinde kalır.
      const t = this.controls.target;
      const cx = THREE.MathUtils.clamp(t.x, -W / 2, W / 2);
      const cz = THREE.MathUtils.clamp(t.z, -D / 2, D / 2);
      const cy = THREE.MathUtils.clamp(t.y, 0, 2.2);
      if (cx !== t.x || cy !== t.y || cz !== t.z) {
        this.camera.position.x += cx - t.x;
        this.camera.position.y += cy - t.y;
        this.camera.position.z += cz - t.z;
        t.set(cx, cy, cz);
      }
      this.pointerDirty = true;
    };
    this.controls.addEventListener('change', onControlsChange);
    this.cleanups.push(() => this.controls.removeEventListener('change', onControlsChange));

    // Işıklar: yumuşak ortam + gölge veren ana ışık + tavan çubuklarının altında üç nokta ışık.
    this.hemi = new THREE.HemisphereLight(0xdde7ff, 0x1b2638, 1.25);
    this.scene.add(this.hemi);
    this.keyLight = new THREE.DirectionalLight(0xffffff, 3.4);
    this.keyLight.position.set(-7, 15, 8);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.left = -12;
    this.keyLight.shadow.camera.right = 12;
    this.keyLight.shadow.camera.top = 10;
    this.keyLight.shadow.camera.bottom = -10;
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 45;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.03;
    this.scene.add(this.keyLight, this.keyLight.target);

    this.room = buildRoom();
    this.scene.add(this.room.group);
    for (const z of this.room.lightBarZ) {
      const p = new THREE.PointLight(0xcfe0ff, 16, 15, 1.6);
      p.position.set(0, LIGHT_BAR_Y - 0.25, z);
      this.scene.add(p);
      this.pointLights.push(p);
    }
    this.buildPartitions();
    // Raf kapakları: cam kapak, raf seçilince menteşesinden açılır.
    const doorMat = new THREE.MeshStandardMaterial({ color: 0xa8d8ff, transparent: true, opacity: 0.2, roughness: 0.08, metalness: 0.1, depthWrite: false, side: THREE.DoubleSide });
    this.doorMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), doorMat, 96);
    this.doorMesh.count = 0;
    this.doorMesh.frustumCulled = false;
    this.scene.add(this.doorMesh);
    this.extraDisposables.push(this.doorMesh.geometry, doorMat);
    this.netLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: COLORS.blue, transparent: true, opacity: 0.6 }));
    this.netLines.frustumCulled = false;
    this.scene.add(this.netLines);
    this.extraDisposables.push(this.netLines.geometry, this.netLines.material as THREE.Material);
    this.setupEnvironment();

    // Paylaşılan geometriler
    this.geometries = {
      box: new THREE.BoxGeometry(1, 1, 1),
      cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
      ring: new THREE.TorusGeometry(0.5, 0.045, 8, 32),
    };
    const grille = grilleTexture();
    if (grille) this.textures.push(grille);
    const std = (params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial(params);
    this.materials = {
      frame: { material: std({ color: 0x5a6274, metalness: 0.7, roughness: 0.38 }), castShadow: true, receiveShadow: true },
      frameDark: { material: std({ color: 0x262c38, metalness: 0.55, roughness: 0.5 }), castShadow: true, receiveShadow: true },
      panel: { material: std({ color: 0x3c4352, metalness: 0.55, roughness: 0.45 }), castShadow: true, receiveShadow: true },
      interior: { material: std({ color: 0x05070c, metalness: 0.1, roughness: 0.95 }), castShadow: false, receiveShadow: false },
      grille: { material: std({ color: grille ? 0xffffff : 0x1a2230, map: grille ?? null, metalness: 0.55, roughness: 0.55 }), castShadow: true, receiveShadow: true },
      bezel: { material: std({ color: 0xffffff, metalness: 0.55, roughness: 0.4 }), castShadow: false, receiveShadow: false },
      coolerBody: { material: std({ color: 0x7388a8, metalness: 0.45, roughness: 0.4 }), castShadow: true, receiveShadow: true },
      pduBody: { material: std({ color: 0x646d7e, metalness: 0.5, roughness: 0.45 }), castShadow: true, receiveShadow: true },
      glow: { material: new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), castShadow: false, receiveShadow: false },
      cable: { material: std({ color: 0xffffff, metalness: 0.05, roughness: 0.62 }), castShadow: false, receiveShadow: true },
    };
    this.scene.add(this.dynamic);
    this.batch = new PartBatch(this.dynamic, this.geometries, this.materials);

    // LED'ler: tek InstancedMesh, renkleri her karede güncellenir.
    const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.ledMesh = new THREE.InstancedMesh(this.geometries.box as THREE.BufferGeometry, ledMat, MAX_LEDS);
    this.ledMesh.count = 0;
    this.ledMesh.frustumCulled = false;
    this.ledMesh.setColorAt(0, tmpColor.set(0x000000));
    this.dynamic.add(this.ledMesh);
    this.extraDisposables.push(ledMat);

    // Pervaneler
    const rotor = buildRotorGeometry();
    const fanMat = new THREE.MeshStandardMaterial({ color: 0x9fb2cc, metalness: 0.7, roughness: 0.32 });
    this.fanMesh = new THREE.InstancedMesh(rotor, fanMat, MAX_FANS);
    this.fanMesh.count = 0;
    this.fanMesh.frustumCulled = false;
    this.dynamic.add(this.fanMesh);
    this.extraDisposables.push(rotor, fanMat);

    // Zemindeki LED yansımaları: rafların önünde yumuşak, renkli parıltı.
    const glowTex = glowTexture();
    if (glowTex) this.textures.push(glowTex);
    const glowGeo = new THREE.PlaneGeometry(1, 1);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, map: glowTex ?? null, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
      toneMapped: false, opacity: glowTex ? 1 : 0,
    });
    this.glowMesh = new THREE.InstancedMesh(glowGeo, glowMat, MAX_GLOWS);
    this.glowMesh.count = 0;
    this.glowMesh.frustumCulled = false;
    this.glowMesh.renderOrder = 1;
    this.glowMesh.setColorAt(0, tmpColor.set(0x000000));
    this.dynamic.add(this.glowMesh);
    this.extraDisposables.push(glowGeo, glowMat);

    // Uyarı işaretleri
    const warnTex = warningTexture();
    if (warnTex) this.textures.push(warnTex);
    for (let i = 0; i < MAX_WARNINGS; i++) {
      const mat = new THREE.SpriteMaterial({ map: warnTex ?? null, color: COLORS.amber, depthTest: false, transparent: true, toneMapped: false });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 20;
      this.warnings.push(sprite);
      this.dynamic.add(sprite);
      this.extraDisposables.push(mat);
    }

    // Isı haritası: kare başına bir piksel; doğrusal süzme geçişleri yumuşatır.
    const gw = CONFIG.grid.w;
    const gd = CONFIG.grid.d;
    this.heatData = new Uint8Array(gw * gd * 4);
    this.heatTexture = new THREE.DataTexture(this.heatData, gw, gd, THREE.RGBAFormat);
    this.heatTexture.colorSpace = THREE.SRGBColorSpace;
    this.heatTexture.magFilter = THREE.LinearFilter;
    this.heatTexture.minFilter = THREE.LinearFilter;
    this.heatTexture.needsUpdate = true;
    this.textures.push(this.heatTexture);
    const heatGeo = new THREE.PlaneGeometry(W, D);
    const heatMat = new THREE.MeshBasicMaterial({
      map: this.heatTexture, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false,
    });
    this.heatMesh = new THREE.Mesh(heatGeo, heatMat);
    this.heatMesh.rotation.x = -Math.PI / 2;
    this.heatMesh.position.y = 0.03;
    this.heatMesh.renderOrder = 2;
    this.heatMesh.visible = false;
    this.scene.add(this.heatMesh);
    this.extraDisposables.push(heatGeo, heatMat);

    // Izgara çizgileri
    const linePositions: number[] = [];
    for (let i = 0; i <= gw; i++) linePositions.push(-W / 2 + i, 0, -D / 2, -W / 2 + i, 0, D / 2);
    for (let j = 0; j <= gd; j++) linePositions.push(-W / 2, 0, -D / 2 + j, W / 2, 0, -D / 2 + j);
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePositions, 3));
    const gridMat = new THREE.LineBasicMaterial({ color: 0x6f9fe6, transparent: true, opacity: 0.3, depthWrite: false });
    this.gridLines = new THREE.LineSegments(gridGeo, gridMat);
    this.gridLines.position.y = 0.014;
    this.gridLines.renderOrder = 3;
    this.scene.add(this.gridLines);
    this.extraDisposables.push(gridGeo, gridMat);

    // Yerleştirme hayaleti
    const edgesGeo = new THREE.EdgesGeometry(this.geometries.box as THREE.BufferGeometry);
    const flatGeo = new THREE.PlaneGeometry(1, 1);
    flatGeo.rotateX(-Math.PI / 2);
    this.extraDisposables.push(edgesGeo, flatGeo);
    const ghostFill = new THREE.MeshBasicMaterial({ color: COLORS.green, transparent: true, opacity: 0.2, depthWrite: false, toneMapped: false });
    const ghostLine = new THREE.LineBasicMaterial({ color: COLORS.green, toneMapped: false });
    const ghostFloor = new THREE.MeshBasicMaterial({ color: COLORS.green, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false });
    const ghostFrontMat = new THREE.MeshBasicMaterial({ color: COLORS.green, toneMapped: false });
    this.ghostMaterials.push(ghostFill, ghostLine, ghostFloor, ghostFrontMat);
    this.extraDisposables.push(ghostFill, ghostLine, ghostFloor, ghostFrontMat);
    this.ghostBox = new THREE.Mesh(this.geometries.box, ghostFill);
    this.ghostEdges = new THREE.LineSegments(edgesGeo, ghostLine);
    this.ghostBase = new THREE.Mesh(flatGeo, ghostFloor);
    this.ghostFront = new THREE.Mesh(this.geometries.box, ghostFrontMat);
    this.ghost.add(this.ghostBox, this.ghostEdges, this.ghostBase, this.ghostFront);
    this.ghost.visible = false;
    this.ghost.renderOrder = 10;
    this.scene.add(this.ghost);

    // Soğutucu etki alanı halkası
    const ringPts: number[] = [];
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      ringPts.push(Math.cos(a), 0, Math.sin(a));
    }
    const ringGeo = new THREE.BufferGeometry();
    ringGeo.setAttribute('position', new THREE.Float32BufferAttribute(ringPts, 3));
    const ringMat = new THREE.LineBasicMaterial({ color: COLORS.blue, transparent: true, opacity: 0.85, toneMapped: false, depthTest: false });
    this.radiusRing = new THREE.LineLoop(ringGeo, ringMat);
    this.radiusRing.visible = false;
    this.radiusRing.renderOrder = 11;
    this.scene.add(this.radiusRing);
    this.extraDisposables.push(ringGeo, ringMat);

    // Seçim ve üzerine gelme vurguları
    const selLine = new THREE.LineBasicMaterial({ color: COLORS.turquoise, toneMapped: false });
    const selFloor = new THREE.MeshBasicMaterial({ color: COLORS.turquoise, transparent: true, opacity: 0.26, depthWrite: false, toneMapped: false });
    const hoverLine = new THREE.LineBasicMaterial({ color: 0xd6e8ff, transparent: true, opacity: 0.85, toneMapped: false });
    this.extraDisposables.push(selLine, selFloor, hoverLine);
    this.selBox = new THREE.LineSegments(edgesGeo, selLine);
    this.selBase = new THREE.Mesh(flatGeo, selFloor);
    this.hoverBox = new THREE.LineSegments(edgesGeo, hoverLine);
    this.selBox.visible = false;
    this.selBase.visible = false;
    this.hoverBox.visible = false;
    this.selBox.renderOrder = 12;
    this.hoverBox.renderOrder = 12;
    this.scene.add(this.selBox, this.selBase, this.hoverBox);

    // Klavye imleci
    const tileGeo = new THREE.BufferGeometry();
    tileGeo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    const tileMat = new THREE.LineBasicMaterial({ color: 0xffffff, toneMapped: false, depthTest: false });
    this.cursorTile = new THREE.LineLoop(tileGeo, tileMat);
    this.cursorTile.visible = false;
    this.cursorTile.renderOrder = 13;
    this.scene.add(this.cursorTile);
    this.extraDisposables.push(tileGeo, tileMat);

    // Felaket görselleri
    const coneGeo = new THREE.ConeGeometry(0.5, 1, 10, 1, true);
    coneGeo.translate(0, 0.5, 0);
    this.extraDisposables.push(coneGeo);
    [0xff5a1f, 0xff9a2e, 0xffd24a].forEach((color, i) => {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.82 - i * 0.12, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
      const cone = new THREE.Mesh(coneGeo, mat);
      cone.renderOrder = 9;
      this.fireCones.push(cone);
      this.fireGroup.add(cone);
      this.extraDisposables.push(mat);
    });
    this.fireGroup.add(this.fireLight);
    this.fireGroup.visible = false;
    this.scene.add(this.fireGroup);
    this.scene.add(this.extras.group);
    const floodMat = new THREE.MeshBasicMaterial({ color: 0x3fa8f0, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false });
    this.floodMesh = new THREE.Mesh(flatGeo, floodMat);
    this.floodMesh.visible = false;
    this.floodMesh.renderOrder = 4;
    this.scene.add(this.floodMesh);
    this.extraDisposables.push(floodMat);

    this.bindEvents();
    this.applyQuality();
    this.resize();
    this.resetCamera();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(container);
    }
  }

  // ---------------------------------------------------------------- kurulum

  /** Metal yüzeylerin siyah görünmemesi için küçük, kodla üretilmiş bir yansıma ortamı. */
  private setupEnvironment(): void {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const env = new THREE.Scene();
      env.background = new THREE.Color(0x0a1220);
      const box = new THREE.BoxGeometry(1, 1, 1);
      const panel = (color: number, size: [number, number, number], pos: [number, number, number]): void => {
        const mat = new THREE.MeshBasicMaterial({ color });
        const m = new THREE.Mesh(box, mat);
        m.scale.set(size[0], size[1], size[2]);
        m.position.set(pos[0], pos[1], pos[2]);
        env.add(m);
      };
      panel(0xdfeaff, [14, 0.2, 1.2], [0, 6, -3]);
      panel(0xdfeaff, [14, 0.2, 1.2], [0, 6, 3]);
      panel(0x2a6fd6, [0.2, 3, 12], [-9, 2, 0]);
      panel(0x1fb8aa, [12, 2.5, 0.2], [0, 1.5, -9]);
      panel(0x1a2740, [0.2, 6, 14], [9, 2, 0]);
      panel(0x101826, [30, 0.2, 30], [0, -2, 0]);
      const target = pmrem.fromScene(env, 0.035);
      this.scene.environment = target.texture;
      this.scene.environmentIntensity = 0.9;
      this.textures.push(target.texture);
      this.extraDisposables.push(target);
      env.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
      });
      box.dispose();
      pmrem.dispose();
    } catch {
      // Yansıma ortamı kurulamazsa sahne yine çizilir; yalnızca metaller daha mat görünür.
    }
  }

  private bindEvents(): void {
    const el = this.canvas;
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions): void => {
      el.addEventListener(type, fn as EventListener, opts);
      this.cleanups.push(() => el.removeEventListener(type, fn as EventListener, opts));
    };
    const setPointer = (e: PointerEvent): void => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      this.pointerNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      this.pointerInside = true;
      this.pointerDirty = true;
      this.usingKeyboard = false;
    };
    on('pointermove', (e) => {
      if (this.walk.on && this.down && (e.buttons & 1) === 1) {
        this.walk.yaw -= e.movementX * 0.0042;
        this.walk.pitch = THREE.MathUtils.clamp(this.walk.pitch - e.movementY * 0.0042, -1.1, 1.1);
      }
      setPointer(e);
    });
    on('keyup', (e) => this.walk.keys.delete(e.key.toLowerCase()));
    on('pointerdown', (e) => {
      setPointer(e);
      this.down = { x: e.clientX, y: e.clientY, button: e.button };
    });
    on('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d) return;
      const moved = Math.hypot(e.clientX - d.x, e.clientY - d.y);
      if (moved > 6) return; // Sürükleme = kamera hareketi; tıklama sayılmaz.
      setPointer(e);
      this.updateHover();
      if (d.button === 0) this.activate();
      else if (d.button === 2) this.callbacks.onCancel();
    });
    on('pointerleave', () => {
      this.pointerInside = false;
      this.pointerDirty = true;
    });
    on('contextmenu', (e) => e.preventDefault());
    on('keydown', (e) => this.onKeyDown(e));
    on('blur', () => {
      this.walk.keys.clear();
      this.usingKeyboard = false;
      this.pointerDirty = true;
    });
    const onLost = (e: Event): void => {
      e.preventDefault();
      this.callbacks.onContextLost();
    };
    el.addEventListener('webglcontextlost', onLost);
    this.cleanups.push(() => el.removeEventListener('webglcontextlost', onLost));
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (this.walk.on) {
      const key = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'q', 'e', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'shift'].includes(key)) {
        this.walk.keys.add(key);
        e.preventDefault();
        e.stopPropagation();
      } else if (e.key === 'Enter') {
        this.updateHover();
        this.activate();
        e.preventDefault();
      }
      return;
    }
    const move = (dx: number, dz: number): void => {
      const base = this.usingKeyboard ? this.keyboardCell : (this.cursorCell ?? this.keyboardCell);
      this.keyboardCell = {
        x: THREE.MathUtils.clamp(base.x + dx, 0, CONFIG.grid.w - 1),
        z: THREE.MathUtils.clamp(base.z + dz, 0, CONFIG.grid.d - 1),
      };
      this.usingKeyboard = true;
      this.pointerDirty = true;
    };
    const step = 0.12;
    switch (e.key) {
      case 'ArrowLeft': move(-1, 0); break;
      case 'ArrowRight': move(1, 0); break;
      case 'ArrowUp': move(0, -1); break;
      case 'ArrowDown': move(0, 1); break;
      case 'Enter':
        if (!this.usingKeyboard) {
          this.usingKeyboard = true;
          this.pointerDirty = true;
        }
        this.updateHover();
        this.activate();
        break;
      case 'a': case 'A': this.controls.pan(40, 0); break;
      case 'd': case 'D': this.controls.pan(-40, 0); break;
      case 'w': case 'W': this.controls.pan(0, 40); break;
      case 's': case 'S': this.controls.pan(0, -40); break;
      case 'q': case 'Q': this.controls.rotateLeft(step); break;
      case 'e': case 'E': this.controls.rotateLeft(-step); break;
      case '+': case '=': this.zoomBy(0.88); break;
      case '-': case '_': this.zoomBy(1.14); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    this.controls.update();
  }

  private zoomBy(factor: number): void {
    const offset = tmpVec.copy(this.camera.position).sub(this.controls.target);
    const len = THREE.MathUtils.clamp(offset.length() * factor, this.controls.minDistance, this.controls.maxDistance);
    offset.setLength(len);
    this.camera.position.copy(this.controls.target).add(offset);
  }

  // ---------------------------------------------------------------- dış arayüz

  setState(state: GameState, snap: Snapshot): void {
    this.state = state;
    this.snap = snap;
    const locked = lockedRooms(state);
    for (const [id, veil] of this.lockOverlays) veil.visible = locked.includes(id);
    const sig = state.objects
      .map((o) => `${o.id},${o.type},${o.x},${o.z},${o.rot},${o.enabled ? 1 : 0},${o.servers.map((s) => `${s.id}:${s.spec.slots}${s.spec.gpu > 0 ? 'g' : ''}${s.spec.cpu}${s.enabled ? 1 : 0}${isRunning(s) ? 1 : 0}`).join('.')}`)
      .join(';');
    if (sig !== this.signature) {
      this.signature = sig;
      this.rebuild();
    }
    this.updateDynamicInfo();
    this.extras.sync(state, snap, objectMatrix, (obj) => rotationAngle(obj.rot));
    if (this.selectedId !== null && !state.objects.some((o) => o.id === this.selectedId)) this.selectedId = null;
    this.updateSelection();
    this.pointerDirty = true;
  }

  /** `moveId` verilirse var olan nesne taşınıyordur: kendi yeri boş sayılır. */
  setPlacement(type: ObjectTypeId | null, rot: Rot, moveId: number | null = null): void {
    this.placement = type ? { type, rot, moveId } : null;
    this.pointerDirty = true;
  }

  setSelected(id: number | null): void {
    this.selectedId = id;
    this.updateSelection();
  }

  setOverlays(overlays: Overlays): void {
    this.overlays = { ...overlays };
    this.gridLines.visible = overlays.grid;
    this.heatMesh.visible = overlays.heat;
    if (overlays.heat) this.updateHeatTexture();
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.slowFrames = 0;
    this.applyQuality();
  }

  resetCamera(): void {
    const { width: W, depth: D } = roomSize();
    // Dar ekranlarda odanın tamamı görünsün diye kamera biraz geri çekilir.
    const aspect = this.camera.aspect || 1.6;
    const dist = THREE.MathUtils.clamp(16 * Math.max(1, 1.5 / aspect), 14, 38);
    // Açılışta ilk sunucu odası ile enerji / operasyon şeridi görünür; ikinci salon için kamera sağa kaydırılır.
    this.controls.target.set(-W / 2 + 7.2, 0.2, 0.9);
    const dir = new THREE.Vector3(5.04, 8.2, D * 0.98).normalize();
    this.camera.position.copy(this.controls.target).addScaledVector(dir, dist);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  focus(): void {
    this.canvas.focus({ preventScroll: true });
  }

  resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = '100%';
    this.canvas.style.height = '100%';
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.pointerDirty = true;
  }

  /** Bir karenin merkezinin sayfa koordinatı (otomatik testler ve ipuçları için). */
  cellToClient(x: number, z: number, height = 0): { x: number; y: number } {
    const c = cellCenter(x, z);
    const v = new THREE.Vector3(c.x, height, c.z).project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((v.x + 1) / 2) * rect.width, y: rect.top + ((1 - v.y) / 2) * rect.height };
  }

  /** Kamerayı belirli bir bakışa getirir (ekran görüntüsü ve testler için). */
  setCamera(position: Vec3, target: Vec3): void {
    this.controls.target.set(target.x, target.y, target.z);
    this.camera.position.set(position.x, position.y, position.z);
    this.camera.lookAt(this.controls.target);
    this.controls.update();
  }

  debug(): SceneDebug {
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      pixelRatio: this.renderer.getPixelRatio(),
      frameMs: this.frameMs,
      shadows: this.shadowsOn,
      objects: this.state?.objects.length ?? 0,
    };
  }

  /** Test ve tanılama için: çalışan figürleri ve avlunun durumu. */
  extrasInfo(): ExtrasInfo {
    return this.extras.info();
  }

  // ---------------------------------------------------------------- yeniden kurma

  private rebuild(): void {
    const state = this.state;
    if (!state) return;
    this.batch.begin();
    this.leds = [];
    this.fans = [];
    this.glows = [];
    const ledMatrices: THREE.Matrix4[] = [];
    const glowMatrices: THREE.Matrix4[] = [];

    const pushLed = (objM: THREE.Matrix4, spec: LedSpec, entry: LedEntry): void => {
      if (this.leds.length >= MAX_LEDS) return;
      ledMatrices.push(objM.clone().multiply(compose(spec.pos, spec.size)));
      this.leds.push(entry);
    };

    for (const obj of state.objects) {
      const def = OBJECTS[obj.type];
      const objM = objectMatrix(obj);
      for (const part of objectParts(obj.type)) {
        const dim = part.mat === 'glow' && !obj.enabled;
        const color = dim ? COLORS.off : part.mat === 'glow' && def.kind === 'rack' ? this.accent : part.color;
        this.batch.add(part.geo, part.mat, objM.clone().multiply(compose(part.pos, part.size, part.rot)), color !== undefined ? new THREE.Color(color) : undefined);
      }
      if (def.kind === 'rack') {
        const visuals = serverVisuals(obj);
        obj.servers.forEach((server, i) => {
          const v = visuals[i];
          if (!v) return;
          const running = isRunning(server);
          this.batch.add('box', 'bezel', objM.clone().multiply(compose(v.bezel.pos, v.bezel.size)), new THREE.Color(v.bezel.color ?? 0x3a475c));
          this.batch.add('box', 'glow', objM.clone().multiply(compose(v.accent.pos, v.accent.size)), new THREE.Color(running ? (v.accent.color ?? COLORS.blue) : COLORS.off));
          const phase = hash01(server.id) * 100;
          pushLed(objM, v.statusLed, { objId: obj.id, role: 'status', server, phase, index: 0 });
          pushLed(objM, v.activityLed, { objId: obj.id, role: 'activity', server, phase: phase + 13.7, index: 0 });
        });
        if (this.glows.length < MAX_GLOWS) {
          const depth = def.d;
          const local = compose([0, 0.022, depth / 2 + 0.55], [1.5, 1, 1.9]);
          glowMatrices.push(objM.clone().multiply(local));
          this.glows.push({ objId: obj.id });
        }
      } else {
        statusLeds(obj.type).forEach((spec, index) => {
          pushLed(objM, spec, { objId: obj.id, role: def.kind === 'cooler' ? 'cooler' : def.kind === 'switch' ? 'switch' : def.kind === 'ups' ? 'ups' : def.kind === 'generator' ? 'gen' : 'pdu', server: null, phase: hash01(obj.id) * 10, index });
        });
        for (const fan of fanSpecs(obj.type)) {
          if (this.fans.length >= MAX_FANS) break;
          const rot: [number, number, number] | undefined = fan.axis === 'z' ? [Math.PI / 2, 0, 0] : undefined;
          const base = objM.clone().multiply(compose(fan.pos, [fan.diameter, fan.diameter, fan.diameter], rot));
          this.fans.push({ objId: obj.id, base, angle: hash01(obj.id) * 6, speed: 0 });
        }
      }
    }
    this.batch.end();
    this.netSignature = '';
    const oldDoors = new Map(this.doors.map((d) => [d.objId, d.angle]));
    this.doors = state.objects.filter((o) => OBJECTS[o.type].kind === 'rack').slice(0, 96).map((o) => {
      const def = OBJECTS[o.type];
      return { objId: o.id, base: objectMatrix(o), w: def.w - 0.14, h: def.height, d: def.d - 0.14, angle: oldDoors.get(o.id) ?? 0 };
    });
    this.doorMesh.count = this.doors.length;
    this.updateDoors(1, true);

    this.ledMesh.count = this.leds.length;
    ledMatrices.forEach((m, i) => this.ledMesh.setMatrixAt(i, m));
    this.ledMesh.instanceMatrix.needsUpdate = true;

    this.glowMesh.count = this.glows.length;
    glowMatrices.forEach((m, i) => this.glowMesh.setMatrixAt(i, m));
    this.glowMesh.instanceMatrix.needsUpdate = true;

    this.fanMesh.count = this.fans.length;
    this.fans.forEach((f, i) => this.fanMesh.setMatrixAt(i, f.base));
    this.fanMesh.instanceMatrix.needsUpdate = true;

    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Simülasyon adımıyla değişen görseller: zemin parıltıları, uyarı işaretleri, ısı haritası. */
  /** Seçili rafın kapağı açılır, diğerleri kapanır. `force` ile bütün kapak matrisleri yeniden yazılır. */
  private updateDoors(dt: number, force = false): void {
    let changed = force;
    for (let i = 0; i < this.doors.length; i++) {
      const door = this.doors[i] as (typeof this.doors)[number];
      const target = door.objId === this.selectedId ? 1.85 : 0;
      const diff = target - door.angle;
      if (!force && Math.abs(diff) < 0.002) continue;
      door.angle = this.reducedMotion || Math.abs(diff) < 0.01 ? target : door.angle + diff * Math.min(1, dt * 7);
      const pw = door.w - 0.05;
      const ph = door.h - 0.13;
      tmpMatrix.copy(door.base)
        .multiply(tmpMatrix2.makeTranslation(-door.w / 2 + 0.025, 0.06 + ph / 2, door.d / 2 + 0.014))
        .multiply(tmpMatrix2.makeRotationY(-door.angle))
        .multiply(tmpMatrix2.makeTranslation(pw / 2, 0, 0))
        .multiply(tmpMatrix2.makeScale(pw, ph, 0.016));
      this.doorMesh.setMatrixAt(i, tmpMatrix);
      changed = true;
    }
    if (changed) this.doorMesh.instanceMatrix.needsUpdate = true;
  }

  /** Test için: bir rafın kapak açısı (radyan). */
  doorAngle(objId: number): number {
    return this.doors.find((d) => d.objId === objId)?.angle ?? 0;
  }

  /** Odaları ayıran cam bölmeler, kapı çerçeveleri, zemin renkleri ve oda tabelaları. */
  private buildPartitions(): void {
    const group = new THREE.Group();
    const keep = <T extends { dispose(): void }>(x: T): T => { this.extraDisposables.push(x); return x; };
    const gw = CONFIG.grid.w, gd = CONFIG.grid.d;
    const glass = keep(new THREE.MeshBasicMaterial({ color: 0x9fd4ff, transparent: true, opacity: 0.13, side: THREE.DoubleSide, depthWrite: false }));
    const frame = keep(new THREE.MeshStandardMaterial({ color: 0x2c3a52, roughness: 0.45, metalness: 0.7 }));
    const box = keep(new THREE.BoxGeometry(1, 1, 1));
    const add = (mat: THREE.Material, size: [number, number, number], pos: [number, number, number]): void => {
      const m = new THREE.Mesh(box, mat);
      m.scale.set(...size);
      m.position.set(...pos);
      group.add(m);
    };
    const H = 2.7;
    for (const wall of WALLS) {
      const fixed = wall.at - (wall.axis === 'x' ? gw : gd) / 2;
      const shift = (wall.axis === 'x' ? gd : gw) / 2;
      // Duvar boyunca uzanan bir parça: `along` orta nokta, `len` uzunluk, `thick` kalınlık.
      const piece = (mat: THREE.Material, len: number, height: number, thick: number, along: number, y: number): void => {
        if (wall.axis === 'x') add(mat, [thick, height, len], [fixed, y, along - shift]);
        else add(mat, [len, height, thick], [along - shift, y, fixed]);
      };
      const doors = wall.doors.slice().sort((p, q) => p[0] - q[0]);
      const spans: [number, number][] = [];
      let start = wall.from;
      for (const [d0, d1] of doors) { spans.push([start, d0]); start = d1; }
      spans.push([start, wall.to]);
      for (const [p0, p1] of spans) {
        const len = p1 - p0;
        if (len <= 0.01) continue;
        const mid = (p0 + p1) / 2;
        piece(glass, len, H - 0.2, 0.04, mid, 0.1 + (H - 0.2) / 2);
        piece(frame, len, 0.1, 0.09, mid, 0.05);
        piece(frame, len, 0.08, 0.09, mid, H);
        const posts = Math.max(1, Math.round(len / 1.4));
        for (let i = 0; i <= posts; i++) piece(frame, 0.07, H, 0.07, p0 + (len * i) / posts, H / 2);
      }
      for (const [d0, d1] of doors) {
        piece(frame, 0.1, 2.25, 0.14, d0, 1.125);
        piece(frame, 0.1, 2.25, 0.14, d1, 1.125);
        piece(frame, d1 - d0 + 0.1, 0.14, 0.14, (d0 + d1) / 2, 2.25);
        piece(glass, d1 - d0, H - 2.32, 0.04, (d0 + d1) / 2, 2.32 + (H - 2.32) / 2);
      }
    }
    for (const room of ROOMS) {
      const w = room.x1 - room.x0 + 1, d = room.z1 - room.z0 + 1;
      const cx = (room.x0 + room.x1 + 1) / 2 - gw / 2, cz = (room.z0 + room.z1 + 1) / 2 - gd / 2;
      // Zemin kenarında odanın rengiyle ince bir çizgi
      const lineMat = keep(new THREE.MeshBasicMaterial({ color: room.color, transparent: true, opacity: 0.5, toneMapped: false }));
      const t = 0.035, y = 0.012, inset = 0.1;
      add(lineMat, [w - inset * 2, 0.006, t], [cx, y, cz - d / 2 + inset]);
      add(lineMat, [w - inset * 2, 0.006, t], [cx, y, cz + d / 2 - inset]);
      add(lineMat, [t, 0.006, d - inset * 2], [cx - w / 2 + inset, y, cz]);
      add(lineMat, [t, 0.006, d - inset * 2], [cx + w / 2 - inset, y, cz]);
      // Kilitli oda: satın alınana kadar zemini karartan örtü
      if (room.price !== undefined) {
        const veil = new THREE.Mesh(keep(new THREE.PlaneGeometry(w - 0.3, d - 0.3)), keep(new THREE.MeshBasicMaterial({ color: 0x04070d, transparent: true, opacity: 0.66, depthWrite: false })));
        veil.rotation.x = -Math.PI / 2;
        veil.position.set(cx, 0.03, cz);
        veil.renderOrder = 2;
        group.add(veil);
        this.lockOverlays.set(room.id, veil);
      }
      // Arka duvarda oda tabelası
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 96;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgba(8, 14, 26, 0.82)';
        ctx.fillRect(0, 0, 512, 96);
        ctx.fillStyle = `#${room.color.toString(16).padStart(6, '0')}`;
        ctx.fillRect(0, 0, 10, 96);
        ctx.fillStyle = '#e8eef8';
        ctx.font = '600 46px "Fira Sans", system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(room.name, 34, 50);
      }
      const tex = keep(new THREE.CanvasTexture(canvas));
      tex.colorSpace = THREE.SRGBColorSpace;
      const sign = new THREE.Mesh(keep(new THREE.PlaneGeometry(2.4, 0.45)), keep(new THREE.MeshBasicMaterial({ map: tex, transparent: true, toneMapped: false })));
      sign.position.set(cx, room.z0 === 0 ? 2.75 : 2.42, room.z0 - gd / 2 + 0.05);
      group.add(sign);
    }
    this.scene.add(group);
  }

  /** Rafları bağlı oldukları ağ anahtarına tavan hizasından bağlayan kablolar. */
  private updateNetLines(): void {
    const state = this.state;
    const snap = this.snap;
    if (!state || !snap) return;
    const sig = Object.entries(snap.net.links).map(([r, sw]) => `${r}>${sw}`).join(',');
    if (sig === this.netSignature) return;
    this.netSignature = sig;
    const pts: number[] = [];
    const top = 2.42;
    for (const [rackId, swId] of Object.entries(snap.net.links)) {
      if (!swId) continue;
      const rack = state.objects.find((o) => o.id === Number(rackId));
      const sw = state.objects.find((o) => o.id === swId);
      if (!rack || !sw) continue;
      const a = objectBounds(rack);
      const b = objectBounds(sw);
      const ax = (a.min.x + a.max.x) / 2, az = (a.min.z + a.max.z) / 2;
      const bx = (b.min.x + b.max.x) / 2, bz = (b.min.z + b.max.z) / 2;
      pts.push(ax, a.max.y, az, ax, top, az, ax, top, az, bx, top, az, bx, top, az, bx, top, bz, bx, top, bz, bx, b.max.y, bz);
    }
    const geo = this.netLines.geometry;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    geo.computeBoundingSphere();
  }

  // ---------------------------------------------------------------- birinci şahıs gezinti

  get walking(): boolean {
    return this.walk.on;
  }

  /** Yönetim kamerası ile tesis içinde yürüme arasında geçiş. */
  setWalkMode(on: boolean): void {
    if (on === this.walk.on) return;
    const w = this.walk;
    w.keys.clear();
    if (on) {
      w.saved = { pos: this.camera.position.clone(), target: this.controls.target.clone() };
      this.controls.enabled = false;
      w.on = true;
      // Giriş: odanın ön kenarına en yakın boş nokta.
      const start = this.freeSpotNear(0, CONFIG.grid.d / 2 - 0.6);
      w.x = start.x;
      w.z = start.z;
      w.yaw = 0;
      w.pitch = -0.08;
      this.camera.fov = 66;
    } else {
      w.on = false;
      this.controls.enabled = true;
      this.camera.fov = 42;
      if (w.saved) {
        this.camera.position.copy(w.saved.pos);
        this.controls.target.copy(w.saved.target);
        this.camera.lookAt(this.controls.target);
      }
      w.saved = null;
    }
    this.camera.updateProjectionMatrix();
    if (on) this.applyWalkCamera();
    this.pointerDirty = true;
  }

  /** Test ve erişilebilirlik için: yürüyüş konumu. */
  walkInfo(): { on: boolean; x: number; z: number; yaw: number } {
    return { on: this.walk.on, x: this.walk.x, z: this.walk.z, yaw: this.walk.yaw };
  }

  /** Verilen nokta duvarların içinde ve hiçbir nesneye girmiyorsa true. */
  private walkable(x: number, z: number): boolean {
    const r = 0.26;
    const hw = (CONFIG.grid.w * 1) / 2 - r - 0.08;
    const hd = (CONFIG.grid.d * 1) / 2 - r - 0.08;
    if (x < -hw || x > hw || z < -hd || z > hd) return false;
    // Odalar arası duvarlar: yalnızca kapı boşluklarından geçilir.
    for (const wall of WALLS) {
      const perp = wall.axis === 'x' ? x - (wall.at - CONFIG.grid.w / 2) : z - (wall.at - CONFIG.grid.d / 2);
      if (Math.abs(perp) >= r + 0.05) continue;
      const along = wall.axis === 'x' ? z + CONFIG.grid.d / 2 : x + CONFIG.grid.w / 2;
      if (along <= wall.from - r || along >= wall.to + r) continue;
      if (!wall.doors.some(([d0, d1]) => along > d0 + r && along < d1 - r)) return false;
    }
    for (const obj of this.state?.objects ?? []) {
      if (OBJECTS[obj.type].kind === 'decor') continue; // Kablo kanalının üstünden geçilir.
      const b = objectBounds(obj);
      if (x > b.min.x - r && x < b.max.x + r && z > b.min.z - r && z < b.max.z + r) return false;
    }
    return true;
  }

  private freeSpotNear(x: number, z: number): { x: number; z: number } {
    for (let ring = 0; ring < 14; ring++) {
      for (let i = -ring; i <= ring; i++) {
        for (const [dx, dz] of [[i, -ring], [i, ring], [-ring, i], [ring, i]] as const) {
          const px = x + dx * 0.5;
          const pz = z - Math.abs(dz) * 0.5 + (dz > 0 ? 0 : 0);
          if (this.walkable(px, pz)) return { x: px, z: pz };
        }
      }
    }
    return { x, z };
  }

  private applyWalkCamera(): void {
    const w = this.walk;
    this.camera.position.set(w.x, 1.62, w.z);
    this.camera.rotation.set(w.pitch, w.yaw, 0, 'YXZ');
  }

  private stepWalk(dt: number): void {
    const w = this.walk;
    const has = (...names: string[]): boolean => names.some((n) => w.keys.has(n));
    const turn = (has('q') ? 1 : 0) - (has('e') ? 1 : 0);
    w.yaw += turn * dt * 1.9;
    const fwd = (has('w', 'arrowup') ? 1 : 0) - (has('s', 'arrowdown') ? 1 : 0);
    const side = (has('d', 'arrowright') ? 1 : 0) - (has('a', 'arrowleft') ? 1 : 0);
    if (fwd !== 0 || side !== 0) {
      const speed = (has('shift') ? 4.2 : 2.4) * dt;
      const len = Math.hypot(fwd, side);
      const sin = Math.sin(w.yaw), cos = Math.cos(w.yaw);
      const dx = ((-sin * fwd + cos * side) / len) * speed;
      const dz = ((-cos * fwd - sin * side) / len) * speed;
      // Eksenler ayrı denenir: duvara ya da rafa sürtünerek kayılabilir.
      if (this.walkable(w.x + dx, w.z)) w.x += dx;
      if (this.walkable(w.x, w.z + dz)) w.z += dz;
      this.pointerDirty = true;
    }
    this.applyWalkCamera();
  }

  /** Test için: yürüyüşte bir tuşu basılı tutulmuş gibi işler. */
  walkStep(keys: string[], seconds: number): void {
    if (!this.walk.on) return;
    const before = new Set(this.walk.keys);
    this.walk.keys.clear();
    keys.forEach((kk) => this.walk.keys.add(kk));
    for (let t = 0; t < seconds; t += 1 / 60) this.stepWalk(1 / 60);
    this.walk.keys.clear();
    before.forEach((kk) => this.walk.keys.add(kk));
  }

  setAccent(color: number): void {
    if (color === this.accent) return;
    this.accent = color;
    if (this.state) this.rebuild();
  }

  private updateDynamicInfo(): void {
    this.updateNetLines();
    const state = this.state;
    const snap = this.snap;
    if (!state || !snap) return;

    this.glows.forEach((g, i) => {
      const info = snap.racks[g.objId];
      let color: number = COLORS.turquoise;
      let strength = 0;
      if (info) {
        strength = info.slots > 0 ? Math.min(1, info.running / Math.max(1, info.slots * 0.5)) : 0;
        if (info.band === 'critical' || info.failed > 0) color = COLORS.red;
        else if (info.band === 'hot') color = COLORS.amber;
        else color = snap.load > 0.02 ? COLORS.turquoise : COLORS.blue;
        if (info.failed > 0 && info.running === 0) strength = 0.5;
      }
      tmpColor.set(color).multiplyScalar(0.3 * strength);
      this.glowMesh.setColorAt(i, tmpColor);
    });
    if (this.glowMesh.instanceColor) this.glowMesh.instanceColor.needsUpdate = true;

    // Uyarı işaretleri: sıcak ya da arızalı raflar, güç yetmiyorsa güç üniteleri.
    this.warningTargets = [];
    let w = 0;
    for (const obj of state.objects) {
      if (w >= MAX_WARNINGS) break;
      const def = OBJECTS[obj.type];
      let color: number | null = null;
      if (def.kind === 'rack') {
        const info = snap.racks[obj.id];
        if (info && (info.failed > 0 || (info.running > 0 && info.band === 'critical'))) color = COLORS.red;
        else if (state.incidents.some((inc) => inc.rackId === obj.id && (inc.failed || state.settings.hintLevel < 2))) color = COLORS.amber;
        else if (info && info.running > 0 && (info.band === 'hot' || !info.connected)) color = COLORS.amber;
      } else if (def.kind === 'pdu' && snap.power.factor < 0.999 && !snap.power.outage) {
        color = COLORS.red;
      }
      // Felaketten etkilenen nesneler: yanan nesne ve devre dışı kalan cihazlar.
      if (snap.offlineIds.includes(obj.id) || (snap.hazard && !snap.hazard.mitigated && snap.hazard.objectId === obj.id)) color = COLORS.red;
      if (color === null) continue;
      const sprite = this.warnings[w];
      if (!sprite) break;
      const b = objectBounds(obj);
      const pos = { x: (b.min.x + b.max.x) / 2, y: b.max.y + 0.5, z: (b.min.z + b.max.z) / 2 };
      sprite.position.set(pos.x, pos.y, pos.z);
      (sprite.material as THREE.SpriteMaterial).color.set(color);
      sprite.visible = true;
      this.warningTargets.push(pos);
      w++;
    }
    for (let i = w; i < this.warnings.length; i++) {
      const s = this.warnings[i];
      if (s) s.visible = false;
    }

    // Felaket görselleri: alevler yanan nesnenin üstünde, su baskın altındaki odanın zemininde.
    const hazard = snap.hazard;
    const burning = hazard && hazard.kind === 'yangin' && !hazard.mitigated ? state.objects.find((o) => o.id === hazard.objectId) : undefined;
    this.fireGroup.visible = !!burning;
    if (burning) {
      const b = objectBounds(burning);
      const width = Math.max(0.6, Math.min(b.max.x - b.min.x, b.max.z - b.min.z));
      this.fireGroup.position.set((b.min.x + b.max.x) / 2, 0, (b.min.z + b.max.z) / 2);
      this.fireCones.forEach((cone, i) => {
        cone.userData.w = width * (1.05 - i * 0.24);
        cone.userData.h = (b.max.y - b.min.y) * (1.25 - i * 0.2) + 0.5;
      });
      this.fireLight.position.set(0, b.max.y + 0.4, 0);
    }
    const flooded = hazard && hazard.kind === 'su' && !hazard.mitigated ? ROOMS.find((r) => r.id === hazard.roomId) : undefined;
    if (this.floodMesh) {
      this.floodMesh.visible = !!flooded;
      if (flooded) {
        const a = cellCenter(flooded.x0, flooded.z0);
        const c = cellCenter(flooded.x1, flooded.z1);
        this.floodMesh.position.set((a.x + c.x) / 2, 0.1, (a.z + c.z) / 2);
        this.floodMesh.scale.set(flooded.x1 - flooded.x0 + 1, 1, flooded.z1 - flooded.z0 + 1);
      }
    }

    for (const fan of this.fans) {
      const obj = state.objects.find((o) => o.id === fan.objId);
      fan.speed = obj && obj.enabled ? 5 + 13 * snap.power.factor : 0;
    }

    if (this.overlays.heat) this.updateHeatTexture();
  }

  private updateHeatTexture(): void {
    const state = this.state;
    if (!state) return;
    const gw = CONFIG.grid.w;
    const gd = CONFIG.grid.d;
    for (let z = 0; z < gd; z++) {
      // Doku satırları dünyada +Z'den −Z'ye gider; ızgara satırı ters çevrilerek yazılır.
      const row = gd - 1 - z;
      for (let x = 0; x < gw; x++) {
        const [r, g, b] = heatColor(state.temps[z * gw + x] ?? CONFIG.thermal.ambient);
        const i = (row * gw + x) * 4;
        this.heatData[i] = r;
        this.heatData[i + 1] = g;
        this.heatData[i + 2] = b;
        this.heatData[i + 3] = 255;
      }
    }
    this.heatTexture.needsUpdate = true;
  }

  private fitBox(target: THREE.Object3D, obj: PlacedObject, pad: number): void {
    const b = objectBounds(obj);
    target.position.set((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2 + pad / 2, (b.min.z + b.max.z) / 2);
    target.scale.set(b.max.x - b.min.x - 0.06 + pad, b.max.y - b.min.y + pad, b.max.z - b.min.z - 0.06 + pad);
  }

  private showRadius(type: string, cx: number, cz: number): boolean {
    const def = objectDef(type);
    if (!def || def.kind !== 'cooler' || !def.radius) return false;
    const r = def.radius + 0.5;
    this.radiusRing.position.set(cx, 0.05, cz);
    this.radiusRing.scale.set(r, 1, r);
    return true;
  }

  private updateSelection(): void {
    const obj = this.state?.objects.find((o) => o.id === this.selectedId);
    if (!obj) {
      this.selBox.visible = false;
      this.selBase.visible = false;
      if (!this.placement) this.radiusRing.visible = false;
      return;
    }
    this.fitBox(this.selBox, obj, 0.05);
    const b = objectBounds(obj);
    this.selBase.position.set((b.min.x + b.max.x) / 2, 0.02, (b.min.z + b.max.z) / 2);
    this.selBase.scale.set(b.max.x - b.min.x + 0.22, 1, b.max.z - b.min.z + 0.22);
    this.selBox.visible = true;
    this.selBase.visible = true;
    if (!this.placement) {
      this.radiusRing.visible = this.showRadius(obj.type, (b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2);
    }
  }

  // ---------------------------------------------------------------- imleç

  private currentRay(): { origin: Vec3; dir: Vec3 } {
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    return { origin: this.raycaster.ray.origin, dir: this.raycaster.ray.direction };
  }

  private updateHover(): void {
    const state = this.state;
    this.pointerDirty = false;
    let cell: { x: number; z: number } | null = null;
    let hover: number | null = null;

    if (this.usingKeyboard) {
      cell = this.keyboardCell;
      hover = state ? (objectAt(state.objects, cell.x, cell.z)?.id ?? null) : null;
    } else if (this.pointerInside) {
      const { origin, dir } = this.currentRay();
      const hit = rayPlaneY(origin, dir, 0);
      cell = hit ? cellFromWorld(hit.x, hit.z) : null;
      if (state && !this.placement) hover = pickObject(origin, dir, state.objects);
    }
    this.cursorCell = cell;

    // Klavye imleci karesi
    if (this.usingKeyboard && cell) {
      const c = cellCenter(cell.x, cell.z);
      this.cursorTile.position.set(c.x, 0.04, c.z);
      this.cursorTile.visible = true;
    } else {
      this.cursorTile.visible = false;
    }

    // Yerleştirme hayaleti
    if (this.placement && cell && state) {
      const { type, rot } = this.placement;
      const fp = footprintOf(type, cell.x, cell.z, rot);
      const def = objectDef(type);
      if (fp && def) {
        const valid = canPlace(state.objects, type, cell.x, cell.z, rot, CONFIG.grid, this.placement.moveId, lockedRooms(state)).ok;
        const color = valid ? COLORS.green : COLORS.red;
        for (const m of this.ghostMaterials) m.color.set(color);
        const c = footprintCenter(fp);
        const h = Math.max(0.3, def.height);
        this.ghostBox.position.set(c.x, h / 2, c.z);
        this.ghostBox.scale.set(fp.w - 0.1, h, fp.d - 0.1);
        this.ghostEdges.position.copy(this.ghostBox.position);
        this.ghostEdges.scale.copy(this.ghostBox.scale);
        this.ghostBase.position.set(c.x, 0.025, c.z);
        this.ghostBase.scale.set(fp.w, 1, fp.d);
        // Ön yüz göstergesi: nesnenin baktığı kenarda ince bir çubuk.
        const angle = rotationAngle(rot);
        const fx = Math.sin(angle);
        const fz = Math.cos(angle);
        const alongX = Math.abs(fx) > 0.5;
        const reach = (alongX ? fp.w : fp.d) / 2 - 0.04;
        this.ghostFront.position.set(c.x + fx * reach, 0.07, c.z + fz * reach);
        this.ghostFront.scale.set(alongX ? 0.07 : fp.w - 0.2, 0.05, alongX ? fp.d - 0.2 : 0.07);
        this.ghostFront.visible = def.kind !== 'decor';
        this.ghost.visible = true;
        this.radiusRing.visible = this.showRadius(type, c.x, c.z);
      }
    } else {
      this.ghost.visible = false;
      if (this.placement) this.radiusRing.visible = false;
    }

    // Üzerine gelinen nesne
    if (hover !== this.hoverId) {
      this.hoverId = hover;
      this.callbacks.onHover(hover);
    }
    const hovered = hover !== null && hover !== this.selectedId ? state?.objects.find((o) => o.id === hover) : undefined;
    if (hovered) {
      this.fitBox(this.hoverBox, hovered, 0.03);
      this.hoverBox.visible = true;
    } else {
      this.hoverBox.visible = false;
    }
    this.canvas.style.cursor = this.placement ? 'crosshair' : hover !== null ? 'pointer' : 'grab';
  }

  /** Tıklama ya da Enter: yerleştirme modunda yerleştir, değilse seç. */
  private activate(): void {
    if (this.placement) {
      if (this.cursorCell) this.callbacks.onPlace(this.placement.type, this.cursorCell.x, this.cursorCell.z, this.placement.rot);
      return;
    }
    this.callbacks.onSelect(this.hoverId);
  }

  // ---------------------------------------------------------------- kalite

  private applyQuality(): void {
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    if (this.quality === 'high') {
      this.pixelScale = Math.min(dpr, 2);
      this.shadowsOn = true;
    } else if (this.quality === 'low') {
      this.pixelScale = Math.min(dpr, 1) * 0.8;
      this.shadowsOn = false;
    } else if (this.slowFrames === 0) {
      this.pixelScale = Math.min(dpr, 1.5);
      this.shadowsOn = true;
    }
    this.renderer.setPixelRatio(this.pixelScale);
    this.keyLight.castShadow = this.shadowsOn;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
  }

  /** Otomatik kalite: kareler uzun sürüyorsa önce çözünürlüğü, sonra gölgeleri kıs. */
  private adaptQuality(dtMs: number): void {
    this.frameMs = this.frameMs * 0.95 + dtMs * 0.05;
    if (this.quality !== 'auto') return;
    if (this.frameMs > 30) this.slowFrames++;
    else this.slowFrames = Math.max(0, this.slowFrames - 1);
    if (this.slowFrames > 90) {
      this.slowFrames = 1;
      if (this.pixelScale > 1.01) this.pixelScale = 1;
      else if (this.shadowsOn) this.shadowsOn = false;
      else if (this.pixelScale > 0.7) this.pixelScale = Math.max(0.7, this.pixelScale - 0.15);
      else return;
      this.frameMs = 16;
      this.renderer.setPixelRatio(this.pixelScale);
      this.keyLight.castShadow = this.shadowsOn;
      this.renderer.shadowMap.needsUpdate = true;
      this.resize();
    }
  }

  // ---------------------------------------------------------------- kare çizimi

  render(dtSeconds: number): void {
    if (this.disposed) return;
    const dt = Math.min(0.1, Math.max(0, dtSeconds));
    this.time += dt;
    if (this.walk.on) this.stepWalk(dt);
    else this.controls.update();
    this.updateDoors(dt);
    if (this.pointerDirty) this.updateHover();

    const snap = this.snap;
    // Şebeke kesintisi: yedek güç varsa ışıklar kısılır, yoksa yalnızca acil durum aydınlatması kalır.
    const targetLevel = !snap || !snap.power.outage ? 1 : snap.power.factor >= 0.5 ? 0.62 : 0.14;
    const targetEmergency = snap && snap.power.outage && snap.power.factor < 0.5 ? 1 : 0;
    const k = this.reducedMotion ? 1 : Math.min(1, dt * 2.5);
    if (Math.abs(targetLevel - this.lightLevel) > 0.001 || Math.abs(targetEmergency - this.emergency) > 0.001) {
      this.lightLevel += (targetLevel - this.lightLevel) * k;
      this.emergency += (targetEmergency - this.emergency) * k;
      this.hemi.intensity = 1.25 * this.lightLevel + 0.5 * this.emergency;
      this.hemi.color.set(0xdde7ff).lerp(tmpColor.set(0xff4a3d), this.emergency * 0.85);
      this.keyLight.intensity = 3.4 * this.lightLevel;
      for (const p of this.pointLights) p.intensity = 16 * this.lightLevel;
      this.room.barMaterial.color.set(0xe6f0ff).multiplyScalar(0.12 + 0.88 * this.lightLevel);
    }
    const t = this.reducedMotion ? 0 : this.time;
    this.extras.tick(dt, this.time, this.reducedMotion);

    // Alevler titreşir, su hafifçe dalgalanır.
    if (this.fireGroup.visible) {
      this.fireCones.forEach((cone, i) => {
        const flick = 1 + 0.16 * Math.sin(t * (9 + i * 3.1) + i * 1.7) + 0.08 * Math.sin(t * 23 + i);
        const w = (cone.userData.w as number | undefined) ?? 0.8;
        const h = (cone.userData.h as number | undefined) ?? 1.6;
        cone.scale.set(w * (1 + 0.06 * Math.sin(t * 13 + i * 2)), h * flick, w * (1 + 0.06 * Math.cos(t * 11 + i)));
        cone.rotation.y = t * (0.9 + i * 0.4);
      });
      this.fireLight.intensity = 46 + 14 * Math.sin(t * 17) + 8 * Math.sin(t * 31);
    } else if (this.fireLight.intensity !== 0) {
      this.fireLight.intensity = 0;
    }
    if (this.floodMesh?.visible) (this.floodMesh.material as THREE.MeshBasicMaterial).opacity = 0.52 + 0.08 * Math.sin(t * 1.7);

    // LED renkleri
    if (snap && this.leds.length > 0) {
      const load = snap.load;
      const pf = snap.power.factor;
      const powerRatio = snap.power.capacityKw > 0 ? snap.power.demandKw / snap.power.capacityKw : 0;
      for (let i = 0; i < this.leds.length; i++) {
        const led = this.leds[i] as LedEntry;
        let color: number = COLORS.off;
        let level = 1;
        if (led.role === 'status' || led.role === 'activity') {
          const s = led.server;
          const info = snap.racks[led.objId];
          const failed = !!s && s.health <= 0;
          const running = !!s && isRunning(s);
          if (led.role === 'status') {
            if (failed) {
              color = COLORS.red;
              level = this.reducedMotion || Math.floor(t * 2 + led.phase) % 2 === 0 ? 1 : 0.15;
            } else if (!running) {
              color = COLORS.off;
            } else if (info && info.band === 'critical') {
              color = COLORS.red;
              level = this.reducedMotion || Math.floor(t * 5 + led.phase) % 2 === 0 ? 1 : 0.25;
            } else if (info && info.band === 'hot') {
              color = COLORS.amber;
            } else {
              color = COLORS.green;
            }
          } else if (running) {
            color = pf < 0.999 ? COLORS.amber : COLORS.turquoise;
            if (this.reducedMotion) level = 0.35 + 0.65 * load;
            else {
              const rate = 2 + 16 * load;
              level = hash01(Math.floor(t * rate + led.phase)) < 0.25 + 0.6 * load ? 1 : 0.12;
            }
          }
        } else if (led.role === 'switch') {
          const use = snap.net.switches.find((x) => x.id === led.objId);
          const live = !!use && pf > 0 && led.index % 6 < Math.max(1, Math.ceil((use.used / Math.max(1, use.ports)) * 6));
          if (live) {
            color = snap.netProblem ? COLORS.amber : COLORS.green;
            level = this.reducedMotion || hash01(Math.floor(t * 9 + led.phase + led.index * 3.1)) < 0.7 ? 1 : 0.2;
          }
        } else if (led.role === 'ups') {
          const charge = this.state?.power.upsCharge ?? 1;
          if (charge > led.index / 4 + 0.01) {
            color = snap.power.upsKw > 0 ? COLORS.amber : COLORS.green;
            if (snap.power.upsKw > 0 && !this.reducedMotion && Math.floor(t * 3) % 2 === 1) level = 0.4;
          }
        } else if (led.role === 'gen') {
          color = snap.power.generatorRunning ? COLORS.green : snap.power.outage ? COLORS.amber : COLORS.off;
          if (snap.power.outage && !snap.power.generatorRunning && !this.reducedMotion && Math.floor(t * 4) % 2 === 1) level = 0.2;
        } else if (led.role === 'cooler') {
          const on = this.state?.objects.find((o) => o.id === led.objId)?.enabled ?? false;
          color = on ? (pf < 0.999 ? COLORS.amber : COLORS.blue) : COLORS.off;
        } else {
          // Güç ünitesi: üç ışık yük seviyesini gösterir.
          const threshold = [0.02, 0.6, 0.9][led.index] ?? 0.9;
          if (powerRatio > 1) {
            color = COLORS.red;
            level = this.reducedMotion || Math.floor(t * 4) % 2 === 0 ? 1 : 0.2;
          } else if (powerRatio >= threshold) {
            color = led.index === 2 ? COLORS.amber : COLORS.green;
          }
        }
        tmpColor.set(color);
        if (level !== 1) tmpColor.multiplyScalar(level);
        this.ledMesh.setColorAt(i, tmpColor);
      }
      if (this.ledMesh.instanceColor) this.ledMesh.instanceColor.needsUpdate = true;
    }

    // Pervaneler
    if (this.fans.length > 0 && !this.reducedMotion) {
      for (let i = 0; i < this.fans.length; i++) {
        const fan = this.fans[i] as FanEntry;
        if (fan.speed <= 0) continue;
        fan.angle = (fan.angle + fan.speed * dt) % (Math.PI * 2);
        tmpMatrix2.makeRotationY(fan.angle);
        tmpMatrix.multiplyMatrices(fan.base, tmpMatrix2);
        this.fanMesh.setMatrixAt(i, tmpMatrix);
      }
      this.fanMesh.instanceMatrix.needsUpdate = true;
    }

    // Uyarı işaretleri hafifçe nabız atar.
    const pulse = this.reducedMotion ? 0.5 : 0.5 + 0.06 * Math.sin(this.time * 5);
    for (let i = 0; i < this.warningTargets.length; i++) {
      const s = this.warnings[i];
      if (s) s.scale.set(pulse, pulse, 1);
    }

    // Kamera tavanın üstündeyken ışık çubukları görüşü kapatmasın diye soluklaşır.
    const targetOpacity = this.camera.position.y > LIGHT_BAR_Y + 0.4 ? 0.22 : 1;
    if (Math.abs(targetOpacity - this.ceilingOpacity) > 0.005) {
      this.ceilingOpacity += (targetOpacity - this.ceilingOpacity) * (this.reducedMotion ? 1 : Math.min(1, dt * 6));
      for (const m of this.room.ceilingMaterials) m.opacity = this.ceilingOpacity;
    }

    this.renderer.render(this.scene, this.camera);
    this.adaptQuality(dtSeconds * 1000);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver?.disconnect();
    for (const fn of this.cleanups) fn();
    this.controls.dispose();
    this.extras.dispose();
    this.batch.dispose();
    this.room.dispose();
    this.ledMesh.dispose();
    this.fanMesh.dispose();
    this.glowMesh.dispose();
    for (const g of Object.values(this.geometries)) g.dispose();
    for (const m of Object.values(this.materials)) m.material.dispose();
    for (const d of this.extraDisposables) d.dispose();
    for (const t of this.textures) t.dispose();
    this.renderer.dispose();
    this.canvas.remove();
  }
}
