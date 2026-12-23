/**
 * Felaketler ve güvenlik.
 *
 * Dört felaket türü vardır; her birinin bir önlemi bulunur:
 *   - Yangın → Yangın Söndürme Sistemi (aynı odada). Güvenlik görevlisi iş başındaysa yangın daha kısa sürer.
 *   - Su baskını → Su Sensörü ve Tahliye Pompası (aynı odada).
 *   - DDoS saldırısı → Güvenlik Duvarı (süzebildiği kadar saldırı trafiğini emer).
 *   - Hırsızlık → Güvenlik Kamerası (aynı odada) ve Güvenlik Görevlisi.
 * Felaketler kendi rastgele akışını kullanır; oyunun ana akışından sayı tüketmez. Böylece felaketler
 * kapalıyken de açıkken de teklifler, kesintiler ve arızalar aynı sırayla gelir.
 * Bu dosyadaki fonksiyonlar bildirim üretir ama göndermez; bildirimleri motor (engine.stepTick) yayınlar.
 */
import { isRack } from './capacity';
import { CONFIG, DIFFICULTIES, FLOOD_SENSITIVE, HAZARDS, objectDef, roomAt, ROOMS } from './config';
import { headCount, staffEfficiency } from './crew';
import { distanceToFootprint, objectFootprint } from './grid';
import { clamp, safe } from './num';
import { createRng, type Rng } from './rng';
import { footprintTemperature } from './thermal';
import { findIsp } from './catalog';
import type { ActiveHazard, GameState, HazardKind, HazardState, PlacedObject, ServerUnit, Severity } from './types';

export const HAZARD_KINDS: readonly HazardKind[] = ['yangin', 'su', 'ddos', 'hirsiz'];

export const HAZARD_LABEL: Record<HazardKind, string> = {
  yangin: 'Yangın',
  su: 'Su baskını',
  ddos: 'DDoS saldırısı',
  hirsiz: 'Hırsızlık',
};

/** Her felaketin önlemi: arayüz "neye karşı ne gerekir" tablosunu buradan çizer. */
export const HAZARD_GUARD: Record<HazardKind, string> = {
  yangin: 'Yangın Söndürme Sistemi (her odaya ayrı)',
  su: 'Su Sensörü ve Tahliye Pompası (her odaya ayrı)',
  ddos: 'Güvenlik Duvarı',
  hirsiz: 'Güvenlik Kamerası ve Güvenlik Görevlisi',
};

export interface HazardNotice {
  severity: Severity;
  text: string;
  objectId?: number;
  /** Şirket geçmişine de yazılacaksa başlık ve metin. */
  chronicle?: { title: string; text: string };
}

export interface HazardTarget {
  objectId?: number;
  roomId?: string;
}

const COLS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function label(obj: PlacedObject): string {
  return `${objectDef(obj.type)?.name ?? 'Nesne'} ${COLS[obj.x] ?? '?'}${obj.z + 1}`;
}

function tl(value: number): string {
  return `₺${Math.round(safe(value)).toLocaleString('tr-TR')}`;
}

function roomIdOf(obj: PlacedObject): string | null {
  return roomAt(obj.x, obj.z)?.id ?? null;
}

function roomName(roomId: string | null): string {
  return ROOMS.find((r) => r.id === roomId)?.name ?? 'Tesis';
}

/** Odada verilen türde (çalışır durumda) bir nesne var mı? */
export function roomHas(objects: readonly PlacedObject[], roomId: string | null, kind: string): boolean {
  return roomId !== null && objects.some((o) => objectDef(o.type)?.kind === kind && roomIdOf(o) === roomId);
}

function pickKind(rng: Rng): HazardKind {
  const weights = HAZARDS.weights;
  const total = HAZARD_KINDS.reduce((sum, k) => sum + weights[k], 0);
  let roll = rng.next() * total;
  for (const kind of HAZARD_KINDS) {
    roll -= weights[kind];
    if (roll < 0) return kind;
  }
  return 'yangin';
}

