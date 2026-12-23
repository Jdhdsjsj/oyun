/**
 * Denge kontrolü için basit otomatik oyuncular.
 * Arayüzü kullanmazlar; yalnızca oyuncunun da kullandığı eylem fonksiyonlarını çağırırlar.
 */
import { ISP_PLANS } from '../src/sim/catalog';
import { CONFIG, OBJECTS, TICKS_PER_DAY, type ObjectTypeId } from '../src/sim/config';
import {
  acceptMission, acceptOffer, callTechnician, freeSlots, installTemplate, placeObject, respondComplaint, setIspPlan, templateSpec,
} from '../src/sim/actions';
import { RESOURCE_KEYS } from '../src/sim/capacity';
import { computeSnapshot, createNewGame, stepTick, type Snapshot, lockedRooms } from '../src/sim/engine';
import { canPlace, objectFootprint } from '../src/sim/grid';
import type { ActionResult, GameEvent, GameState, PlacedObject, Resources } from '../src/sim/types';

export interface BotResult {
  name: string;
  state: GameState;
  days: number;
  bankruptDay: number | null;
  wonDay: number | null;
  cancelled: number;
  completed: number;
  failedServers: number;
  incidents: number;
  missions: { kusursuz: number; kabul: number; basarisiz: number };
  totals: { income: number; electricity: number; maintenance: number; penalties: number; purchases: number; internet: number };
  minService: number;
  minPowerFactor: number;
  minNetRatio: number;
  peakTemp: number;
  finalCpu: number;
  notices: string[];
  /** Belirli günlerin sonunda çalışan işlem kapasitesi ve kasa. */
  checkpoints: Record<number, { cpu: number; money: number; reputation: number }>;
}

export interface Bot {
  name: string;
  /** Her oyun saatinde bir çağrılır; yeni durumu döner. */
  decide(state: GameState, snap: Snapshot): GameState;
}

function apply(state: GameState, result: ActionResult): GameState {
  return result.ok ? result.state : state;
}

/** Verilen noktaya en yakın boş yeri bulur. */
export function findSpot(state: GameState, type: ObjectTypeId, nearX: number, nearZ: number): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestDist = Infinity;
  for (let z = 0; z < CONFIG.grid.d; z++) {
    for (let x = 0; x < CONFIG.grid.w; x++) {
      if (!canPlace(state.objects, type, x, z, 0, CONFIG.grid, null, lockedRooms(state)).ok) continue;
      const d = Math.hypot(x - nearX, z - nearZ);
      if (d < bestDist) {
        bestDist = d;
        best = { x, z };
      }
    }
  }
  return best;
}

function racks(state: GameState): PlacedObject[] {
  return state.objects.filter((o) => OBJECTS[o.type].kind === 'rack');
}

function count(state: GameState, type: ObjectTypeId): number {
  return state.objects.filter((o) => o.type === type).length;
}

function buy(state: GameState, type: ObjectTypeId, nearX: number, nearZ: number, reserve: number): GameState {
  if (state.money - OBJECTS[type].price < reserve) return state;
  const spot = findSpot(state, type, nearX, nearZ);
  return spot ? apply(state, placeObject(state, type, spot.x, spot.z, 0)) : state;
}

function buyServer(state: GameState, template: string, rackType: ObjectTypeId, reserve: number): GameState {
  const spec = templateSpec(state, template);
  if (!spec) return state;
  let rack = racks(state).find((r) => freeSlots(r) >= spec.slots);
  let s = state;
  if (!rack) {
    if (s.money - OBJECTS[rackType].price - spec.price < reserve) return s;
    // Raflar iki kare arayla dizilir; aralara soğutucu sığar.
    const n = racks(s).length;
    const before = s.objects.length;
    s = buy(s, rackType, 1 + (n % 6) * 2, 1 + Math.floor(n / 6) * 3, reserve);
    if (s.objects.length === before) return s;
    rack = racks(s).find((r) => freeSlots(r) >= spec.slots);
    if (!rack) return s;
  }
  if (s.money - spec.price < reserve) return s;
  return apply(s, installTemplate(s, rack.id, template));
}

