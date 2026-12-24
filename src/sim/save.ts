/**
 * Kayıt biçimi, sürüm kontrolü, sürümler arası taşıma ve yükleme doğrulaması.
 * Yüklenen veri asla olduğu gibi kullanılmaz: her alan tek tek denetlenir,
 * yapısal bozukluk varsa anlaşılır bir hata mesajıyla reddedilir.
 *
 * Sürümler:
 *   v1 — ilk sürüm: dört hazır sunucu türü, üç kaynak (işlem, bellek, depolama).
 *   v2 — parçalardan toplanan sunucular, GPU ve ağ, görevler, arızalar, yedek güç, şirket kimliği.
 *   v3 — çalışan ayrıntıları, araştırma, felaketler ve güvenlik, müşteri mesajları. v2 kayıtları olduğu gibi açılır;
 *        eksik alanlar varsayılan değerlerini alır (taşıma hiçbir nesneyi, sözleşmeyi ya da parayı değiştirmez).
 * v1 kayıtları `MIGRATIONS[1]` ile v2'ye taşınır; taşıma hiçbir nesneyi, sözleşmeyi ya da parayı değiştirmez.
 */
import { buildCpuCount, evaluateBuild, LEGACY_SPECS } from './build';
import { findIsp, type BuildParts } from './catalog';
import { COMPANY_COLORS, COMPANY_LOGOS } from './company';
import { CONFIG, CREW, CUSTOMER_RULES, objectDef, STAFF_ROLES, ROOMS, type StaffRole } from './config';
import { newCrewMember } from './crew';
import { researchDef } from './research';
import { readHazardState } from './hazards';
import { readRivalState } from './rivals';
import { readScenario, scenarioMods } from './scenarios';
import { CAREER_STAGES, findAchievement, isDifficulty, MAIN_GOAL_INDEX } from './progress';
import { dayOf, emptyLedger, sanitizeState, scheduleOutage, remapTemps } from './engine';
import { PART_KINDS } from './faults';
import { footprintOf, inBounds, overlaps, type Footprint } from './grid';
import { clamp, safe } from './num';
import { createRng } from './rng';
import type {
  ActiveContract, ActiveMission, ChronicleEntry, ClientRecord, ContractOffer, DayLedger, DayReport, GameFlags, GameState, Incident,
  InboxKind, InboxMessage, JobType, LogEntry, Memento, MissionOffer, PartKind, PlacedObject, Resources, Rot, SavedTemplate, ServerSpec, ServerUnit,
  Severity,
} from './types';

export const SAVE_APP = 'servercore';

export interface SaveEnvelope {
  app: typeof SAVE_APP;
  version: number;
  savedAt: number;
  state: GameState;
}

export type LoadResult =
  | { ok: true; state: GameState; savedAt: number; migratedFrom: number | null }
  | { ok: false; error: string };

class SaveError extends Error {}

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function reqNumber(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new SaveError(`"${what}" alanı geçerli bir sayı değil.`);
  return v;
}

function reqInt(v: unknown, what: string): number {
  const n = reqNumber(v, what);
  if (!Number.isInteger(n)) throw new SaveError(`"${what}" alanı tam sayı olmalı.`);
  return n;
}

function str(v: unknown, fallback: string, max = 300): string {
  return typeof v === 'string' ? v.slice(0, max) : fallback;
}

const JOB_TYPES: readonly JobType[] = ['web', 'ai', 'oyun', 'video', 'yedek'];
const SEVERITIES: readonly Severity[] = ['info', 'success', 'warn', 'danger'];
const SLAS = [0.95, 0.99, 0.999];

// ---------------------------------------------------------------- v1 → v2 taşıma

const V1_PROFILE: Record<string, JobType> = { web: 'web', bellek: 'oyun', arsiv: 'yedek', analitik: 'web', render: 'video' };