/** Bir sonraki felaketin zamanını ve türünü belirler. Hırsızlık gece saatlerine denk getirilir. */
export function scheduleHazard(rng: Rng, fromMinute: number, first: boolean, gapFactor = 1): { at: number; kind: HazardKind } {
  const tick = CONFIG.time.tickMinutes;
  const factor = gapFactor > 0 && Number.isFinite(gapFactor) ? gapFactor : 1;
  const gapDays = (first ? HAZARDS.firstAfterDays + rng.range(0, HAZARDS.firstSpreadDays) : rng.range(HAZARDS.minGapDays, HAZARDS.maxGapDays)) * factor;
  const kind = pickKind(rng);
  let at = Math.round((Math.max(0, safe(fromMinute)) + gapDays * 1440) / tick) * tick;
  if (kind === 'hirsiz') {
    // Hesaplanan günü izleyen gecenin ilk saatleri: böylece aralık hiçbir zaman kısalmaz.
    const day = Math.floor(at / 1440) + 1;
    const hour = HAZARDS.theft.hourFrom + rng.next() * (HAZARDS.theft.hourTo - HAZARDS.theft.hourFrom);
    at = Math.round((day * 1440 + hour * 60) / tick) * tick;
  }
  return { at, kind };
}

/** Yeni oyun için felaket takvimi. Tohum, oyunun tohumundan türetilir ama ana akıştan bağımsızdır. */
export function newHazardState(gameSeed: number, fromMinute = 0, first = true, gapFactor = 1): HazardState {
  const rng = createRng(((gameSeed >>> 0) ^ 0x9e3779b9) >>> 0);
  const next = scheduleHazard(rng, fromMinute, first, gapFactor);
  return { seed: rng.state(), nextAt: next.at, nextKind: next.kind, warned: false, active: null, count: 0 };
}

/** Su baskını ya da yangın yüzünden şu an çalışmayan nesnelerin kimlikleri. */
export function offlineObjectIds(state: Pick<GameState, 'hazards' | 'objects'>): number[] {
  const h = state.hazards?.active;
  if (!h || h.mitigated) return [];
  if (h.kind === 'su') {
    return state.objects.filter((o) => roomIdOf(o) === h.roomId && FLOOD_SENSITIVE.includes(objectDef(o.type)?.kind ?? 'decor')).map((o) => o.id);
  }
  if (h.kind === 'yangin' && h.objectId !== null) {
    const origin = state.objects.find((o) => o.id === h.objectId);
    return origin && !isRack(origin) ? [origin.id] : [];
  }
  return [];
}

/** Güvenlik duvarlarının süzemediği saldırı trafiği (Mbps); saldırı yoksa 0. */
export function ddosResidualMbps(state: Pick<GameState, 'hazards'> & Partial<Pick<GameState, 'net'>>, liveObjects: readonly PlacedObject[]): number {
  const h = state.hazards?.active;
  if (!h || h.kind !== 'ddos') return 0;
  // Güvenlik duvarları ve (varsa) korumalı internet tarifesi saldırı trafiğini süzer.
  const scrub = liveObjects.reduce((sum, o) => sum + safe(objectDef(o.type)?.scrubMbps), 0) + safe(findIsp(state.net?.plan)?.scrubMbps);
  return Math.max(0, safe(h.mbps) - scrub);
}

/** Saldırı altında hattın kullanılabilen payı (0–1). */
export function ddosUsableShare(residualMbps: number, capacityMbps: number): number {
  if (residualMbps <= 0) return 1;
  return Math.max(HAZARDS.ddos.floor, 1 - residualMbps / Math.max(1, safe(capacityMbps)));
}

/** Yangının ısı kaynağı olarak yeri (yangın yoksa null). */
export function fireOrigin(state: Pick<GameState, 'hazards' | 'objects'>): PlacedObject | null {
  const h = state.hazards?.active;
  if (!h || h.kind !== 'yangin' || h.mitigated || h.objectId === null) return null;
  return state.objects.find((o) => o.id === h.objectId) ?? null;
}

function hasServers(state: GameState): boolean {
  return state.objects.some((o) => o.servers.length > 0);
}

