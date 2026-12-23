/**
 * Sahnenin canlı ayrıntıları: çalışan figürleri ve binanın dışındaki avlu
 * (güneş panelleri, jeneratörün yakıt tankı ve egzoz bacası).
 * Oyun durumuna dokunmaz; yalnızca verilen durumu gösterir.
 */
import * as THREE from 'three';
import { CONFIG, objectDef, type StaffRole } from '../sim/config';
import { staffSpots } from '../sim/crew';
import { hasResearch, sunFactor } from '../sim/research';
import type { Snapshot } from '../sim/engine';
import type { GameState, PlacedObject } from '../sim/types';

const ROLE_COLOR: Record<string, number> = {
  satis: 0x3f8cff, teknisyen: 0xff8a3c, musteri: 0x35c79a, enerji: 0xf2c14e, guvenlik: 0x3d4f73,
};
const WALK_SPEED = 1.7; // birim / saniye

type Pose = 'sit' | 'work' | 'walk';

interface Figure {
  role: StaffRole;
  root: THREE.Group;
  standLegs: THREE.Object3D;
  sitLegs: THREE.Object3D;
  body: THREE.Object3D;
  target: THREE.Vector3;
  facing: number;
  rest: 'sit' | 'work';
  pose: Pose;
  phase: number;
}

export interface ExtrasInfo {
  figures: { role: string; x: number; z: number; pose: Pose }[];
  solar: boolean;
  solarPanels: number;
  yard: boolean;
  generatorRunning: boolean;
  smoke: boolean;
}