function migrateV1(raw: unknown): unknown {
  if (!isObj(raw)) throw new SaveError('Oyun durumu eksik.');
  const s: Obj = structuredClone(raw);
  let anyServer = false;
  if (Array.isArray(s.objects)) {
    for (const o of s.objects) {
      if (!isObj(o) || !Array.isArray(o.servers)) continue;
      o.servers = o.servers.map((srv) => {
        if (!isObj(srv)) throw new SaveError('Sunucu listesinde bozuk bir kayıt var.');
        const type = str(srv.type, '');
        const spec = LEGACY_SPECS[type];
        if (!spec) throw new SaveError(`Bilinmeyen sunucu türü: "${type}".`);
        anyServer = true;
        return { id: srv.id, spec: { ...spec }, enabled: srv.enabled, health: srv.health, parts: { disk: 100, fan: 100, psu: 100 }, gen: 0 };
      });
    }
  }
  const upgradeReq = (c: unknown): void => {
    if (!isObj(c)) return;
    if (isObj(c.req)) {
      c.req.gpu = 0;
      c.req.net = 0;
    }
    c.profile = V1_PROFILE[str(c.profile, 'web')] ?? 'web';
    c.sla = 0.99;
  };
  if (Array.isArray(s.contracts)) s.contracts.forEach(upgradeReq);
  // Eski teklifler yeni kaynakları içermediği için düşürülür; ilk gün dönümünde yenileri gelir.
  s.offers = [];
  const minute = Math.max(0, safe(s.minute));
  const day = dayOf(minute);
  const outage = scheduleOutage(createRng(safe(s.seed, 1) ^ 0x5eed), minute, false);
  s.mode = 'kariyer';
  s.company = { name: 'Servercore Veri Merkezi', color: 'turkuaz', logo: 'katman' };
  s.chronicle = [{
    minute, kind: 'donum', title: 'Tesis yeni döneme geçti',
    text: 'Eski kayıt yeni sürüme taşındı. Raflar yerleşik hatla ağa bağlı sayılıyor; yeni sözleşmeler GPU ve ağ kapasitesi isteyebilir.',
  }];
  s.mementos = [];
  s.templates = [];
  s.incidents = [];
  s.missionOffer = null;
  s.mission = null;
  s.nextMissionDay = day + 2;
  s.power = { outageStart: 0, outageEnd: 0, nextOutage: outage.at, nextOutageMinutes: outage.minutes, upsCharge: 1, outageAcc: 0, outageTicks: 0 };
  s.net = { plan: null, legacyUplink: true };
  s.settings = { hintLevel: 0, autoTechnician: false, realNames: true };
  s.staff = [];
  s.techRackId = null;
  s.unlocked = [];
  if (isObj(s.flags)) {
    s.flags.netAlert = false;
    s.flags.firstServerDone = anyServer;
  }
  return s;
}

/** Eski sürümden bir sonrakine geçişler: anahtar = kaynak sürüm. */
/**
 * v3 → v4: odalar büyüdü ve ikinci sunucu salonu sağa kaydı. İlk üç odadaki nesnelerin yeri aynıdır;
 * ikinci salondakiler salonla birlikte kayar. Sıcaklık haritası okunurken `remapTemps` ile taşınır.
 */
function migrateV3(raw: unknown): unknown {
  if (!isObj(raw) || !Array.isArray(raw.objects)) return raw;
  const { hallX, hallShift } = CONFIG.oldLayout;
  const objects = (raw.objects as unknown[]).map((o) => (isObj(o) && typeof o.x === 'number' && o.x >= hallX ? { ...o, x: o.x + hallShift } : o));
  return { ...raw, objects };
}

// v4 → v5: bina iki katlı oldu. Nesnelerin yeri değişmez; sıcaklık haritası okunurken `remapTemps` zemin kata yerleştirir.
// v5 → v6: rakip şirketler ve senaryolar eklendi. Eski kayıtta rakipler oyunun gününe kadar büyütülerek kurulur.
const MIGRATIONS: Record<number, (state: unknown) => unknown> = { 1: migrateV1, 2: (state) => state, 3: migrateV3, 4: (state) => state, 5: (state) => state };

// ---------------------------------------------------------------- doğrulama

function readResources(v: unknown, what: string): Resources {
  if (!isObj(v)) throw new SaveError(`"${what}" eksik.`);
  return {
    cpu: Math.max(0, reqNumber(v.cpu, `${what}.cpu`)),
    gpu: Math.max(0, safe(v.gpu)),
    ram: Math.max(0, reqNumber(v.ram, `${what}.ram`)),
    storage: Math.max(0, reqNumber(v.storage, `${what}.storage`)),
    net: Math.max(0, safe(v.net)),
  };
}

function readBuild(v: unknown): BuildParts | null {
  if (!isObj(v)) return null;
  const build: BuildParts = {
    chassis: str(v.chassis, ''), board: str(v.board, ''), cpu: str(v.cpu, ''), ram: str(v.ram, ''),
    ramCount: Math.max(0, Math.round(safe(v.ramCount))), drive: str(v.drive, ''), driveCount: Math.max(0, Math.round(safe(v.driveCount))),
    gpu: typeof v.gpu === 'string' ? v.gpu : null, gpuCount: Math.max(0, Math.round(safe(v.gpuCount))),
    psu: str(v.psu, ''), cooling: typeof v.cooling === 'string' ? v.cooling : null,
  };
  // İşlemci sayısı: yazılmamışsa tek işlemci (alan eklenmez; eski kurulumlarla aynı biçim).
  const cpuCount = buildCpuCount({ cpuCount: typeof v.cpuCount === 'number' ? v.cpuCount : 1 });
  if (cpuCount > 1) build.cpuCount = cpuCount;
  return build;
}

