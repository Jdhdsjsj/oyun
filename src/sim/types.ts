import type { Difficulty } from './config';
import type { PayLevel, ShiftId, StaffRole } from './config';
import type { BuildParts } from './catalog';
import type { ObjectTypeId } from './config';

/** Saat yönünde çeyrek tur sayısı. */
export type Rot = 0 | 1 | 2 | 3;

/** Beş kaynak havuzu: işlem (çekirdek), GPU (birim), bellek (GB), depolama (TB), ağ (Mbps). */
export interface Resources {
  cpu: number;
  gpu: number;
  ram: number;
  storage: number;
  net: number;
}

/** Bir sunucunun özellikleri. Hazır şablondan ya da parça parça toplanarak üretilir. */
export interface ServerSpec {
  name: string;
  cpu: number;
  gpu: number;
  ram: number;
  storage: number;
  /** Tam yükte prizden çekilen güç (kW). */
  powerKw: number;
  heatFactor: number;
  /** Rafta kapladığı yuva. */
  slots: number;
  price: number;
  /** Yedekli güç kaynağı: biri arızalanınca sunucu çalışmaya devam eder. */
  redundantPsu: boolean;
  /** Mekanik disk: daha çabuk yıpranır. */
  hdd: boolean;
  /** Parça listesi; v1 kayıtlarından gelen sunucularda yoktur. */
  build: BuildParts | null;
}

export type PartKind = 'disk' | 'fan' | 'psu';

/** Arızalanabilen parçaların sağlığı (0–100). */
export interface PartHealth {
  disk: number;
  fan: number;
  psu: number;
}

export interface ServerUnit {
  id: number;
  spec: ServerSpec;
  /** Oyuncunun açma/kapama anahtarı. */
  enabled: boolean;
  /** Genel sağlık (0–100): aşırı ısıyla azalır. 0 = arızalı, onarılana kadar çalışmaz. */
  health: number;
  parts: PartHealth;
  /** Parça değişim sayacı: yeni takılan parçanın kalitesi öncekinden bağımsız olsun diye. */
  gen?: number;
  /** Tesise kurulan ilk sunucu: hatıra olarak saklanabilir. */
  first?: boolean;
}

export interface PlacedObject {
  id: number;
  type: ObjectTypeId;
  /** Ayak izinin en küçük köşesi (sütun, satır). */
  x: number;
  z: number;
  rot: Rot;
  /** Soğutucular için aç/kapa. Diğer nesnelerde hep true. */
  enabled: boolean;
  /** Yalnızca raflarda dolu olur. */
  servers: ServerUnit[];
  /** Raf için elle seçilmiş ağ anahtarı (yoksa en yakın boş anahtara kendiliğinden bağlanır). */
  uplink?: number;
}

export type JobType = 'web' | 'ai' | 'oyun' | 'video' | 'yedek';

export interface ContractOffer {
  id: number;
  customer: string;
  blurb: string;
  profile: JobType;
  req: Resources;
  dailyIncome: number;
  durationDays: number;
  /** Müşteri ayrılırsa ödenecek ceza. */
  penalty: number;
  /** Beklenen süreklilik (0.95 / 0.99 / 0.999). Yüksek beklenti daha çok öder, aksamaya daha az tahammül eder. */
  sla: number;
  /** Teklif bu günün başında listeden kalkar. */
  expiresDay: number;
  /** Sadık müşterinin teklifi: biraz daha çok öder. */
  loyal?: boolean;
}

export interface ActiveContract extends Omit<ContractOffer, 'expiresDay'> {
  startMinute: number;
  endMinute: number;
  /** 0–100 */
  satisfaction: number;
  /** Bugüne kadar bu sözleşmeden kazanılan toplam. */
  earned: number;
  /** Hizmet ilk kez tam olarak verildi mi? Verilmediyse devreye alma süresi işler. */
  started: boolean;
  /** Devreye alma süresi dolduktan sonra hizmetin eksik kaldığı adım sayısı (gecikme cezasının ölçüsü). */
  lateTicks: number;
  /** Bugünkü hizmet oranı birikimi (günlük SLA ölçümü). */
  dayAcc: number;
  dayTicks: number;
  /** Hizmetin kesintisiz eksik kaldığı adım sayısı (şikâyet eşiği). */
  shortTicks: number;
  /** Müşterinin en son şikâyet yazdığı gün. */
  complainedDay: number;
}

