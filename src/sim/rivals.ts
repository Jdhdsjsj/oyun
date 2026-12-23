/**
 * Rakip şirketler ve bölge sıralaması.
 * Rakipler kurgusaldır; her gün biraz büyür, ara sıra yatırım yapar, arıza yaşar ya da fiyat kırar.
 * Kendi rastgele akışlarını kullanırlar: oyunun ana akışından (teklifler, kesintiler) sayı tüketmezler.
 * Buradaki işlevler durumu yerinde değiştirir ve olanları bildirim olarak döndürür; günlüğe yazmak motorun işidir.
 */
import { clamp, safe } from './num';
import { createRng } from './rng';
import type { GameState, RivalCompany, RivalState, Severity } from './types';

export interface RivalDef {
  id: string;
  name: string;
  motto: string;
  /** Başlangıç kapasitesi (çekirdek) ve müşteri memnuniyeti. */
  cpu: number;
  reputation: number;
  /** Günlük büyüme oranı ve yaklaştığı kapasite sınırı. */
  growth: number;
  cap: number;
  /** Sıralama tablosundaki renk (0xRRGGBB). */
  color: number;
}

/** Bölgedeki rakipler, küçükten büyüğe. Adlar kurgusaldır; gerçek şirketleri temsil etmez. */
export const RIVALS: readonly RivalDef[] = [
  { id: 'bozdag', name: 'Bozdağ Bulut', motto: 'Mahallenin küçük sağlayıcısı; ucuz ama yavaş büyüyor.', cpu: 60, reputation: 58, growth: 0.035, cap: 900, color: 0x9aa7b8 },
  { id: 'kuzey', name: 'Kuzey Işığı Veri', motto: 'Genç ve hırslı; her ay yeni raf ekliyor.', cpu: 140, reputation: 66, growth: 0.03, cap: 1600, color: 0x5aaaff },
  { id: 'mavihat', name: 'Mavi Hat Sunucu', motto: 'Şehrin köklü barındırma şirketi.', cpu: 320, reputation: 72, growth: 0.025, cap: 2600, color: 0x5be38c },
  { id: 'demirkapi', name: 'Demirkapı Veri Merkezi', motto: 'Kurumsal müşterilerin tercihi; sağlam ama pahalı.', cpu: 700, reputation: 80, growth: 0.02, cap: 4200, color: 0xffb547 },
  { id: 'anka', name: 'Anka Hiper Ölçek', motto: 'Bölgenin lideri; onu geçen bölgenin yeni lideri olur.', cpu: 1500, reputation: 88, growth: 0.015, cap: 7000, color: 0xff6b6b },
];

export const RIVAL_RULES = {
  /** İlk rakip olayından önceki sakin süre (gün) ve bu sürenin tohuma göre uzaması. */
  firstEventDay: 6,
  firstEventSpread: 3,
  /**
   * Piyasayı etkileyen olaylar (arıza, kampanya) bu günden önce yaşanmaz: ilk ay yalnızca yatırım haberi gelir,
   * böylece oyunun başındaki ekonomi rakiplerden etkilenmez.
   */
  marketFromDay: 30,
  /** Olaylar arası süre (gün). */
  minGapDays: 4,
  maxGapDays: 8,
  /** Günlük büyümenin rastgele oynama aralığı. */
  jitter: [0.6, 1.4],
  /** Yatırımla kapasite sınırı bu oranda aşılabilir. */
  capOvershoot: 1.15,
  investMin: 1.12,
  investMax: 1.25,
  /** Rakip arızası: itibar kaybı, tekliflerin değerlenmesi ve süresi (gün). */
  outageRepMin: 8,
  outageRepMax: 14,
  outageFactor: 1.1,
  outageDays: 2,
  /** Fiyat kırma kampanyası: tekliflerin ucuzlaması ve süresi (gün). */
  campaignFactor: 0.93,
  campaignDays: 3,
  /** Bölge liderine gelen tekliflerin primi. */
  leaderBonus: 1.06,
  /** Arızadan sonra itibarın günlük toparlanması (puan). */
  recoverPerDay: 1,
} as const;

