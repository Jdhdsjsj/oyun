/**
 * Sunucu montaj görünümü: açık bir kasanın 3D modeli. Parçalar yuvalarında görünür;
 * boş bir yuvaya tıklanınca parça takılır, dolu yuvaya tıklanınca sökülür. Anakart, işlemci ve güç kaynağı
 * da böyle takılır; her kablo kendi bağlantı noktasına tıklanarak tek tek bağlanır.
 * Kendi küçük sahnesi ve çizicisi vardır; oyun durumuna dokunmaz, yalnızca tıklanan yuvayı bildirir.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { buildCpuCount, CABLE_IDS, fullAssembly, gpuCapacity, requiredCables, type Assembly, type CableId } from '../sim/build';
import { BOARDS, CHASSIS, COOLINGS, CPUS, DRIVES, GPUS, PSUS, type BuildParts } from '../sim/catalog';
import { BOARD_CENTER, BOARD_SIZE, CHASSIS_BOX, DRIVE_ROW, GPU_BRAND_COLOR, gpuBays } from './assembly-layout';

export type SlotKind = 'ram' | 'drive' | 'gpu' | 'board' | 'cpu' | 'psu' | 'cable';

interface SlotData {
  kind: SlotKind;
  index: number;
  filled: boolean;
  /** Üzerine gelinmediğindeki parlama (vurgu bitince geri yüklenir). */
  glow: number;
  glowIntensity: number;
}

interface Previous {
  ram: number;
  drive: number;
  gpu: number;
  board: boolean;
  cpu: boolean;
  /** Bir önceki çizimde takılı işlemci sayısı (yeni eklenen işlemci yerine inerek gelir). */
  cpus: number;
  psu: boolean;
  cables: CableId[];
}

type Vec3 = [number, number, number];

/** Kablo renkleri: takılacak yerdeki bağlantı noktası da aynı renkte parlar. */
export const CABLE_COLOR: Record<CableId, number> = { mb: 0xf2c14e, cpu: 0xff8a4c, drive: 0xe5586a, gpu: 0x58c4dc };

const C = {
  metal: 0x6b7d99, metalDark: 0x33405a, pcb: 0x2a7358, socket: 0x8d99ae, ram: 0x5be38c, ssd: 0x5aaaff, hdd: 0xb8c4d6,
  gpu: 0x2a3446, gpuGlow: 0x3fe0d0, psu: 0x7c8aa3, sink: 0xaab6c8, empty: 0x9fd4ff, hover: 0xffffff, liquid: 0x4da3ff, ghost: 0x6fc3ff,
};

