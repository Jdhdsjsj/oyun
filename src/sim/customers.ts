/**
 * Müşteri hikâyeleri: her müşterinin bir muhatabı vardır; sözleşme boyunca mesaj yazar.
 *
 * - İmzada "hoş geldiniz" mesajı gelir. Hizmet devreye alma süresinde tam başlamazsa geciken her saat için ceza işler.
 * - Her gün sonunda o günün ortalama hizmeti sözleşmedeki söze (SLA) bakılır; altında kaldıysa SLA cezası kesilir.
 * - Hizmet birkaç saat kesintisiz aksarsa müşteri şikâyet yazar; oyuncu özür diler ya da indirim yapar.
 *   Müşteri temsilcisi iş başındaysa şikâyeti kendisi yanıtlar. Yanıtsız kalan şikâyet memnuniyeti düşürür.
 * - Memnun ayrılan müşteri teşekkür eder; iki iyi işten sonra sadık müşteri olur ve tekliflerinde daha çok öder.
 *   Sözleşmeyi fesheden müşteri bir süre teklif vermez.
 * Mesaj metinleri rastgele sayı tüketmez (sözleşme kimliğine göre seçilir); böylece oyunun rastgele akışı değişmez.
 */
import { CUSTOMER_RULES, TICK_HOURS } from './config';
import { clamp, safe } from './num';
import type { ActiveContract, ClientRecord, GameState, InboxKind, InboxMessage, JobType, Severity } from './types';

const R = CUSTOMER_RULES;

/** Müşterilerin muhatapları. Adlar kurgusaldır. */
export const CONTACTS: Record<string, { person: string; role: string }> = {
  'Çınaraltı Muhasebe': { person: 'Nermin Aksoy', role: 'Operasyon müdürü' },
  'Nar Çiçeği Pazaryeri': { person: 'Deniz Karaca', role: 'Kurucu ortak' },
  'Mercan Yayın Evi': { person: 'Selim Arıkan', role: 'Dijital yayın sorumlusu' },
  'Ardıç Randevu Sistemi': { person: 'Ebru Tuncel', role: 'Ürün yöneticisi' },
  'Lodos Haber Bülteni': { person: 'Kaan Özdemir', role: 'Yazı işleri müdürü' },
  'Kırlangıç Oyun Atölyesi': { person: 'Mert Yalçın', role: 'Baş geliştirici' },
  'Zeytindalı Arena': { person: 'Aslı Güneş', role: 'Turnuva direktörü' },
  'Dokuz Köprü Stüdyo': { person: 'Onur Demirtaş', role: 'Altyapı sorumlusu' },
  'Akçaağaç Arşiv': { person: 'Feride Soylu', role: 'Arşiv müdürü' },
  'Yakamoz Ses Kitaplığı': { person: 'Barış Ekinci', role: 'Kütüphane sorumlusu' },
  'Kehribar Yedekleme': { person: 'Gülşah Aydın', role: 'Teknik müdür' },
  'Poyraz Dil Modelleri': { person: 'Emre Kurtuluş', role: 'Araştırma lideri' },
  'Tuzgölü Öneri Motoru': { person: 'İpek Sarıkaya', role: 'Veri bilimi lideri' },
  'Bozkır Görüntü Tanıma': { person: 'Tolga Ersoy', role: 'Kurucu' },
  'Göktaşı Animasyon': { person: 'Zeynep Akın', role: 'Yapım sorumlusu' },
  'Sarmaşık Mimarlık': { person: 'Cem Uysal', role: 'Görselleştirme şefi' },
  'Karanfil Video Atölyesi': { person: 'Pınar Doğru', role: 'Kurgu yönetmeni' },
  'Turna Canlı Yayın': { person: 'Hakan Bulut', role: 'Yayın mühendisi' },
};

export function contactOf(customer: string): { person: string; role: string } {
  return CONTACTS[customer] ?? { person: 'Yetkili', role: 'Müşteri temsilcisi' };
}

export interface ReputationTier {
  label: string;
  stars: number;
  hint: string;
}

/** İtibar puanının kademesi: büyük müşteriler yüksek kademede gelir. */
export function reputationTier(reputation: number): ReputationTier {
  const r = clamp(reputation, 0, 100);
  if (r < 35) return { label: 'Kötü şöhretli', stars: 1, hint: 'Yalnızca küçük işler gelir; müşteriler güvenmiyor.' };
  if (r < 55) return { label: 'Tanınmıyor', stars: 2, hint: 'Küçük işler gelir. Sözleşmeleri memnuniyetle bitirdikçe yükselir.' };
  if (r < 70) return { label: 'Güvenilir', stars: 3, hint: 'Orta boy müşteriler teklif veriyor.' };
  if (r < 85) return { label: 'Saygın', stars: 4, hint: 'Büyük müşteriler teklif veriyor; teklifler daha çok ödüyor.' };
  return { label: 'Seçkin', stars: 5, hint: 'En büyük işler ve en iyi fiyatlar.' };
}