function readSpec(v: unknown): ServerSpec {
  if (!isObj(v)) throw new SaveError('Bir sunucunun özellikleri eksik.');
  const slots = reqInt(v.slots, 'sunucu yuva sayısı');
  if (slots < 1 || slots > 8) throw new SaveError('Bir sunucunun yuva sayısı geçersiz.');
  return {
    name: str(v.name, 'Sunucu', 60),
    cpu: Math.max(0, reqNumber(v.cpu, 'sunucu işlem gücü')),
    gpu: Math.max(0, safe(v.gpu)),
    ram: Math.max(0, reqNumber(v.ram, 'sunucu belleği')),
    storage: Math.max(0, reqNumber(v.storage, 'sunucu depolaması')),
    powerKw: clamp(reqNumber(v.powerKw, 'sunucu güç tüketimi'), 0, 50),
    heatFactor: clamp(safe(v.heatFactor, 1), 0.2, 3),
    slots,
    price: Math.max(0, reqNumber(v.price, 'sunucu fiyatı')),
    redundantPsu: v.redundantPsu === true,
    hdd: v.hdd === true,
    build: readBuild(v.build),
  };
}

function readObjects(v: unknown): PlacedObject[] {
  if (!Array.isArray(v)) throw new SaveError('Nesne listesi eksik.');
  const out: PlacedObject[] = [];
  const prints: Footprint[] = [];
  const ids = new Set<number>();
  for (const raw of v) {
    if (!isObj(raw)) throw new SaveError('Nesne listesinde bozuk bir kayıt var.');
    const id = reqInt(raw.id, 'nesne kimliği');
    if (id <= 0 || ids.has(id)) throw new SaveError('Nesne kimlikleri çakışıyor.');
    const type = str(raw.type, '');
    const def = objectDef(type);
    if (!def) throw new SaveError(`Bilinmeyen nesne türü: "${type}".`);
    const x = reqInt(raw.x, 'nesne konumu');
    const z = reqInt(raw.z, 'nesne konumu');
    const rotRaw = reqInt(raw.rot, 'nesne yönü');
    if (rotRaw < 0 || rotRaw > 3) throw new SaveError('Nesne yönü geçersiz.');
    const fp = footprintOf(type, x, z, rotRaw as Rot);
    if (!fp || !inBounds(fp)) throw new SaveError('Bir nesne oda sınırlarının dışında.');
    if (prints.some((p) => overlaps(p, fp))) throw new SaveError('İki nesne aynı kareyi kaplıyor.');
    const servers: ServerUnit[] = [];
    if (def.kind === 'rack' && Array.isArray(raw.servers)) {
      let used = 0;
      for (const rs of raw.servers) {
        if (!isObj(rs)) throw new SaveError('Sunucu listesinde bozuk bir kayıt var.');
        const sid = reqInt(rs.id, 'sunucu kimliği');
        if (sid <= 0 || ids.has(sid)) throw new SaveError('Sunucu kimlikleri çakışıyor.');
        if (typeof rs.type === 'string' && !isObj(rs.spec)) throw new SaveError(`Bilinmeyen sunucu türü: "${rs.type}".`);
        const spec = readSpec(rs.spec);
        used += spec.slots;
        ids.add(sid);
        const parts = isObj(rs.parts) ? rs.parts : {};
        const unit: ServerUnit = {
          id: sid,
          spec,
          enabled: rs.enabled !== false,
          health: clamp(reqNumber(rs.health, 'sunucu sağlığı'), 0, 100),
          parts: {
            disk: clamp(safe(parts.disk, 100), 0, 100),
            fan: clamp(safe(parts.fan, 100), 0, 100),
            psu: clamp(safe(parts.psu, 100), 0, 100),
          },
          gen: Math.max(0, Math.round(safe(rs.gen))),
        };
        if (rs.first === true) unit.first = true;
        servers.push(unit);
      }
      if (used > safe(def.slots)) throw new SaveError('Bir rafta yuva sayısından fazla sunucu var.');
    }
    ids.add(id);
    prints.push(fp);
    const placed: PlacedObject = { id, type: type as PlacedObject['type'], x, z, rot: rotRaw as Rot, enabled: raw.enabled !== false, servers };
    if (typeof raw.uplink === 'number' && Number.isFinite(raw.uplink)) placed.uplink = Math.round(raw.uplink);
    out.push(placed);
  }
  return out;
}

