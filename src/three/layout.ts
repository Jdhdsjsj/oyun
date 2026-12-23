/**
 * Izgara ↔ 3D dünya dönüşümleri ve ışın testleri.
 * Bu dosya Three.js'e bağlı değildir; saf matematik olduğu için doğrudan test edilir.
 *
 * Dünya eksenleri: X sağa, Y yukarı, Z öne (kameraya). Bir kare 1 birimdir (CELL).
 * Odanın merkezi dünya orijinindedir; kare (0,0) arka-sol köşededir.
 *
 * Katlar: bina katlıdır ama sahne her seferinde tek katı gösterir; bütün katlar aynı yerde çizilir.
 * Bu yüzden görünen alan tek kat genişliğindedir (VIEW) ve bir karenin dünya konumu, kat içindeki yerine göre hesaplanır.
 */
import { CONFIG, objectDef } from '../sim/config';
import { objectFootprint, type Footprint, type GridSize } from '../sim/grid';
import type { PlacedObject, Rot } from '../sim/types';

export const CELL = 1;

/** Sahnede görünen alan: tek bir kat. */
export const VIEW: GridSize = { w: CONFIG.floorW, d: CONFIG.grid.d };

/** Karenin kat içindeki x konumu. */
const local = (x: number, grid: GridSize): number => ((x % grid.w) + grid.w) % grid.w;

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Aabb {
  min: Vec3;
  max: Vec3;
}

export function roomSize(grid: GridSize = VIEW): { width: number; depth: number } {
  return { width: grid.w * CELL, depth: grid.d * CELL };
}

/** Karenin merkezinin dünya konumu (zemin düzleminde). */
export function cellCenter(x: number, z: number, grid: GridSize = VIEW): Vec3 {
  return { x: (local(x, grid) + 0.5 - grid.w / 2) * CELL, y: 0, z: (z + 0.5 - grid.d / 2) * CELL };
}

/** Dünya konumundan kare (`floor` katında); katın dışındaysa null. */
export function cellFromWorld(wx: number, wz: number, floor = 0, grid: GridSize = VIEW): { x: number; z: number } | null {
  const x = Math.floor(wx / CELL + grid.w / 2);
  const z = Math.floor(wz / CELL + grid.d / 2);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  if (x < 0 || z < 0 || x >= grid.w || z >= grid.d) return null;
  return { x: x + floor * grid.w, z };
}

export function footprintCenter(fp: Footprint, grid: GridSize = VIEW): Vec3 {
  return {
    x: (local(fp.x, grid) + fp.w / 2 - grid.w / 2) * CELL,
    y: 0,
    z: (fp.z + fp.d / 2 - grid.d / 2) * CELL,
  };
}

/** Çeyrek tur sayısından Y ekseni dönüş açısı (radyan). Yukarıdan bakınca saat yönünde. */
export function rotationAngle(rot: Rot): number {
  return -rot * (Math.PI / 2);
}

export function objectHeight(obj: Pick<PlacedObject, 'type'>): number {
  return objectDef(obj.type)?.height ?? 1;
}

/** Nesnenin dünyadaki sınır kutusu. Seçim, vurgu ve ışınla seçme bunu kullanır. */
export function objectBounds(obj: PlacedObject, grid: GridSize = VIEW): Aabb {
  const fp = objectFootprint(obj);
  const c = footprintCenter(fp, grid);
  const hw = (fp.w * CELL) / 2;
  const hd = (fp.d * CELL) / 2;
  return {
    min: { x: c.x - hw, y: 0, z: c.z - hd },
    max: { x: c.x + hw, y: objectHeight(obj), z: c.z + hd },
  };
}

/** Işının y = `planeY` düzlemini kestiği nokta; paralelse ya da arkadaysa null. */
export function rayPlaneY(origin: Vec3, dir: Vec3, planeY = 0): Vec3 | null {
  if (Math.abs(dir.y) < 1e-9) return null;
  const t = (planeY - origin.y) / dir.y;
  if (!(t > 0) || !Number.isFinite(t)) return null;
  return { x: origin.x + dir.x * t, y: planeY, z: origin.z + dir.z * t };
}

/** Işın–kutu kesişimi (slab yöntemi). Kesişiyorsa ışın boyunca uzaklığı, yoksa null döner. */
export function rayAabb(origin: Vec3, dir: Vec3, box: Aabb): number | null {
  let tMin = -Infinity;
  let tMax = Infinity;
  for (const axis of ['x', 'y', 'z'] as const) {
    const o = origin[axis];
    const d = dir[axis];
    const lo = box.min[axis];
    const hi = box.max[axis];
    if (Math.abs(d) < 1e-12) {
      if (o < lo || o > hi) return null;
      continue;
    }
    let t1 = (lo - o) / d;
    let t2 = (hi - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return null;
  }
  if (tMax < 0) return null;
  return tMin >= 0 ? tMin : tMax;
}

/** Işının ilk çarptığı nesnenin kimliği (yoksa null). */
export function pickObject(origin: Vec3, dir: Vec3, objects: readonly PlacedObject[]): number | null {
  let best: number | null = null;
  let bestT = Infinity;
  for (const obj of objects) {
    const t = rayAabb(origin, dir, objectBounds(obj));
    if (t !== null && t < bestT) {
      bestT = t;
      best = obj.id;
    }
  }
  return best;
}
