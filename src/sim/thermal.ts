/**
 * Sıcaklık modeli — gerçek mühendislik değil, tutarlı ve okunabilir bir oyun kuralı:
 *
 *   kare sıcaklığı = oda sıcaklığı + yakındaki rafların ısısı − yakındaki soğutucuların etkisi
 *
 * 1) Oda sıcaklığı: toplam ısı, toplam soğutma gücünü ve odanın kendi kaybını aşarsa
 *    aşan her kW tüm odayı ısıtır. Yani soğutucuyu nereye koyarsan koy, toplam güç yetmeli.
 * 2) Yerel etki: bir rafın ısısı kendi karesinde en güçlüdür ve `heatReach` karede sıfıra iner.
 *    Soğutucu da menzili içinde mesafeyle azalarak soğutur. Yani konum da önemli.
 * 3) Sıcaklık hedefe anında sıçramaz; `tauMinutes` zaman sabitiyle yaklaşır.
 */
import { CONFIG } from './config';
import { distanceToFootprint, type Footprint, type GridSize } from './grid';
import { clamp, safe } from './num';

export interface HeatSource {
  fp: Footprint;
  kw: number;
}

export interface CoolSource {
  fp: Footprint;
  kw: number;
  radius: number;
}

export type TempBand = 'cool' | 'ideal' | 'warm' | 'hot' | 'critical';

const T = CONFIG.thermal;

export function roomTemperature(totalHeatKw: number, totalCoolingKw: number): number {
  const excess = Math.max(0, safe(totalHeatKw) - safe(totalCoolingKw) - T.passiveKw);
  return clamp(T.ambient + excess * T.roomRisePerKw, T.minTemp, T.maxTemp);
}

/** Her kare için ulaşılmak istenen denge sıcaklığı. */
export function targetTemperatures(
  heat: readonly HeatSource[],
  cool: readonly CoolSource[],
  grid: GridSize = CONFIG.grid,
  /** Kare → oda numarası. Verilirse ısı ve soğutma duvarları aşmaz; her odanın kendi denge sıcaklığı olur. */
  zones: readonly number[] | null = null,
): number[] {
  const zoneOf = (x: number, z: number): number => (zones ? zones[z * grid.w + x] ?? -1 : 0);
  const zoneOfFp = (fp: Footprint): number => zoneOf(clamp(Math.round(fp.x), 0, grid.w - 1), clamp(Math.round(fp.z), 0, grid.d - 1));
  const heatZones = heat.map((h) => zoneOfFp(h.fp));
  const coolZones = cool.map((c) => zoneOfFp(c.fp));
  const base = new Map<number, number>();
  const roomOf = (zone: number): number => {
    let t = base.get(zone);
    if (t === undefined) {
      const h = heat.reduce((s, x, i) => s + (heatZones[i] === zone ? Math.max(0, safe(x.kw)) : 0), 0);
      const c = cool.reduce((s, x, i) => s + (coolZones[i] === zone ? Math.max(0, safe(x.kw)) : 0), 0);
      t = roomTemperature(h, c);
      base.set(zone, t);
    }
    return t;
  };
  const out = new Array<number>(grid.w * grid.d);
  for (let z = 0; z < grid.d; z++) {
    for (let x = 0; x < grid.w; x++) {
      const zone = zoneOf(x, z);
      let local = 0;
      for (let i = 0; i < heat.length; i++) {
        if (heatZones[i] !== zone) continue;
        const h = heat[i] as HeatSource;
        const d = distanceToFootprint(x, z, h.fp);
        if (d < T.heatReach) local += Math.max(0, safe(h.kw)) * (1 - d / T.heatReach);
      }
      let cooling = 0;
      for (let i = 0; i < cool.length; i++) {
        if (coolZones[i] !== zone) continue;
        const c = cool[i] as CoolSource;
        const reach = c.radius + 1;
        const d = distanceToFootprint(x, z, c.fp);
        if (d < reach) cooling += Math.max(0, safe(c.kw)) * (1 - d / reach);
      }
      const delta = Math.max(-T.maxLocalCooling, local * T.localRisePerKw - cooling * T.localCoolPerKw);
      out[z * grid.w + x] = clamp(roomOf(zone) + delta, T.minTemp, T.maxTemp);
    }
  }
  return out;
}