function readContractBase(raw: Obj, what: string): Omit<ContractOffer, 'expiresDay'> {
  const profile = JOB_TYPES.includes(raw.profile as JobType) ? (raw.profile as JobType) : 'web';
  const sla = SLAS.includes(raw.sla as number) ? (raw.sla as number) : 0.99;
  return {
    id: reqInt(raw.id, `${what} kimliği`),
    customer: str(raw.customer, 'Müşteri'),
    blurb: str(raw.blurb, ''),
    profile,
    req: readResources(raw.req, `${what} gereksinimi`),
    dailyIncome: Math.max(0, reqNumber(raw.dailyIncome, `${what} geliri`)),
    durationDays: Math.max(1, reqInt(raw.durationDays, `${what} süresi`)),
    penalty: Math.max(0, reqNumber(raw.penalty, `${what} cezası`)),
    sla,
  };
}

function readContracts(v: unknown): ActiveContract[] {
  if (!Array.isArray(v)) throw new SaveError('Sözleşme listesi eksik.');
  return v.map((raw) => {
    if (!isObj(raw)) throw new SaveError('Sözleşme listesinde bozuk bir kayıt var.');
    const startMinute = Math.max(0, reqInt(raw.startMinute, 'sözleşme başlangıcı'));
    const endMinute = reqInt(raw.endMinute, 'sözleşme bitişi');
    if (endMinute <= startMinute) throw new SaveError('Bir sözleşmenin bitişi başlangıcından önce.');
    return {
      ...readContractBase(raw, 'sözleşme'),
      startMinute,
      endMinute,
      satisfaction: clamp(reqNumber(raw.satisfaction, 'memnuniyet'), 0, 100),
      earned: Math.max(0, reqNumber(raw.earned, 'sözleşme kazancı')),
      // Eski kayıtlardaki sözleşmeler başlamış sayılır: geriye dönük gecikme cezası kesilmez.
      started: raw.started !== false,
      lateTicks: Math.max(0, Math.round(safe(raw.lateTicks))),
      dayAcc: Math.max(0, safe(raw.dayAcc)),
      dayTicks: Math.max(0, Math.round(safe(raw.dayTicks))),
      shortTicks: Math.max(0, Math.round(safe(raw.shortTicks))),
      complainedDay: Math.max(0, Math.round(safe(raw.complainedDay))),
      ...(raw.loyal === true ? { loyal: true } : {}),
    };
  });
}

function readOffers(v: unknown): ContractOffer[] {
  if (!Array.isArray(v)) throw new SaveError('Teklif listesi eksik.');
  return v.slice(0, 12).map((raw) => {
    if (!isObj(raw)) throw new SaveError('Teklif listesinde bozuk bir kayıt var.');
    return { ...readContractBase(raw, 'teklif'), expiresDay: reqInt(raw.expiresDay, 'teklif son günü'), ...(raw.loyal === true ? { loyal: true } : {}) };
  });
}

function readMissionBase(raw: Obj): Omit<MissionOffer, 'expiresDay'> {
  return {
    id: reqInt(raw.id, 'görev kimliği'),
    defId: str(raw.defId, ''),
    title: str(raw.title, 'Görev', 80),
    customer: str(raw.customer, 'Müşteri', 80),
    story: str(raw.story, '', 600),
    profile: JOB_TYPES.includes(raw.profile as JobType) ? (raw.profile as JobType) : 'web',
    req: readResources(raw.req, 'görev gereksinimi'),
    reward: Math.max(0, reqNumber(raw.reward, 'görev ödülü')),
    prepDays: Math.max(0, reqInt(raw.prepDays, 'görev hazırlık süresi')),
    eventDays: Math.max(1, reqInt(raw.eventDays, 'görev süresi')),
  };
}

/** Görev kayıtları bozuksa oyun yine açılır; yalnızca görev düşer. */
function readMissionOffer(v: unknown): MissionOffer | null {
  if (!isObj(v)) return null;
  try {
    return { ...readMissionBase(v), expiresDay: reqInt(v.expiresDay, 'görev son günü') };
  } catch {
    return null;
  }
}

function readMission(v: unknown): ActiveMission | null {
  if (!isObj(v)) return null;
  try {
    const startMinute = Math.max(0, reqInt(v.startMinute, 'görev başlangıcı'));
    const endMinute = reqInt(v.endMinute, 'görev bitişi');
    if (endMinute <= startMinute) return null;
    return {
      ...readMissionBase(v), startMinute, endMinute,
      serviceAcc: Math.max(0, safe(v.serviceAcc)), ticks: Math.max(0, Math.round(safe(v.ticks))), downTicks: Math.max(0, Math.round(safe(v.downTicks))),
    };
  } catch {
    return null;
  }
}

const LEDGER_KEYS: readonly (keyof DayLedger)[] = [
  'income', 'electricityServers', 'electricityCooling', 'maintenance', 'facility', 'purchases', 'resale',
  'repairs', 'penalties', 'bonuses', 'fees', 'energyKwh', 'internet', 'fuel', 'wages',
];