export type InboxKind = 'bilgi' | 'sikayet' | 'tesekkur' | 'ceza';

/** Müşteriden gelen mesaj. Şikâyetler yanıt bekler. */
export interface InboxMessage {
  id: number;
  minute: number;
  kind: InboxKind;
  /** Müşteri (şirket) adı. */
  from: string;
  /** Mesajı yazan muhatap. */
  person: string;
  subject: string;
  body: string;
  read: boolean;
  contractId?: number;
  /** Yalnızca şikâyetlerde: yanıt durumu. */
  reply?: 'bekliyor' | 'ozur' | 'indirim' | 'temsilci' | 'yanitsiz';
}

/** Bir müşteriyle geçmiş: kaç iş yapıldı, kaçı iyi bitti, kaçı fesihle bitti. */
export interface ClientRecord {
  deals: number;
  good: number;
  bad: number;
  /** Küsen müşteri bu güne kadar teklif vermez. */
  bannedUntilDay: number;
}

/** Hikâyeli görev teklifi: hazırlık süresi sonunda başlayan, belirli süre yüksek talep getiren özel iş. */
export interface MissionOffer {
  id: number;
  defId: string;
  title: string;
  customer: string;
  story: string;
  profile: JobType;
  req: Resources;
  reward: number;
  prepDays: number;
  eventDays: number;
  expiresDay: number;
}

export interface ActiveMission extends Omit<MissionOffer, 'expiresDay'> {
  /** Etkinliğin başladığı ve bittiği dakika. */
  startMinute: number;
  endMinute: number;
  /** Etkinlik boyunca hizmet oranı birikimi. */
  serviceAcc: number;
  ticks: number;
  /** Etkinlik sırasında hizmetin yarının altına düştüğü adım sayısı. */
  downTicks: number;
}

export interface Incident {
  id: number;
  part: PartKind;
  rackId: number;
  serverId: number;
  startedMinute: number;
  /** false = belirti aşaması, true = parça arızalandı. */
  failed: boolean;
  /** Oyuncu doğru parçayı buldu mu? */
  diagnosed: boolean;
  /** Teknisyen çağrıldıysa işin biteceği dakika. */
  technicianEta: number | null;
}

export interface Company {
  name: string;
  /** COMPANY_COLORS içindeki anahtar. */
  color: string;
  /** COMPANY_LOGOS içindeki anahtar. */
  logo: string;
}

export interface ChronicleEntry {
  minute: number;
  kind: 'gorev' | 'kriz' | 'yorum' | 'donum';
  title: string;
  text: string;
}

export interface Memento {
  name: string;
  day: number;
  note: string;
}

export interface SavedTemplate {
  id: number;
  name: string;
  build: BuildParts;
}

export interface PowerState {
  /** Kesinti sürüyorsa başlangıç ve bitiş dakikası; yoksa 0. */
  outageStart: number;
  outageEnd: number;
  /** Bir sonraki kesintinin başlayacağı dakika ve süresi. */
  nextOutage: number;
  nextOutageMinutes: number;
  /** UPS şarjı (0–1). */
  upsCharge: number;
  /** Süren kesintide hizmet oranı birikimi (kesinti raporu için). */
  outageAcc: number;
  outageTicks: number;
}

export interface NetState {
  /** Seçili internet tarifesi (ISP_PLANS kimliği) ya da null. */
  plan: string | null;
  /** v1 kayıtlarından gelen tesis: raflar yerleşik hatla bağlı sayılır. */
  legacyUplink: boolean;
}

export interface Settings {
  /** Arıza araştırmada yardım seviyesi: 0 rehberli, 1 dengeli, 2 uzman. */
  hintLevel: 0 | 1 | 2;
  /** Arızalarda teknisyeni kendiliğinden çağır. */
  autoTechnician: boolean;
  /** Katalogda gerçek marka aileleri mi, kurgusal adlar mı görünsün. */
  realNames: boolean;
  /** Felaketler (yangın, su baskını, saldırı, hırsızlık) açık mı. */
  disasters: boolean;
}