function dayOf(minute: number): number {
  return Math.floor(Math.max(0, safe(minute)) / 1440) + 1;
}

function tl(value: number): string {
  return `₺${Math.round(safe(value)).toLocaleString('tr-TR')}`;
}

function pct(value: number, digits = 1): string {
  return `%${(clamp(value, 0, 1) * 100).toLocaleString('tr-TR', { maximumFractionDigits: digits })}`;
}

export function unreadCount(state: Pick<GameState, 'inbox'>): number {
  return Array.isArray(state.inbox) ? state.inbox.filter((m) => !m.read).length : 0;
}

/** Yanıt bekleyen şikâyet sayısı. */
export function openComplaints(state: Pick<GameState, 'inbox'>): number {
  return Array.isArray(state.inbox) ? state.inbox.filter((m) => m.kind === 'sikayet' && m.reply === 'bekliyor').length : 0;
}

function client(state: GameState, name: string): ClientRecord {
  if (!state.clients) state.clients = {};
  const existing = state.clients[name];
  if (existing) return existing;
  const fresh: ClientRecord = { deals: 0, good: 0, bad: 0, bannedUntilDay: 0 };
  state.clients[name] = fresh;
  return fresh;
}

export function isLoyal(state: Pick<GameState, 'clients' | 'minute'>, name: string): boolean {
  const c = state.clients?.[name];
  return !!c && c.good >= R.loyalAfter && c.bannedUntilDay <= dayOf(state.minute);
}

/** Sadık müşterilerin adları (teklif üretimine verilir). */
export function loyalNames(state: Pick<GameState, 'clients' | 'minute'>): string[] {
  return Object.keys(state.clients ?? {}).filter((name) => isLoyal(state, name));
}

/** Şu an teklif vermeyen (küsen) müşterilerin adları. */
export function blockedNames(state: Pick<GameState, 'clients'>, day: number): string[] {
  return Object.entries(state.clients ?? {}).filter(([, c]) => c.bannedUntilDay > day).map(([name]) => name);
}

/** Gecikme cezası: geciken her saat için günlük gelirin belirli bir oranı, üst sınıra kadar. */
export function lateFee(dailyIncome: number, lateTicks: number): number {
  const lateHours = Math.min(R.lateFeeCapHours, Math.max(0, safe(lateTicks)) * TICK_HOURS);
  return Math.max(0, safe(dailyIncome)) * R.lateFeePerHour * lateHours;
}

/** Günlük SLA cezası: ortalama hizmet sözün altındaysa günlük gelirin bir oranı. */
export function slaPenalty(dailyIncome: number, sla: number, avgService: number): number {
  const gap = safe(sla, 0.99) - clamp(avgService, 0, 1);
  if (gap <= 1e-9) return 0;
  const share = Math.min(R.slaPenaltyMax, R.slaPenaltyBase + gap * R.slaPenaltyPerPoint);
  return Math.round(Math.max(0, safe(dailyIncome)) * share);
}

export interface NewMessage {
  kind: InboxKind;
  from: string;
  subject: string;
  body: string;
  contractId?: number;
  reply?: InboxMessage['reply'];
}

/** Gelen kutusuna mesaj ekler (durumu yerinde değiştirir); kutu sınırı aşılırsa en eskiler silinir. */
export function pushMessage(state: GameState, msg: NewMessage): InboxMessage {
  if (!Array.isArray(state.inbox)) state.inbox = [];
  const message: InboxMessage = {
    id: state.nextId++, minute: state.minute, kind: msg.kind, from: msg.from, person: contactOf(msg.from).person,
    subject: msg.subject, body: msg.body, read: false,
    ...(msg.contractId !== undefined ? { contractId: msg.contractId } : {}),
    ...(msg.reply !== undefined ? { reply: msg.reply } : {}),
  };
  state.inbox.push(message);
  const extra = state.inbox.length - R.inboxLimit;
  if (extra > 0) state.inbox.splice(0, extra);
  return message;
}

const WELCOME: readonly string[] = [
  'Sözleşmeyi imzaladık. Sistemlerimizi bugün taşımaya başlıyoruz; kesintisiz hizmet bekliyoruz.',
  'Birlikte çalışacağımız için memnunuz. Kurulumu ekibimiz bugün başlatıyor.',
  'Anlaşma tamam. İlk günlerde gözümüz üzerinizde olacak; iyi başlayalım.',
];

