/**
 * Simülasyon çekirdeği: türetilmiş değerler (Snapshot) ve tek adım ilerleme (stepTick).
 * Buradaki her şey saf fonksiyondur: aynı durum → aynı sonuç. Çizim ve arayüz bu dosyayı bilmez.
 */
import { findIsp } from './catalog';
import { cellName, CONFIG, DIFFICULTIES, HAZARDS, objectDef, TICK_DAYS, TICK_HOURS, STAFF, type Difficulty, type StaffRole, ROOM_MAP, STAFF_EFFECTS, ROOMS } from './config';
import {
  contractService, demandOf, effectiveCapacity, installedCapacity, isRack, isRunning, nominalCapacity, serviceInfo,
  usedSlots, utilization, RESOURCE_LABEL, type ResourceKey, type ResourceRatios, addResources, previewService } from './capacity';
import { completionReputationDelta, fillOffers, nextSatisfaction, activate } from './contracts';
import { incidentText, PART_KINDS, wearPerTick, replaceCost } from './faults';
import { objectFootprint } from './grid';
import { generateMission, GRADE_LABEL, MISSION_DEFS, missionDef, missionOutcome } from './missions';
import { networkProblem, networkSummary, type NetSummary } from './network';
import { clamp, ratio, roundMoney, safe } from './num';
import { isOutage, powerSummary, serverDrawKw, type PowerSummary } from './power';
import { createRng } from './rng';
import { headCount, opsRoomTemp, scaleEffect, staffEfficiency, staffWage, stepCrew, teamFactor } from './crew';
import { researchMods, solarDailyKwh, stepResearch } from './research';
import { blockedNames, closeCustomerDay, contractCancelled, contractCompleted, loyalNames, trackContract, welcomeMessage } from './customers';
import { ddosResidualMbps, ddosUsableShare, fireOrigin, newHazardState, offlineObjectIds, stepHazards } from './hazards';
import { checkAchievements, findAchievement, stepStages } from './progress';
import { marketFactor, newRivalState, stepRivalsDay } from './rivals';
import { findScenario, scenarioMods, stepScenario } from './scenarios';
import {
  footprintTemperature, healthLossPerHour, relaxTemperatures, roomTemperature, targetTemperatures, tempBand,
  tempPerformance, type CoolSource, type HeatSource, type TempBand,
} from './thermal';
import type {
  ActiveHazard, ChronicleEntry, DayLedger, DayReport, GameEvent, GameMode, GameState, PlacedObject, Resources, Severity, ContractOffer } from './types';

export const FREE_MODE_MONEY = 9_999_999;

export interface RackInfo {
  id: number;
  temp: number;
  band: TempBand;
  heatKw: number;
  powerKw: number;
  slots: number;
  usedSlots: number;
  running: number;
  failed: number;
  /** Sıcaklık kaynaklı performans çarpanı. */
  thermalPerf: number;
  /** Ağa bağlı mı? */
  connected: boolean;
}

export interface Snapshot {
  day: number;
  minuteOfDay: number;
  installed: Resources;
  nominal: Resources;
  effective: Resources;
  demand: Resources;
  /** Çalışan sunucuların ortalama yükü (0–1). */
  load: number;
  /** Gelire göre ağırlıklı ortalama hizmet oranı (0–1). */
  service: number;
  /** Talep / etkin kapasite; 1'in üstü aşırı yük. */
  pressure: number;
  bottleneck: ResourceKey | null;
  ratios: ResourceRatios;
  /** Sözleşme kimliği → o sözleşmenin aldığı hizmet oranı. */
  contractService: Record<number, number>;
  missionActive: boolean;
  missionService: number;
  power: PowerSummary;
  net: NetSummary;
  netProblem: string | null;
  heatKw: number;
  coolingKw: number;
  roomTemp: number;
  racks: Record<number, RackInfo>;
  maxRackTemp: number;
  hottestRackId: number | null;
  serverCount: number;
  runningServers: number;
  failedServers: number;
  /** Açık arıza ve uyarı sayısı (parça arızaları, sıcak raflar, güç, ağ). */
  alertCount: number;
  dailyIncome: number;
  dailyElectricity: number;
  dailyMaintenance: number;
  dailyFacility: number;
  dailyInternet: number;
  dailyWages: number;
  /** Güç üniteleri, UPS, jeneratör ve masaların ürettiği ısı (kW). */
  infraHeatKw: number;
  /** Operasyon odasının ortalama sıcaklığı (°C): çalışanların moralini ve verimini etkiler. */
  opsTemp: number;
  /** Rol → şu anki verim (0 = vardiya dışında). Yalnızca ekipteki roller. */
  staffEff: Partial<Record<StaffRole, number>>;
  /** Süren felaket (yoksa null). */
  hazard: ActiveHazard | null;
  /** Felaket yüzünden şu an çalışmayan nesneler. */
  offlineIds: number[];
  /** Güvenlik duvarının süzemediği saldırı trafiği (Mbps). */
  ddosMbps: number;
  dailyNet: number;
  heatSources: HeatSource[];
  coolSources: CoolSource[];
}

/** Henüz satın alınmamış (kilitli) odaların kimlikleri. */
export function lockedRooms(state: Pick<GameState, 'unlocked'>): string[] {
  const open = Array.isArray(state.unlocked) ? state.unlocked : [];
  return ROOMS.filter((r) => r.price !== undefined && !open.includes(r.id)).map((r) => r.id);
}

/**
 * Eski ızgaralardan gelen sıcaklık haritasını yeni ızgaraya taşır: 14×10 (ilk sürümler), 24×10 (v2–v3) ve tek katlı 28×14 (v4).
 * Eski dar düzenlerde ikinci salonun kareleri salonla birlikte sağa kayar; yeni kareler (üst kat dahil) ve tanınmayan boyuttaki
 * haritalar ortam sıcaklığıyla başlar.
 */
export function remapTemps(old: unknown): number[] {
  const { w, d } = CONFIG.grid;
  const out = new Array<number>(w * d).fill(CONFIG.thermal.ambient);
  if (!Array.isArray(old)) return out;
  const L = CONFIG.oldLayout;
  const layouts = [
    { w: CONFIG.legacyGridW, d: L.d, shift: true },
    { w: L.w, d: L.d, shift: true },
    { w: CONFIG.floorW, d: CONFIG.grid.d, shift: false },
  ];
  const from = layouts.find((l) => old.length === l.w * l.d);
  if (!from) return out;
  for (let z = 0; z < from.d; z++) {
    for (let x = 0; x < from.w; x++) out[z * w + (from.shift && x >= L.hallX ? x + L.hallShift : x)] = safe(old[z * from.w + x], CONFIG.thermal.ambient);
  }
  return out;
}

export function staffOf(state: Pick<GameState, 'staff'>): StaffRole[] {
  return Array.isArray(state.staff) ? state.staff.filter((role) => role in STAFF) : [];
}