export class SceneExtras {
  readonly group = new THREE.Group();
  private readonly staff = new THREE.Group();
  private readonly solar = new THREE.Group();
  private readonly yard = new THREE.Group();
  private readonly pad: THREE.Mesh;
  private readonly box = new THREE.BoxGeometry(1, 1, 1);
  private readonly ball = new THREE.SphereGeometry(0.5, 14, 10);
  private readonly cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);
  private readonly materials: THREE.Material[] = [];
  private readonly roleMaterials = new Map<string, THREE.Material>();
  private readonly skin: THREE.Material;
  private readonly trousers: THREE.Material;
  private readonly panelGlass: THREE.MeshStandardMaterial;
  private readonly lamp: THREE.MeshBasicMaterial;
  private readonly smoke: THREE.Mesh[] = [];
  /** Kişi anahtarı (`teknisyen#2`) → figür. */
  private readonly figures = new Map<string, Figure>();
  private panelCount = 0;
  private running = false;
  private sun = 0;

  constructor() {
    const std = (color: number, rough = 0.7, metal = 0.1): THREE.MeshStandardMaterial => {
      const m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal });
      this.materials.push(m);
      return m;
    };
    this.skin = std(0xd9b08c, 0.8, 0);
    this.trousers = std(0x27324a, 0.8, 0);
    const concrete = std(0x39455c, 0.95, 0);
    const steel = std(0x8b97ab, 0.45, 0.7);
    const dark = std(0x2a3446, 0.6, 0.5);
    const tank = std(0xc9d2de, 0.5, 0.35);
    this.panelGlass = std(0x14326b, 0.25, 0.6);
    this.panelGlass.emissive = new THREE.Color(0x2f7bff);
    this.panelGlass.emissiveIntensity = 0;
    this.lamp = new THREE.MeshBasicMaterial({ color: 0x3a4658, toneMapped: false });
    const puff = new THREE.MeshBasicMaterial({ color: 0xb8c2d0, transparent: true, opacity: 0.35, depthWrite: false });
    this.materials.push(this.lamp, puff);

    const part = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, size: [number, number, number], pos: [number, number, number]): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(...size);
      mesh.position.set(...pos);
      parent.add(mesh);
      return mesh;
    };

    // Avlu: binanın sağında (enerji odasının dış duvarının önünde) beton zemin.
    const edge = CONFIG.floorW / 2;
    const backZ = -CONFIG.grid.d / 2;
    this.pad = part(this.group, this.box, concrete, [4.4, 0.08, 7.2], [edge + 2.6, -0.04, backZ + 3.6]);

    // Güneş panelleri: iki sıra, öne (güneye) eğik.
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 3; col++) {
        const holder = new THREE.Group();
        holder.position.set(edge + 1.35 + col * 1.25, 0, backZ + 0.9 + row * 1.5);
        part(holder, this.box, steel, [0.06, 0.62, 0.06], [-0.42, 0.31, -0.18]);
        part(holder, this.box, steel, [0.06, 0.62, 0.06], [0.42, 0.31, -0.18]);
        part(holder, this.box, steel, [0.06, 0.22, 0.06], [-0.42, 0.11, 0.3]);
        part(holder, this.box, steel, [0.06, 0.22, 0.06], [0.42, 0.11, 0.3]);
        const tilt = new THREE.Group();
        tilt.position.set(0, 0.44, 0.06);
        tilt.rotation.x = 0.62;
        part(tilt, this.box, dark, [1.12, 0.05, 0.86], [0, 0, 0]);
        part(tilt, this.box, this.panelGlass, [1.04, 0.02, 0.78], [0, 0.03, 0]);
        // Hücre çizgileri
        part(tilt, this.box, dark, [1.04, 0.022, 0.015], [0, 0.031, 0]);
        part(tilt, this.box, dark, [0.015, 0.022, 0.78], [-0.26, 0.031, 0]);
        part(tilt, this.box, dark, [0.015, 0.022, 0.78], [0.26, 0.031, 0]);
        holder.add(tilt);
        this.solar.add(holder);
        this.panelCount += 1;
      }
    }
    // Panellerden binaya giden kablo kanalı
    part(this.solar, this.box, dark, [1.3, 0.08, 0.1], [edge + 0.65, 0.04, backZ + 1.6]);

    // Jeneratörün dış ünitesi: yakıt tankı, egzoz bacası ve durum lambası.
    const gz = backZ + 4.6;
    part(this.yard, this.cyl, tank, [0.9, 1.9, 0.9], [edge + 2.4, 0.62, gz]).rotation.z = Math.PI / 2;
    part(this.yard, this.box, dark, [0.14, 0.34, 0.8], [edge + 1.8, 0.17, gz]);
    part(this.yard, this.box, dark, [0.14, 0.34, 0.8], [edge + 3.0, 0.17, gz]);
    // Yakıt borusu: tanktan duvara
    part(this.yard, this.box, steel, [1.5, 0.07, 0.07], [edge + 0.75, 0.3, gz]);
    // Egzoz: duvardan çıkar, yukarı döner
    part(this.yard, this.cyl, steel, [0.22, 0.9, 0.22], [edge + 0.45, 1.1, gz - 1.3]).rotation.z = Math.PI / 2;
    part(this.yard, this.cyl, steel, [0.22, 2.3, 0.22], [edge + 0.9, 2.2, gz - 1.3]);
    part(this.yard, this.cyl, dark, [0.3, 0.12, 0.3], [edge + 0.9, 3.36, gz - 1.3]);
    part(this.yard, this.ball, this.lamp, [0.16, 0.16, 0.16], [edge + 2.4, 1.16, gz]);
    for (let i = 0; i < 4; i++) {
      const cloud = part(this.yard, this.ball, puff, [0.3, 0.3, 0.3], [edge + 0.9, 3.5, gz - 1.3]);
      cloud.visible = false;
      this.smoke.push(cloud);
    }

    this.solar.visible = false;
    this.yard.visible = false;
    this.pad.visible = false;
    this.group.add(this.staff, this.solar, this.yard);
  }

  private roleMaterial(role: string): THREE.Material {
    let m = this.roleMaterials.get(role);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: ROLE_COLOR[role] ?? 0x8a94a6, roughness: 0.75, metalness: 0 });
      this.roleMaterials.set(role, m);
    }
    return m;
  }

  /** Basit bir insan figürü: gövde, baş, kollar; oturma ve ayakta durma için iki ayrı bacak takımı. Figür -Z yönüne bakar. */
  private makeFigure(role: StaffRole): Figure {
    const root = new THREE.Group();
    const body = new THREE.Group();
    const shirt = this.roleMaterial(role);
    const add = (parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, size: [number, number, number], pos: [number, number, number]): void => {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.set(...size);
      mesh.position.set(...pos);
      parent.add(mesh);
    };
    // Gövde (kalça yüksekliği gövdenin alt ucudur; duruşa göre kaydırılır)
    add(body, this.box, shirt, [0.32, 0.46, 0.19], [0, 0.23, 0]);
    add(body, this.box, shirt, [0.08, 0.36, 0.1], [-0.21, 0.26, -0.03]);
    add(body, this.box, shirt, [0.08, 0.36, 0.1], [0.21, 0.26, -0.03]);
    add(body, this.ball, this.skin, [0.21, 0.23, 0.21], [0, 0.6, 0]);
    const standLegs = new THREE.Group();
    add(standLegs, this.box, this.trousers, [0.12, 0.78, 0.13], [-0.085, 0.39, 0]);
    add(standLegs, this.box, this.trousers, [0.12, 0.78, 0.13], [0.085, 0.39, 0]);
    const sitLegs = new THREE.Group();
    add(sitLegs, this.box, this.trousers, [0.12, 0.12, 0.4], [-0.085, 0.55, -0.17]);
    add(sitLegs, this.box, this.trousers, [0.12, 0.12, 0.4], [0.085, 0.55, -0.17]);
    add(sitLegs, this.box, this.trousers, [0.11, 0.5, 0.11], [-0.085, 0.25, -0.34]);
    add(sitLegs, this.box, this.trousers, [0.11, 0.5, 0.11], [0.085, 0.25, -0.34]);
    root.add(body, standLegs, sitLegs);
    this.staff.add(root);
    return { role, root, body, standLegs, sitLegs, target: new THREE.Vector3(), facing: 0, rest: 'sit', pose: 'sit', phase: Math.random() * 6 };
  }

  private applyPose(f: Figure, pose: Pose): void {
    f.pose = pose;
    const sitting = pose === 'sit';
    f.standLegs.visible = !sitting;
    f.sitLegs.visible = sitting;
    f.body.position.y = sitting ? 0.5 : 0.78;
  }

  /**
   * Durumu sahneye yansıtır. `matrixOf`, bir nesnenin sahnedeki yerini ve yönünü verir.
   * `isShown`: nesne gösterilen katta mı (başka kattaki masada oturan çalışan çizilmez); `ground`: zemin kat mı (avlu yalnızca orada görünür).
   */
  sync(
    state: GameState, snap: Snapshot, matrixOf: (obj: PlacedObject) => THREE.Matrix4, angleOf: (obj: PlacedObject) => number,
    isShown: (obj: PlacedObject) => boolean = () => true, ground = true,
  ): void {
    const seen = new Set<string>();
    for (const spot of staffSpots(state)) {
      const obj = state.objects.find((o) => o.id === spot.objectId);
      if (!obj || !isShown(obj)) continue;
      seen.add(spot.key);
      let f = this.figures.get(spot.key);
      const fresh = !f;
      if (!f) {
        f = this.makeFigure(spot.role);
        this.figures.set(spot.key, f);
      }
      f.target.set(spot.local[0], 0, spot.local[1]).applyMatrix4(matrixOf(obj));
      f.facing = angleOf(obj);
      f.rest = spot.pose;
      if (fresh) {
        // Yeni görünen çalışan doğrudan yerinde belirir.
        f.root.position.copy(f.target);
        f.root.rotation.y = f.facing;
        this.applyPose(f, f.rest);
      }
    }
    for (const [key, f] of this.figures) {
      if (seen.has(key)) continue;
      this.staff.remove(f.root);
      this.figures.delete(key);
    }

    // Avlu
    const solar = hasResearch(state, 'gunes');
    const hasGenerator = state.objects.some((o) => objectDef(o.type)?.kind === 'generator');
    this.solar.visible = solar && ground;
    this.yard.visible = hasGenerator && ground;
    this.pad.visible = (solar || hasGenerator) && ground;
    this.sun = sunFactor(state.minute);
    this.panelGlass.emissiveIntensity = 0.1 + 0.5 * this.sun;
    this.running = hasGenerator && ground && snap.power.generatorRunning;
    this.lamp.color.setHex(this.running ? 0x4ade80 : snap.power.outage && hasGenerator ? 0xffb547 : 0x3a4658);
  }

  /** Her karede: yürüyen çalışanları ilerletir, egzoz dumanını oynatır. */
  tick(dt: number, time: number, reducedMotion: boolean): void {
    for (const f of this.figures.values()) {
      const dx = f.target.x - f.root.position.x;
      const dz = f.target.z - f.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.03 && !reducedMotion) {
        if (f.pose !== 'walk') this.applyPose(f, 'walk');
        const step = Math.min(dist, WALK_SPEED * dt);
        f.root.position.x += (dx / dist) * step;
        f.root.position.z += (dz / dist) * step;
        f.root.rotation.y = Math.atan2(-dx, -dz);
        // Adım: bacaklar sırayla öne arkaya salınır.
        const swing = Math.sin(time * 9 + f.phase) * 0.5;
        const legs = f.standLegs.children;
        if (legs[0]) legs[0].rotation.x = swing;
        if (legs[1]) legs[1].rotation.x = -swing;
      } else if (f.pose !== f.rest || dist > 0.03) {
        f.root.position.copy(f.target);
        f.root.rotation.y = f.facing;
        for (const leg of f.standLegs.children) leg.rotation.x = 0;
        this.applyPose(f, f.rest);
      }
    }
    this.smoke.forEach((cloud, i) => {
      cloud.visible = this.running && !reducedMotion;
      if (!cloud.visible) return;
      const k = (time * 0.45 + i / this.smoke.length) % 1;
      cloud.position.y = 3.45 + k * 1.5;
      cloud.position.x = CONFIG.floorW / 2 + 0.9 + k * 0.45;
      cloud.scale.setScalar(0.22 + k * 0.5);
      (cloud.material as THREE.MeshBasicMaterial).opacity = 0.34;
    });
  }

  /** Test ve tanılama için. */
  info(): ExtrasInfo {
    return {
      figures: [...this.figures.values()].map((f) => ({ role: f.role, x: Math.round(f.root.position.x * 100) / 100, z: Math.round(f.root.position.z * 100) / 100, pose: f.pose })),
      solar: this.solar.visible,
      solarPanels: this.solar.visible ? this.panelCount : 0,
      yard: this.yard.visible,
      generatorRunning: this.running,
      smoke: this.smoke.some((c) => c.visible),
    };
  }

  dispose(): void {
    this.box.dispose();
    this.ball.dispose();
    this.cyl.dispose();
    for (const m of this.materials) m.dispose();
    for (const m of this.roleMaterials.values()) m.dispose();
  }
}
