/**
 * Müşteri teklifleri ve sözleşme kuralları.
 * Beş iş türü farklı kaynakları ister; müşteri adları kurgusaldır, gerçek şirketleri taklit etmez.
 */
import { CONFIG, CUSTOMER_RULES } from './config';
import { clamp, safe } from './num';
import type { Rng } from './rng';
import type { ActiveContract, ContractOffer, JobType, Resources } from './types';

const C = CONFIG.contracts;

export interface ProfileDef {
  label: string;
  hint: string;
  cpuScale: number;
  /** İstenen her çekirdek başına GPU birimi. */
  gpuPerCpu: number;
  ramPerCpu: number;
  storagePerCpu: number;
  netPerCpu: number;
  minDays: number;
  maxDays: number;
  margin: number;
  /** Bu iş türünde görülen süreklilik beklentileri. */
  slas: readonly number[];
}

export const PROFILES: Record<JobType, ProfileDef> = {
  web: { label: 'Web barındırma', hint: 'Dengeli işlemci, bellek ve ağ. GPU istemez.', cpuScale: 1, gpuPerCpu: 0, ramPerCpu: 3.5, storagePerCpu: 0.2, netPerCpu: 4, minDays: 6, maxDays: 12, margin: 1, slas: [0.95, 0.99, 0.99] },
  ai: { label: 'Yapay zekâ modeli', hint: 'GPU gücü ve bol bellek ister. Çok ısınır, çok elektrik çeker.', cpuScale: 0.45, gpuPerCpu: 0.9, ramPerCpu: 8, storagePerCpu: 0.4, netPerCpu: 2, minDays: 4, maxDays: 9, margin: 1.15, slas: [0.99, 0.99, 0.999] },
  oyun: { label: 'Oyun sunucusu', hint: 'İşlemci, bellek ve geniş ağ ister. Aksamaya tahammülü azdır.', cpuScale: 1.1, gpuPerCpu: 0, ramPerCpu: 5, storagePerCpu: 0.15, netPerCpu: 9, minDays: 5, maxDays: 10, margin: 1.08, slas: [0.99, 0.999, 0.999] },
  video: { label: 'Video işleme', hint: 'İşlemci, GPU ve hızlı depolama ister. Kısa süreli, kazançlı.', cpuScale: 1, gpuPerCpu: 0.35, ramPerCpu: 3, storagePerCpu: 0.9, netPerCpu: 4, minDays: 2, maxDays: 5, margin: 1.2, slas: [0.95, 0.99] },
  yedek: { label: 'Bulut yedekleme', hint: 'Çok depolama ve süreklilik ister. GPU istemez.', cpuScale: 0.4, gpuPerCpu: 0, ramPerCpu: 3, storagePerCpu: 1.8, netPerCpu: 6, minDays: 8, maxDays: 14, margin: 0.95, slas: [0.99, 0.99, 0.999] },
};

/** Süreklilik beklentisinin fiyata ve tahammüle etkisi. */
export const SLA_INFO: Record<string, { label: string; margin: number; loss: number; text: string }> = {
  '0.95': { label: '%95 (esnek)', margin: 0.94, loss: 0.7, text: 'Kısa aksamaları hoş görür; biraz az öder.' },
  '0.99': { label: '%99 (standart)', margin: 1, loss: 1, text: 'Standart beklenti.' },
  '0.999': { label: '%99,9 (yüksek)', margin: 1.16, loss: 1.7, text: 'Daha çok öder; hizmet aksarsa memnuniyet çok hızlı düşer.' },
};

export function slaInfo(sla: number): { label: string; margin: number; loss: number; text: string } {
  return SLA_INFO[String(sla)] ?? (SLA_INFO['0.99'] as { label: string; margin: number; loss: number; text: string });
}

interface Customer {
  name: string;
  blurb: string;
  profile: JobType;
}