export function hasStaff(state: Pick<GameState, 'staff'>, role: StaffRole): boolean {
  return staffOf(state).includes(role);
}

type CrewView = Pick<GameState, 'staff' | 'crew' | 'temps' | 'minute'>;

/** Şebeke elektriğinin birim fiyatı; enerji mühendisi (vardiyasındayken, verimi ölçüsünde) faturayı düşürür. */
export function electricityPrice(state: CrewView): number {
  return CONFIG.economy.electricityPrice * scaleEffect(STAFF_EFFECTS.electricityFactor, staffEfficiency(state, 'enerji'));
}

/** Teknisyenin arızayı giderme süresi: kadrolu bakım teknisyeni (tam verimde) iki kat hızlıdır. */
export function technicianMinutes(state: CrewView): number {
  const eff = staffEfficiency(state, 'teknisyen');
  // Tek teknisyen en çok iki kat hızlıdır; ekip büyüdükçe sınır da yükselir.
  const cap = Math.max(1, teamFactor(headCount(state, 'teknisyen')));
  return eff > 0 ? CONFIG.economy.technicianMinutes / (1 + Math.min(cap, eff)) : CONFIG.economy.technicianMinutes;
}

/** Kadrolu bakım teknisyeni şu an iş başında mı? */
export function technicianOnDuty(state: CrewView): boolean {
  return staffEfficiency(state, 'teknisyen') > 0;
}

/** Teklifi sözleşmeye çevirir (durumu yerinde değiştirir). Oyuncu da satış temsilcisi de bunu kullanır. */
export function signOffer(state: GameState, offerId: number): ContractOffer | null {
  const index = state.offers.findIndex((o) => o.id === offerId);
  const offer = state.offers[index];
  if (!offer) return null;
  state.offers.splice(index, 1);
  const contract = activate(offer, state.minute);
  state.contracts.push(contract);
  state.flags.everAccepted = true;
  welcomeMessage(state, contract);
  return offer;
}

export function dayOf(minute: number): number {
  return Math.floor(Math.max(0, safe(minute)) / 1440) + 1;
}

export function minuteOfDay(minute: number): number {
  return Math.max(0, safe(minute)) % 1440;
}

export function emptyLedger(day: number): DayLedger {
  return {
    day, income: 0, electricityServers: 0, electricityCooling: 0, maintenance: 0, facility: 0,
    purchases: 0, resale: 0, repairs: 0, penalties: 0, bonuses: 0, fees: 0, energyKwh: 0, internet: 0, fuel: 0, wages: 0,
  };
}

export function ledgerOperatingNet(l: DayLedger): number {
  return (
    l.income + l.bonuses - l.electricityServers - l.electricityCooling - l.maintenance - l.facility -
    l.penalties - l.repairs - l.fees - safe(l.internet) - safe(l.fuel) - safe(l.wages)
  );
}

export function ledgerCashChange(l: DayLedger): number {
  return ledgerOperatingNet(l) - l.purchases + l.resale;
}

export function dailyMaintenance(objects: readonly PlacedObject[], factor = 1): number {
  let total = 0;
  for (const obj of objects) {
    total += safe(objectDef(obj.type)?.maintenance);
    for (const s of obj.servers) total += safe(s.spec.price) * CONFIG.economy.serverMaintenanceRatio;
  }
  return total * safe(factor, 1);
}

/** "Tam Boy Raf C4" gibi, ızgara konumunu içeren okunur ad. */
export function objectLabel(obj: PlacedObject): string {
  const name = objectDef(obj.type)?.name ?? 'Nesne';
  return `${name} ${cellName(obj.x, obj.z)}`;
}

/** `gapFactor` kesintiler arasındaki süreyi ölçekler (senaryolarda 1'den küçük olabilir); rastgele sayı tüketimini değiştirmez. */
export function scheduleOutage(seedRng: ReturnType<typeof createRng>, fromMinute: number, first: boolean, gapFactor = 1): { at: number; minutes: number } {
  const O = CONFIG.outage;
  const tick = CONFIG.time.tickMinutes;
  const factor = safe(gapFactor, 1) > 0 ? safe(gapFactor, 1) : 1;
  const gapDays = (first ? O.firstAfterDays + seedRng.range(0, 4) : seedRng.range(O.minGapDays, O.maxGapDays)) * factor;
  const at = Math.round((fromMinute + gapDays * 1440) / tick) * tick;
  const minutes = Math.round(seedRng.range(O.minMinutes, O.maxMinutes) / tick) * tick;
  return { at, minutes };
}

export interface NewGameOptions {
  mode?: GameMode;
  /** Zorluk seviyesi; verilmezse normal. Serbest modda başlangıç parasını etkilemez. */
  difficulty?: Difficulty;
  companyName?: string;
  color?: string;
  logo?: string;
}

export function createNewGame(seed = 20261220, options: NewGameOptions = {}): GameState {
  const rng = createRng(seed);
  const cells = CONFIG.grid.w * CONFIG.grid.d;
  const filled = fillOffers(rng, [], [], 1, { day: 1, nominalCpu: 0, nominalGpu: 0, reputation: CONFIG.economy.startReputation });
  const outage = scheduleOutage(rng, 0, true);
  const mode: GameMode = options.mode ?? 'kariyer';
  const difficulty: Difficulty = options.difficulty && DIFFICULTIES[options.difficulty] ? options.difficulty : 'normal';
  return {
    version: CONFIG.saveVersion,
    runId: seed >>> 0,
    mode,
    seed: rng.state(),
    nextId: filled.nextId,
    money: mode === 'serbest' ? FREE_MODE_MONEY : DIFFICULTIES[difficulty].startMoney,
    minute: 0,
    objects: [],
    temps: new Array<number>(cells).fill(CONFIG.thermal.ambient),
    contracts: [],
    offers: filled.offers,
    offersRefreshDay: 0,
    reputation: CONFIG.economy.startReputation,
    ledger: emptyLedger(1),
    serviceAcc: 0,
    serviceTicks: 0,
    dayMaxTemp: CONFIG.thermal.ambient,
    history: [],
    log: [],
    flags: {
      started: false, everAccepted: false, won: false, bankrupt: false,
      powerAlert: false, serviceAlert: false, moneyAlert: false, netAlert: false, hotRacks: [], firstServerDone: false,
    },
    company: {
      name: (options.companyName ?? '').trim().slice(0, 28) || 'Servercore Veri Merkezi',
      color: options.color ?? 'turkuaz',
      logo: options.logo ?? 'katman',
    },
    chronicle: [],
    mementos: [],
    templates: [],
    incidents: [],
    missionOffer: null,
    mission: null,
    nextMissionDay: CONFIG.missions.firstDay,
    power: { outageStart: 0, outageEnd: 0, nextOutage: outage.at, nextOutageMinutes: outage.minutes, upsCharge: 1, outageAcc: 0, outageTicks: 0 },
    net: { plan: null, legacyUplink: false },
    settings: { hintLevel: 0, autoTechnician: false, realNames: true, disasters: true },
    staff: [],
    crew: {},
    unlocked: [],
    techRackId: null,
    research: { done: [], active: null },
    hazards: newHazardState(seed, 0, true, DIFFICULTIES[difficulty].hazardGap),
    inbox: [],
    clients: {},
    difficulty,
    stage: 0,
    achievements: [],
    rivals: newRivalState(seed),
    scenario: null,
  };
}