function buyCoolerNear(state: GameState, rackId: number | null, type: ObjectTypeId, reserve: number): GameState {
  const rack = state.objects.find((o) => o.id === rackId) ?? racks(state)[0];
  const fp = rack ? objectFootprint(rack) : { x: 3, z: 3, w: 1, d: 1 };
  return buy(state, type, fp.x + 1, fp.z, reserve);
}

function buyPower(state: GameState, reserve: number): GameState {
  const type: ObjectTypeId = state.money > OBJECTS.pdu_l.price + reserve + 4000 ? 'pdu_l' : 'pdu_s';
  return buy(state, type, CONFIG.grid.w - 1, 0, reserve);
}

/** Ağı talebe göre kurar: yeterli anahtar ve yeterli hızda tarife. */
function ensureNetwork(state: GameState, snap: Snapshot, wantMbps: number, reserve: number): GameState {
  let s = state;
  if (snap.net.switches.length === 0 || snap.net.unconnected.length > 0) s = buy(s, 'sw_s', 0, CONFIG.grid.d - 1, reserve);
  const need = Math.max(wantMbps, snap.demand.net) * 1.15;
  // Botlar, dengesi bu üç basamağa göre ayarlanmış standart tarifeleri kullanır; öteki sağlayıcılar oyuncuya ek seçenektir.
  const classic = ISP_PLANS.filter((p) => p.id === 'isp_s' || p.id === 'isp_m' || p.id === 'isp_l');
  const plan = classic.find((p) => p.mbps >= need) ?? classic[classic.length - 1]!;
  const current = ISP_PLANS.find((p) => p.id === s.net.plan);
  if (!current || current.mbps < plan.mbps) {
    if (s.money - plan.setupFee >= reserve) s = apply(s, setIspPlan(s, plan.id));
  }
  if (need > snap.net.switchMbps && snap.net.switches.length > 0 && count(s, 'sw_l') === 0) s = buy(s, 'sw_l', 0, CONFIG.grid.d - 2, reserve + 3000);
  return s;
}

function fits(snap: Snapshot, req: Resources, slack = 1, ignore: readonly string[] = []): boolean {
  return RESOURCE_KEYS.every((k) => ignore.includes(k) || snap.demand[k] + req[k] <= snap.effective[k] * slack + 1e-9);
}

function fitsNominal(snap: Snapshot, req: Resources): boolean {
  return snap.demand.cpu + req.cpu <= snap.nominal.cpu && snap.demand.gpu + req.gpu <= snap.nominal.gpu &&
    snap.demand.ram + req.ram <= snap.nominal.ram && snap.demand.storage + req.storage <= snap.nominal.storage;
}

/** Kabul edilmiş ama henüz başlamamış görevin isteyeceği kapasite. */
function pendingMission(state: GameState, snap: Snapshot): Resources {
  const m = state.mission;
  if (!m || snap.missionActive || state.minute >= m.endMinute) return { cpu: 0, gpu: 0, ram: 0, storage: 0, net: 0 };
  return m.req;
}

function plus(a: Resources, b: Resources): Resources {
  return { cpu: a.cpu + b.cpu, gpu: a.gpu + b.gpu, ram: a.ram + b.ram, storage: a.storage + b.storage, net: a.net + b.net };
}