function finish(state: GameState, rng: Rng, fromMinute: number): void {
  const next = scheduleHazard(rng, fromMinute, false, DIFFICULTIES[state.difficulty]?.hazardGap ?? 1);
  state.hazards.active = null;
  state.hazards.nextAt = next.at;
  state.hazards.nextKind = next.kind;
  state.hazards.warned = false;
  state.hazards.seed = rng.state();
}

function beginFire(state: GameState, rng: Rng, target?: HazardTarget): HazardNotice[] {
  let origin = target?.objectId !== undefined ? state.objects.find((o) => o.id === target.objectId) : undefined;
  if (!origin) {
    const racks = state.objects.filter((o) => isRack(o) && o.servers.length > 0);
    const hottest = racks.slice().sort((a, b) => footprintTemperature(state.temps, objectFootprint(b)) - footprintTemperature(state.temps, objectFootprint(a)))[0];
    if (hottest && footprintTemperature(state.temps, objectFootprint(hottest)) >= CONFIG.thermal.throttleStart) origin = hottest;
    else {
      const electrical = state.objects.filter((o) => ['pdu', 'ups', 'generator'].includes(objectDef(o.type)?.kind ?? ''));
      const pool = [...racks, ...electrical];
      origin = pool.length > 0 ? rng.pick(pool) : undefined;
    }
  }
  if (!origin) return [];
  const roomId = roomIdOf(origin);
  const mitigated = roomHas(state.objects, roomId, 'suppression');
  const guard = staffEfficiency(state, 'guvenlik') > 0;
  const minutes = mitigated ? CONFIG.time.tickMinutes : guard ? HAZARDS.fire.guardMinutes : HAZARDS.fire.minutes;
  state.hazards.active = { kind: 'yangin', roomId, objectId: origin.id, startMinute: state.minute, endMinute: state.minute + minutes, mitigated, mbps: 0 };
  state.hazards.count += 1;
  if (mitigated) {
    for (const s of origin.servers) s.health = clamp(s.health - HAZARDS.fire.smokeDamage, 0, 100);
    return [{
      severity: 'warn', objectId: origin.id,
      text: `${label(origin)} tutuştu; yangın söndürme sistemi devreye girdi ve alevleri ilk dakikada bastırdı. Yalnızca duman hasarı var.`,
      chronicle: { title: `Yangın söndürüldü: ${roomName(roomId)}`, text: `${label(origin)} tutuştu; söndürme sistemi yangını büyümeden bastırdı.` },
    }];
  }
  return [{
    severity: 'danger', objectId: origin.id,
    text: `Yangın! ${label(origin)} alev aldı (${roomName(roomId)}). Bu odada yangın söndürme sistemi yok; ${guard ? 'güvenlik görevlin müdahale ediyor' : 'itfaiye yolda'}. Yakındaki raflar zarar görüyor.`,
  }];
}

function beginFlood(state: GameState, rng: Rng, target?: HazardTarget): HazardNotice[] {
  let roomId = target?.roomId ?? null;
  if (!roomId) {
    const pool: string[] = [];
    for (const room of ROOMS) {
      const inRoom = state.objects.filter((o) => roomIdOf(o) === room.id);
      if (inRoom.length === 0) continue;
      // Soğutucusu olan odada sızıntı olasılığı daha yüksektir.
      const weight = inRoom.some((o) => objectDef(o.type)?.kind === 'cooler') ? 3 : 1;
      for (let i = 0; i < weight; i++) pool.push(room.id);
    }
    roomId = pool.length > 0 ? rng.pick(pool) : null;
  }
  if (!roomId) return [];
  const mitigated = roomHas(state.objects, roomId, 'pump');
  const minutes = mitigated ? CONFIG.time.tickMinutes : HAZARDS.flood.minutes;
  state.hazards.active = { kind: 'su', roomId, objectId: null, startMinute: state.minute, endMinute: state.minute + minutes, mitigated, mbps: 0 };
  state.hazards.count += 1;
  if (mitigated) {
    return [{
      severity: 'warn',
      text: `Su baskını: ${roomName(roomId)} su almaya başladı; sensör algıladı, tahliye pompası suyu boşaltıyor. Cihazlar kuru.`,
      chronicle: { title: `Su baskını önlendi: ${roomName(roomId)}`, text: 'Tahliye pompası suyu cihazlara ulaşmadan boşalttı.' },
    }];
  }
  const down = offlineObjectIds(state).length;
  return [{
    severity: 'danger',
    text: `Su baskını! ${roomName(roomId)} su altında ve bu odada tahliye pompası yok. ${down > 0 ? `${down} elektrik cihazı devre dışı kaldı; ` : ''}rafların en alttaki sunucuları su alıyor.`,
  }];
}