export function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

export function missionRunning(state: GameState): boolean {
  const m = state.mission;
  return !!m && state.minute >= m.startMinute && state.minute < m.endMinute;
}

export function computeSnapshot(state: GameState): Snapshot {
  // Su altındaki ya da yanan altyapı cihazları güç, ağ ve soğutma hesabına girmez.
  const offlineIds = offlineObjectIds(state);
  const objects = offlineIds.length > 0 ? state.objects.filter((o) => !offlineIds.includes(o.id)) : state.objects;
  const net = networkSummary(objects, state.net);
  const ddosMbps = ddosResidualMbps(state, objects);
  if (ddosMbps > 0) net.capacityMbps *= ddosUsableShare(ddosMbps, net.capacityMbps);
  const connected = (rack: PlacedObject): boolean => net.links[rack.id] !== null && net.links[rack.id] !== undefined;
  const missionActive = missionRunning(state);
  const demand = demandOf(state.contracts, missionActive && state.mission ? state.mission.req : null);
  const nominal = nominalCapacity(objects, connected);
  const installed = installedCapacity(objects);
  const load = utilization(demand, nominal);
  // Güç üniteleri bulundukları karenin sıcaklığına göre kısılır (30 °C üstünde).
  const derate = (o: PlacedObject): number => tempPerformance(footprintTemperature(state.temps, objectFootprint(o)));
  const mods = researchMods(state);
  const power = powerSummary(objects, load, state.power, state.minute, derate, mods);
  const rackTemp = (o: PlacedObject): number => footprintTemperature(state.temps, objectFootprint(o));
  const effective = effectiveCapacity(objects, rackTemp, power.factor, connected, net.capacityMbps);
  const service = serviceInfo(demand, effective);

  const racks: Record<number, RackInfo> = {};
  const heatSources: HeatSource[] = [];
  const coolSources: CoolSource[] = [];
  let heatKw = 0;
  let coolingKw = 0;
  let maxRackTemp = -Infinity;
  let hottestRackId: number | null = null;
  let serverCount = 0;
  let runningServers = 0;
  let failedServers = 0;
  let hotRacks = 0;

  for (const obj of objects) {
    const def = objectDef(obj.type);
    if (!def) continue;
    const fp = objectFootprint(obj);
    if (def.kind === 'cooler') {
      if (obj.enabled) {
        const kw = safe(def.coolingKw) * power.factor * mods.cooling;
        coolingKw += kw;
        coolSources.push({ fp, kw, radius: safe(def.radius, 1) });
      }
      continue;
    }
    if (def.kind !== 'rack') continue;
    let rackHeat = 0;
    let rackPower = 0;
    let running = 0;
    let failed = 0;
    for (const s of obj.servers) {
      serverCount++;
      if (safe(s.health) <= 0) failed++;
      if (isRunning(s)) {
        running++;
        const draw = serverDrawKw(s.spec, load) * power.factor * mods.serverDraw;
        rackPower += draw;
        rackHeat += draw * safe(s.spec.heatFactor, 1) * (safe(s.parts.fan, 100) <= 0 ? CONFIG.faults.fanFailHeat : 1) * mods.serverHeat;
      }
    }
    runningServers += running;
    failedServers += failed;
    const temp = rackTemp(obj);
    const band = tempBand(temp);
    if (running > 0 && (band === 'hot' || band === 'critical')) hotRacks++;
    racks[obj.id] = {
      id: obj.id, temp, band, heatKw: rackHeat, powerKw: rackPower, slots: safe(def.slots),
      usedSlots: usedSlots(obj), running, failed, thermalPerf: tempPerformance(temp), connected: connected(obj),
    };
    if (rackHeat > 0) {
      heatKw += rackHeat;
      heatSources.push({ fp, kw: rackHeat });
    }
    if (temp > maxRackTemp) {
      maxRackTemp = temp;
      hottestRackId = obj.id;
    }
  }

  // Altyapı ısısı: güç üniteleri, UPS, jeneratör ve dolu masalar bulundukları odayı ısıtır.
  const IH = CONFIG.infraHeat;
  const pduTotal = objects.reduce((sum, o) => sum + safe(objectDef(o.type)?.capacityKw), 0);
  const upsCount = objects.filter((o) => o.type === 'ups').length;
  const genTotal = objects.reduce((sum, o) => sum + (objectDef(o.type)?.kind === 'generator' ? safe(objectDef(o.type)?.backupKw) : 0), 0);
  let desksLeft = staffOf(state).length;
  let infraHeatKw = 0;
  for (const obj of objects) {
    const def = objectDef(obj.type);
    if (!def) continue;
    let kw = 0;
    if (def.kind === 'pdu' && pduTotal > 0) kw = IH.pduLoss * power.gridKw * (safe(def.capacityKw) / pduTotal);
    else if (def.kind === 'ups') kw = IH.upsStandbyKw + (upsCount > 0 ? (IH.upsLoss * power.upsKw) / upsCount : 0);
    else if (def.kind === 'generator' && genTotal > 0) kw = IH.generatorLoss * power.generatorKw * (safe(def.backupKw) / genTotal);
    if (kw > 0) kw *= mods.infraHeat;
    if (def.kind === 'desk' && desksLeft > 0) { kw = IH.deskKw; desksLeft--; }
    if (kw > 0) {
      infraHeatKw += kw;
      heatSources.push({ fp: objectFootprint(obj), kw });
    }
  }
  const burning = fireOrigin(state);
  if (burning) heatSources.push({ fp: objectFootprint(burning), kw: HAZARDS.fire.heatKw });
  const hazard = state.hazards?.active ?? null;
  const roomTemp = roomTemperature(heatKw, coolingKw);
  const perContract: Record<number, number> = {};
  let incomeFull = 0;
  let dailyIncome = 0;
  for (const c of state.contracts) {
    const s = contractService(c.req, service.ratios);
    perContract[c.id] = s;
    incomeFull += safe(c.dailyIncome);
    dailyIncome += safe(c.dailyIncome) * s;
  }
  const missionService = state.mission ? contractService(state.mission.req, service.ratios) : 1;
  const avgService = incomeFull > 0 ? clamp(dailyIncome / incomeFull, 0, 1) : missionActive ? missionService : 1;
  // Günlük fatura tahmini: güneş panelleri gün boyunca karşılayabildiği kadarını şebekeden düşer.
  const dailyElectricity = power.outage ? 0 : Math.max(0, power.consumedKw * 24 - solarDailyKwh(mods.solarPeakKw, power.consumedKw)) * electricityPrice(state);
  const maintenance = dailyMaintenance(state.objects, mods.maintenance);
  const dailyFacility = CONFIG.economy.facilityFeePerDay;
  const dailyInternet = safe(findIsp(state.net.plan)?.dailyCost);
  const dailyWages = staffOf(state).reduce((sum, role) => sum + staffWage(state, role), 0);
  const staffEff: Partial<Record<StaffRole, number>> = {};
  for (const role of staffOf(state)) staffEff[role] = staffEfficiency(state, role);
  const hasRacks = objects.some(isRack);
  const netProblem = networkProblem(net, hasRacks);
  const openIncidents = state.incidents.length;
  const alertCount = openIncidents + hotRacks + (power.factor < 0.999 ? 1 : 0) + (netProblem ? 1 : 0) + (power.outage ? 1 : 0) + (hazard && !hazard.mitigated ? 1 : 0);

  return {
    day: dayOf(state.minute),
    minuteOfDay: minuteOfDay(state.minute),
    installed, nominal, effective, demand,
    load,
    service: avgService,
    pressure: service.pressure,
    bottleneck: service.bottleneck,
    ratios: service.ratios,
    contractService: perContract,
    missionActive,
    missionService,
    power,
    net,
    netProblem,
    heatKw, coolingKw, roomTemp,
    racks,
    maxRackTemp: hottestRackId === null ? roomTemp : maxRackTemp,
    hottestRackId,
    serverCount, runningServers, failedServers,
    alertCount,
    dailyIncome,
    dailyElectricity,
    dailyMaintenance: maintenance,
    dailyFacility,
    dailyInternet,
    dailyWages,
    infraHeatKw,
    opsTemp: opsRoomTemp(state.temps),
    staffEff,
    hazard,
    offlineIds,
    ddosMbps,
    dailyNet: dailyIncome - dailyElectricity - maintenance - dailyFacility - dailyInternet - dailyWages,
    heatSources, coolSources,
  };
}

