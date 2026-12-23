/**
 * Sabit oda: zemin, iki dolu duvar, cam bölme, tavan ışıkları ve duvar boyunca kablo kanalları.
 * Tümü kod ile üretilen basit geometrilerdir.
 */
import * as THREE from 'three';
import { CONFIG } from '../sim/config';
import { COLORS } from './parts';
import { floorTileTexture, wallPanelTexture } from './textures';
import { roomSize } from './layout';

export const WALL_HEIGHT = 3.4;
export const LIGHT_BAR_Y = 3.3;

export interface Room {
  group: THREE.Group;
  /** Kamera tavanın üstüne çıkınca soluklaşan tavan elemanları. */
  ceiling: THREE.Group;
  ceilingMaterials: THREE.Material[];
  lightBarZ: number[];
  /** Tavan ışık çubuklarının malzemesi; kesintide kısılır. */
  barMaterial: THREE.MeshBasicMaterial;
  /** Binanın dışındaki yer düzlemi; üst kata çıkıldığında aşağı iner. */
  apron: THREE.Mesh;
  dispose(): void;
}

export function buildRoom(): Room {
  const { width: W, depth: D } = roomSize();
  const group = new THREE.Group();
  group.name = 'room';
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const box = track(new THREE.BoxGeometry(1, 1, 1));

  const addBox = (
    parent: THREE.Object3D, material: THREE.Material, size: [number, number, number], pos: [number, number, number],
    shadow = true,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(box, material);
    mesh.scale.set(size[0], size[1], size[2]);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.castShadow = shadow;
    mesh.receiveShadow = shadow;
    parent.add(mesh);
    return mesh;
  };

  // Zemin: parlak yükseltilmiş döşeme. Düşük pürüzlülük tavan ışıklarını yansıtır.
  const tile = floorTileTexture(CONFIG.floorW, CONFIG.grid.d);
  if (tile) track(tile);
  const floorMat = track(new THREE.MeshStandardMaterial({
    color: tile ? 0xffffff : 0x18202e, map: tile ?? null, roughness: 0.46, metalness: 0.28,
  }));
  const floor = new THREE.Mesh(track(new THREE.PlaneGeometry(W, D)), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // Odanın dışı: karanlık zemin, sis içinde kaybolur.
  const apronMat = track(new THREE.MeshStandardMaterial({ color: 0x070b13, roughness: 0.95, metalness: 0 }));
  const apron = new THREE.Mesh(track(new THREE.PlaneGeometry(160, 160)), apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.02;
  group.add(apron);

  // Zemin kenar profili
  const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x2a3548, roughness: 0.4, metalness: 0.8 }));
  addBox(group, trimMat, [W + 0.12, 0.05, 0.06], [0, 0.005, D / 2 + 0.03], false);
  addBox(group, trimMat, [0.06, 0.05, D + 0.12], [W / 2 + 0.03, 0.005, 0], false);

  // Dolu duvarlar (arka ve sol). Yalnızca içeriden görünür; kamera arkaya geçince görüşü kapatmaz.
  const wallTexBack = wallPanelTexture(CONFIG.floorW / 2);
  const wallTexLeft = wallPanelTexture(CONFIG.grid.d / 2);
  if (wallTexBack) track(wallTexBack);
  if (wallTexLeft) track(wallTexLeft);
  const wallMat = (map: THREE.Texture | null): THREE.MeshStandardMaterial =>
    track(new THREE.MeshStandardMaterial({ color: map ? 0xffffff : 0x121b2c, map, roughness: 0.82, metalness: 0.1 }));
  const back = new THREE.Mesh(track(new THREE.PlaneGeometry(W, WALL_HEIGHT)), wallMat(wallTexBack));
  back.position.set(0, WALL_HEIGHT / 2, -D / 2);
  back.receiveShadow = true;
  group.add(back);
  const left = new THREE.Mesh(track(new THREE.PlaneGeometry(D, WALL_HEIGHT)), wallMat(wallTexLeft));
  left.position.set(-W / 2, WALL_HEIGHT / 2, 0);
  left.rotation.y = Math.PI / 2;
  left.receiveShadow = true;
  group.add(left);

  // Duvar süpürgeliği ve turkuaz ışık şeridi
  const skirtMat = track(new THREE.MeshStandardMaterial({ color: 0x0b111c, roughness: 0.6, metalness: 0.5 }));
  const stripMat = track(new THREE.MeshBasicMaterial({ color: COLORS.turquoise, toneMapped: false }));
  addBox(group, skirtMat, [W, 0.14, 0.04], [0, 0.07, -D / 2 + 0.02], false);
  addBox(group, skirtMat, [0.04, 0.14, D], [-W / 2 + 0.02, 0.07, 0], false);
  addBox(group, stripMat, [W - 0.4, 0.022, 0.012], [0, 2.52, -D / 2 + 0.012], false);
  addBox(group, stripMat, [0.012, 0.022, D - 0.4], [-W / 2 + 0.012, 2.52, 0], false);

  // Duvar boyunca kablo merdiveni ve kablo demetleri
  const ladderMat = track(new THREE.MeshStandardMaterial({ color: 0x3a465c, roughness: 0.45, metalness: 0.8 }));
  const cableMats = [COLORS.blue, 0xf2c94c, COLORS.turquoise, 0x8d99ae].map((c) =>
    track(new THREE.MeshStandardMaterial({ color: c, roughness: 0.65, metalness: 0.05 })),
  );
  const ladderY = 2.82;
  addBox(group, ladderMat, [W - 0.3, 0.05, 0.03], [0, ladderY, -D / 2 + 0.14], false);
  addBox(group, ladderMat, [W - 0.3, 0.05, 0.03], [0, ladderY, -D / 2 + 0.5], false);
  for (let x = -W / 2 + 0.5; x < W / 2; x += 0.7) {
    addBox(group, ladderMat, [0.03, 0.025, 0.36], [x, ladderY - 0.01, -D / 2 + 0.32], false);
  }
  cableMats.forEach((m, i) => addBox(group, m, [W - 0.5, 0.045, 0.06], [0, ladderY + 0.04, -D / 2 + 0.2 + i * 0.08], false));
  addBox(group, ladderMat, [0.03, 0.05, D - 0.3], [-W / 2 + 0.14, ladderY, 0], false);
  addBox(group, ladderMat, [0.03, 0.05, D - 0.3], [-W / 2 + 0.5, ladderY, 0], false);
  for (let z = -D / 2 + 0.5; z < D / 2; z += 0.7) {
    addBox(group, ladderMat, [0.36, 0.025, 0.03], [-W / 2 + 0.32, ladderY - 0.01, z], false);
  }
  cableMats.forEach((m, i) => addBox(group, m, [0.06, 0.045, D - 0.5], [-W / 2 + 0.2 + i * 0.08, ladderY + 0.04, 0], false));

  // Cam bölme (sağ kenar): metal çerçeve + hafif mavi cam.
  const frameMat = track(new THREE.MeshStandardMaterial({ color: 0x2f3b50, roughness: 0.35, metalness: 0.85 }));
  // Cam aydınlatmadan etkilenmez: nereden bakılırsa bakılsın odayı karartmayan hafif bir mavi ton.
  const glassMat = track(new THREE.MeshBasicMaterial({
    color: 0x8ecbff, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false,
  }));
  const glassH = 2.5;
  const gx = W / 2;
  addBox(group, frameMat, [0.07, 0.07, D], [gx, 0.035, 0], false);
  addBox(group, frameMat, [0.06, 0.06, D], [gx, glassH, 0], false);
  for (let z = -D / 2; z <= D / 2 + 0.001; z += 2) {
    addBox(group, frameMat, [0.05, glassH, 0.05], [gx, glassH / 2, Math.min(z, D / 2 - 0.025)], false);
  }
  const glass = new THREE.Mesh(track(new THREE.PlaneGeometry(D, glassH - 0.1)), glassMat);
  glass.position.set(gx, glassH / 2, 0);
  glass.rotation.y = Math.PI / 2;
  glass.renderOrder = 5;
  group.add(glass);

  // Tavan ışıkları: asılı ışık çubukları.
  const ceiling = new THREE.Group();
  ceiling.name = 'ceiling';
  const barMat = track(new THREE.MeshBasicMaterial({ color: 0xe6f0ff, toneMapped: false, transparent: true }));
  const rodMat = track(new THREE.MeshStandardMaterial({ color: 0x2a3548, roughness: 0.5, metalness: 0.7, transparent: true }));
  const lightBarZ = [-D / 2 + 1.8, 0, D / 2 - 1.8];
  for (const z of lightBarZ) {
    addBox(ceiling, barMat, [W - 2.4, 0.035, 0.11], [0, LIGHT_BAR_Y, z], false);
    addBox(ceiling, rodMat, [W - 2.2, 0.05, 0.15], [0, LIGHT_BAR_Y + 0.045, z], false);
    for (const x of [-W / 2 + 2.2, 0, W / 2 - 2.2]) {
      addBox(ceiling, rodMat, [0.02, 0.5, 0.02], [x, LIGHT_BAR_Y + 0.32, z], false);
    }
  }
  group.add(ceiling);

  return {
    group,
    ceiling,
    ceilingMaterials: [barMat, rodMat],
    lightBarZ,
    barMaterial: barMat,
    apron,
    dispose(): void {
      for (const d of disposables) d.dispose();
    },
  };
}
