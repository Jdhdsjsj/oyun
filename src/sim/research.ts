/**
 * Araştırma ağacı: üç dal (soğutma, enerji, donanım), her dalda üç kademe.
 * Araştırmanın bedeli peşin ödenir, süresi dolunca kalıcı bir iyileştirme getirir. Aynı anda tek konu çalışılır.
 * Etkiler `researchMods` ile çarpan olarak okunur; simülasyon bu çarpanları kendi hesaplarına uygular.
 */
import { safe } from './num';
import type { GameState } from './types';

export type ResearchBranch = 'sogutma' | 'enerji' | 'donanim';

export interface ResearchDef {
  id: string;
  branch: ResearchBranch;
  tier: 1 | 2 | 3;
  name: string;
  desc: string;
  cost: number;
  days: number;
  /** Önce tamamlanması gereken konu (ilk kademede yok). */
  requires: string | null;
}

export const RESEARCH_BRANCHES: Record<ResearchBranch, { name: string; hint: string }> = {
  sogutma: { name: 'Soğutma', hint: 'Daha serin salon, daha düşük soğutma faturası.' },
  enerji: { name: 'Enerji', hint: 'Güçlü dağıtım, güneş enerjisi, uzun yedek güç.' },
  donanim: { name: 'Donanım', hint: 'Az tüketen, uzun yaşayan, az bakım isteyen sunucular.' },
};

/** Güneş panellerinin öğle vakti verdiği güç (kW). */
export const SOLAR_PEAK_KW = 8;

const TIER_COST = { 1: 2500, 2: 6000, 3: 12000 } as const;
const TIER_DAYS = { 1: 1, 2: 2, 3: 3 } as const;

function node(id: string, branch: ResearchBranch, tier: 1 | 2 | 3, requires: string | null, name: string, desc: string): ResearchDef {
  return { id, branch, tier, name, desc, cost: TIER_COST[tier], days: TIER_DAYS[tier], requires };
}

export const RESEARCH: readonly ResearchDef[] = [
  node('hava', 'sogutma', 1, null, 'Hava akışı düzeni', 'Sıcak ve soğuk koridorlar ayrılır: soğutucular %15 daha güçlü soğutur.'),
  node('sivi', 'sogutma', 2, 'hava', 'Sıvı soğutma', 'Sunucular ısıyı sıvı devresine verir: salona yayılan sunucu ısısı %20 azalır.'),
  node('serbest', 'sogutma', 3, 'sivi', 'Serbest soğutma', 'Dış hava kullanılır: soğutucuların elektrik tüketimi %35 düşer.'),
  node('dagitim', 'enerji', 1, null, 'Verimli güç dağıtımı', 'Güç üniteleri %10 daha fazla yük taşır; altyapı cihazları yarı yarıya az ısınır.'),
  node('gunes', 'enerji', 2, 'dagitim', 'Güneş panelleri', `Çatıya paneller kurulur: gündüz ${SOLAR_PEAK_KW} kW'a kadar güç şebeke yerine güneşten gelir; kesintide de çalışır.`),
  node('batarya', 'enerji', 3, 'gunes', 'Gelişmiş bataryalar', 'UPS bataryaları iki kat uzun dayanır.'),
  node('verimli', 'donanim', 1, null, 'Verimli donanım', 'Güç yönetimi ayarlanır: sunucular %10 daha az elektrik çeker.'),
  node('dayanikli', 'donanim', 2, 'verimli', 'Dayanıklı parçalar', 'Disk, fan ve güç kaynakları %30 daha yavaş yıpranır.'),
  node('otomasyon', 'donanim', 3, 'dayanikli', 'Bakım otomasyonu', 'İzleme ve otomatik bakım: günlük bakım gideri %20 düşer.'),
];

export function researchDef(id: string | null | undefined): ResearchDef | undefined {
  return id ? RESEARCH.find((r) => r.id === id) : undefined;
}