function readLedger(v: unknown, day: number): DayLedger {
  const ledger = emptyLedger(day);
  if (!isObj(v)) return ledger;
  for (const key of LEDGER_KEYS) ledger[key] = Math.max(0, safe(v[key]));
  return ledger;
}

function readHistory(v: unknown): DayReport[] {
  if (!Array.isArray(v)) return [];
  const out: DayReport[] = [];
  for (const raw of v.slice(-CONFIG.limits.historyDays)) {
    if (!isObj(raw)) continue;
    const day = safe(raw.day, 0);
    if (!Number.isInteger(day) || day < 1) continue;
    out.push({
      ...readLedger(raw, day),
      operatingNet: safe(raw.operatingNet),
      cashChange: safe(raw.cashChange),
      endMoney: safe(raw.endMoney),
      avgService: clamp(safe(raw.avgService, 1), 0, 1),
      maxTemp: clamp(safe(raw.maxTemp, CONFIG.thermal.ambient), CONFIG.thermal.minTemp, CONFIG.thermal.maxTemp),
      reputation: clamp(safe(raw.reputation), 0, 100),
    });
  }
  return out;
}

function readLog(v: unknown): LogEntry[] {
  if (!Array.isArray(v)) return [];
  const out: LogEntry[] = [];
  for (const raw of v.slice(-CONFIG.limits.logEntries)) {
    if (!isObj(raw) || typeof raw.text !== 'string') continue;
    const severity = SEVERITIES.includes(raw.severity as Severity) ? (raw.severity as Severity) : 'info';
    const entry: LogEntry = { minute: Math.max(0, safe(raw.minute)), severity, text: raw.text.slice(0, 400) };
    if (Number.isInteger(raw.objectId)) entry.objectId = raw.objectId as number;
    out.push(entry);
  }
  return out;
}

function readFlags(v: unknown): GameFlags {
  const f = isObj(v) ? v : {};
  return {
    started: f.started === true,
    everAccepted: f.everAccepted === true,
    won: f.won === true,
    bankrupt: f.bankrupt === true,
    powerAlert: f.powerAlert === true,
    serviceAlert: f.serviceAlert === true,
    moneyAlert: f.moneyAlert === true,
    netAlert: f.netAlert === true,
    hotRacks: Array.isArray(f.hotRacks) ? f.hotRacks.filter((n): n is number => Number.isInteger(n)) : [],
    firstServerDone: f.firstServerDone === true,
  };
}

function readChronicle(v: unknown): ChronicleEntry[] {
  if (!Array.isArray(v)) return [];
  const kinds: ChronicleEntry['kind'][] = ['gorev', 'kriz', 'yorum', 'donum'];
  const out: ChronicleEntry[] = [];
  for (const raw of v.slice(-60)) {
    if (!isObj(raw) || typeof raw.title !== 'string') continue;
    out.push({
      minute: Math.max(0, safe(raw.minute)),
      kind: kinds.includes(raw.kind as ChronicleEntry['kind']) ? (raw.kind as ChronicleEntry['kind']) : 'donum',
      title: raw.title.slice(0, 120),
      text: str(raw.text, '', 400),
    });
  }
  return out;
}

function readMementos(v: unknown): Memento[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 12).filter(isObj).map((raw) => ({ name: str(raw.name, 'Sunucu', 60), day: Math.max(1, Math.round(safe(raw.day, 1))), note: str(raw.note, '', 160) }));
}

function readTemplates(v: unknown): SavedTemplate[] {
  if (!Array.isArray(v)) return [];
  const out: SavedTemplate[] = [];
  for (const raw of v.slice(0, 12)) {
    if (!isObj(raw) || !Number.isInteger(raw.id)) continue;
    const build = readBuild(raw.build);
    if (!build) continue;
    const name = str(raw.name, 'Şablon', 40);
    if (!evaluateBuild(build, name).ok) continue; // Katalog değiştiyse uyumsuz kalan şablon düşer.
    out.push({ id: raw.id as number, name, build });
  }
  return out;
}

function readIncidents(v: unknown, objects: readonly PlacedObject[]): Incident[] {
  if (!Array.isArray(v)) return [];
  const out: Incident[] = [];
  for (const raw of v.slice(0, 200)) {
    if (!isObj(raw) || !Number.isInteger(raw.id)) continue;
    const part = raw.part as PartKind;
    if (!PART_KINDS.includes(part)) continue;
    const rack = objects.find((o) => o.id === raw.rackId);
    if (!rack || !rack.servers.some((s) => s.id === raw.serverId)) continue;
    out.push({
      id: raw.id as number, part, rackId: rack.id, serverId: raw.serverId as number,
      startedMinute: Math.max(0, safe(raw.startedMinute)), failed: raw.failed === true, diagnosed: raw.diagnosed === true,
      technicianEta: typeof raw.technicianEta === 'number' && Number.isFinite(raw.technicianEta) ? raw.technicianEta : null,
    });
  }
  return out;
}