export const CUSTOMERS: readonly Customer[] = [
  { name: 'Çınaraltı Muhasebe', blurb: 'Bordro ve fatura yazılımı için istikrarlı barındırma.', profile: 'web' },
  { name: 'Nar Çiçeği Pazaryeri', blurb: 'El yapımı ürün satan çevrim içi pazar.', profile: 'web' },
  { name: 'Mercan Yayın Evi', blurb: 'E-kitap kataloğu ve okur hesapları.', profile: 'web' },
  { name: 'Ardıç Randevu Sistemi', blurb: 'Kliniklerin kullandığı randevu takvimi.', profile: 'web' },
  { name: 'Lodos Haber Bülteni', blurb: 'Sabah saatlerinde yoğunlaşan yerel haber sitesi.', profile: 'web' },
  { name: 'Kırlangıç Oyun Atölyesi', blurb: 'Bağımsız bir oyunun çok oyunculu sunucuları.', profile: 'oyun' },
  { name: 'Zeytindalı Arena', blurb: 'Hafta sonu turnuvaları düzenleyen e-spor topluluğu.', profile: 'oyun' },
  { name: 'Dokuz Köprü Stüdyo', blurb: 'Kalabalık lobileri olan bir yarış oyunu.', profile: 'oyun' },
  { name: 'Akçaağaç Arşiv', blurb: 'Taranmış belgelerin uzun süreli saklanması.', profile: 'yedek' },
  { name: 'Yakamoz Ses Kitaplığı', blurb: 'Bağımsız müzisyenlerin kayıt arşivi.', profile: 'yedek' },
  { name: 'Kehribar Yedekleme', blurb: 'Küçük işletmelerin gecelik yedekleri.', profile: 'yedek' },
  { name: 'Poyraz Dil Modelleri', blurb: 'Müşteri hizmetleri için sohbet modeli çalıştırıyor.', profile: 'ai' },
  { name: 'Tuzgölü Öneri Motoru', blurb: 'Alışveriş siteleri için ürün önerisi üretiyor.', profile: 'ai' },
  { name: 'Bozkır Görüntü Tanıma', blurb: 'Tarla fotoğraflarından hastalık tespiti.', profile: 'ai' },
  { name: 'Göktaşı Animasyon', blurb: 'Kısa film için kare kare görüntü üretimi.', profile: 'video' },
  { name: 'Sarmaşık Mimarlık', blurb: 'Bina modelleri için tanıtım videoları.', profile: 'video' },
  { name: 'Karanfil Video Atölyesi', blurb: 'Reklam filmlerinin son işlemesi.', profile: 'video' },
  { name: 'Turna Canlı Yayın', blurb: 'Konser ve maç yayınlarının dönüştürülmesi.', profile: 'video' },
];

export type SizeClass = 'small' | 'medium' | 'large';

const SIZE_RANGE: Record<SizeClass, readonly [number, number]> = {
  small: [0.15, 0.3],
  medium: [0.3, 0.55],
  large: [0.6, 1.1],
};

const SIZE_PATTERN: readonly SizeClass[] = ['small', 'medium', 'large', 'medium'];

/** İtibar düşükken büyük müşteriler teklif vermez. */
export function reputationCpuCap(reputation: number): number {
  const r = safe(reputation);
  if (r < 55) return 60;
  if (r < 68) return 140;
  if (r < 80) return 280;
  return 480;
}

export function contractIncome(req: Resources, margin: number): number {
  const base =
    safe(req.cpu) * C.cpuRate + safe(req.gpu) * C.gpuRate + safe(req.ram) * C.ramRate + safe(req.storage) * C.storageRate +
    safe(req.net) * C.netRate;
  return Math.max(5, Math.round((base * margin) / 5) * 5);
}