/** Bir çalışanın kişisel durumu (rol başına bir kişi). */
export interface CrewMember {
  /** 0–100 */
  morale: number;
  pay: PayLevel;
  shift: ShiftId;
  /** Moralin istifa eşiğinin altında geçirdiği adım sayısı. */
  lowTicks: number;
  /** Son primin verildiği gün (hiç verilmediyse 0). */
  bonusDay: number;
}

export type HazardKind = 'yangin' | 'su' | 'ddos' | 'hirsiz';

/** Süren felaket. Hırsızlık anlık bir olaydır, burada tutulmaz. */
export interface ActiveHazard {
  kind: HazardKind;
  /** Yangın ve su baskınında etkilenen oda; saldırıda null. */
  roomId: string | null;
  /** Yangının çıktığı nesne. */
  objectId: number | null;
  startMinute: number;
  endMinute: number;
  /** Önlem (söndürme sistemi, pompa, güvenlik duvarı) felaketi karşıladı mı? */
  mitigated: boolean;
  /** Saldırı trafiği (Mbps); diğer felaketlerde 0. */
  mbps: number;
}

export interface HazardState {
  /** Felaketlerin kendi rastgele akışı (oyunun ana akışından ayrıdır). */
  seed: number;
  /** Bir sonraki felaketin başlayacağı dakika ve türü. */
  nextAt: number;
  nextKind: HazardKind;
  /** Yaklaşan felaket için uyarı verildi mi? */
  warned: boolean;
  active: ActiveHazard | null;
  /** Bugüne kadar yaşanan felaket sayısı. */
  count: number;
}

/** Araştırma durumu: tamamlanan konular ve (varsa) süren araştırma. */
export interface ResearchState {
  done: string[];
  active: { id: string; startMinute: number; endMinute: number } | null;
}

export type GameMode = 'kariyer' | 'serbest';

/** Bir rakip şirketin anlık durumu (tanımı RIVALS içindedir). */
export interface RivalCompany {
  id: string;
  /** Kapasite (çekirdek). */
  cpu: number;
  /** Müşteri memnuniyeti (0–100). */
  reputation: number;
}

/** Rakipler ve piyasa. Kendi rastgele akışını kullanır (oyunun ana akışından ayrıdır). */
export interface RivalState {
  seed: number;
  companies: RivalCompany[];
  /** Bir sonraki rakip olayının (yatırım, arıza, kampanya) günü. */
  nextEventDay: number;
  /** Süren piyasa etkisi: yeni tekliflerin gelir çarpanı ve biteceği gün. */
  market: { factor: number; untilDay: number; rivalId: string; kind: 'kampanya' | 'ariza' } | null;
  /** Oyuncunun en son bildirilen sırası. */
  lastRank: number;
}

export type ScenarioResult = 'suruyor' | 'kazanildi' | 'kaybedildi';

/** Oynanan senaryo (yoksa null): kimliği, sonucu ve sonucun belli olduğu gün. */
export interface ScenarioState {
  id: string;
  result: ScenarioResult;
  resultDay: number;
}

export interface DayLedger {
  day: number;
  income: number;
  electricityServers: number;
  electricityCooling: number;
  maintenance: number;
  facility: number;
  purchases: number;
  resale: number;
  repairs: number;
  penalties: number;
  bonuses: number;
  fees: number;
  energyKwh: number;
  /** İnternet tarifesi. */
  internet: number;
  /** Çalışan maaşları. */
  wages: number;
  /** Jeneratör yakıtı. */
  fuel: number;
}

export interface DayReport extends DayLedger {
  /** Gelir − işletme giderleri (yatırım hariç). */
  operatingNet: number;
  /** Günün tüm para hareketlerinin toplamı. */
  cashChange: number;
  endMoney: number;
  avgService: number;
  maxTemp: number;
  reputation: number;
}

export type Severity = 'info' | 'success' | 'warn' | 'danger';