/**
 * Vardiyadaki güvenlik görevlileri hırsızı yakalar mı? Kameralı odada tek görevli yeter;
 * kamerasız odada tek görevli şansa kalır (`roll`), iki görevli kesin yakalar.
 */
export function guardCatches(guards: number, camera: boolean, roll: number): boolean {
  if (guards <= 0) return false;
  return camera || guards >= 2 || roll < HAZARDS.theft.guardAloneChance;
}

function beginDdos(state: GameState, rng: Rng): HazardNotice[] {
  const line = safe(findIsp(state.net.plan)?.mbps) + (state.net.legacyUplink ? CONFIG.network.legacyMbps : 0);
  const D = HAZARDS.ddos;
  const mbps = Math.max(D.minMbps, Math.round((line * rng.range(D.minScale, D.maxScale)) / 10) * 10);
  const minutes = Math.round(rng.range(D.minMinutes, D.maxMinutes) / CONFIG.time.tickMinutes) * CONFIG.time.tickMinutes;
  const active: ActiveHazard = { kind: 'ddos', roomId: null, objectId: null, startMinute: state.minute, endMinute: state.minute + minutes, mitigated: false, mbps };
  state.hazards.active = active;
  state.hazards.count += 1;
  const live = state.objects;
  const residual = ddosResidualMbps(state, live);
  active.mitigated = residual <= 0;
  const size = `${mbps.toLocaleString('tr-TR')} Mbps`;
  if (active.mitigated) {
    return [{
      severity: 'warn',
      text: `DDoS saldırısı: ${size} saldırı trafiği geliyor; güvenlik duvarı hepsini süzüyor. Müşteriler etkilenmiyor.`,
      chronicle: { title: 'DDoS saldırısı püskürtüldü', text: `${size} büyüklüğündeki saldırıyı güvenlik duvarı süzdü.` },
    }];
  }
  return [{
    severity: 'danger',
    text: `DDoS saldırısı! ${size} saldırı trafiği internet hattını dolduruyor${residual < mbps ? `; güvenlik duvarı bir kısmını süzüyor, ${residual.toLocaleString('tr-TR')} Mbps geçiyor` : ''}. Ağ isteyen müşteriler eksik hizmet alıyor. Güvenlik duvarı kur.`,
  }];
}

