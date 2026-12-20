/**
 * Küçük, tohumlanabilir rastgele sayı üreteci (mulberry32).
 * Durumu oyun durumunda saklandığı için kayıt/yükleme sonrası aynı sıra devam eder
 * ve testler tekrarlanabilir olur.
 */
export interface Rng {
  /** [0, 1) */
  next(): number;
  /** [min, max] aralığında tam sayı. */
  int(min: number, max: number): number;
  /** [min, max) aralığında ondalık. */
  range(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  /** Üretecin şimdiki durumu; duruma geri yazılır. */
  state(): number;
}

export function createRng(seed: number): Rng {
  let s = (Number.isFinite(seed) ? seed : 1) >>> 0;
  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => Math.floor(next() * (max - min + 1)) + min,
    range: (min, max) => min + next() * (max - min),
    pick: (items) => items[Math.floor(next() * items.length)] as (typeof items)[number],
    state: () => s,
  };
}