const COMPLAINTS: Record<JobType, readonly string[]> = {
  web: ['Sayfalarımız saatlerdir geç açılıyor; müşterilerimiz sepeti yarıda bırakıyor.', 'Sitemize girenler hata sayfası görüyor. Bunu müşterilerimize nasıl açıklayalım?'],
  ai: ['Modelimiz yanıt vermekte gecikiyor; kuyruk büyüyor.', 'Eğitim işlerimiz yarım kaldı. Ayırdığınız kapasite nerede?'],
  oyun: ['Oyuncular sunucudan düşüyor; forumlar şikâyet dolu.', 'Gecikme oynanamayacak düzeyde. Turnuva yaklaşıyor.'],
  video: ['İşleme kuyruğumuz durdu; teslim tarihimiz yarın.', 'Videolarımız saatlerdir çıkmıyor. Müşterimiz bekliyor.'],
  yedek: ['Gece yedekleri tamamlanmadı. Bir veri kaybında sorumlusu kim olacak?', 'Yedekleme işleri hata veriyor; arşive erişemiyoruz.'],
};

const THANKS: readonly string[] = [
  'Sözleşme boyunca tek bir sorun yaşamadık. Bir sonraki işimizde ilk sizi arayacağız.',
  'Ekibiniz sözünü tuttu. Çevremizdeki herkese sizi öneriyoruz.',
  'Bu kadar sorunsuz bir dönem beklemiyorduk. Teşekkür ederiz.',
];

function pick<T>(list: readonly T[], key: number): T {
  return list[Math.abs(Math.round(safe(key))) % list.length] as T;
}

function signature(customer: string): string {
  const c = contactOf(customer);
  return ` — ${c.person}, ${c.role}`;
}

/** İmza anında müşterinin gönderdiği mesaj. */
export function welcomeMessage(state: GameState, c: ActiveContract): void {
  pushMessage(state, {
    kind: 'bilgi', from: c.customer, contractId: c.id,
    subject: `Sözleşme başladı (${c.durationDays} gün)`,
    body: `${pick(WELCOME, c.id)} Hizmetin ${R.startGraceHours} saat içinde tam olarak başlamasını bekliyoruz.${signature(c.customer)}`,
  });
}

export interface CustomerNote {
  severity: Severity;
  text: string;
}

/**
 * Bir sözleşmenin müşteri ilişkisini bir adım ilerletir (durumu yerinde değiştirir):
 * devreye alma ve gecikme cezası, günlük hizmet ölçümü, şikâyet. `service`: sözleşmenin bu adımda aldığı hizmet (0–1).
 * `full`: "tam hizmet" eşiği. `careEff`: müşteri temsilcisinin verimi (0 = yok ya da vardiya dışında).
 */
export function trackContract(state: GameState, c: ActiveContract, service: number, full: number, careEff: number): CustomerNote[] {
  const notes: CustomerNote[] = [];
  const ok = service >= full;
  c.lateTicks = safe(c.lateTicks);
  c.dayAcc = safe(c.dayAcc) + clamp(service, 0, 1);
  c.dayTicks = safe(c.dayTicks) + 1;
  c.shortTicks = ok ? 0 : safe(c.shortTicks) + 1;

  if (c.started === false) {
    const capTicks = Math.round(R.lateFeeCapHours / TICK_HOURS);
    const lateNow = !ok && state.minute >= c.startMinute + R.startGraceHours * 60;
    if (lateNow) c.lateTicks += 1;
    if (ok || c.lateTicks >= capTicks) {
      c.started = true;
      if (c.lateTicks > 0) {
        const fee = lateFee(c.dailyIncome, c.lateTicks);
        const lateHours = Math.round(c.lateTicks * TICK_HOURS * 10) / 10;
        state.money -= fee;
        state.ledger.penalties += fee;
        const what = ok ? `Hizmet ${lateHours.toLocaleString('tr-TR')} saat gecikmeyle başladı.` : `Hizmet ${lateHours.toLocaleString('tr-TR')} saattir tam olarak başlamadı.`;
        pushMessage(state, {
          kind: 'ceza', from: c.customer, contractId: c.id, subject: 'Gecikme cezası',
          body: `${what} Sözleşme gereği ${tl(fee)} gecikme cezası kesiyoruz.${signature(c.customer)}`,
        });
        notes.push({ severity: 'warn', text: `${c.customer}: ${what} Gecikme cezası ${tl(fee)}.` });
      }
    }
  }

  const day = dayOf(state.minute);
  if (c.shortTicks === Math.round(R.complaintAfterHours / TICK_HOURS) && safe(c.complainedDay) !== day) {
    c.complainedDay = day;
    const auto = careEff > 0;
    pushMessage(state, {
      kind: 'sikayet', from: c.customer, contractId: c.id, subject: 'Şikâyet: hizmet aksıyor',
      body: `${pick(COMPLAINTS[c.profile] ?? COMPLAINTS.web, c.id + day)} Şu an aldığımız hizmet ${pct(service, 0)}.${signature(c.customer)}`,
      reply: auto ? 'temsilci' : 'bekliyor',
    });
    if (auto) {
      c.satisfaction = clamp(c.satisfaction + R.apologyBoost, 0, 100);
      notes.push({ severity: 'info', text: `${c.customer} şikâyet etti; müşteri temsilcin arayıp özür diledi.` });
    } else {
      notes.push({ severity: 'warn', text: `${c.customer} şikâyet yazdı: hizmet ${R.complaintAfterHours} saattir aksıyor. Mesajlardan (P) yanıtla; yanıtsız kalırsa memnuniyet düşer.` });
    }
  }
  return notes;
}