function beginTheft(state: GameState, rng: Rng): HazardNotice[] {
  let best: { rack: PlacedObject; server: ServerUnit } | null = null;
  for (const rack of state.objects) {
    for (const server of rack.servers) {
      if (!best || safe(server.spec.price) > safe(best.server.spec.price)) best = { rack, server };
    }
  }
  if (!best) return [];
  const { rack, server } = best;
  const roomId = roomIdOf(rack);
  const camera = roomHas(state.objects, roomId, 'camera');
  const guards = staffEfficiency(state, 'guvenlik') > 0 ? headCount(state, 'guvenlik') : 0;
  state.hazards.count += 1;
  // Zar yalnızca sonucu şansa kalan durumda atılır (tek görevli, kamerasız oda).
  const caught = guardCatches(guards, camera, guards === 1 && !camera ? rng.next() : 1);
  if (caught) {
    state.reputation = clamp(state.reputation + 1, 0, 100);
    return [{
      severity: 'success', objectId: rack.id,
      text: `Gece ${roomName(roomId).toLocaleLowerCase('tr-TR')}na girmeye çalışan hırsızı güvenlik görevlin${camera ? ' kameralardan fark edip' : ''} kapıda yakaladı. Hiçbir şey çalınmadı.`,
      chronicle: { title: 'Hırsızlık önlendi', text: `Güvenlik görevlisi${camera ? ' ve kameralar' : ''} sayesinde gece gelen hırsız eli boş döndü.` },
    }];
  }
  rack.servers = rack.servers.filter((s) => s.id !== server.id);
  state.incidents = state.incidents.filter((i) => i.serverId !== server.id);
  const value = safe(server.spec.price);
  if (camera) {
    const paid = Math.round(value * HAZARDS.theft.insuranceRatio);
    state.money += paid;
    state.ledger.bonuses += paid;
    return [{
      severity: 'danger', objectId: rack.id,
      text: `Hırsızlık: ${label(rack)} rafından ${server.spec.name} çalındı. Kamera kaydı sayesinde sigorta ${tl(paid)} ödedi. Güvenlik görevlisi olsaydı önlenebilirdi.`,
      chronicle: { title: 'Hırsızlık: sigorta ödedi', text: `${server.spec.name} çalındı; kamera kaydıyla sigorta ${tl(paid)} ödedi.` },
    }];
  }
  return [{
    severity: 'danger', objectId: rack.id,
    text: `Hırsızlık: gece ${label(rack)} rafından ${server.spec.name} çalındı (${tl(value)}). Odada kamera olmadığı için sigorta ödemiyor. Kamera kur ve güvenlik görevlisi al.`,
    chronicle: { title: 'Hırsızlık: sunucu çalındı', text: `${server.spec.name} çalındı (${tl(value)}); kamera kaydı yoktu.` },
  }];
}

/**
 * Bir felaketi şimdi başlatır (durumu yerinde değiştirir) ve bildirimlerini döner.
 * Tesiste felaketin etkileyeceği bir şey yoksa hiçbir şey olmaz ve boş liste döner.
 */
export function beginHazard(state: GameState, kind: HazardKind, rng: Rng, target?: HazardTarget): HazardNotice[] {
  if (state.hazards.active) return [];
  let notes: HazardNotice[];
  if (kind === 'yangin') notes = beginFire(state, rng, target);
  else if (kind === 'su') notes = beginFlood(state, rng, target);
  else if (kind === 'ddos') notes = beginDdos(state, rng);
  else notes = beginTheft(state, rng);
  state.hazards.seed = rng.state();
  return notes;
}