export type RivalEventKind = 'yatirim' | 'ariza' | 'kampanya';

export interface RivalNotice {
  severity: Severity;
  text: string;
  /** Bildirim bir rakip olayıysa türü. */
  event?: RivalEventKind;
}

export function findRival(id: string): RivalDef | undefined {
  return RIVALS.find((r) => r.id === id);
}

/** Sıralama puanı: kapasite × müşteri memnuniyeti. */
export function rivalScore(cpu: number, reputation: number): number {
  return Math.round((Math.max(0, safe(cpu)) * clamp(reputation, 0, 100)) / 100);
}

/** Yeni oyun için rakipler. Tohum, oyunun tohumundan türetilir ama ana akıştan bağımsızdır. */
export function newRivalState(gameSeed: number): RivalState {
  const rng = createRng(((gameSeed >>> 0) ^ 0x51ed270b) >>> 0);
  const nextEventDay = RIVAL_RULES.firstEventDay + rng.int(0, RIVAL_RULES.firstEventSpread);
  return {
    seed: rng.state(),
    companies: RIVALS.map((r) => ({ id: r.id, cpu: r.cpu, reputation: r.reputation })),
    nextEventDay,
    market: null,
    lastRank: RIVALS.length + 1,
  };
}

/** Bir günlük büyüme: sınıra yaklaştıkça yavaşlar. Durumu yerinde değiştirir. */
function growDay(rivals: RivalState, rng: ReturnType<typeof createRng>): void {
  for (const company of rivals.companies) {
    const def = findRival(company.id);
    if (!def) continue;
    const [lo, hi] = RIVAL_RULES.jitter;
    const room = Math.max(0, 1 - company.cpu / def.cap);
    const gain = def.growth * company.cpu * room * rng.range(lo, hi);
    company.cpu = Math.round(Math.min(def.cap * RIVAL_RULES.capOvershoot, company.cpu + Math.max(room > 0 ? 1 : 0, gain)));
    // İtibar başlangıç değerine doğru yavaşça döner.
    if (company.reputation < def.reputation) company.reputation = Math.min(def.reputation, company.reputation + RIVAL_RULES.recoverPerDay);
    else if (company.reputation > def.reputation) company.reputation = Math.max(def.reputation, company.reputation - RIVAL_RULES.recoverPerDay);
  }
}

/** Rakipleri olaysız `days` gün ilerletir (eski kayıtları bugüne getirmek için). Girdiyi değiştirmez. */
export function advanceRivals(rivals: RivalState, days: number): RivalState {
  const out = structuredClone(rivals);
  const count = Math.max(0, Math.floor(safe(days)));
  if (count === 0) return out;
  const rng = createRng(out.seed);
  for (let i = 0; i < count; i++) growDay(out, rng);
  out.seed = rng.state();
  return out;
}

export interface Standing {
  /** Rakip kimliği; oyuncu için 'oyuncu'. */
  id: string;
  name: string;
  player: boolean;
  cpu: number;
  reputation: number;
  score: number;
  rank: number;
  color: number;
}

type RankView = Pick<GameState, 'rivals' | 'reputation' | 'company'>;

/** Bölge sıralaması: rakipler ve oyuncu, puana göre büyükten küçüğe. Eşitlikte oyuncu öndedir. */
export function standings(state: RankView, capacity: { cpu: number }): Standing[] {
  const rows: Standing[] = state.rivals.companies.map((c) => {
    const def = findRival(c.id);
    return {
      id: c.id, name: def?.name ?? c.id, player: false, cpu: Math.round(safe(c.cpu)), reputation: Math.round(clamp(c.reputation, 0, 100)),
      score: rivalScore(c.cpu, c.reputation), rank: 0, color: def?.color ?? 0x888888,
    };
  });
  rows.push({
    id: 'oyuncu', name: state.company?.name ?? 'Tesisin', player: true, cpu: Math.round(Math.max(0, safe(capacity.cpu))),
    reputation: Math.round(clamp(state.reputation, 0, 100)), score: rivalScore(capacity.cpu, state.reputation), rank: 0, color: 0xffffff,
  });
  rows.sort((a, b) => b.score - a.score || (a.player ? -1 : b.player ? 1 : 0));
  rows.forEach((row, index) => { row.rank = index + 1; });
  return rows;
}