/** 1) Ekonomik ve dengeli küçük veri merkezi: önce altyapı, sonra sığan sözleşme, arızada teknisyen. */
export const slowBot: Bot = {
  name: 'Ekonomik ve dengeli',
  decide(state, snap) {
    let s = state;
    const reserve = 1500;
    for (const inc of s.incidents) if (inc.technicianEta === null) s = apply(s, callTechnician(s, inc.id));
    // Özenli oyuncu müşteri şikâyetlerini yanıtsız bırakmaz (özür bedavadır).
    for (const m of s.inbox) if (m.kind === 'sikayet' && m.reply === 'bekliyor') s = apply(s, respondComplaint(s, m.id, 'ozur'));
    const hold = pendingMission(s, snap);
    const wantedNet = Math.max(0, ...s.offers.map((o) => o.req.net));
    s = ensureNetwork(s, snap, snap.demand.net + hold.net + wantedNet, reserve);
    if (snap.power.demandKw > snap.power.gridCapacityKw * 0.8) s = buyPower(s, reserve);
    if (snap.maxRackTemp > 27.5 || snap.heatKw > snap.coolingKw + CONFIG.thermal.passiveKw) {
      s = buyCoolerNear(s, snap.hottestRackId, s.money > 14000 ? 'cool_l' : 'cool_s', reserve);
    }
    if (s.money > 22000 && count(s, 'ups') === 0) s = buy(s, 'ups', CONFIG.grid.w - 1, CONFIG.grid.d - 1, 12000);
    if (s.money > 34000 && count(s, 'gen') === 0) s = buy(s, 'gen', CONFIG.grid.w - 3, CONFIG.grid.d - 1, 14000);
    let now = computeSnapshot(s);
    // Görev için ayrılan kapasiteye yeni sözleşme alınmaz.
    for (const offer of s.offers.slice()) {
      if (fits(now, plus(offer.req, hold))) {
        s = apply(s, acceptOffer(s, offer.id));
        now = computeSnapshot(s);
      }
    }
    // Görev: boşta duran kapasiteyle karşılanabiliyorsa ya da kasada kurulum parası varsa kabul edilir.
    const offer = s.missionOffer;
    if (offer && !s.mission && (fits(now, offer.req, 1, ["net"]) || s.money > 5000) && offer.req.gpu <= now.nominal.gpu) {
      s = apply(s, acceptMission(s));
    }
    const goal: Resources | null = hold.cpu > 0 && !fits(now, hold, 0.95, ['net']) ? plus(now.demand, hold) : null;
    const wanted = s.offers.filter((o) => o.req.gpu === 0 || s.money > 26000).sort((a, b) => a.req.cpu - b.req.cpu)[0];
    const target: Resources | null = goal ?? (wanted && !fits(now, plus(wanted.req, hold), 1, ['net']) ? plus(plus(now.demand, wanted.req), hold) : null);
    if (target) {
      const needGpu = target.gpu > now.effective.gpu;
      const needCpu = target.cpu > now.effective.cpu || target.ram > now.effective.ram;
      const needStorage = target.storage > now.effective.storage;
      if (needGpu || needCpu || needStorage) {
        const template = needGpu ? 'gpu' : needStorage && !needCpu ? 'sto' : s.money > 9000 ? 'bal' : 'eco';
        s = buyServer(s, template, racks(s).length >= 1 ? 'rack_l' : 'rack_s', reserve);
      }
    }
    return s;
  },
};

/** 2) Güçlü ama soğutması yetersiz: yoğun ve sıcak sunucular, hiç soğutucu yok. */
export const hotBot: Bot = {
  name: 'Güçlü ama soğutmasız',
  decide(state, snap) {
    let s = state;
    for (const inc of s.incidents) if (inc.technicianEta === null) s = apply(s, callTechnician(s, inc.id));
    const wantedNet = Math.max(0, ...s.offers.map((o) => o.req.net));
    s = ensureNetwork(s, snap, snap.demand.net + wantedNet, 0);
    if (snap.power.demandKw > snap.power.gridCapacityKw * 0.9) s = buyPower(s, 0);
    for (let i = 0; i < 3; i++) s = buyServer(s, s.money > 12000 ? 'gpu' : s.money > 8000 ? 'perf' : 'bal', 'rack_l', 0);
    let now = computeSnapshot(s);
    for (const offer of s.offers.slice()) {
      // Sıcaklık kaynaklı yavaşlamayı hesaba katmaz: etiket kapasitesine bakar.
      if (fitsNominal(now, offer.req)) {
        s = apply(s, acceptOffer(s, offer.id));
        now = computeSnapshot(s);
      }
    }
    return s;
  },
};