/** Bir iş türü ve boyut için kaynak isteği üretir. */
export function requirementFor(rng: Rng, profile: ProfileDef, refCpu: number, refGpu: number, lo: number, hi: number, cpuCap: number): Resources {
  const scale = rng.range(lo, hi);
  const cpu = clamp(Math.round((Math.max(32, safe(refCpu)) * scale * profile.cpuScale) / 2) * 2, 4, cpuCap);
  const jitter = (): number => rng.range(0.85, 1.15);
  let gpu = 0;
  if (profile.gpuPerCpu > 0) {
    // GPU'su olan tesiste istek GPU kapasitesine, olmayan tesiste işlem isteğine göre ölçeklenir.
    gpu = refGpu > 0 ? Math.max(4, Math.round(refGpu * scale)) : Math.max(4, Math.round(cpu * profile.gpuPerCpu * jitter()));
  }
  return {
    cpu,
    gpu,
    ram: Math.max(8, Math.round((cpu * profile.ramPerCpu * jitter()) / 4) * 4),
    storage: Math.max(0.5, Math.round(cpu * profile.storagePerCpu * jitter() * 2) / 2),
    net: Math.max(5, Math.round((cpu * profile.netPerCpu * jitter()) / 5) * 5),
  };
}

export interface OfferContext {
  id: number;
  day: number;
  /** Tesisin çalışan işlem ve GPU kapasitesi; teklif boyutu buna göre ölçeklenir. */
  nominalCpu: number;
  nominalGpu: number;
  reputation: number;
  usedNames: ReadonlySet<string>;
  size: SizeClass;
  /** GPU isteyen işlere izin var mı (listede zaten bir tane varsa ve GPU yoksa hayır). */
  allowGpu: boolean;
  /** Sadık müşteriler: teklifleri biraz daha çok öder. */
  loyal?: ReadonlySet<string>;
  /** Küsen müşteriler: başka seçenek varken teklif vermezler. */
  blocked?: ReadonlySet<string>;
  /** Piyasa çarpanı (rakip kampanyası, rakip arızası, bölge liderliği). Rastgele sayı tüketmez. */
  incomeFactor?: number;
}

export function generateOffer(rng: Rng, ctx: OfferContext): ContractOffer {
  const allowed = CUSTOMERS.filter((c) => ctx.allowGpu || PROFILES[c.profile].gpuPerCpu === 0);
  const blocked = ctx.blocked ?? new Set<string>();
  const free = allowed.filter((c) => !ctx.usedNames.has(c.name) && !blocked.has(c.name));
  const open = allowed.filter((c) => !blocked.has(c.name));
  const customer = rng.pick(free.length > 0 ? free : open.length > 0 ? open : allowed);
  const profile = PROFILES[customer.profile];
  const [lo, hi] = SIZE_RANGE[ctx.size];
  const req = requirementFor(rng, profile, ctx.nominalCpu, ctx.nominalGpu, lo, hi, reputationCpuCap(ctx.reputation));
  const sla = rng.pick(profile.slas);
  const repBonus = 0.92 + clamp(ctx.reputation, 0, 100) * 0.0015;
  const margin = profile.margin * slaInfo(sla).margin * rng.range(0.93, 1.07) * repBonus;
  // Sadakat primi rastgele sayı tüketmez: aynı tohum, sadakat olsun olmasın aynı teklif sırasını verir.
  const loyal = ctx.loyal?.has(customer.name) === true;
  const market = clamp(safe(ctx.incomeFactor, 1), 0.25, 4);
  const dailyIncome = contractIncome(req, (loyal ? margin * CUSTOMER_RULES.loyalBonus : margin) * market);
  return {
    id: ctx.id,
    customer: customer.name,
    blurb: customer.blurb,
    profile: customer.profile,
    req,
    dailyIncome,
    durationDays: rng.int(profile.minDays, profile.maxDays),
    penalty: dailyIncome * C.penaltyDays,
    sla,
    expiresDay: ctx.day + rng.int(2, 3),
    ...(loyal ? { loyal: true } : {}),
  };
}