/** Mevcut sıcaklıkları hedefe doğru `dtMinutes` kadar ilerletir. */
export function relaxTemperatures(current: readonly number[], target: readonly number[], dtMinutes: number): number[] {
  const k = 1 - Math.exp(-Math.max(0, safe(dtMinutes)) / T.tauMinutes);
  return target.map((goal, i) => {
    const now = safe(current[i], T.ambient);
    return clamp(now + (safe(goal, T.ambient) - now) * k, T.minTemp, T.maxTemp);
  });
}

/** Sıcaklığın sunucu performansına etkisi (1 = tam hız). */
export function tempPerformance(temp: number): number {
  const t = safe(temp, T.ambient);
  if (t <= T.throttleStart) return 1;
  if (t >= T.throttleEnd) return T.criticalPerf;
  const f = (t - T.throttleStart) / (T.throttleEnd - T.throttleStart);
  return 1 - f * (1 - T.throttleMin);
}

/** Sıcaklığın saatlik sağlık kaybı (puan). */
export function healthLossPerHour(temp: number): number {
  const t = safe(temp, T.ambient);
  if (t <= T.damageStart) return 0;
  return Math.min(T.maxDamagePerHour, (t - T.damageStart) * T.damagePerDegHour);
}

export function tempBand(temp: number): TempBand {
  const t = safe(temp, T.ambient);
  if (t < 19) return 'cool';
  if (t < T.warmAt) return 'ideal';
  if (t < T.throttleStart) return 'warm';
  if (t < T.throttleEnd) return 'hot';
  return 'critical';
}

export const TEMP_BAND_LABEL: Record<TempBand, string> = {
  cool: 'Serin',
  ideal: 'İdeal',
  warm: 'Ilık',
  hot: 'Sıcak — performans düşüyor',
  critical: 'Kritik — donanım zarar görüyor',
};

/** Ayak izindeki karelerin ortalama sıcaklığı. */
export function footprintTemperature(temps: readonly number[], fp: Footprint, grid: GridSize = CONFIG.grid): number {
  let sum = 0;
  let n = 0;
  for (let z = fp.z; z < fp.z + fp.d; z++) {
    for (let x = fp.x; x < fp.x + fp.w; x++) {
      if (x < 0 || z < 0 || x >= grid.w || z >= grid.d) continue;
      sum += safe(temps[z * grid.w + x], T.ambient);
      n++;
    }
  }
  return n > 0 ? sum / n : T.ambient;
}

/** Isı haritası renk skalası için durak noktaları (°C → RGB). */
export const HEAT_STOPS: readonly { t: number; rgb: readonly [number, number, number]; label: string }[] = [
  { t: 16, rgb: [38, 110, 255], label: '16°' },
  { t: 21, rgb: [35, 200, 220], label: '21°' },
  { t: 27, rgb: [70, 215, 120], label: '27°' },
  { t: 32, rgb: [245, 215, 70], label: '32°' },
  { t: 38, rgb: [250, 135, 45], label: '38°' },
  { t: 46, rgb: [240, 50, 55], label: '46°+' },
];

export function heatColor(temp: number): [number, number, number] {
  const t = safe(temp, T.ambient);
  const first = HEAT_STOPS[0]!;
  const last = HEAT_STOPS[HEAT_STOPS.length - 1]!;
  if (t <= first.t) return [first.rgb[0], first.rgb[1], first.rgb[2]];
  if (t >= last.t) return [last.rgb[0], last.rgb[1], last.rgb[2]];
  for (let i = 1; i < HEAT_STOPS.length; i++) {
    const a = HEAT_STOPS[i - 1]!;
    const b = HEAT_STOPS[i]!;
    if (t <= b.t) {
      const f = (t - a.t) / (b.t - a.t);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * f),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * f),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * f),
      ];
    }
  }
  return [last.rgb[0], last.rgb[1], last.rgb[2]];
}