function endHazard(state: GameState, h: ActiveHazard): HazardNotice[] {
  const F = HAZARDS;
  if (h.kind === 'yangin') {
    const origin = state.objects.find((o) => o.id === h.objectId);
    if (h.mitigated) {
      state.money -= F.fire.refillFee;
      state.ledger.repairs += F.fire.refillFee;
      return [{ severity: 'info', text: `Yangın söndürme sistemi yeniden dolduruldu (−${tl(F.fire.refillFee)}).` }];
    }
    let repair = 0;
    if (origin && !isRack(origin)) {
      repair = Math.round(safe(objectDef(origin.type)?.price) * F.fire.repairRatio);
      state.money -= repair;
      state.ledger.repairs += repair;
    }
    const room = state.objects.filter((o) => isRack(o) && roomIdOf(o) === h.roomId);
    const dead = room.reduce((n, o) => n + o.servers.filter((s) => s.health <= 0).length, 0);
    const detail = `${dead > 0 ? `${dead} sunucu kullanılamaz durumda; onar ya da sök.` : 'Kullanılamaz sunucu yok.'}${repair > 0 ? ` ${origin ? label(origin) : 'Cihaz'} onarıldı (−${tl(repair)}).` : ''}`;
    return [{
      severity: 'warn', ...(origin ? { objectId: origin.id } : {}),
      text: `Yangın kontrol altına alındı (${roomName(h.roomId)}). ${detail} Bu odaya yangın söndürme sistemi kurarsan bir dahaki yangın ilk dakikada söner.`,
      chronicle: { title: `Yangın: ${roomName(h.roomId)}`, text: `${origin ? label(origin) : 'Bir cihaz'} alev aldı. ${detail}` },
    }];
  }
  if (h.kind === 'su') {
    if (h.mitigated) {
      state.money -= F.flood.pumpFee;
      state.ledger.repairs += F.flood.pumpFee;
      return [{ severity: 'info', text: `Tahliye pompası işini bitirdi; sızıntı onarıldı (−${tl(F.flood.pumpFee)}).` }];
    }
    const affected = state.objects.filter((o) => roomIdOf(o) === h.roomId && (isRack(o) || FLOOD_SENSITIVE.includes(objectDef(o.type)?.kind ?? 'decor'))).length;
    const fee = affected * F.flood.cleanupFee;
    state.money -= fee;
    state.ledger.repairs += fee;
    return [{
      severity: 'warn',
      text: `Su çekildi (${roomName(h.roomId)}): cihazlar yeniden çalışıyor. Temizlik ve kurutma ${affected} cihaz için −${tl(fee)}. Bu odaya tahliye pompası kurarsan bir dahaki baskın cihazlara ulaşmaz.`,
      chronicle: { title: `Su baskını: ${roomName(h.roomId)}`, text: `Oda ${Math.round((h.endMinute - h.startMinute) / 60)} saat su altında kaldı; temizlik ${tl(fee)} tuttu.` },
    }];
  }
  if (h.kind === 'ddos') {
    const hours = Math.round(((h.endMinute - h.startMinute) / 60) * 10) / 10;
    return [{
      severity: 'success',
      text: `Saldırı sona erdi: ${hours.toLocaleString('tr-TR')} saat süren ${safe(h.mbps).toLocaleString('tr-TR')} Mbps'lik DDoS saldırısı kesildi. Ağ kapasitesi normale döndü.`,
      ...(h.mitigated ? {} : { chronicle: { title: 'DDoS saldırısı', text: `${hours.toLocaleString('tr-TR')} saat boyunca internet hattı saldırı trafiğiyle doldu; güvenlik duvarı yetersizdi.` } }),
    }];
  }
  return [];
}

function warningFor(kind: HazardKind): { minutes: number; text: string } | null {
  if (kind === 'su') {
    return { minutes: HAZARDS.flood.warningMinutes, text: `Meteoroloji uyarısı: yaklaşık ${Math.round(HAZARDS.flood.warningMinutes / 60)} saat içinde şiddetli yağış bekleniyor. Tahliye pompası olmayan odalar su alabilir.` };
  }
  if (kind === 'ddos') {
    return { minutes: HAZARDS.ddos.warningMinutes, text: `Tehdit istihbaratı: ağına yönelik saldırı hazırlığı görülüyor; yaklaşık ${Math.round(HAZARDS.ddos.warningMinutes / 60)} saat içinde DDoS saldırısı başlayabilir. Güvenlik duvarın yoksa şimdi kur.` };
  }
  return null;
}

/**
 * Felaketleri bir adım ilerletir (durumu yerinde değiştirir): uyarı, başlangıç, süren hasar ve bitiş.
 * `endMinute`: bu adımın sonundaki oyun dakikası.
 */