/** Sözleşme süresi dolarak bittiğinde: müşteri kaydı güncellenir, memnunsa teşekkür mesajı gelir. */
export function contractCompleted(state: GameState, c: ActiveContract): void {
  const record = client(state, c.customer);
  record.deals += 1;
  if (c.satisfaction >= R.thanksAt) {
    record.good += 1;
    const becameLoyal = record.good === R.loyalAfter;
    pushMessage(state, {
      kind: 'tesekkur', from: c.customer, contractId: c.id, subject: 'Teşekkürler',
      body: `${pick(THANKS, c.id)}${becameLoyal ? ' Artık sizi ilk tercihimiz olarak görüyoruz; sonraki tekliflerimizde bunu fiyata da yansıtacağız.' : ''}${signature(c.customer)}`,
    });
  }
}

/** Müşteri sözleşmeyi feshettiğinde: kayıt kötüleşir, müşteri bir süre teklif vermez. */
export function contractCancelled(state: GameState, c: ActiveContract): void {
  const record = client(state, c.customer);
  record.deals += 1;
  record.bad += 1;
  record.bannedUntilDay = dayOf(state.minute) + R.banDays;
  for (const m of state.inbox ?? []) if (m.contractId === c.id && m.reply === 'bekliyor') m.reply = 'yanitsiz';
}

/**
 * Gün sonu: her sözleşmenin o günkü ortalama hizmeti söze bakılır, gerekirse SLA cezası kesilir;
 * yanıtsız kalan şikâyetler kapanır ve memnuniyeti düşürür. Günün defteri kapanmadan önce çağrılır.
 */
export function closeCustomerDay(state: GameState): CustomerNote[] {
  const notes: CustomerNote[] = [];
  for (const c of state.contracts) {
    const ticks = safe(c.dayTicks);
    const avg = ticks > 0 ? safe(c.dayAcc) / ticks : 1;
    c.dayAcc = 0;
    c.dayTicks = 0;
    // Henüz başlamamış hizmet için gecikme cezası işler; aynı gün için ayrıca SLA cezası kesilmez.
    if (c.started === false || ticks === 0) continue;
    const fee = slaPenalty(c.dailyIncome, c.sla, avg);
    if (fee <= 0) continue;
    state.money -= fee;
    state.ledger.penalties += fee;
    pushMessage(state, {
      kind: 'ceza', from: c.customer, contractId: c.id, subject: 'SLA cezası',
      body: `Bugün aldığımız ortalama hizmet ${pct(avg)}; sözleşmedeki söz ${pct(c.sla)}. Aradaki fark için ${tl(fee)} ceza kesiyoruz.${signature(c.customer)}`,
    });
    notes.push({ severity: 'warn', text: `${c.customer}: SLA cezası ${tl(fee)} (günün ortalama hizmeti ${pct(avg)}, söz ${pct(c.sla)}).` });
  }
  for (const m of state.inbox ?? []) {
    if (m.kind !== 'sikayet' || m.reply !== 'bekliyor') continue;
    m.reply = 'yanitsiz';
    const c = state.contracts.find((x) => x.id === m.contractId);
    if (c) {
      c.satisfaction = clamp(c.satisfaction - R.ignoredPenalty, 0, 100);
      notes.push({ severity: 'warn', text: `${m.from} şikâyetine yanıt alamadı; memnuniyeti düştü.` });
    }
  }
  return notes;
}