export function playerRank(state: RankView, capacity: { cpu: number }): number {
  return standings(state, capacity).find((row) => row.player)?.rank ?? state.rivals.companies.length + 1;
}

/** Yeni tekliflerin gelir çarpanı: süren piyasa etkisi × (oyuncu bölge lideriyse) liderlik primi. */
export function marketFactor(state: RankView, capacity: { cpu: number }): number {
  const market = state.rivals.market;
  const base = market ? safe(market.factor, 1) : 1;
  return base * (playerRank(state, capacity) === 1 ? RIVAL_RULES.leaderBonus : 1);
}

export interface RivalDayResult {
  notices: RivalNotice[];
  /** Oyuncunun sırası değiştiyse yeni ve eski sıra. */
  rank: { rank: number; previous: number } | null;
}

/**
 * Gün dönümünde çağrılır: rakipler büyür, süresi dolan piyasa etkisi kalkar, sırası gelen olay yaşanır ve
 * oyuncunun sırası değiştiyse haber verilir.
 */
export function stepRivalsDay(state: GameState, newDay: number, capacity: { cpu: number }): RivalDayResult {
  const rivals = state.rivals;
  const R = RIVAL_RULES;
  const rng = createRng(rivals.seed);
  const notices: RivalNotice[] = [];
  growDay(rivals, rng);

  if (rivals.market && newDay >= rivals.market.untilDay) {
    const name = findRival(rivals.market.rivalId)?.name ?? 'Rakip';
    notices.push({
      severity: 'info',
      text: rivals.market.kind === 'kampanya' ? `${name} kampanyasını bitirdi: teklifler olağan fiyatına döndü.` : 'Piyasa duruldu: teklifler olağan fiyatına döndü.',
    });
    rivals.market = null;
  }

  if (newDay >= rivals.nextEventDay && rivals.companies.length > 0) {
    const company = rng.pick(rivals.companies);
    const def = findRival(company.id);
    const roll = rng.next();
    const kind: RivalEventKind = roll < 0.4 || newDay < R.marketFromDay ? 'yatirim' : roll < 0.7 ? 'ariza' : 'kampanya';
    const name = def?.name ?? 'Bir rakip';
    if (kind === 'yatirim') {
      const limit = (def?.cap ?? company.cpu) * R.capOvershoot;
      const grown = Math.round(Math.min(Math.max(limit, company.cpu), company.cpu * rng.range(R.investMin, R.investMax)));
      company.cpu = Math.max(company.cpu, grown);
      notices.push({ severity: 'info', event: kind, text: `${name} yeni bir salon açtı: kapasitesi ${company.cpu.toLocaleString('tr-TR')} çekirdeğe çıktı.` });
    } else if (kind === 'ariza') {
      company.reputation = clamp(company.reputation - rng.int(R.outageRepMin, R.outageRepMax), 0, 100);
      rivals.market = { factor: R.outageFactor, untilDay: newDay + R.outageDays, rivalId: company.id, kind };
      notices.push({
        severity: 'success', event: kind,
        text: `${name} büyük bir kesinti yaşadı. Müşterileri yeni sağlayıcı arıyor: ${R.outageDays} gün boyunca gelen teklifler %${Math.round((R.outageFactor - 1) * 100)} daha çok ödüyor.`,
      });
    } else {
      rivals.market = { factor: R.campaignFactor, untilDay: newDay + R.campaignDays, rivalId: company.id, kind };
      notices.push({
        severity: 'warn', event: kind,
        text: `${name} fiyat kırdı: ${R.campaignDays} gün boyunca gelen teklifler %${Math.round((1 - R.campaignFactor) * 100)} daha az ödüyor.`,
      });
    }
    rivals.nextEventDay = newDay + rng.int(R.minGapDays, R.maxGapDays);
  }
  rivals.seed = rng.state();

  // Sıra değişimi: günde bir kez ölçülür ki küçük oynamalar bildirim yağdırmasın.
  const table = standings(state, capacity);
  const rank = table.find((row) => row.player)?.rank ?? rivals.companies.length + 1;
  const previous = rivals.lastRank;
  let change: RivalDayResult['rank'] = null;
  if (rank !== previous) {
    change = { rank, previous };
    rivals.lastRank = rank;
    if (rank < previous) {
      const passed = table[rank]?.name;
      notices.push({
        severity: 'success',
        text: rank === 1
          ? `Bölge sıralamasında 1. sıraya yükseldin${passed ? `: ${passed} artık arkanda` : ''}. Bölge liderine gelen teklifler %${Math.round((R.leaderBonus - 1) * 100)} daha çok öder.`
          : `Bölge sıralamasında ${rank}. sıraya yükseldin${passed ? `: ${passed} şirketini geçtin` : ''}.`,
      });
    } else {
      const ahead = table[rank - 2]?.name;
      notices.push({ severity: 'warn', text: `Bölge sıralamasında ${rank}. sıraya düştün${ahead ? `: ${ahead} seni geçti` : ''}.` });
    }
  }
  return { notices, rank: change };
}