function notice(state: GameState, events: GameEvent[], severity: Severity, text: string, objectId?: number): void {
  events.push(objectId === undefined ? { kind: 'notice', severity, text } : { kind: 'notice', severity, text, objectId });
  pushLog(state, severity, text, objectId);
}

export function pushLog(state: GameState, severity: Severity, text: string, objectId?: number): void {
  state.log.push(objectId === undefined ? { minute: state.minute, severity, text } : { minute: state.minute, severity, text, objectId });
  const extra = state.log.length - CONFIG.limits.logEntries;
  if (extra > 0) state.log.splice(0, extra);
}

export function pushChronicle(state: GameState, kind: ChronicleEntry['kind'], title: string, text: string): void {
  state.chronicle.push({ minute: state.minute, kind, title, text });
  const extra = state.chronicle.length - 60;
  if (extra > 0) state.chronicle.splice(0, extra);
}

function pct(value: number): string {
  return `%${Math.round(clamp(value, 0, 9.99) * 100)}`;
}

function tl(value: number): string {
  return `₺${Math.round(safe(value)).toLocaleString('tr-TR')}`;
}

/** Durumdaki sayıların geçerli kalmasını garanti eder (NaN, sonsuz, aralık dışı). */
export function sanitizeState(state: GameState): void {
  // Para tam hassasiyetle tutulur; yuvarlama yalnızca gösterimde yapılır (adım başı yuvarlama hata biriktirir).
  state.money = state.mode === 'serbest' ? FREE_MODE_MONEY : safe(state.money);
  state.reputation = clamp(state.reputation, 0, 100);
  state.minute = Math.max(0, Math.round(safe(state.minute)));
  const cells = CONFIG.grid.w * CONFIG.grid.d;
  if (!Array.isArray(state.temps) || state.temps.length !== cells) {
    state.temps = remapTemps(state.temps);
  }
  if (!Array.isArray(state.unlocked)) state.unlocked = [];
  for (let i = 0; i < cells; i++) {
    state.temps[i] = clamp(safe(state.temps[i], CONFIG.thermal.ambient), CONFIG.thermal.minTemp, CONFIG.thermal.maxTemp);
  }
  for (const obj of state.objects) {
    for (const s of obj.servers) {
      s.health = clamp(s.health, 0, 100);
      for (const part of PART_KINDS) s.parts[part] = clamp(safe(s.parts[part], 100), 0, 100);
    }
  }
  for (const c of state.contracts) {
    c.satisfaction = clamp(c.satisfaction, 0, 100);
    c.earned = Math.max(0, safe(c.earned));
  }
  state.power.upsCharge = clamp(state.power.upsCharge, 0, 1);
  if (typeof state.crew !== 'object' || state.crew === null) state.crew = {};
  for (const member of Object.values(state.crew)) if (member) member.morale = clamp(safe(member.morale, 70), 0, 100);
  const l = state.ledger as unknown as Record<string, number>;
  for (const key of Object.keys(l)) l[key] = safe(l[key]);
}

function closeDay(state: GameState, maxTemp: number): DayReport {
  const l = state.ledger;
  const avgService = state.serviceTicks > 0 ? ratio(state.serviceAcc, state.serviceTicks, 1) : 1;
  return {
    ...l,
    operatingNet: roundMoney(ledgerOperatingNet(l)),
    cashChange: roundMoney(ledgerCashChange(l)),
    endMoney: roundMoney(state.money),
    avgService: clamp(avgService, 0, 1),
    maxTemp: safe(maxTemp, CONFIG.thermal.ambient),
    reputation: clamp(state.reputation, 0, 100),
  };
}

const REVIEWS_GOOD = [
  'Bir kez bile aramak zorunda kalmadık. Sözleşmeyi yenileyeceğiz.',
  'Yoğun günlerde bile yavaşlama görmedik; ekibe teşekkürler.',
  'Söz verilen kapasite her an hazırdı. Gönül rahatlığıyla öneririz.',
];
const REVIEWS_BAD = [
  'Hizmet sık sık aksadı; müşterilerimize açıklama yapmak zorunda kaldık.',
  'Kapasite sözü tutulmadı. Başka bir sağlayıcıya geçiyoruz.',
];

export interface StepResult {
  state: GameState;
  events: GameEvent[];
}