const INBOX_KINDS: readonly InboxKind[] = ['bilgi', 'sikayet', 'tesekkur', 'ceza'];
const REPLIES = ['bekliyor', 'ozur', 'indirim', 'temsilci', 'yanitsiz'] as const;

function readInbox(v: unknown): InboxMessage[] {
  if (!Array.isArray(v)) return [];
  const out: InboxMessage[] = [];
  for (const raw of v.slice(-CUSTOMER_RULES.inboxLimit)) {
    if (!isObj(raw) || !Number.isInteger(raw.id) || !INBOX_KINDS.includes(raw.kind as InboxKind)) continue;
    const message: InboxMessage = {
      id: raw.id as number, minute: Math.max(0, Math.round(safe(raw.minute))), kind: raw.kind as InboxKind,
      from: str(raw.from, 'Müşteri', 60), person: str(raw.person, 'Yetkili', 60), subject: str(raw.subject, '', 120), body: str(raw.body, '', 600),
      read: raw.read === true,
    };
    if (typeof raw.contractId === 'number' && Number.isInteger(raw.contractId)) message.contractId = raw.contractId;
    if (message.kind === 'sikayet') message.reply = (REPLIES as readonly string[]).includes(raw.reply as string) ? (raw.reply as InboxMessage['reply']) : 'yanitsiz';
    out.push(message);
  }
  return out;
}

function readClients(v: unknown): Record<string, ClientRecord> {
  if (!isObj(v)) return {};
  const out: Record<string, ClientRecord> = {};
  for (const [name, raw] of Object.entries(v).slice(0, 200)) {
    if (!isObj(raw) || name.length === 0 || name.length > 60) continue;
    const count = (x: unknown): number => Math.max(0, Math.round(safe(x)));
    out[name] = { deals: count(raw.deals), good: count(raw.good), bad: count(raw.bad), bannedUntilDay: count(raw.bannedUntilDay) };
  }
  return out;
}

/** Çalışan ayrıntıları: yalnızca ekipteki roller okunur; eksik ya da bozuk alanlar varsayılan değeri alır. */
function readCrew(v: unknown, staff: readonly StaffRole[]): GameState['crew'] {
  const raw = isObj(v) ? v : {};
  const out: GameState['crew'] = {};
  for (const role of staff) {
    const m = isObj(raw[role]) ? (raw[role] as Obj) : {};
    const base = newCrewMember();
    out[role] = {
      morale: clamp(safe(m.morale, base.morale), 0, 100),
      pay: typeof m.pay === 'string' && m.pay in CREW.pay ? (m.pay as keyof typeof CREW.pay) : base.pay,
      shift: typeof m.shift === 'string' && m.shift in CREW.shift ? (m.shift as keyof typeof CREW.shift) : base.shift,
      lowTicks: Math.max(0, Math.round(safe(m.lowTicks))),
      bonusDay: Math.max(0, Math.round(safe(m.bonusDay))),
    };
  }
  return out;
}

/** Araştırma durumu: tanınmayan, yinelenen ya da ön koşulu eksik konular atılır. */
function readResearch(v: unknown, minute: number): GameState['research'] {
  const raw = isObj(v) ? v : {};
  const done: string[] = [];
  for (const id of Array.isArray(raw.done) ? raw.done : []) {
    const def = typeof id === 'string' ? researchDef(id) : undefined;
    if (!def || done.includes(def.id)) continue;
    if (def.requires && !done.includes(def.requires)) continue;
    done.push(def.id);
  }
  const a = isObj(raw.active) ? raw.active : null;
  const def = a && typeof a.id === 'string' ? researchDef(a.id) : undefined;
  let active: GameState['research']['active'] = null;
  if (a && def && !done.includes(def.id) && (!def.requires || done.includes(def.requires))) {
    const startMinute = Math.max(0, Math.round(safe(a.startMinute, minute)));
    const endMinute = Math.round(safe(a.endMinute, startMinute + def.days * 1440));
    active = { id: def.id, startMinute, endMinute: Math.max(startMinute, endMinute) };
  }
  return { done, active };
}