/** 3) Ağ ve elektriği ihmal ederek hızlı büyüme: tek küçük anahtar, en ucuz tarife, güç ünitesi yok. */
export const greedyBot: Bot = {
  name: 'Altyapıyı ihmal eden hızlı büyüme',
  decide(state, snap) {
    let s = state;
    if (snap.net.switches.length === 0) s = buy(s, 'sw_s', 0, CONFIG.grid.d - 1, 0);
    if (s.net.plan === null) s = apply(s, setIspPlan(s, 'isp_s'));
    if (snap.maxRackTemp > 29) s = buyCoolerNear(s, snap.hottestRackId, 'cool_s', 600);
    // Kazandığını hemen sunucuya yatırır; yalnızca günlük giderleri karşılayacak kadar para bırakır.
    for (let i = 0; i < 4; i++) s = buyServer(s, s.money > 6000 ? 'bal' : 'eco', 'rack_l', 1200);
    let now = computeSnapshot(s);
    for (const offer of s.offers.slice()) {
      // Ağ ve güç kapasitesine bakmadan, yalnızca sunucuların etiket kapasitesine göre kabul eder.
      if (offer.req.gpu === 0 && fitsNominal(now, offer.req)) {
        s = apply(s, acceptOffer(s, offer.id));
        now = computeSnapshot(s);
      }
    }
    return s;
  },
};

export function runBot(bot: Bot, days: number, seed = 42, initial?: GameState): BotResult {
  // Denge ölçümü temel kurallarla yapılır; felaketlerin kendi testleri vardır (hazards.test.ts).
  let state = initial ?? createNewGame(seed);
  state = { ...state, settings: { ...state.settings, disasters: false } };
  const result: BotResult = {
    name: bot.name, state, days, bankruptDay: null, wonDay: null, cancelled: 0, completed: 0, failedServers: 0, incidents: 0,
    missions: { kusursuz: 0, kabul: 0, basarisiz: 0 },
    totals: { income: 0, electricity: 0, maintenance: 0, penalties: 0, purchases: 0, internet: 0 },
    minService: 1, minPowerFactor: 1, minNetRatio: 1, peakTemp: 0, finalCpu: 0, notices: [], checkpoints: {},
  };
  const ticksPerHour = Math.round(60 / CONFIG.time.tickMinutes);
  const handle = (events: GameEvent[], day: number): void => {
    for (const e of events) {
      if (e.kind === 'bankrupt' && result.bankruptDay === null) result.bankruptDay = day;
      if (e.kind === 'won' && result.wonDay === null) result.wonDay = day;
      if (e.kind === 'notice') {
        result.notices.push(e.text);
        if (e.text.includes('feshetti')) result.cancelled++;
        if (e.text.includes('sözleşmesi tamamlandı')) result.completed++;
        if (e.text.includes('aşırı ısıdan arızalandı')) result.failedServers++;
        if (/sağlığı düşük|arızalandı\. Parçayı/.test(e.text)) result.incidents++;
        if (e.text.includes('bitti: Kusursuz')) result.missions.kusursuz++;
        if (e.text.includes('bitti: Kabul')) result.missions.kabul++;
        if (e.text.includes('bitti: Başarısız')) result.missions.basarisiz++;
      }
      if (e.kind === 'dayEnd') {
        const r = e.report;
        result.totals.income += r.income + r.bonuses;
        result.totals.electricity += r.electricityServers + r.electricityCooling;
        result.totals.maintenance += r.maintenance + r.facility;
        result.totals.penalties += r.penalties;
        result.totals.purchases += r.purchases;
        result.totals.internet += r.internet;
      }
    }
  };
  for (let tick = 0; tick < days * TICKS_PER_DAY; tick++) {
    if (state.flags.bankrupt) break;
    const snap = computeSnapshot(state);
    if (tick % ticksPerHour === 0) state = bot.decide(state, snap);
    const hasDemand = snap.demand.cpu > 0;
    if (hasDemand && !snap.power.outage) {
      result.minService = Math.min(result.minService, snap.service);
      result.minPowerFactor = Math.min(result.minPowerFactor, snap.power.factor);
      result.minNetRatio = Math.min(result.minNetRatio, snap.ratios.net);
    }
    result.peakTemp = Math.max(result.peakTemp, snap.maxRackTemp);
    const step = stepTick(state);
    state = step.state;
    handle(step.events, snap.day);
    if (state.minute % 1440 === 0) {
      const end = computeSnapshot(state);
      result.checkpoints[snap.day] = { cpu: end.nominal.cpu, money: state.money, reputation: state.reputation };
    }
  }
  result.state = state;
  result.finalCpu = computeSnapshot(state).nominal.cpu;
  return result;
}