/** Simülasyonu bir adım (`tickMinutes` oyun dakikası) ilerletir. */
export function stepTick(prev: GameState): StepResult {
  if (prev.flags.bankrupt) return { state: prev, events: [] };

  const state = cloneState(prev);
  const events: GameEvent[] = [];
  const C = CONFIG.contracts;
  const tick = CONFIG.time.tickMinutes;
  const rng = createRng(state.seed);
  state.flags.started = true;

  // 0) Şebeke kesintisi: duyuru, başlangıç.
  const P = state.power;
  if (!isOutage(P, state.minute)) {
    if (state.minute === P.nextOutage - CONFIG.outage.warningMinutes) {
      notice(state, events, 'warn', `Elektrik idaresi duyurdu: yaklaşık ${Math.round(CONFIG.outage.warningMinutes / 60)} saat sonra ${Math.round(P.nextOutageMinutes / 60 * 10) / 10} saatlik şebeke kesintisi olacak. UPS ve jeneratörün yoksa tesis karanlıkta kalır.`);
    }
    if (state.minute >= P.nextOutage) {
      P.outageStart = state.minute;
      P.outageEnd = state.minute + P.nextOutageMinutes;
      P.outageAcc = 0;
      P.outageTicks = 0;
      events.push({ kind: 'outage', phase: 'start' });
      notice(state, events, 'danger', 'Şebeke elektriği kesildi. Tesis yalnızca yedek güçle çalışabilir.');
    }
  }

  const snap = computeSnapshot(state);
  const hasDemand = snap.demand.cpu + snap.demand.gpu + snap.demand.ram + snap.demand.storage + snap.demand.net > 0;

  // 1) Sıcaklık: ısı ve soğutma kaynaklarından hedefi bul, ona doğru yaklaş.
  const target = targetTemperatures(snap.heatSources, snap.coolSources, CONFIG.grid, ROOM_MAP);
  state.temps = relaxTemperatures(state.temps, target, tick);

  // 1b) Ekip: moral güncellenir; morali dipte kalan çalışan istifa eder.
  for (const role of stepCrew(state)) {
    notice(state, events, 'danger', `${STAFF[role].name} istifa etti: morali uzun süredir çok düşüktü.${headCount(state, role) > 0 ? ` Ekipte ${headCount(state, role)} kişi kaldı.` : ''} Maaşı, vardiyayı ve operasyon odasının sıcaklığını gözden geçir.`);
  }
  const techEff = staffEfficiency(state, 'teknisyen');
  const wearFactor = researchMods(state).wear;

  // 2) Sağlık: sıcak rafta çalışan sunucular yıpranır; parçalar zamanla eskir.
  let maxTemp: number = CONFIG.thermal.minTemp;
  const stillHot: number[] = [];
  for (const obj of state.objects) {
    if (!isRack(obj)) continue;
    const temp = footprintTemperature(state.temps, objectFootprint(obj));
    const anyRunning = obj.servers.some(isRunning);
    if (anyRunning && temp > maxTemp) maxTemp = temp;
    const loss = healthLossPerHour(temp) * TICK_HOURS;
    obj.servers.forEach((s, index) => {
      if (!isRunning(s)) return;
      if (loss > 0) {
        const before = s.health;
        s.health = clamp(s.health - loss, 0, 100);
        if (before > 0 && s.health <= 0) {
          notice(state, events, 'danger', `${objectLabel(obj)}: ${s.spec.name} aşırı ısıdan arızalandı. Onar ya da sök.`, obj.id);
        }
      }
      for (const part of PART_KINDS) {
        const before = safe(s.parts[part], 100);
        if (before <= 0) continue;
        const care = state.techRackId === obj.id ? scaleEffect(STAFF_EFFECTS.assignedWearFactor, Math.min(1, techEff)) : 1;
        const after = clamp(before - wearPerTick(s, part, snap.load, temp) * care * wearFactor, 0, 100);
        s.parts[part] = after;
        const warn = CONFIG.faults.warnBelow;
        const existing = state.incidents.find((i) => i.serverId === s.id && i.part === part);
        const ctx = { rackLabel: objectLabel(obj), serverIndex: index + 1, serverName: s.spec.name, health: after };
        if (before >= warn && after < warn && !existing) {
          const incident = { id: state.nextId++, part, rackId: obj.id, serverId: s.id, startedMinute: state.minute, failed: false, diagnosed: state.settings.hintLevel === 0, technicianEta: null as number | null };
          if (techEff > 0) {
            incident.technicianEta = state.minute + technicianMinutes(state);
          } else if (state.settings.autoTechnician) {
            incident.technicianEta = state.minute + CONFIG.economy.technicianMinutes;
            state.money -= CONFIG.economy.technicianFee;
            state.ledger.repairs += CONFIG.economy.technicianFee;
          }
          state.incidents.push(incident);
          notice(state, events, 'warn', incidentText(incident, ctx, state.settings.hintLevel) + (incident.technicianEta ? (techEff > 0 ? ' Bakım teknisyenin ilgileniyor.' : ` Teknisyen yola çıktı (${tl(CONFIG.economy.technicianFee)}).`) : ''), state.settings.hintLevel < 2 ? obj.id : undefined);
        }
        if (after <= 0) {
          const incident = existing ?? { id: state.nextId++, part, rackId: obj.id, serverId: s.id, startedMinute: state.minute, failed: false, diagnosed: state.settings.hintLevel === 0, technicianEta: null as number | null };
          if (!existing) state.incidents.push(incident);
          incident.failed = true;
          if (techEff > 0 && incident.technicianEta === null) {
            incident.technicianEta = state.minute + technicianMinutes(state);
          } else if (state.settings.autoTechnician && incident.technicianEta === null) {
            incident.technicianEta = state.minute + CONFIG.economy.technicianMinutes;
            state.money -= CONFIG.economy.technicianFee;
            state.ledger.repairs += CONFIG.economy.technicianFee;
          }
          notice(state, events, 'danger', incidentText(incident, ctx, state.settings.hintLevel), state.settings.hintLevel < 2 ? obj.id : undefined);
        }
      }
    });
    const wasHot = state.flags.hotRacks.includes(obj.id);
    const hotNow = anyRunning && temp >= CONFIG.thermal.throttleStart;
    const coolEnough = temp < CONFIG.thermal.throttleStart - 1;
    if (hotNow && !wasHot) {
      const critical = temp >= CONFIG.thermal.damageStart;
      notice(
        state, events, critical ? 'danger' : 'warn',
        `${objectLabel(obj)} ${temp.toFixed(0)}°C: ${critical ? 'donanım zarar görüyor' : 'performans düşüyor'}. Yakınına soğutucu koy ya da yükü azalt.`,
        obj.id,
      );
    }
    if (hotNow || (wasHot && anyRunning && !coolEnough)) stillHot.push(obj.id);
  }
  state.flags.hotRacks = stillHot;
  state.dayMaxTemp = Math.max(safe(state.dayMaxTemp, CONFIG.thermal.ambient), maxTemp);

  // 2b) Teknisyen işleri: süresi dolan işlerde parça yenilenir.
  if (state.incidents.length > 0) {
    const open: typeof state.incidents = [];
    for (const inc of state.incidents) {
      const rack = state.objects.find((o) => o.id === inc.rackId);
      const server = rack?.servers.find((s) => s.id === inc.serverId);
      if (!rack || !server) continue; // Sunucu söküldüyse arıza kaydı da kapanır.
      // Kadrolu teknisyen iş başına geldiğinde (vardiya başı, yeni işe alım) bekleyen arızaları üstlenir.
      if (inc.technicianEta === null && techEff > 0) inc.technicianEta = state.minute + technicianMinutes(state);
      if (inc.technicianEta !== null && state.minute + tick >= inc.technicianEta) {
        // İşçilik çağrı ücretinde (ya da maaşta); değişen parçanın bedeli ayrıca kesilir.
        const partCost = replaceCost(server, inc.part);
        state.money -= partCost;
        state.ledger.repairs += partCost;
        server.parts[inc.part] = 100;
        server.gen = safe(server.gen) + 1;
        notice(state, events, 'success', `Teknisyen işi bitirdi: ${objectLabel(rack)} › ${server.spec.name} için ${inc.part === 'disk' ? 'disk' : inc.part === 'fan' ? 'fan' : 'güç kaynağı'} değiştirildi (parça ${tl(partCost)}).`, rack.id);
        continue;
      }
      open.push(inc);
    }
    state.incidents = open;
  }

  // 2c) Felaketler: uyarı, başlangıç, süren hasar ve bitiş. Kendi rastgele akışını kullanır.
  for (const n of stepHazards(state, state.minute + tick)) {
    notice(state, events, n.severity, n.text, n.objectId);
    if (n.chronicle) pushChronicle(state, 'kriz', n.chronicle.title, n.chronicle.text);
  }

  // 3) Para: gelir ve işletme giderleri adım adım, deftere yazılarak işlenir.
  const price = electricityPrice(state);
  const kwh = snap.power.gridKw * TICK_HOURS;
  const drawn = snap.power.serversKw + snap.power.coolingKw + snap.power.networkKw;
  const coolingShare = drawn > 0 ? ratio(snap.power.coolingKw, drawn) : 0;
  const elecCooling = kwh * price * coolingShare;
  const elecServers = kwh * price - elecCooling;
  const maintenance = snap.dailyMaintenance * TICK_DAYS;
  const facility = snap.dailyFacility * TICK_DAYS;
  const internet = snap.dailyInternet * TICK_DAYS;
  const fuel = snap.power.fuelPerHour * TICK_HOURS;
  state.ledger.energyKwh += kwh;
  state.ledger.electricityServers += elecServers;
  state.ledger.electricityCooling += elecCooling;
  state.ledger.maintenance += maintenance;
  state.ledger.facility += facility;
  state.ledger.internet += internet;
  const wages = snap.dailyWages * TICK_DAYS;
  state.ledger.fuel += fuel;
  state.ledger.wages = safe(state.ledger.wages) + wages;
  state.money -= elecServers + elecCooling + maintenance + facility + internet + fuel + wages;

  // 3a) Satış temsilcisi: saat başında teklifleri inceler, kapasiteye tam sığanları imzalar.
  const salesEff = staffEfficiency(state, 'satis');
  // Verimi düşük temsilci teklifleri daha seyrek inceler (saatte bir yerine iki ya da üç saatte bir).
  // İki ya da üç kişilik satış ekibi teklifleri yarım saatte bir inceler.
  const salesEvery = salesEff >= 1.5 ? Math.max(CONFIG.time.tickMinutes, 30) : salesEff >= 1 ? 60 : salesEff >= 0.75 ? 120 : 180;
  if (salesEff > 0 && state.minute % salesEvery === 0 && !snap.power.outage) {
    for (const offer of state.offers.slice()) {
      const now = computeSnapshot(state);
      // Kabul edilmiş ama henüz başlamamış görevin isteyeceği kapasite ayrılır.
      const hold = state.mission && !now.missionActive && state.minute < state.mission.endMinute ? state.mission.req : null;
      const demand = hold ? addResources(now.demand, hold) : now.demand;
      if (previewService(demand, now.effective, offer.req).ratio < CONFIG.contracts.fullServiceAt) continue;
      signOffer(state, offer.id);
      notice(state, events, 'success', `Satış temsilcin ${offer.customer} ile ${offer.durationDays} günlük sözleşme imzaladı: günde ${tl(offer.dailyIncome)}.`);
    }
  }

  // 3b) UPS: kesintide boşalır, şebeke varken altı saatte dolar.
  if (snap.power.outage) {
    if (snap.power.upsEnergyKwh > 0) P.upsCharge = clamp(P.upsCharge - (snap.power.upsKw * TICK_HOURS) / snap.power.upsEnergyKwh, 0, 1);
    else P.upsCharge = 1; // UPS yokken şarj anlamsızdır; yeni alınan UPS dolu gelir.
    // Müşteri varsa hizmet oranı, yoksa cihazların aldığı güç oranı ölçülür.
    P.outageAcc += hasDemand ? snap.service : snap.power.factor;
    P.outageTicks += 1;
  } else if (P.upsCharge < 1) {
    P.upsCharge = clamp(P.upsCharge + TICK_HOURS / 6, 0, 1);
  }

  // 4) Sözleşmeler: ödeme, memnuniyet, bitiş ve fesih.
  const endMinute = state.minute + tick;
  const careEff = staffEfficiency(state, 'musteri');
  const remaining: typeof state.contracts = [];
  for (const c of state.contracts) {
    const service = snap.contractService[c.id] ?? 1;
    const pay = safe(c.dailyIncome) * service * TICK_DAYS;
    state.money += pay;
    state.ledger.income += pay;
    c.earned += pay;
    const nextSat = nextSatisfaction(c.satisfaction, service, TICK_DAYS, c.sla);
    // Müşteri temsilcisi düşüşü yavaşlatır, toparlanmayı hızlandırır.
    const care = scaleEffect(nextSat < c.satisfaction ? STAFF_EFFECTS.satLossFactor : STAFF_EFFECTS.satGainFactor, careEff);
    c.satisfaction = clamp(c.satisfaction + (nextSat - c.satisfaction) * care, 0, 100);
    // Müşteri ilişkisi: devreye alma ve gecikme cezası, günlük hizmet ölçümü, şikâyet.
    for (const n of trackContract(state, c, service, C.fullServiceAt, careEff)) notice(state, events, n.severity, n.text);
    if (c.satisfaction <= 0) {
      state.money -= c.penalty;
      state.ledger.penalties += c.penalty;
      contractCancelled(state, c);
      state.reputation = clamp(state.reputation - C.cancelReputationLoss, 0, 100);
      notice(state, events, 'danger', `${c.customer} sözleşmeyi feshetti: hizmet uzun süre eksik kaldı. Ceza ${tl(c.penalty)}.`);
      pushChronicle(state, 'yorum', `${c.customer} ayrıldı`, rng.pick(REVIEWS_BAD));
      continue;
    }
    if (endMinute >= c.endMinute) {
      contractCompleted(state, c);
      const delta = completionReputationDelta(c.satisfaction);
      state.reputation = clamp(state.reputation + delta, 0, 100);
      let bonusText = '';
      if (c.satisfaction >= C.bonusSatisfaction) {
        const bonus = Math.round(c.dailyIncome * 0.5);
        state.money += bonus;
        state.ledger.bonuses += bonus;
        bonusText = ` Memnuniyet primi ${tl(bonus)}.`;
        if (c.dailyIncome >= 800 || state.chronicle.filter((e) => e.kind === 'yorum').length < 2) {
          pushChronicle(state, 'yorum', `${c.customer} yorum bıraktı`, rng.pick(REVIEWS_GOOD));
        }
      }
      notice(
        state, events, delta >= 0 ? 'success' : 'warn',
        `${c.customer} sözleşmesi tamamlandı. Toplam kazanç ${tl(c.earned)}, memnuniyet %${Math.round(c.satisfaction)}.${bonusText}`,
      );
      continue;
    }
    remaining.push(c);
  }
  state.contracts = remaining;

  // 4b) Hikâyeli görev: etkinlik sürerken hizmeti ölç, bitince sonucu açıkla.
  const mission = state.mission;
  if (mission) {
    if (state.minute === mission.startMinute) {
      notice(state, events, 'info', `"${mission.title}" başladı: ${mission.customer} ${mission.eventDays} gün boyunca tam kapasite bekliyor.`);
    }
    if (snap.missionActive) {
      mission.serviceAcc += snap.missionService;
      mission.ticks += 1;
      if (snap.missionService < 0.5) mission.downTicks += 1;
    }
    if (endMinute >= mission.endMinute) {
      const out = missionOutcome(mission);
      const def = missionDef(mission.defId);
      state.money += out.payout;
      state.ledger.bonuses += out.payout;
      state.reputation = clamp(state.reputation + out.reputation, 0, 100);
      const detail = `Ortalama hizmet ${pct(out.avgService)}${out.downShare > 0 ? `, sürenin ${pct(out.downShare)} kadarında hizmet yarının altındaydı` : ', kesinti yok'}.`;
      notice(
        state, events, out.grade === 'basarisiz' ? 'danger' : 'success',
        `"${mission.title}" bitti: ${GRADE_LABEL[out.grade]}. ${detail} ${out.payout > 0 ? `Ödül ${tl(out.payout)}.` : 'Ödül yok.'}`,
      );
      pushChronicle(
        state, 'gorev', `${mission.title} — ${GRADE_LABEL[out.grade]}`,
        `${mission.customer}: ${out.grade === 'basarisiz' ? def?.lose ?? '' : def?.win ?? ''} ${detail}`,
      );
      state.mission = null;
      state.nextMissionDay = dayOf(endMinute) + CONFIG.missions.gapDays;
    }
  }

  // 5) İtibar, aktif müşterilerin memnuniyetine yavaşça yaklaşır.
  if (remaining.length > 0) {
    const weight = remaining.reduce((s, c) => s + c.dailyIncome, 0);
    const avg = weight > 0 ? remaining.reduce((s, c) => s + c.satisfaction * c.dailyIncome, 0) / weight : state.reputation;
    const k = 1 - Math.exp(-TICK_DAYS / C.reputationTauDays);
    state.reputation = clamp(state.reputation + (avg - state.reputation) * k, 0, 100);
  }
  if (hasDemand) {
    state.serviceAcc += snap.service;
    state.serviceTicks += 1;
  }

  // 6) Kenar tetikli uyarılar: durum değiştiğinde bir kez haber ver.
  const powerShort = snap.power.factor < 0.999;
  if (powerShort && !state.flags.powerAlert) {
    notice(
      state, events, 'danger',
      snap.power.outage
        ? `Yedek güç yetmiyor: talep ${snap.power.demandKw.toFixed(1)} kW, yedek ${snap.power.capacityKw.toFixed(1)} kW. Cihazlar ${pct(snap.power.factor)} güçte.`
        : `Güç yetersiz: talep ${snap.power.demandKw.toFixed(1)} kW, kapasite ${snap.power.capacityKw.toFixed(1)} kW. Sunucular ve soğutucular ${pct(snap.power.factor)} güçte çalışıyor. Güç ünitesi ekle ya da bazı cihazları kapat.`,
    );
  } else if (!powerShort && state.flags.powerAlert) {
    notice(state, events, 'success', 'Güç dengesi düzeldi: tüm cihazlar tam güçte.');
  }
  state.flags.powerAlert = powerShort;

  const netIssue = snap.netProblem !== null && hasDemand;
  if (netIssue && !state.flags.netAlert) notice(state, events, 'warn', snap.netProblem ?? '');
  state.flags.netAlert = netIssue;

  const serviceShort = hasDemand && snap.service < C.fullServiceAt;
  if (serviceShort && !state.flags.serviceAlert) {
    const what = snap.bottleneck ? RESOURCE_LABEL[snap.bottleneck].toLocaleLowerCase('tr-TR') : 'kapasite';
    notice(
      state, events, 'warn',
      `Hizmet ${pct(snap.service)}: ${what} kapasitesi talebi karşılamıyor. Gelir aynı oranda düşüyor, memnuniyet azalıyor.`,
    );
  } else if (!serviceShort && state.flags.serviceAlert && hasDemand) {
    notice(state, events, 'success', 'Hizmet yeniden %100: tüm talep karşılanıyor.');
  }
  state.flags.serviceAlert = serviceShort;

  const inDebt = state.mode !== 'serbest' && state.money < 0;
  if (inDebt && !state.flags.moneyAlert) {
    notice(state, events, 'danger', 'Kasa ekside. Gün bitene kadar artıya çıkmazsa tesis iflas eder: gider azalt ya da ekipman sat.');
  }
  state.flags.moneyAlert = inDebt;

  // 6b) Kesinti: jeneratörün devreye girişi ve kesintinin bitişi.
  if (isOutage(P, state.minute)) {
    const delay = state.objects.reduce((m, o) => Math.max(m, safe(objectDef(o.type)?.startDelayMinutes)), 0);
    if (snap.power.generatorCapacityKw > 0 && state.minute === P.outageStart + delay) {
      events.push({ kind: 'outage', phase: 'generator' });
      notice(state, events, 'info', 'Jeneratör devreye girdi. Yakıt harcıyor; şebeke gelince kendiliğinden durur.');
    }
    if (endMinute >= P.outageEnd) {
      const avg = P.outageTicks > 0 ? P.outageAcc / P.outageTicks : 1;
      const hadLoad = hasDemand || snap.runningServers > 0;
      events.push({ kind: 'outage', phase: 'end' });
      notice(state, events, 'success', `Şebeke elektriği geri geldi. Kesinti boyunca ortalama hizmet ${pct(avg)}.`);
      if (hadLoad) {
        pushChronicle(
          state, 'kriz', avg >= 0.97 ? 'Kesinti sorunsuz atlatıldı' : avg >= 0.5 ? 'Kesinti kısmen atlatıldı' : 'Kesintide tesis durdu',
          `${Math.round((P.outageEnd - P.outageStart) / 6) / 10} saatlik şebeke kesintisinde ortalama hizmet ${pct(avg)}.` +
            (avg >= 0.97 ? ' Yedek güç yatırımı karşılığını verdi.' : ' Yedek güç (UPS, jeneratör) yetersiz kaldı.'),
        );
      }
      const next = scheduleOutage(rng, endMinute, false, scenarioMods(state).outageGap);
      P.outageStart = 0;
      P.outageEnd = 0;
      P.nextOutage = next.at;
      P.nextOutageMinutes = next.minutes;
    }
  }

  // 6c) Araştırma: süresi dolan konu tamamlanır.
  const researched = stepResearch(state, endMinute);
  if (researched) {
    notice(state, events, 'success', `Araştırma tamamlandı: ${researched.name}. ${researched.desc}`);
    pushChronicle(state, 'donum', `Araştırma: ${researched.name}`, researched.desc);
  }

  // 7) Zaman ve gün dönümü.
  state.minute = endMinute;
  state.seed = rng.state();
  sanitizeState(state);

  if (state.minute % 1440 === 0) {
    // Müşterilerin gün sonu değerlendirmesi (SLA cezaları) günün defteri kapanmadan önce işlenir.
    for (const n of closeCustomerDay(state)) notice(state, events, n.severity, n.text);
    const report = closeDay(state, state.dayMaxTemp);
    state.history.push(report);
    const extra = state.history.length - CONFIG.limits.historyDays;
    if (extra > 0) state.history.splice(0, extra);
    const newDay = dayOf(state.minute);
    state.ledger = emptyLedger(newDay);
    state.serviceAcc = 0;
    state.serviceTicks = 0;
    state.dayMaxTemp = CONFIG.thermal.minTemp;
    events.push({ kind: 'dayEnd', report });

    const dayRng = createRng(state.seed);
    const after = computeSnapshot(state);
    // Rakipler: büyüme, olaylar, piyasa etkisi ve sıra değişimi. Kendi rastgele akışını kullanır.
    const rivalDay = stepRivalsDay(state, newDay, after.nominal);
    for (const n of rivalDay.notices) notice(state, events, n.severity, n.text);
    if (rivalDay.rank) events.push({ kind: 'rank', ...rivalDay.rank });
    const kept = state.offers.filter((o) => o.expiresDay > newDay);
    const filled = fillOffers(dayRng, kept, state.contracts, state.nextId, {
      day: newDay, nominalCpu: after.nominal.cpu, nominalGpu: after.nominal.gpu, reputation: state.reputation,
      loyal: loyalNames(state), blocked: blockedNames(state, newDay), incomeFactor: marketFactor(state, after.nominal),
    });
    state.offers = filled.offers;
    state.nextId = filled.nextId;
    if (filled.added > 0) notice(state, events, 'info', `${filled.added} yeni sözleşme teklifi geldi.`);

    // Görev teklifleri: aynı anda tek teklif, süresi dolan kalkar.
    if (state.missionOffer && state.missionOffer.expiresDay <= newDay) {
      state.missionOffer = null;
      state.nextMissionDay = newDay + CONFIG.missions.gapDays;
    }
    if (!state.mission && !state.missionOffer && newDay >= state.nextMissionDay && after.nominal.cpu > 0) {
      const last = state.chronicle.slice().reverse().find((e) => e.kind === 'gorev');
      const lastDef = last ? (MISSION_DEFS.find((d) => last.title.startsWith(d.title))?.id ?? null) : null;
      state.missionOffer = generateMission(dayRng, {
        id: state.nextId++, day: newDay, nominalCpu: after.nominal.cpu, nominalGpu: after.nominal.gpu,
        reputation: state.reputation, lastDefId: lastDef,
      });
      notice(state, events, 'info', `Özel görev teklifi: "${state.missionOffer.title}" (${state.missionOffer.customer}). Sözleşmeler ekranından incele.`);
    }
    state.seed = dayRng.state();

    if (state.mode !== 'serbest' && state.money < 0) {
      state.flags.bankrupt = true;
      pushLog(state, 'danger', 'Gün sonunda kasa ekside kaldı: tesis iflas etti.');
      events.push({ kind: 'bankrupt' });
    }
  }

  // 8) Başarı hedefi.
  // Hedefler, başarımlar ve senaryo ekranda görünen kapasiteyle ölçülür: ağa bağlı, çalışan sunucular (adımın başındaki görüntü).
  const capacity = snap.nominal;
  if (!state.flags.bankrupt) {
    for (const note of stepStages(state, capacity)) {
      pushLog(state, 'success', note.final
        ? 'Hedefe ulaşıldı: tesis bölgenin güvenilir veri merkezi oldu.'
        : `Hedef tamamlandı: ${note.title}.`);
      events.push({ kind: 'stage', ...note });
      if (note.final) events.push({ kind: 'won' });
    }
    // 9) Başarımlar.
    for (const id of checkAchievements(state, capacity)) {
      const title = findAchievement(id)?.title ?? id;
      pushLog(state, 'success', `Başarım kazanıldı: ${title}.`);
      events.push({ kind: 'achievement', id, title });
    }
  }

  // 10) Senaryo: hedef tuttuysa kazanılır; süre dolduysa ya da tesis iflas ettiyse kaybedilir.
  const outcome = stepScenario(state, capacity);
  if (outcome && state.scenario) {
    const title = findScenario(state.scenario.id)?.title ?? 'Senaryo';
    pushLog(
      state, outcome === 'kazanildi' ? 'success' : 'danger',
      outcome === 'kazanildi'
        ? `Senaryo tamamlandı: ${title} (${state.scenario.resultDay}. gün).`
        : `Senaryo başarısız: ${title}. ${state.flags.bankrupt ? 'Tesis iflas etti.' : 'Süre doldu; tesisi işletmeye devam edebilirsin.'}`,
    );
    events.push({ kind: 'scenario', id: state.scenario.id, title, result: outcome, day: state.scenario.resultDay });
  }

  return { state, events };
}

/** Testler ve denge kontrolleri için: `ticks` adım ilerletir, olayları toplar. */
export function runTicks(state: GameState, ticks: number): StepResult {
  let current = state;
  const events: GameEvent[] = [];
  for (let i = 0; i < ticks; i++) {
    const r = stepTick(current);
    current = r.state;
    for (const e of r.events) events.push(e);
  }
  return { state: current, events };
}
