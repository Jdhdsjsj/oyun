/**
 * Binanın dışı: etkin katın altında kalan katların cephesi, yer düzeyi (giriş yolu, tabela, otopark çizgileri)
 * ve bütün katları aşan merdiven kulesi. Sahne her seferinde tek katın içini gösterir; buradaki parçalar o katın
 * binanın neresinde durduğunu gösterir: üst kata çıkıldığında yer aşağı iner ve zemin kat dışarıdan görünür.
 * Oyun durumuna dokunmaz. Doku kullanmaz; tümü basit kutulardan oluşur.
 */
import * as THREE from 'three';
import { CONFIG } from '../sim/config';
import { roomSize } from './layout';
import { COLORS } from './parts';
import { WALL_HEIGHT } from './room';

/** Bir katın yüksekliği: duvar yüksekliği ve döşeme. */
export const STOREY = WALL_HEIGHT + 0.4;

export interface BuildingInfo {
  /** Etkin katın (geçiş sırasında kesirli) düzeyi. */
  level: number;
  /** Etkin katın altında görünen kat sayısı. */
  storeysBelow: number;
  /** Yer düzeyinin sahnedeki yüksekliği (etkin katın döşemesi 0'dadır). */
  siteY: number;
  /** Bir kat cephesindeki pencere sayısı. */
  windows: number;
  tower: { x: number; z: number; width: number; depth: number; height: number };
  /** Kulenin kat kapıları. */
  doors: number;
}

export interface Building {
  group: THREE.Group;
  /** Yer düzeyindeki her şey; avlu gibi dış parçalar da buna eklenebilir. */
  site: THREE.Group;
  /** Etkin katın düzeyini ayarlar (0 = zemin kat). Geçiş canlandırması için kesirli olabilir. */
  setLevel(level: number): void;
  /** Pencere ve lamba ışıklarının parlaklığı (0–1); şebeke kesintisinde kısılır. */
  setLight(level: number): void;
  info(): BuildingInfo;
  dispose(): void;
}