/** Kayıttan okuma: eksik ya da bozuk alanlar yeni oyun değerleriyle tamamlanır. Rakipsiz eski kayıt, oyunun gününe kadar büyütülür. */
export function readRivalState(raw: unknown, gameSeed: number, minute: number): RivalState {
  const day = Math.floor(Math.max(0, safe(minute)) / 1440) + 1;
  const fresh = newRivalState(gameSeed);
  if (typeof raw !== 'object' || raw === null) {
    const grown = advanceRivals(fresh, day - 1);
    grown.nextEventDay = Math.max(grown.nextEventDay, day + RIVAL_RULES.minGapDays);
    return grown;
  }
  const r = raw as Record<string, unknown>;
  const list = Array.isArray(r.companies) ? (r.companies as unknown[]) : [];
  const companies: RivalCompany[] = RIVALS.map((def) => {
    const found = list.find((item) => typeof item === 'object' && item !== null && (item as { id?: unknown }).id === def.id) as Record<string, unknown> | undefined;
    if (!found) return { id: def.id, cpu: def.cpu, reputation: def.reputation };
    return {
      id: def.id,
      cpu: Math.round(clamp(safe(found.cpu, def.cpu), 1, def.cap * RIVAL_RULES.capOvershoot)),
      reputation: clamp(safe(found.reputation, def.reputation), 0, 100),
    };
  });
  let market: RivalState['market'] = null;
  const m = r.market;
  if (typeof m === 'object' && m !== null) {
    const v = m as Record<string, unknown>;
    const kindOk = v.kind === 'kampanya' || v.kind === 'ariza';
    const factor = safe(v.factor, 0);
    const untilDay = Math.round(safe(v.untilDay, 0));
    if (kindOk && factor >= 0.5 && factor <= 1.5 && untilDay > day && typeof v.rivalId === 'string' && findRival(v.rivalId)) {
      market = { factor, untilDay, rivalId: v.rivalId, kind: v.kind as 'kampanya' | 'ariza' };
    }
  }
  return {
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? r.seed >>> 0 : fresh.seed,
    companies,
    nextEventDay: Math.max(1, Math.round(safe(r.nextEventDay, day + RIVAL_RULES.minGapDays))),
    market,
    lastRank: clamp(Math.round(safe(r.lastRank, RIVALS.length + 1)), 1, RIVALS.length + 1),
  };
}
