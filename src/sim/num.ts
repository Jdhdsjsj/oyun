/** Sayı güvenliği yardımcıları: NaN ve sonsuz değerlerin duruma sızmasını engeller. */

export function safe(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function clamp(value: number, min: number, max: number): number {
  const v = safe(value, min);
  return v < min ? min : v > max ? max : v;
}

/** Bölen sıfır ya da geçersizse `fallback` döner. */
export function ratio(a: number, b: number, fallback = 0): number {
  const x = safe(a);
  const y = safe(b);
  if (y === 0) return fallback;
  const r = x / y;
  return Number.isFinite(r) ? r : fallback;
}

/** Parayı kuruşa yuvarlar; kayan nokta artıkları birikmesin. */
export function roundMoney(value: number): number {
  return Math.round(safe(value) * 100) / 100;
}

/** Kayan nokta artıkları yüzünden "₺900 var ama ₺900'lük ürün alınamıyor" durumunu önler. */
export function canAfford(money: number, price: number): boolean {
  return safe(money) + 1e-6 >= safe(price);
}
