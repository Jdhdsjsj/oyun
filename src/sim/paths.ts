/**
 * Kat içinde yürüme yolları: çalışan figürleri duvarlardan yalnızca kapılardan geçer ve nesnelerin çevresinden dolaşır.
 * Saf işlevlerdir; sahne bunları yalnızca figürleri yürütmek için kullanır, oyun kurallarını etkilemez.
 */
import { CONFIG, floorOf, WALLS } from './config';
import { objectFootprint } from './grid';
import type { PlacedObject } from './types';

export interface Cell { x: number; z: number }

const W = CONFIG.grid.w;
const D = CONFIG.grid.d;

function inGrid(c: Cell): boolean {
  return Number.isInteger(c.x) && Number.isInteger(c.z) && c.x >= 0 && c.x < W && c.z >= 0 && c.z < D;
}

const cellKey = (x: number, z: number): number => z * W + x;

/**
 * Yan yana iki kare arasında geçişi engelleyen bir şey var mı: bölme duvarı (kapı aralıkları hariç), binanın dışı ya da
 * başka bir kat. Yalnızca dik komşular için anlamlıdır.
 */
export function wallBetween(a: Cell, b: Cell): boolean {
  if (!inGrid(a) || !inGrid(b)) return true;
  // Katlar ızgarada yan yana tutulur ama birbirine komşu değildir.
  if (floorOf(a.x) !== floorOf(b.x)) return true;
  if (a.z === b.z && Math.abs(a.x - b.x) === 1) {
    const line = Math.max(a.x, b.x);
    const mid = a.z + 0.5;
    for (const wall of WALLS) {
      if (wall.axis !== 'x' || wall.at !== line || mid < wall.from || mid > wall.to) continue;
      if (!wall.doors.some(([from, to]) => mid >= from && mid <= to)) return true;
    }
    return false;
  }
  if (a.x === b.x && Math.abs(a.z - b.z) === 1) {
    const line = Math.max(a.z, b.z);
    const mid = a.x + 0.5;
    for (const wall of WALLS) {
      if (wall.axis !== 'z' || wall.at !== line || mid < wall.from || mid > wall.to) continue;
      if (!wall.doors.some(([from, to]) => mid >= from && mid <= to)) return true;
    }
    return false;
  }
  return false;
}

/** Nesnelerin kapladığı kareler (anahtar = z × ızgara genişliği + x). `except`: sayılmayacak nesnelerin kimlikleri. */
export function blockedCells(objects: readonly PlacedObject[], except: readonly number[] = []): Set<number> {
  const out = new Set<number>();
  for (const obj of objects) {
    if (except.includes(obj.id)) continue;
    const fp = objectFootprint(obj);
    for (let z = fp.z; z < fp.z + fp.d; z++) for (let x = fp.x; x < fp.x + fp.w; x++) out.add(cellKey(x, z));
  }
  return out;
}

const STEPS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

/** `from` karesinden komşu `to` karesine adım atılabilir mi (duvar ve köşe kesme denetimi; doluluk ayrıca bakılır). */
function canStep(from: Cell, to: Cell, free: (c: Cell) => boolean): boolean {
  if (!inGrid(to)) return false;
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  if (dx !== 0 && dz !== 0) {
    // Çapraz adım: iki dik komşu da boş olmalı ve hiçbir dik adım duvara çarpmamalı.
    const c1 = { x: to.x, z: from.z };
    const c2 = { x: from.x, z: to.z };
    if (!free(c1) || !free(c2)) return false;
    return !wallBetween(from, c1) && !wallBetween(c1, to) && !wallBetween(from, c2) && !wallBetween(c2, to);
  }
  return !wallBetween(from, to);
}

/**
 * `from` karesinden `to` karesine en kısa yürüme yolu (iki uç dahil). Dolu karelere girilmez; yolun iki ucu dolu olabilir
 * (masasında oturan çalışan, önünde durulan raf). Yol yoksa ya da uçlar farklı kattaysa null döner.
 */
export function findPath(from: Cell, to: Cell, blocked: ReadonlySet<number>): Cell[] | null {
  if (!inGrid(from) || !inGrid(to) || floorOf(from.x) !== floorOf(to.x)) return null;
  const start = cellKey(from.x, from.z);
  const goal = cellKey(to.x, to.z);
  if (start === goal) return [{ x: from.x, z: from.z }];
  const free = (c: Cell): boolean => {
    const k = cellKey(c.x, c.z);
    return k === start || k === goal || !blocked.has(k);
  };
  const dist = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const done = new Set<number>();
  // Izgara küçük (kat başına birkaç yüz kare): sıralı liste yeterli.
  const open: number[] = [start];
  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if ((dist.get(open[i] as number) ?? Infinity) < (dist.get(open[best] as number) ?? Infinity)) best = i;
    const current = open.splice(best, 1)[0] as number;
    if (done.has(current)) continue;
    done.add(current);
    if (current === goal) break;
    const cell = { x: current % W, z: Math.floor(current / W) };
    const base = dist.get(current) ?? 0;
    for (const [dx, dz, cost] of STEPS) {
      const next = { x: cell.x + dx, z: cell.z + dz };
      if (!inGrid(next)) continue;
      const k = cellKey(next.x, next.z);
      if (done.has(k) || !free(next) || !canStep(cell, next, free)) continue;
      const total = base + cost;
      if (total < (dist.get(k) ?? Infinity)) {
        dist.set(k, total);
        prev.set(k, current);
        open.push(k);
      }
    }
  }
  if (!done.has(goal)) return null;
  const path: Cell[] = [];
  for (let k: number | undefined = goal; k !== undefined; k = prev.get(k)) path.push({ x: k % W, z: Math.floor(k / W) });
  return path.reverse();
}

/** Verilen kareye en yakın boş kare (kendisi boşsa kendisi). Duvarların öte yanına geçmez; boş kare yoksa null. */
export function nearestFree(cell: Cell, blocked: ReadonlySet<number>): Cell | null {
  if (!inGrid(cell)) return null;
  const anywhere = (): boolean => true;
  const seen = new Set<number>([cellKey(cell.x, cell.z)]);
  let frontier: Cell[] = [{ x: cell.x, z: cell.z }];
  while (frontier.length > 0) {
    const next: Cell[] = [];
    for (const c of frontier) {
      if (!blocked.has(cellKey(c.x, c.z))) return c;
      for (const [dx, dz] of STEPS) {
        const n = { x: c.x + dx, z: c.z + dz };
        if (!inGrid(n)) continue;
        const k = cellKey(n.x, n.z);
        if (seen.has(k) || !canStep(c, n, anywhere)) continue;
        seen.add(k);
        next.push(n);
      }
    }
    frontier = next;
  }
  return null;
}

/** Aynı doğrultuda ilerleyen ara kareleri atar; yalnızca uçlar ve dönüş noktaları kalır. */
export function simplifyPath(path: readonly Cell[]): Cell[] {
  if (path.length <= 2) return path.map((c) => ({ ...c }));
  const out: Cell[] = [{ ...(path[0] as Cell) }];
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1] as Cell;
    const b = path[i] as Cell;
    const c = path[i + 1] as Cell;
    if (b.x - a.x !== c.x - b.x || b.z - a.z !== c.z - b.z) out.push({ ...b });
  }
  out.push({ ...(path.at(-1) as Cell) });
  return out;
}