export interface ResearchMods {
  /** Soğutucuların soğutma gücü çarpanı. */
  cooling: number;
  /** Sunucuların salona yaydığı ısı çarpanı. */
  serverHeat: number;
  /** Soğutucuların elektrik tüketimi çarpanı. */
  coolerDraw: number;
  /** Güç ünitelerinin kapasite çarpanı. */
  pduCapacity: number;
  /** Altyapı cihazlarının (güç ünitesi, UPS, jeneratör) ısı çarpanı. */
  infraHeat: number;
  /** Güneş panellerinin şu an verebildiği güç (kW). */
  solarKw: number;
  /** Güneş panellerinin öğle vakti gücü (kW); panel yoksa 0. */
  solarPeakKw: number;
  /** UPS dayanma süresi çarpanı. */
  upsRuntime: number;
  /** Sunucuların elektrik tüketimi çarpanı. */
  serverDraw: number;
  /** Parça yıpranma hızı çarpanı. */
  wear: number;
  /** Günlük bakım gideri çarpanı. */
  maintenance: number;
}

/** Güneşin gün içindeki gücü (0–1): 06:00'da doğar, 12:00'de tepe, 18:00'de batar. */
export function sunFactor(minute: number): number {
  const hour = (Math.max(0, safe(minute)) % 1440) / 60;
  if (hour <= 6 || hour >= 18) return 0;
  return Math.sin((Math.PI * (hour - 6)) / 12);
}

export function hasResearch(state: Pick<GameState, 'research'>, id: string): boolean {
  return Array.isArray(state.research?.done) && state.research.done.includes(id);
}

export function researchMods(state: Pick<GameState, 'research' | 'minute'>): ResearchMods {
  const has = (id: string): boolean => hasResearch(state, id);
  const solarPeakKw = has('gunes') ? SOLAR_PEAK_KW : 0;
  return {
    cooling: has('hava') ? 1.15 : 1,
    serverHeat: has('sivi') ? 0.8 : 1,
    coolerDraw: has('serbest') ? 0.65 : 1,
    pduCapacity: has('dagitim') ? 1.1 : 1,
    infraHeat: has('dagitim') ? 0.5 : 1,
    solarKw: solarPeakKw * sunFactor(state.minute),
    solarPeakKw,
    upsRuntime: has('batarya') ? 2 : 1,
    serverDraw: has('verimli') ? 0.9 : 1,
    wear: has('dayanikli') ? 0.7 : 1,
    maintenance: has('otomasyon') ? 0.8 : 1,
  };
}

/** Bir günde güneşten karşılanabilecek enerji (kWh): tüketim sabit `consumedKw` iken. */
export function solarDailyKwh(peakKw: number, consumedKw: number): number {
  if (peakKw <= 0 || consumedKw <= 0) return 0;
  let kwh = 0;
  const steps = 48;
  for (let i = 0; i < steps; i++) kwh += Math.min(consumedKw, peakKw * sunFactor(((i + 0.5) * 1440) / steps)) * (24 / steps);
  return kwh;
}

/** Araştırma başlatılamıyorsa nedenini, başlatılabiliyorsa null döner (para denetimi hariç). */
export function researchBlocker(state: Pick<GameState, 'research'>, id: string): string | null {
  const def = researchDef(id);
  if (!def) return 'Bilinmeyen araştırma konusu.';
  if (hasResearch(state, id)) return `"${def.name}" zaten tamamlandı.`;
  if (state.research?.active) {
    const active = researchDef(state.research.active.id);
    return state.research.active.id === id ? `"${def.name}" zaten araştırılıyor.` : `Önce süren araştırma bitmeli: "${active?.name ?? ''}".`;
  }
  if (def.requires && !hasResearch(state, def.requires)) return `Önce "${researchDef(def.requires)?.name ?? def.requires}" araştırılmalı.`;
  return null;
}

/** Süren araştırmanın ilerlemesi (0–1); araştırma yoksa 0. */
export function researchProgress(state: Pick<GameState, 'research' | 'minute'>): number {
  const a = state.research?.active;
  if (!a || a.endMinute <= a.startMinute) return 0;
  return Math.min(1, Math.max(0, (state.minute - a.startMinute) / (a.endMinute - a.startMinute)));
}

/** Süresi dolan araştırmayı tamamlar (durumu yerinde değiştirir); tamamlanan konuyu döner. */
export function stepResearch(state: GameState, endMinute: number): ResearchDef | null {
  const a = state.research?.active;
  if (!a || endMinute < a.endMinute) return null;
  const def = researchDef(a.id);
  state.research.active = null;
  if (!def) return null;
  if (!state.research.done.includes(def.id)) state.research.done.push(def.id);
  return def;
}