/** Ham veriden doğrulanmış bir oyun durumu üretir; yapısal hata varsa SaveError fırlatır. */
function readState(raw: unknown): GameState {
  if (!isObj(raw)) throw new SaveError('Oyun durumu eksik.');
  const objects = readObjects(raw.objects);
  const contracts = readContracts(raw.contracts);
  const offers = readOffers(raw.offers);
  const missionOffer = readMissionOffer(raw.missionOffer);
  const mission = readMission(raw.mission);
  const templates = readTemplates(raw.templates);
  const incidents = readIncidents(raw.incidents, objects);
  const inbox = readInbox(raw.inbox);
  const tick = CONFIG.time.tickMinutes;
  const minute = Math.max(0, Math.round(reqNumber(raw.minute, 'oyun zamanı') / tick) * tick);
  let maxId = 0;
  for (const o of objects) {
    maxId = Math.max(maxId, o.id);
    for (const s of o.servers) maxId = Math.max(maxId, s.id);
  }
  for (const c of contracts) maxId = Math.max(maxId, c.id);
  for (const o of offers) maxId = Math.max(maxId, o.id);
  for (const t of templates) maxId = Math.max(maxId, t.id);
  for (const i of incidents) maxId = Math.max(maxId, i.id);
  for (const m of inbox) maxId = Math.max(maxId, m.id);
  if (missionOffer) maxId = Math.max(maxId, missionOffer.id);
  if (mission) maxId = Math.max(maxId, mission.id);
  const cells = CONFIG.grid.w * CONFIG.grid.d;
  // İkinci salon eklenmeden önceki kayıtların sıcaklık haritası yeni ızgaraya taşınır.
  const temps =
    Array.isArray(raw.temps) && raw.temps.length === cells
      ? raw.temps.map((t) => safe(t, CONFIG.thermal.ambient))
      : remapTemps(raw.temps);
  const company = isObj(raw.company) ? raw.company : {};
  const power = isObj(raw.power) ? raw.power : {};
  const net = isObj(raw.net) ? raw.net : {};
  const settings = isObj(raw.settings) ? raw.settings : {};
  const seed = safe(raw.seed, 1) >>> 0;
  const outageStart = Math.max(0, Math.round(safe(power.outageStart)));
  const outageEnd = Math.max(0, Math.round(safe(power.outageEnd)));
  let nextOutage = Math.round(safe(power.nextOutage, -1));
  let nextOutageMinutes = Math.round(safe(power.nextOutageMinutes, 120));
  if (nextOutage <= minute && !(outageEnd > minute)) {
    const planned = scheduleOutage(createRng(seed ^ 0x5eed), minute, false, scenarioMods({ scenario: readScenario(raw.scenario) }).outageGap);
    nextOutage = planned.at;
    nextOutageMinutes = planned.minutes;
  }
  const hint = settings.hintLevel === 1 || settings.hintLevel === 2 ? settings.hintLevel : 0;
  // Ekipler: aynı rol birden çok kez yer alabilir (rol başına sınırla); bilinmeyen roller atılır.
  const staff: StaffRole[] = [];
  if (Array.isArray(raw.staff)) {
    for (const item of raw.staff as unknown[]) {
      const role = STAFF_ROLES.find((r) => r === item);
      if (role && staff.filter((r) => r === role).length < CREW.maxPerRole) staff.push(role);
    }
  }
  const state: GameState = {
    version: CONFIG.saveVersion,
    runId: safe(raw.runId, 0) >>> 0,
    mode: raw.mode === 'serbest' ? 'serbest' : 'kariyer',
    seed,
    nextId: Math.max(maxId + 1, Number.isInteger(raw.nextId) ? (raw.nextId as number) : 1),
    money: reqNumber(raw.money, 'kasa'),
    minute,
    objects,
    temps,
    contracts,
    offers,
    offersRefreshDay: Math.max(0, Math.round(safe(raw.offersRefreshDay))),
    reputation: clamp(reqNumber(raw.reputation, 'itibar'), 0, 100),
    ledger: readLedger(raw.ledger, dayOf(minute)),
    serviceAcc: Math.max(0, safe(raw.serviceAcc)),
    serviceTicks: Math.max(0, Math.round(safe(raw.serviceTicks))),
    dayMaxTemp: clamp(safe(raw.dayMaxTemp, CONFIG.thermal.ambient), CONFIG.thermal.minTemp, CONFIG.thermal.maxTemp),
    history: readHistory(raw.history),
    log: readLog(raw.log),
    flags: readFlags(raw.flags),
    company: {
      name: str(company.name, 'Servercore Veri Merkezi', 28) || 'Servercore Veri Merkezi',
      color: typeof company.color === 'string' && COMPANY_COLORS[company.color] ? company.color : 'turkuaz',
      logo: typeof company.logo === 'string' && COMPANY_LOGOS[company.logo] ? company.logo : 'katman',
    },
    chronicle: readChronicle(raw.chronicle),
    mementos: readMementos(raw.mementos),
    templates,
    incidents,
    missionOffer,
    mission,
    nextMissionDay: Math.max(1, Math.round(safe(raw.nextMissionDay, CONFIG.missions.firstDay))),
    power: {
      outageStart, outageEnd: outageEnd > outageStart ? outageEnd : 0, nextOutage, nextOutageMinutes: Math.max(tick, nextOutageMinutes),
      upsCharge: clamp(safe(power.upsCharge, 1), 0, 1), outageAcc: Math.max(0, safe(power.outageAcc)), outageTicks: Math.max(0, Math.round(safe(power.outageTicks))),
    },
    net: { plan: findIsp(typeof net.plan === 'string' ? net.plan : null)?.id ?? null, legacyUplink: net.legacyUplink === true },
    settings: { hintLevel: hint, autoTechnician: settings.autoTechnician === true, realNames: true, disasters: settings.disasters !== false },
    // Eski kayıtlarda çalışan listesi yoktur: boş ekip olarak açılır.
    staff,
    crew: readCrew(raw.crew, staff),
    techRackId: null,
    research: readResearch(raw.research, minute),
    hazards: readHazardState(raw.hazards, seed, minute, objects),
    inbox,
    clients: readClients(raw.clients),
    difficulty: isDifficulty(raw.difficulty) ? raw.difficulty : 'normal',
    stage: readStage(raw.stage, readFlags(raw.flags).won),
    achievements: readAchievements(raw.achievements),
    rivals: readRivalState(raw.rivals, seed, minute),
    scenario: readScenario(raw.scenario),
    unlocked: Array.isArray(raw.unlocked) ? ROOMS.filter((r) => r.price !== undefined && (raw.unlocked as unknown[]).includes(r.id)).map((r) => r.id) : [],
  };
  const known = new Set(objects.map((o) => o.id));
  // Silinmiş nesnelere işaret eden atamalar temizlenir.
  state.techRackId = typeof raw.techRackId === 'number' && known.has(raw.techRackId) ? raw.techRackId : null;
  for (const o of state.objects) if (o.uplink !== undefined && !known.has(o.uplink)) delete o.uplink;
  state.flags.hotRacks = state.flags.hotRacks.filter((id) => known.has(id));
  sanitizeState(state);
  return state;
}