export class AssemblyView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  private readonly controls: OrbitControls;
  private readonly group = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
  private readonly materials = new Map<string, THREE.Material>();
  private slots: THREE.Mesh[] = [];
  private drops: { mesh: THREE.Object3D; y: number; start: number }[] = [];
  private hovered: THREE.Mesh | null = null;
  private previous: Previous | null = null;
  private raf = 0;
  private disposed = false;
  private down: { x: number; y: number } | null = null;
  private readonly reducedMotion: boolean;
  private readonly cleanups: (() => void)[] = [];

  constructor(private readonly canvas: HTMLCanvasElement, private readonly onSlot: (kind: SlotKind, index: number, filled: boolean) => void) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    this.scene.add(this.group);
    this.scene.add(new THREE.HemisphereLight(0xeef4ff, 0x2a3850, 2.6));
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(-4, 9, 6);
    this.scene.add(key);
    this.camera.position.set(-3.5, 4.9, 6.0);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = !this.reducedMotion;
    this.controls.minDistance = 3.5;
    this.controls.maxDistance = 20;
    this.controls.maxPolarAngle = 1.5;
    this.controls.target.set(0, 0.1, 0.35);

    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void): void => {
      canvas.addEventListener(type, fn as EventListener);
      this.cleanups.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    on('pointermove', (e) => this.setHover(this.pick(e.clientX, e.clientY)));
    on('pointerleave', () => this.setHover(null));
    on('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    on('pointerup', (e) => {
      const d = this.down;
      this.down = null;
      if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return; // Sürükleme = döndürme.
      const hit = this.pick(e.clientX, e.clientY);
      if (hit) {
        const data = hit.userData as SlotData;
        this.onSlot(data.kind, data.index, data.filled);
      }
    });
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(canvas);
    this.cleanups.push(() => observer.disconnect());
    this.resize();
    const loop = (): void => {
      if (this.disposed) return;
      this.raf = requestAnimationFrame(loop);
      this.render();
    };
    loop();
  }

  private mat(key: string, color: number, opts: { opacity?: number; emissive?: number; metal?: number; rough?: number } = {}): THREE.Material {
    let m = this.materials.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color, roughness: opts.rough ?? 0.55, metalness: opts.metal ?? 0.35, transparent: opts.opacity !== undefined, opacity: opts.opacity ?? 1,
        emissive: opts.emissive ?? 0x000000, emissiveIntensity: opts.emissive !== undefined ? 0.9 : 0, depthWrite: opts.opacity === undefined,
      });
      this.materials.set(key, m);
    }
    return m;
  }

  private add(geo: THREE.BufferGeometry, material: THREE.Material, size: Vec3, pos: Vec3, parent: THREE.Object3D = this.group): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, material);
    mesh.scale.set(...size);
    mesh.position.set(...pos);
    parent.add(mesh);
    return mesh;
  }

  /** Yuvayı (boş ya da dolu) tıklanabilir olarak ekler; yeni takılan parça yukarıdan yerine iner. */
  private slot(kind: SlotKind, index: number, filled: boolean, material: THREE.Material, size: Vec3, pos: Vec3, isNew: boolean, parent: THREE.Object3D = this.group): THREE.Mesh {
    const own = material.clone();
    const mesh = this.add(this.box, own, size, pos, parent);
    const std = own instanceof THREE.MeshStandardMaterial ? own : null;
    mesh.userData = { kind, index, filled, glow: std ? std.emissive.getHex() : 0, glowIntensity: std ? std.emissiveIntensity : 0 } satisfies SlotData;
    this.slots.push(mesh);
    if (isNew) this.drop(mesh, pos[1]);
    return mesh;
  }

  /** Parçayı yukarıdan yerine indirir (hareket azaltma açıksa doğrudan yerinde belirir). */
  private drop(object: THREE.Object3D, y: number): void {
    if (this.reducedMotion) return;
    this.drops.push({ mesh: object, y, start: performance.now() });
    object.position.y = y + 1.6;
  }

  /** Köşeli bir kablo: verilen noktalar arasında eksenlere paralel ince parçalar. */
  private cable(points: Vec3[], material: THREE.Material): void {
    const t = 0.07;
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i]!, b = points[i + 1]!;
      this.add(this.box, material, [Math.abs(b[0] - a[0]) + t, Math.abs(b[1] - a[1]) + t, Math.abs(b[2] - a[2]) + t], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    }
  }

  /** Kasayı verilen yapılandırmaya ve montaj durumuna göre yeniden kurar. Montaj verilmezse her şey takılı sayılır. */
  setBuild(build: BuildParts, assembly: Assembly = fullAssembly(build)): void {
    for (const m of this.slots) if (m.material instanceof THREE.Material) m.material.dispose();
    this.group.clear();
    this.slots = [];
    this.drops = [];
    this.hovered = null;
    const chassis = CHASSIS.find((c) => c.id === build.chassis) ?? CHASSIS[0];
    const board = BOARDS.find((b) => b.id === build.board) ?? BOARDS[0];
    if (!chassis || !board) return;
    const prev = this.previous;
    this.previous = { ram: build.ramCount, drive: build.driveCount, gpu: build.gpuCount, board: assembly.board, cpu: assembly.cpu, cpus: buildCpuCount(build), psu: assembly.psu, cables: [...assembly.cables] };
    const W = CHASSIS_BOX.w, D = CHASSIS_BOX.d, H = 0.42 + chassis.slots * 0.3;
    const BX = BOARD_CENTER.x, BZ = BOARD_CENTER.z; // Anakartın merkezi
    const metal = this.mat('metal', C.metal, { metal: 0.7, rough: 0.4 });
    const dark = this.mat('dark', C.metalDark, { metal: 0.5 });
    const empty = this.mat('empty', C.empty, { opacity: 0.3 });
    const ghost = this.mat('ghost', C.ghost, { opacity: 0.4, emissive: 0x1a5f96 });
    // Kasa: taban, yan duvarlar, arka duvar, alçak ön yüz (üstü açık)
    this.add(this.box, dark, [W, 0.06, D], [0, 0.03, 0]);
    this.add(this.box, metal, [0.06, H, D], [-W / 2, H / 2, 0]);
    this.add(this.box, metal, [0.06, H, D], [W / 2, H / 2, 0]);
    this.add(this.box, metal, [W, H, 0.06], [0, H / 2, -D / 2]);
    this.add(this.box, metal, [W, 0.14, 0.08], [0, 0.07, D / 2]);
    // Raf kulakları
    this.add(this.box, metal, [0.34, H, 0.05], [-W / 2 - 0.17, H / 2, D / 2]);
    this.add(this.box, metal, [0.34, H, 0.05], [W / 2 + 0.17, H / 2, D / 2]);

    // Anakart: takılı değilse yeri parlak bir çerçeveyle gösterilir. Üstündeki her şey anakartla birlikte iner.
    const boardGroup = new THREE.Group();
    this.group.add(boardGroup);
    const cpu = CPUS.find((c) => c.id === build.cpu);
    const cooling = COOLINGS.find((c) => c.id === build.cooling);
    if (!assembly.board) {
      this.slot('board', 0, false, ghost, [BOARD_SIZE.w, 0.06, BOARD_SIZE.d], [BX, 0.09, BZ], false);
    } else {
      this.slot('board', 0, true, this.mat('pcb', C.pcb, { rough: 0.8, metal: 0.1 }), [BOARD_SIZE.w, 0.04, BOARD_SIZE.d], [BX, 0.09, BZ], false, boardGroup);
      // İşlemci yuvaları: tek yuva ortada; iki yuva arka arkaya; dört yuva ikişerli iki sıra (küçültülmüş).
      const sockets = Math.max(1, board.cpuSockets);
      const cpuCount = Math.min(sockets, buildCpuCount(build));
      const spots: { x: number; z: number; s: number }[] =
        sockets === 1 ? [{ x: BX, z: BZ, s: 1 }]
          : sockets === 2 ? [{ x: BX, z: BZ - 0.54, s: 1 }, { x: BX, z: BZ + 0.54, s: 1 }]
            : [{ x: BX - 0.27, z: BZ - 0.5, s: 0.5 }, { x: BX + 0.27, z: BZ - 0.5, s: 0.5 }, { x: BX - 0.27, z: BZ + 0.5, s: 0.5 }, { x: BX + 0.27, z: BZ + 0.5, s: 0.5 }];
      const socketMat = this.mat('socket', C.socket, { metal: 0.8, rough: 0.3 });
      for (const spot of spots) this.add(this.box, socketMat, [0.9 * spot.s, 0.05, 0.9 * spot.s], [spot.x, 0.14, spot.z], boardGroup);
      if (prev && !prev.board) this.drop(boardGroup, 0);
      // İşlemci: soket + soğutucu (hava: kanatlı blok, sıvı: pompa ve hortumlar). Boş yuvalar tıklanabilir.
      if (!assembly.cpu) {
        spots.forEach((spot, i) => this.slot('cpu', i, false, ghost, [0.86 * spot.s, 0.12, 0.86 * spot.s], [spot.x, 0.23, spot.z], false, boardGroup));
      } else {
        const cpuGroup = new THREE.Group();
        boardGroup.add(cpuGroup);
        const shroud = this.mat('shroud', C.sink, { opacity: 0.2, metal: 0.3 });
        const liquidCooled = !!cooling && /liq/.test(cooling.id);
        spots.forEach((spot, i) => {
          if (i >= cpuCount) {
            this.slot('cpu', i, false, ghost, [0.86 * spot.s, 0.12, 0.86 * spot.s], [spot.x, 0.23, spot.z], false, boardGroup);
            return;
          }
          const added = !!prev && prev.board && prev.cpu && i >= prev.cpus;
          if (liquidCooled) {
            this.add(this.cyl, dark, [0.8 * spot.s, 0.22, 0.8 * spot.s], [spot.x, 0.28, spot.z], cpuGroup);
            this.slot('cpu', i, true, shroud, [0.95 * spot.s, 0.3, 0.95 * spot.s], [spot.x, 0.29, spot.z], added, cpuGroup);
          } else {
            const sink = this.mat('sink', C.sink, { metal: 0.8, rough: 0.35 });
            const fins = spot.s < 1 ? 5 : 7;
            const sh = Math.min(H - 0.2, 0.26 + (cpu ? Math.min(0.5, cpu.cores / 128) : 0.1));
            const half = 0.42 * spot.s;
            for (let f = 0; f < fins; f++) this.add(this.box, sink, [0.07 * Math.max(0.7, spot.s), sh, 0.95 * spot.s], [spot.x - half + (f * 2 * half) / (fins - 1), 0.17 + sh / 2, spot.z], cpuGroup);
            this.slot('cpu', i, true, shroud, [1.0 * spot.s, sh + 0.04, 1.03 * spot.s], [spot.x, 0.17 + sh / 2, spot.z], added, cpuGroup);
          }
        });
        if (liquidCooled) {
          // Sıvı soğutma: hortumlar arka duvardaki radyatöre gider.
          const liquid = this.mat('liquid', C.liquid, { emissive: 0x123a66 });
          const rh = Math.min(H - 0.12, 0.5);
          this.add(this.box, liquid, [0.08, 0.08, 2.35], [BX + 0.1, 0.42, BZ - 1.475], cpuGroup);
          this.add(this.box, liquid, [0.08, 0.08, 2.35], [BX - 0.1, 0.42, BZ - 1.475], cpuGroup);
          this.add(this.box, this.mat('sink', C.sink, { metal: 0.8, rough: 0.35 }), [1.8, rh, 0.3], [0.3, 0.1 + rh / 2, -3.1], cpuGroup);
        }
        if (prev && prev.board && !prev.cpu) this.drop(cpuGroup, 0);
      }
      // Bellek yuvaları: işlemcinin iki yanında iki sıra
      const ramMat = this.mat('ram', C.ram, { emissive: 0x0f3a22 });
      // Çok yuvalı anakartlarda yuvalar anakarttan taşmasın diye her yanda iki sıraya bölünür.
      const perSide = Math.ceil(board.ramSlots / 2);
      const rows = perSide > 8 ? 2 : 1;
      const perRow = Math.ceil(perSide / rows);
      const ramLength = rows === 1 ? 1.5 : 0.72;
      for (let i = 0; i < board.ramSlots; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const k = Math.floor(i / 2);
        const row = Math.floor(k / perRow);
        const x = BX + side * (0.62 + (k % perRow) * 0.13);
        const z = rows === 1 ? BZ : BZ + (row === 0 ? -0.39 : 0.39);
        const filled = i < build.ramCount;
        const h = filled ? 0.34 : 0.07;
        this.slot('ram', i, filled, filled ? ramMat : empty, [0.07, h, ramLength], [x, 0.12 + h / 2, z], filled && !!prev && prev.board && i >= prev.ram, boardGroup);
      }
    }
    // Kasa fanları (ek hava soğutmasında bir sıra daha)
    const fanRows = cooling && /fan/.test(cooling.id) ? 2 : 1;
    for (let row = 0; row < fanRows; row++) {
      for (let i = 0; i < 4; i++) this.add(this.box, dark, [0.7, Math.min(H - 0.1, 0.62), 0.2], [-1.65 + i * 0.75, 0.06 + Math.min(H - 0.1, 0.62) / 2, 1.25 + row * 0.3]);
    }
    // Disk yuvaları: ön sıra
    const drive = DRIVES.find((d) => d.id === build.drive);
    const driveMat = this.mat(drive?.kind === 'hdd' ? 'hdd' : 'ssd', drive?.kind === 'hdd' ? C.hdd : C.ssd, { metal: 0.5 });
    const cols = Math.min(chassis.driveBays, 12);
    const rows = Math.ceil(chassis.driveBays / cols);
    const bw = (W - 0.5) / cols;
    for (let i = 0; i < chassis.driveBays; i++) {
      const cx = -W / 2 + 0.25 + bw * ((i % cols) + 0.5);
      const row = Math.floor(i / cols);
      const filled = i < build.driveCount;
      const bh = Math.min(0.24, (H - 0.14) / rows - 0.03);
      this.slot('drive', i, filled, filled ? driveMat : empty, [bw - 0.06, bh, DRIVE_ROW.d], [cx, 0.1 + bh / 2 + row * (bh + 0.03), DRIVE_ROW.z], filled && !!prev && i >= prev.drive);
    }
    // Ekran kartı yuvaları: anakartın sağındaki şerit. Yuva sayısı kasanın yeri ile anakartın yuvalarının küçüğüdür;
    // dört yuvaya kadar ikişerli iki sıra, çok kartlı kasada arkadan öne tek sıra. Şeridin rengi üreticiyi gösterir.
    const gpuMat = this.mat('gpu', C.gpu, { metal: 0.6 });
    const gpuPart = GPUS.find((g) => g.id === build.gpu);
    const glow = gpuPart ? GPU_BRAND_COLOR[gpuPart.brand] : C.gpuGlow;
    for (const [i, bay] of gpuBays(gpuCapacity(build)).entries()) {
      const filled = i < build.gpuCount && build.gpu !== null;
      const gh = filled ? Math.min(H - 0.14, 0.72) : 0.07;
      const mesh = this.slot('gpu', i, filled, filled ? gpuMat : empty, [bay.w, gh, bay.d], [bay.x, 0.1 + gh / 2, bay.z], filled && !!prev && i >= prev.gpu);
      if (filled) {
        const strip = new THREE.Mesh(this.box, this.mat(`gpuGlow-${glow}`, glow, { emissive: glow }));
        // Şerit kartın uzun kenarı boyunca uzanır.
        if (bay.w > bay.d) strip.scale.set(0.9, 0.08, 1.04);
        else strip.scale.set(1.04, 0.08, 0.9);
        strip.position.set(0, 0.42, 0);
        mesh.add(strip);
      }
    }
    // Güç kaynağı: arka sol; yedekliyse iki modül. Takılı değilse yeri parlak gösterilir.
    const psu = PSUS.find((p) => p.id === build.psu);
    const psuMat = this.mat('psu', C.psu, { metal: 0.6 });
    const ph = Math.min(H - 0.12, 0.5);
    const modules = psu?.redundant ? 2 : 1;
    for (let i = 0; i < modules; i++) {
      this.slot('psu', i, assembly.psu, assembly.psu ? psuMat : ghost, [0.62, ph, 1.5], [-W / 2 + 0.45 + i * 0.68, 0.08 + ph / 2, -D / 2 + 0.85], assembly.psu && !!prev && !prev.psu);
    }
    // Kablolar: her biri güç kaynağının ön yüzünden çıkar, kendi bağlantı noktasına gider.
    const z0 = -D / 2 + 1.6; // Güç kaynağının ön yüzü
    const routes: Record<CableId, { port: Vec3; path: Vec3[] }> = {
      mb: { port: [BX - 1.5, 0.18, BZ - 1.1], path: [[BX - 1.5, 0.16, z0], [BX - 1.5, 0.16, BZ - 1.15]] },
      cpu: { port: [BX - 0.2, 0.18, BZ - 1.1], path: [[BX - 1.3, 0.16, z0], [BX - 1.3, 0.16, BZ - 1.25], [BX - 0.2, 0.16, BZ - 1.25], [BX - 0.2, 0.16, BZ - 1.15]] },
      drive: { port: [-1.6, 0.14, 2.2], path: [[-2.14, 0.12, z0], [-2.14, 0.12, 2.2], [-1.7, 0.12, 2.2]] },
      gpu: { port: [1.1, 0.14, -1.85], path: [[-1.6, 0.12, z0], [-1.6, 0.12, z0 + 0.05], [1.1, 0.12, z0 + 0.05], [1.1, 0.12, -1.8]] },
    };
    const need = requiredCables(build);
    CABLE_IDS.forEach((id, index) => {
      if (!need.includes(id)) return;
      const onBoard = id === 'mb' || id === 'cpu';
      if (onBoard && !assembly.board) return; // Bağlantı noktası anakartın üstünde.
      const color = CABLE_COLOR[id];
      const on = assembly.cables.includes(id);
      const route = routes[id];
      const material = on ? this.mat(`plug-${id}`, color, { emissive: color, rough: 0.6, metal: 0.1 }) : this.mat(`port-${id}`, color, { opacity: 0.45, emissive: color });
      this.slot('cable', index, on, material, [0.24, 0.16, 0.24], route.port, on && !!prev && !prev.cables.includes(id), onBoard ? boardGroup : this.group);
      if (on) this.cable(route.path, this.mat(`cable-${id}`, color, { rough: 0.7, metal: 0.05 }));
    });
    this.group.position.y = -H / 2;
  }

  private pick(clientX: number, clientY: number): THREE.Mesh | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointer.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.slots, false)[0];
    return hit ? (hit.object as THREE.Mesh) : null;
  }

  private setHover(mesh: THREE.Mesh | null): void {
    if (mesh === this.hovered) return;
    const tint = (m: THREE.Mesh | null, on: boolean): void => {
      const material = m?.material;
      if (!m || !(material instanceof THREE.MeshStandardMaterial)) return;
      const data = m.userData as SlotData;
      material.emissive.setHex(on ? 0x2a8a84 : data.glow);
      material.emissiveIntensity = on ? 1.2 : data.glowIntensity;
    };
    tint(this.hovered, false);
    this.hovered = mesh;
    tint(mesh, true);
    this.canvas.style.cursor = mesh ? 'pointer' : 'grab';
  }

  private resize(): void {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private render(): void {
    const now = performance.now();
    if (this.drops.length > 0) {
      this.drops = this.drops.filter((d) => {
        const t = Math.min(1, (now - d.start) / 260);
        d.mesh.position.y = d.y + 1.6 * (1 - t) * (1 - t);
        return t < 1;
      });
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  /** Test için: bir yuvanın ekrandaki konumu. */
  slotClient(kind: SlotKind, index: number): { x: number; y: number } | null {
    const mesh = this.slots.find((m) => (m.userData as SlotData).kind === kind && (m.userData as SlotData).index === index);
    if (!mesh) return null;
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
    const p = mesh.getWorldPosition(new THREE.Vector3());
    p.y += mesh.scale.y / 2;
    p.project(this.camera);
    const rect = this.canvas.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }

  /** Test için: yuva sayıları ve montaj durumu. */
  info(): { ram: [number, number]; drive: [number, number]; gpu: [number, number]; meshes: number; board: boolean; cpu: boolean; cpus: [number, number]; psu: boolean; cables: [number, number] } {
    const count = (kind: SlotKind): [number, number] => {
      const all = this.slots.filter((m) => (m.userData as SlotData).kind === kind);
      return [all.filter((m) => (m.userData as SlotData).filled).length, all.length];
    };
    let meshes = 0;
    this.group.traverse((o: THREE.Object3D) => { if ((o as THREE.Mesh).isMesh) meshes += 1; });
    return {
      ram: count('ram'), drive: count('drive'), gpu: count('gpu'), meshes,
      board: count('board')[0] > 0, cpu: count('cpu')[0] > 0, cpus: count('cpu'), psu: count('psu')[0] > 0, cables: count('cable'),
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    for (const fn of this.cleanups) fn();
    this.controls.dispose();
    for (const m of this.slots) if (m.material instanceof THREE.Material) m.material.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.box.dispose();
    this.cyl.dispose();
    this.renderer.dispose();
  }
}