export function stepHazards(state: GameState, endMinute: number): HazardNotice[] {
  const H = state.hazards;
  if (!H) return [];
  const notes: HazardNotice[] = [];
  const tick = CONFIG.time.tickMinutes;
  const rng = createRng(H.seed);

  if (!H.active) {
    if (!state.settings.disasters) return notes;
    // Ayar yeniden açıldıysa ya da takvim geçmişte kaldıysa yeni bir tarih belirlenir.
    if (H.nextAt < state.minute - tick) {
      finish(state, rng, state.minute);
      return notes;
    }
    const warning = warningFor(H.nextKind);
    if (warning && !H.warned && state.minute >= H.nextAt - warning.minutes && state.minute < H.nextAt && hasServers(state)) {
      H.warned = true;
      notes.push({ severity: 'warn', text: warning.text });
    }
    if (state.minute >= H.nextAt) {
      if (!hasServers(state)) {
        H.nextAt = state.minute + HAZARDS.postponeDays * 1440;
        H.warned = false;
        return notes;
      }
      const started = beginHazard(state, H.nextKind, rng);
      for (const n of started) notes.push(n);
      // Hırsızlık anlık bir olaydır; başlamayan felaket de yeniden planlanır.
      if (!H.active) finish(state, rng, state.minute);
    }
    return notes;
  }

  const h = H.active;
  if (!h.mitigated) {
    if (h.kind === 'yangin') {
      const origin = state.objects.find((o) => o.id === h.objectId);
      if (origin) {
        const fp = objectFootprint(origin);
        for (const obj of state.objects) {
          if (!isRack(obj) || roomIdOf(obj) !== h.roomId) continue;
          let loss = 0;
          if (obj.id === origin.id) loss = HAZARDS.fire.originDamagePerTick;
          else {
            const other = objectFootprint(obj);
            let nearest = Infinity;
            for (let z = other.z; z < other.z + other.d; z++) {
              for (let x = other.x; x < other.x + other.w; x++) nearest = Math.min(nearest, distanceToFootprint(x, z, fp));
            }
            if (nearest <= HAZARDS.fire.nearRadius) loss = HAZARDS.fire.nearDamagePerTick;
          }
          if (loss > 0) for (const s of obj.servers) s.health = clamp(s.health - loss, 0, 100);
        }
      }
    } else if (h.kind === 'su') {
      for (const obj of state.objects) {
        if (!isRack(obj) || roomIdOf(obj) !== h.roomId) continue;
        const bottom = obj.servers[0];
        if (bottom) bottom.health = clamp(bottom.health - HAZARDS.flood.bottomDamagePerTick, 0, 100);
      }
    }
  }
  if (endMinute >= h.endMinute) {
    for (const n of endHazard(state, h)) notes.push(n);
    finish(state, rng, endMinute);
  }
  return notes;
}

/** Kayıttan okunan ya da eksik olan felaket durumunu geçerli hale getirir. */
export function readHazardState(raw: unknown, gameSeed: number, minute: number, objects: readonly PlacedObject[]): HazardState {
  const fresh = newHazardState((gameSeed ^ Math.round(minute)) >>> 0, minute, minute === 0);
  if (typeof raw !== 'object' || raw === null) return fresh;
  const r = raw as Record<string, unknown>;
  const kindOk = (k: unknown): k is HazardKind => typeof k === 'string' && (HAZARD_KINDS as readonly string[]).includes(k);
  const out: HazardState = {
    seed: typeof r.seed === 'number' && Number.isFinite(r.seed) ? r.seed >>> 0 : fresh.seed,
    nextAt: typeof r.nextAt === 'number' && Number.isFinite(r.nextAt) && kindOk(r.nextKind) ? Math.max(0, Math.round(r.nextAt)) : fresh.nextAt,
    nextKind: typeof r.nextAt === 'number' && Number.isFinite(r.nextAt) && kindOk(r.nextKind) ? r.nextKind : fresh.nextKind,
    warned: r.warned === true,
    active: null,
    count: Math.max(0, Math.round(safe(r.count))),
  };
  const a = r.active;
  if (typeof a === 'object' && a !== null) {
    const h = a as Record<string, unknown>;
    const start = Math.max(0, Math.round(safe(h.startMinute)));
    const end = Math.round(safe(h.endMinute));
    const objectId = typeof h.objectId === 'number' && objects.some((o) => o.id === h.objectId) ? h.objectId : null;
    const roomId = typeof h.roomId === 'string' && ROOMS.some((room) => room.id === h.roomId) ? h.roomId : null;
    const valid =
      kindOk(h.kind) && h.kind !== 'hirsiz' && end > start &&
      (h.kind !== 'yangin' || (objectId !== null && roomId !== null)) && (h.kind !== 'su' || roomId !== null);
    if (valid) {
      out.active = { kind: h.kind as HazardKind, roomId, objectId, startMinute: start, endMinute: end, mitigated: h.mitigated === true, mbps: Math.max(0, safe(h.mbps)) };
    }
  }
  return out;
}