/** Tamamlanan hedef aşaması. Bu alanı taşımayan eski kayıtlarda: kazanılmışsa hepsi, değilse baştan. */
function readStage(raw: unknown, won: boolean): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return won ? MAIN_GOAL_INDEX + 1 : 0;
  const stage = clamp(Math.floor(raw), 0, CAREER_STAGES.length);
  // Ana hedef aşılmışsa oyun kazanılmıştır; kazanılmamış oyunda ana hedefin ötesi görünemez.
  return won ? Math.max(stage, MAIN_GOAL_INDEX + 1) : Math.min(stage, MAIN_GOAL_INDEX);
}

function readAchievements(raw: unknown): { id: string; day: number }[] {
  if (!Array.isArray(raw)) return [];
  const out: { id: string; day: number }[] = [];
  for (const item of raw as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, day } = item as { id?: unknown; day?: unknown };
    if (typeof id !== 'string' || !findAchievement(id) || out.some((a) => a.id === id)) continue;
    out.push({ id, day: typeof day === 'number' && Number.isFinite(day) ? Math.max(1, Math.floor(day)) : 1 });
  }
  return out;
}

export function serializeSave(state: GameState, savedAt: number = Date.now()): string {
  const envelope: SaveEnvelope = { app: SAVE_APP, version: CONFIG.saveVersion, savedAt, state };
  return JSON.stringify(envelope);
}

export function parseSave(text: string | null | undefined): LoadResult {
  if (typeof text !== 'string' || text.trim() === '') return { ok: false, error: 'Kayıt boş.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'Kayıt okunamadı: veri bozulmuş (geçerli JSON değil).' };
  }
  if (!isObj(data) || data.app !== SAVE_APP) return { ok: false, error: 'Bu veri bir SERVERCORE kaydı değil.' };
  const version = data.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, error: 'Kayıt sürümü okunamadı.' };
  }
  if (version > CONFIG.saveVersion) {
    return {
      ok: false,
      error: `Bu kayıt oyunun daha yeni bir sürümüyle (v${version}) oluşturulmuş; bu sürüm (v${CONFIG.saveVersion}) açamıyor.`,
    };
  }
  let raw: unknown = data.state;
  try {
    for (let v = version; v < CONFIG.saveVersion; v++) {
      const migrate = MIGRATIONS[v];
      if (!migrate) return { ok: false, error: `v${version} sürümündeki kayıtlar artık desteklenmiyor.` };
      raw = migrate(raw);
    }
    return { ok: true, state: readState(raw), savedAt: Math.max(0, safe(data.savedAt)), migratedFrom: version < CONFIG.saveVersion ? version : null };
  } catch (err) {
    const detail = err instanceof SaveError ? err.message : 'beklenmeyen bir yapı.';
    return { ok: false, error: `Kayıt bozuk: ${detail}` };
  }
}