export interface LogEntry {
  minute: number;
  severity: Severity;
  text: string;
  /** Bildirimle ilgili nesne (varsa): arayüz ona odaklanabilir. */
  objectId?: number;
}

export interface GameFlags {
  /** Simülasyon en az bir adım ilerledi. */
  started: boolean;
  /** En az bir sözleşme kabul edildi. */
  everAccepted: boolean;
  won: boolean;
  bankrupt: boolean;
  /** Kenar tetikli uyarılar için son durumlar. */
  powerAlert: boolean;
  serviceAlert: boolean;
  moneyAlert: boolean;
  netAlert: boolean;
  hotRacks: number[];
  /** İlk sunucu kuruldu mu (hatıra işareti için). */
  firstServerDone: boolean;
}

export interface GameState {
  version: number;
  /** Bu oyunun kimliği. Kayıt yuvasındaki oyunun aynı oyun olup olmadığını anlamak için kullanılır. */
  runId: number;
  mode: GameMode;
  /** Rastgele sayı üretecinin durumu (uint32). Kayıtla birlikte saklanır. */
  seed: number;
  nextId: number;
  money: number;
  /** Oyun başından beri geçen dakika. */
  minute: number;
  objects: PlacedObject[];
  /** Kare başına sıcaklık (°C), uzunluk = grid.w × grid.d, indeks = z × w + x. */
  temps: number[];
  contracts: ActiveContract[];
  offers: ContractOffer[];
  /** Tekliflerin elle yenilendiği son gün. */
  offersRefreshDay: number;
  reputation: number;
  ledger: DayLedger;
  /** Gün içi hizmet oranı ortalaması için birikim. */
  serviceAcc: number;
  serviceTicks: number;
  dayMaxTemp: number;
  history: DayReport[];
  log: LogEntry[];
  flags: GameFlags;
  company: Company;
  chronicle: ChronicleEntry[];
  mementos: Memento[];
  templates: SavedTemplate[];
  incidents: Incident[];
  missionOffer: MissionOffer | null;
  mission: ActiveMission | null;
  /** Bir sonraki görev teklifinin geleceği gün. */
  nextMissionDay: number;
  power: PowerState;
  net: NetState;
  settings: Settings;
  /** İşe alınmış çalışanların rolleri. */
  staff: StaffRole[];
  /** Çalışanların moral, maaş ve vardiya bilgisi (yalnızca işe alınmış roller). */
  crew: Partial<Record<StaffRole, CrewMember>>;
  /** Satın alınarak açılmış odaların kimlikleri. */
  unlocked: string[];
  /** Bakım teknisyeninin önleyici bakım için atandığı raf. */
  techRackId: number | null;
  research: ResearchState;
  hazards: HazardState;
  /** Müşterilerden gelen mesajlar (en yeni sonda). */
  inbox: InboxMessage[];
  /** Müşteri adı → o müşteriyle geçmiş. */
  clients: Record<string, ClientRecord>;
  /** Zorluk seviyesi (yeni oyunda seçilir). */
  difficulty: Difficulty;
  /** Tamamlanan kariyer hedefi aşaması sayısı (sıradaki hedefin sırası). */
  stage: number;
  /** Kazanılan başarımlar ve kazanıldıkları gün. */
  achievements: { id: string; day: number }[];
  /** Rakip şirketler ve piyasa etkileri. */
  rivals: RivalState;
  /** Oynanan senaryo; olağan oyunda null. */
  scenario: ScenarioState | null;
}

export type GameEvent =
  | { kind: 'dayEnd'; report: DayReport }
  | { kind: 'notice'; severity: Severity; text: string; objectId?: number }
  | { kind: 'won' }
  | { kind: 'bankrupt' }
  | { kind: 'outage'; phase: 'start' | 'generator' | 'end' }
  | { kind: 'stage'; index: number; title: string; final: boolean }
  | { kind: 'achievement'; id: string; title: string }
  | { kind: 'rank'; rank: number; previous: number }
  | { kind: 'scenario'; id: string; title: string; result: 'kazanildi' | 'kaybedildi'; day: number };

export type ActionResult =
  | { ok: true; state: GameState; message: string }
  | { ok: false; reason: string };
