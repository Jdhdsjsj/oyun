/**
 * Senaryolar: belirli bir başlangıç ve süreli bir hedefle oynanan oyunlar.
 * Buradaki tanımlar veridir; başlangıç tesisini kuran kod `scenario-setup.ts` içindedir (eylemleri kullandığı için ayrıdır).
 */
import type { Difficulty } from './config';
import { safe } from './num';
import { meets, type Capacity, type Requirement } from './progress';
import type { GameState, ScenarioResult, ScenarioState } from './types';

export interface ScenarioDef {
  id: string;
  title: string;
  /** Yeni oyun ekranında görünen öykü. */
  story: string;
  /** Hedefin tutması gereken son gün (bu günün sonuna kadar). */
  days: number;
  goals: Requirement;
  startMoney: number;
  /** Felaket sıklığını belirleyen zorluk; verilmezse normal. */
  difficulty?: Difficulty;
  /** Şebeke kesintileri arasındaki sürenin çarpanı (1'den küçük = daha sık). */
  outageGap?: number;
  /** Oyuncuya kısa bir ipucu. */
  tip: string;
}

export const SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'devralinan', title: 'Devralınan tesis', days: 25, startMoney: 9000,
    goals: { cpu: 150, reputation: 80 },
    story: 'Eski sahibi tesisi bakımsız bıraktı: sunucular yıpranmış, iki müşteri ayrılmak üzere, itibar yerlerde. Tesisi toparla ve müşterilerin güvenini geri kazan.',
    tip: 'Önce eskiyen parçaları değiştir ve mevcut müşterileri memnun et; büyümeyi sonra düşün.',
  },
  {
    id: 'yapay_zeka', title: 'Yapay zekâ çağı', days: 35, startMoney: 40000,
    goals: { gpu: 60, reputation: 75 },
    story: 'Bölgedeki girişimler model eğitecek yer arıyor. Elinde iyi bir bütçe var: GPU sunucularıyla dolu, serin tutulan bir salon kur.',
    tip: 'GPU sunucuları çok ısınır ve çok elektrik çeker: güç ünitesini ve soğutmayı sunuculardan önce kur.',
  },
  {
    id: 'firtina', title: 'Fırtına mevsimi', days: 30, startMoney: 20000, outageGap: 0.25,
    goals: { cpu: 200, reputation: 80 },
    story: 'Bölgede fırtına mevsimi: şebeke birkaç günde bir kesiliyor. Müşterilerin kesintileri hissetmeden hizmet alması gerek.',
    tip: 'UPS köprü kurar, jeneratör uzun kesintiyi taşır. İkisi olmadan her kesinti memnuniyeti düşürür.',
  },
  {
    id: 'dar_butce', title: 'Dar bütçe', days: 40, startMoney: 8000, difficulty: 'zor',
    goals: { cpu: 250, reputation: 75 },
    story: 'Kasada çok az para var ve felaketler sık geliyor. Her lirayı hesaplayarak büyümek zorundasın.',
    tip: 'Ekonomik sunucuyla başla, ilk gelirle büyü; gereksiz maaş ve tarife yükü alma.',
  },
  {
    id: 'hizli', title: 'Hızlı büyüme', days: 45, startMoney: 14000,
    goals: { cpu: 500, reputation: 85 },
    story: 'Yatırımcılar sabırsız: oyunun ana hedefine kırk beş günde ulaşmanı istiyorlar.',
    tip: 'Kapasiten boş kalmasın: her gün teklifleri değerlendir, kazancı hemen yeni sunucuya çevir.',
  },
  {
    id: 'zirve', title: 'Zirve yarışı', days: 100, startMoney: 30000,
    goals: { rank: 1 },
    story: 'Bölgenin lideri Anka Hiper Ölçek her gün büyüyor. Yüz gün içinde onu geçip sıralamada birinci ol.',
    tip: 'Sıralama puanı kapasite × memnuniyettir: yalnız büyümek yetmez, hizmeti de aksatmamalısın.',
  },
];

export function findScenario(id: string | null | undefined): ScenarioDef | undefined {
  return typeof id === 'string' ? SCENARIOS.find((s) => s.id === id) : undefined;
}

/** Senaryonun oyun kurallarına etkisi; olağan oyunda hepsi 1'dir. */
export function scenarioMods(state: Pick<GameState, 'scenario'>): { outageGap: number } {
  const def = findScenario(state.scenario?.id);
  return { outageGap: def?.outageGap !== undefined && def.outageGap > 0 ? def.outageGap : 1 };
}

/** Senaryonun bitmesine kalan gün (bugün dahil); senaryo yoksa ya da bittiyse 0. */
export function scenarioDaysLeft(state: Pick<GameState, 'scenario' | 'minute'>): number {
  const def = findScenario(state.scenario?.id);
  if (!def || state.scenario?.result !== 'suruyor') return 0;
  const day = Math.floor(Math.max(0, safe(state.minute)) / 1440) + 1;
  return Math.max(0, def.days - day + 1);
}

/**
 * Süren senaryonun sonucunu belirler: hedef süre dolmadan tutarsa kazanılır, süre dolarsa ya da tesis iflas ederse kaybedilir.
 * Sonuç bir kez döner ve durumda saklanır; sonrasında null döner. Kaybedilen senaryoda tesis işletilmeye devam edebilir.
 */
export function stepScenario(state: GameState, capacity: Capacity): Exclude<ScenarioResult, 'suruyor'> | null {
  const sc = state.scenario;
  const def = findScenario(sc?.id);
  if (!sc || !def || sc.result !== 'suruyor') return null;
  const day = Math.floor(Math.max(0, safe(state.minute)) / 1440) + 1;
  let result: Exclude<ScenarioResult, 'suruyor'> | null = null;
  if (state.flags.bankrupt) result = 'kaybedildi';
  else if (meets(def.goals, state, capacity)) result = 'kazanildi';
  else if (day > def.days) result = 'kaybedildi';
  if (!result) return null;
  sc.result = result;
  sc.resultDay = day;
  state.chronicle.push({
    minute: state.minute, kind: 'donum',
    title: result === 'kazanildi' ? `Senaryo tamamlandı: ${def.title}` : `Senaryo başarısız: ${def.title}`,
    text: result === 'kazanildi'
      ? `Hedef ${day}. günde tutturuldu (süre ${def.days} gündü).`
      : state.flags.bankrupt ? 'Tesis iflas etti.' : `${def.days} günlük süre doldu; hedef tutturulamadı.`,
  });
  const extra = state.chronicle.length - 60;
  if (extra > 0) state.chronicle.splice(0, extra);
  return result;
}

/** Kayıttan okuma: tanınmayan senaryo ya da bozuk alanlar olağan oyuna (null) döner. */
export function readScenario(raw: unknown): ScenarioState | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const def = findScenario(typeof r.id === 'string' ? r.id : null);
  if (!def) return null;
  const result: ScenarioResult = r.result === 'kazanildi' || r.result === 'kaybedildi' ? r.result : 'suruyor';
  return { id: def.id, result, resultDay: result === 'suruyor' ? 0 : Math.max(1, Math.round(safe(r.resultDay, 1))) };
}
