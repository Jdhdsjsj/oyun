/**
 * Izgara ve yerleştirme kuralları.
 *
 * Koordinat sistemi: oda `grid.w × grid.d` kareden oluşur. Kare (x, z):
 *   x = 0 … w-1  (dünyada +X yönü, soldan sağa)
 *   z = 0 … d-1  (dünyada +Z yönü, arka duvardan öne)
 * Bir nesnenin konumu, ayak izinin en küçük (x, z) köşesidir.
 * Döndürme çeyrek tur sayısıdır; tek sayılarda genişlik ve derinlik yer değiştirir.
 *
 * Çakışma kuralı: iki ayak izi en az bir kareyi paylaşıyorsa çakışır.
 * Sınır kuralı: ayak izinin tamamı odanın içinde olmalıdır.
 */
import { CONFIG, objectDef, roomAt, roomsFor } from './config';
import type { PlacedObject, Rot } from './types';

export interface Footprint {
  x: number;
  z: number;
  w: number;
  d: number;
}

export interface GridSize {
  w: number;
  d: number;
}

export type PlacementCheck =
  | { ok: true; footprint: Footprint }
  | { ok: false; reason: 'unknown' | 'bounds' | 'overlap' | 'room' | 'wall' | 'locked'; blockerId?: number; allowed?: string };

export function footprintOf(type: string, x: number, z: number, rot: Rot): Footprint | null {
  const def = objectDef(type);
  if (!def) return null;
  const swap = rot % 2 === 1;
  return { x, z, w: swap ? def.d : def.w, d: swap ? def.w : def.d };
}

export function objectFootprint(obj: PlacedObject): Footprint {
  const fp = footprintOf(obj.type, obj.x, obj.z, obj.rot);
  // Bilinmeyen tür kayıt doğrulamasında elenir; burada tek kare varsayımı yalnızca güvenlik ağıdır.
  return fp ?? { x: obj.x, z: obj.z, w: 1, d: 1 };
}

export function inBounds(fp: Footprint, grid: GridSize = CONFIG.grid): boolean {
  return (
    Number.isInteger(fp.x) && Number.isInteger(fp.z) &&
    fp.x >= 0 && fp.z >= 0 && fp.x + fp.w <= grid.w && fp.z + fp.d <= grid.d
  );
}

export function overlaps(a: Footprint, b: Footprint): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;
}

export function cellsOf(fp: Footprint): { x: number; z: number }[] {
  const cells: { x: number; z: number }[] = [];
  for (let z = fp.z; z < fp.z + fp.d; z++) {
    for (let x = fp.x; x < fp.x + fp.w; x++) cells.push({ x, z });
  }
  return cells;
}

export function cellIndex(x: number, z: number, grid: GridSize = CONFIG.grid): number {
  return z * grid.w + x;
}

/** Yeni bir nesnenin verilen konuma konup konamayacağını söyler. */
export function canPlace(
  objects: readonly PlacedObject[],
  type: string,
  x: number,
  z: number,
  rot: Rot,
  grid: GridSize = CONFIG.grid,
  /** Taşınan nesnenin kendisi: çakışma denetiminde yok sayılır. */
  ignoreId: number | null = null,
  /** Henüz satın alınmamış odaların kimlikleri. */
  locked: readonly string[] = [],
): PlacementCheck {
  const fp = footprintOf(type, x, z, rot);
  if (!fp) return { ok: false, reason: 'unknown' };
  if (!inBounds(fp, grid)) return { ok: false, reason: 'bounds' };
  // Oda kuralı yalnızca oyunun kendi tesis planında geçerlidir.
  if (grid === CONFIG.grid) {
    const kind = objectDef(type)?.kind;
    const first = roomAt(fp.x, fp.z);
    const last = roomAt(fp.x + fp.w - 1, fp.z + fp.d - 1);
    if (!first || !last || first.id !== last.id) return { ok: false, reason: 'wall' };
    if (locked.includes(first.id)) return { ok: false, reason: 'locked', allowed: first.name };
    if (kind && !first.kinds.includes(kind)) return { ok: false, reason: 'room', allowed: listNames(roomsFor(kind).map((r) => r.name)) };
  }
  for (const other of objects) {
    if (other.id === ignoreId) continue;
    if (overlaps(fp, objectFootprint(other))) return { ok: false, reason: 'overlap', blockerId: other.id };
  }
  return { ok: true, footprint: fp };
}

/** Verilen karedeki nesne (yoksa undefined). */
export function objectAt(objects: readonly PlacedObject[], x: number, z: number): PlacedObject | undefined {
  const probe: Footprint = { x, z, w: 1, d: 1 };
  return objects.find((o) => overlaps(probe, objectFootprint(o)));
}

/** Adları okunur biçimde sıralar: "A", "A ya da B", "A, B ya da C". */
export function listNames(names: readonly string[]): string {
  if (names.length <= 2) return names.join(' ya da ');
  return `${names.slice(0, -1).join(', ')} ya da ${names[names.length - 1]}`;
}

/**
 * Bir karenin merkezinden ayak izine olan uzaklık (kare cinsinden).
 * Kare ayak izinin içindeyse 0 döner; böylece çok kareli nesneler her karesinden eşit etki eder.
 */
export function distanceToFootprint(cx: number, cz: number, fp: Footprint): number {
  const dx = cx < fp.x ? fp.x - cx : cx > fp.x + fp.w - 1 ? cx - (fp.x + fp.w - 1) : 0;
  const dz = cz < fp.z ? fp.z - cz : cz > fp.z + fp.d - 1 ? cz - (fp.z + fp.d - 1) : 0;
  return Math.hypot(dx, dz);
}

export function describePlacementFailure(check: PlacementCheck): string {
  if (check.ok) return '';
  if (check.reason === 'bounds') return 'Buraya sığmıyor: nesne oda sınırının dışına taşıyor.';
  if (check.reason === 'overlap') return 'Bu alan dolu: başka bir nesneyle çakışıyor.';
  if (check.reason === 'locked') return `${check.allowed ?? 'Bu oda'} henüz açılmadı. Tesis yönetimi penceresinden (T) satın alabilirsin.`;
  if (check.reason === 'wall') return 'Buraya sığmıyor: nesne iki odayı ayıran duvarın üstüne geliyor.';
  if (check.reason === 'room') return `Bu nesne bu odaya konamaz. Yeri: ${check.allowed ?? 'başka bir oda'}.`;
  return 'Bilinmeyen nesne türü.';
}