export function buildBuilding(): Building {
  const { width: W, depth: D } = roomSize();
  const group = new THREE.Group();
  group.name = 'building';
  const site = new THREE.Group();
  site.name = 'site';
  group.add(site);
  const disposables: { dispose(): void }[] = [];
  const track = <T extends { dispose(): void }>(item: T): T => {
    disposables.push(item);
    return item;
  };
  const box = track(new THREE.BoxGeometry(1, 1, 1));
  const std = (color: number, rough = 0.8, metal = 0.15): THREE.MeshStandardMaterial => track(new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }));
  const lit = (color: number): THREE.MeshBasicMaterial => track(new THREE.MeshBasicMaterial({ color, toneMapped: false }));
  const add = (parent: THREE.Object3D, material: THREE.Material, size: [number, number, number], pos: [number, number, number]): THREE.Mesh => {
    const mesh = new THREE.Mesh(box, material);
    mesh.scale.set(...size);
    mesh.position.set(...pos);
    parent.add(mesh);
    return mesh;
  };

  const wallMat = std(0x162031, 0.85, 0.1);
  const slabMat = std(0x1a2434, 0.6, 0.5);
  const frameMat = std(0x0d1420, 0.5, 0.6);
  const paveMat = std(0x232d3f, 0.9, 0);
  const lineMat = std(0x46526b, 0.9, 0);
  const towerMat = std(0x1b2638, 0.8, 0.2);
  const WINDOW = new THREE.Color(0x7fc4ee);
  const LAMP = new THREE.Color(0xffe2a8);
  const windowMat = lit(0x7fc4ee);
  const lampMat = lit(0xffe2a8);
  const signMat = lit(COLORS.turquoise);
  const beaconMat = lit(0xff4d4d);

  // ---- Etkin katın altındaki katlar: döşeme kuşağı, dört cephe duvarı, ışıklı pencereler ve zemin katta giriş.
  const storeys: THREE.Group[] = [];
  let windows = 0;
  const wallH = STOREY - 0.36;
  const wallY = -0.36 - wallH / 2;
  const winY = -STOREY / 2 - 0.1;
  for (let i = 1; i < CONFIG.floors; i++) {
    const block = new THREE.Group();
    block.position.y = -(i - 1) * STOREY;
    block.visible = false;
    add(block, slabMat, [W + 0.36, 0.34, D + 0.36], [0, -0.19, 0]);
    add(block, wallMat, [W + 0.2, wallH, 0.14], [0, wallY, D / 2 + 0.08]);
    add(block, wallMat, [W + 0.2, wallH, 0.14], [0, wallY, -D / 2 - 0.08]);
    add(block, wallMat, [0.14, wallH, D + 0.2], [-W / 2 - 0.08, wallY, 0]);
    add(block, wallMat, [0.14, wallH, D + 0.2], [W / 2 + 0.08, wallY, 0]);
    // En alttaki kat zemin kattır: ön cephenin ortasında giriş kapısı vardır.
    const ground = i === CONFIG.floors - 1;
    let count = 0;
    const pane = (size: [number, number, number], pos: [number, number, number], vertical: boolean): void => {
      add(block, windowMat, size, pos);
      // Pencere kayıtları
      add(block, frameMat, vertical ? [0.05, size[1], 0.06] : [0.06, size[1], 0.05], pos);
      count++;
    };
    const across = Math.floor(W / 2.8);
    const startX = -((across - 1) * 2.8) / 2;
    for (let k = 0; k < across; k++) {
      const x = startX + k * 2.8;
      if (!(ground && Math.abs(x) < 2)) pane([1.6, 1.3, 0.04], [x, winY, D / 2 + 0.16], true);
      pane([1.6, 1.3, 0.04], [x, winY, -D / 2 - 0.16], true);
    }
    const along = Math.floor(D / 2.8);
    const startZ = -((along - 1) * 2.8) / 2;
    for (let k = 0; k < along; k++) {
      const z = startZ + k * 2.8;
      pane([0.04, 1.3, 1.6], [-W / 2 - 0.16, winY, z], false);
      pane([0.04, 1.3, 1.6], [W / 2 + 0.16, winY, z], false);
    }
    if (ground) {
      const base = -STOREY;
      add(block, frameMat, [2.5, 2.6, 0.06], [0, base + 1.3, D / 2 + 0.16]);
      add(block, windowMat, [1.0, 2.2, 0.04], [-0.56, base + 1.15, D / 2 + 0.2]);
      add(block, windowMat, [1.0, 2.2, 0.04], [0.56, base + 1.15, D / 2 + 0.2]);
      add(block, slabMat, [3.4, 0.12, 1.3], [0, base + 2.75, D / 2 + 0.75]);
      add(block, signMat, [2.6, 0.07, 0.03], [0, base + 2.95, D / 2 + 0.18]);
    }
    if (i === 1) windows = count;
    storeys.push(block);
    group.add(block);
  }

  // ---- Yer düzeyi: giriş yolu, otopark çizgileri, lambalar, şirket tabelası.
  add(site, paveMat, [3.0, 0.03, 6.4], [0, 0.0, D / 2 + 3.4]);
  for (let k = 0; k < 5; k++) add(site, lineMat, [0.08, 0.02, 2.4], [5 + k * 1.5, 0.0, D / 2 + 3.2]);
  add(site, lineMat, [6.1, 0.02, 0.08], [8, 0.0, D / 2 + 2.0]);
  for (const x of [-2.1, 2.1]) {
    add(site, frameMat, [0.09, 2.3, 0.09], [x, 1.15, D / 2 + 6.2]);
    add(site, frameMat, [0.5, 0.07, 0.2], [x, 2.32, D / 2 + 6.2]);
    add(site, lampMat, [0.4, 0.03, 0.14], [x, 2.27, D / 2 + 6.2]);
  }
  add(site, frameMat, [1.5, 1.5, 0.28], [-W / 2 + 2.4, 0.75, D / 2 + 3.2]);
  add(site, signMat, [1.2, 0.08, 0.03], [-W / 2 + 2.4, 1.2, D / 2 + 3.36]);
  add(site, windowMat, [1.2, 0.3, 0.03], [-W / 2 + 2.4, 0.8, D / 2 + 3.36]);

  // ---- Merdiven kulesi: binanın sol arka köşesinin dışında, bütün katları aşar.
  const tower = { width: 2.4, depth: 2.4, height: CONFIG.floors * STOREY + 0.7, x: -W / 2 - 1.36, z: -D / 2 + 1.7 };
  add(site, towerMat, [tower.width, tower.height, tower.depth], [tower.x, tower.height / 2, tower.z]);
  add(site, slabMat, [tower.width + 0.24, 0.14, tower.depth + 0.24], [tower.x, tower.height + 0.07, tower.z]);
  add(site, beaconMat, [0.14, 0.14, 0.14], [tower.x, tower.height + 0.26, tower.z]);
  // Kulenin öne bakan yüzünde her kat için ışıklı bir sahanlık penceresi ve kapı
  let doors = 0;
  for (let k = 0; k < CONFIG.floors; k++) {
    const y = k * STOREY;
    add(site, frameMat, [1.1, 2.2, 0.05], [tower.x, y + 1.12, tower.z + tower.depth / 2 + 0.03]);
    add(site, windowMat, [0.9, 0.5, 0.03], [tower.x, y + 1.85, tower.z + tower.depth / 2 + 0.06]);
    add(site, signMat, [0.9, 0.05, 0.03], [tower.x, y + 2.32, tower.z + tower.depth / 2 + 0.06]);
    doors++;
  }
  // Etkin katta, sol duvarın iç yüzünde kuleye açılan kapı
  add(group, frameMat, [0.06, 2.25, 1.3], [-W / 2 + 0.04, 1.125, tower.z]);
  add(group, std(0x25324a, 0.5, 0.6), [0.05, 2.05, 1.05], [-W / 2 + 0.07, 1.03, tower.z]);
  add(group, signMat, [0.04, 0.06, 1.05], [-W / 2 + 0.075, 2.2, tower.z]);

  let level = 0;
  const apply = (): void => {
    site.position.y = 0 - STOREY * level;
    storeys.forEach((block, index) => { block.visible = level > index + 0.001; });
  };
  apply();

  return {
    group,
    site,
    setLevel(next: number): void {
      level = Number.isFinite(next) ? Math.min(CONFIG.floors - 1, Math.max(0, next)) : 0;
      apply();
    },
    setLight(amount: number): void {
      const k = Number.isFinite(amount) ? Math.min(1, Math.max(0, amount)) : 1;
      windowMat.color.copy(WINDOW).multiplyScalar(0.15 + 0.85 * k);
      lampMat.color.copy(LAMP).multiplyScalar(0.1 + 0.9 * k);
    },
    info(): BuildingInfo {
      return { level, storeysBelow: storeys.filter((b) => b.visible).length, siteY: site.position.y, windows, tower: { ...tower }, doors };
    },
    dispose(): void {
      for (const d of disposables) d.dispose();
    },
  };
}