export interface FillResult {
  offers: ContractOffer[];
  nextId: number;
  added: number;
}

export interface FillContext {
  day: number;
  nominalCpu: number;
  nominalGpu: number;
  reputation: number;
  /** Sadık müşterilerin adları. */
  loyal?: readonly string[];
  /** Şu an teklif vermeyen (küsen) müşterilerin adları. */
  blocked?: readonly string[];
  /** Piyasa çarpanı: yeni tekliflerin geliri bununla ölçeklenir. */
  incomeFactor?: number;
}

/** Teklif listesini `offerCount` adede tamamlar. */
export function fillOffers(
  rng: Rng,
  offers: readonly ContractOffer[],
  active: readonly ActiveContract[],
  nextId: number,
  ctx: FillContext,
): FillResult {
  const out = offers.slice();
  let id = nextId;
  let added = 0;
  const loyal = new Set<string>(ctx.loyal ?? []);
  const blocked = new Set<string>(ctx.blocked ?? []);
  while (out.length < C.offerCount) {
    const used = new Set<string>([...out.map((o) => o.customer), ...active.map((a) => a.customer)]);
    const size = SIZE_PATTERN[out.length % SIZE_PATTERN.length] ?? 'medium';
    const gpuOffers = out.filter((o) => o.req.gpu > 0).length;
    // GPU'su olmayan tesise en fazla bir GPU işi gösterilir: yatırım fikri verir, listeyi doldurmaz.
    const allowGpu = ctx.nominalGpu > 0 ? gpuOffers < 2 : gpuOffers < 1 && out.length > 0;
    out.push(generateOffer(rng, { id, day: ctx.day, nominalCpu: ctx.nominalCpu, nominalGpu: ctx.nominalGpu, reputation: ctx.reputation, usedNames: used, size, allowGpu, loyal, blocked, ...(ctx.incomeFactor !== undefined ? { incomeFactor: ctx.incomeFactor } : {}) }));
    id++;
    added++;
  }
  return { offers: out, nextId: id, added };
}

export function activate(offer: ContractOffer, minute: number): ActiveContract {
  return {
    id: offer.id,
    customer: offer.customer,
    blurb: offer.blurb,
    profile: offer.profile,
    req: { ...offer.req },
    dailyIncome: offer.dailyIncome,
    durationDays: offer.durationDays,
    penalty: offer.penalty,
    sla: offer.sla,
    startMinute: minute,
    endMinute: minute + offer.durationDays * 1440,
    satisfaction: C.startSatisfaction,
    earned: 0,
    started: false,
    lateTicks: 0,
    dayAcc: 0,
    dayTicks: 0,
    shortTicks: 0,
    complainedDay: 0,
    ...(offer.loyal ? { loyal: true } : {}),
  };
}

/** Hizmet oranına göre memnuniyetin `dtDays` sonraki değeri. Yüksek süreklilik beklentisi kaybı büyütür. */
export function nextSatisfaction(satisfaction: number, service: number, dtDays: number, sla = 0.99): number {
  const s = clamp(service, 0, 1);
  const change =
    s >= C.fullServiceAt
      ? C.satGainPerDay * dtDays
      : -((1 - s) * C.satLossPerDay + C.satLossBasePerDay) * slaInfo(sla).loss * dtDays;
  return clamp(safe(satisfaction) + change, 0, 100);
}

/** Tamamlanan sözleşmenin itibara etkisi. */
export function completionReputationDelta(satisfaction: number): number {
  return (clamp(satisfaction, 0, 100) - 55) / 9;
}

export function unmetServiceText(offer: Pick<ContractOffer, 'penalty'>): string {
  return `Hizmet eksik kalırsa gelir aynı oranda azalır ve memnuniyet düşer. Memnuniyet sıfırlanırsa müşteri ayrılır, ₺${offer.penalty.toLocaleString('tr-TR')} ceza ödersin.`;
}
