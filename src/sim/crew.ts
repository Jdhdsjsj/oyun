/**
 * Çalışan derinliği: moral, maaş düzeyi, vardiya ve operasyon odasının sıcaklığı.
 *
 * - Her çalışanın morali (0–100) maaş düzeyinin belirlediği hedefe doğru yavaşça kayar.
 * - Operasyon odası ısınırsa hedef düşer; oda sıcakken çalışan ayrıca yavaşlar.
 * - Verim = moral çarpanı × oda çarpanı; vardiyası dışındaki çalışanın verimi 0'dır.
 *   Rollerin etkileri (indirim, hız, özen) bu verimle ölçeklenir.
 * - Morali uzun süre dipte kalan çalışan istifa eder.
 * - Aynı işe birden çok kişi alınabilir (ekip). Maaş düzeyi, vardiya ve moral ekip içindir; etki ekip büyüdükçe azalan verimle artar.
 * Buradaki her şey saf fonksiyondur; durum yalnızca `stepCrew` içinde, verilen kopya üzerinde değişir.
 */
import { CONFIG, CREW, objectDef, ROOMS, STAFF, TICK_DAYS, TICK_HOURS, type StaffRole } from './config';
import { cellIndex } from './grid';
import { clamp, safe } from './num';
import type { CrewMember, GameState } from './types';

export function newCrewMember(): CrewMember {
  return { morale: CREW.startMorale, pay: 'normal', shift: 'tam', lowTicks: 0, bonusDay: 0 };
}

function hired(state: Pick<GameState, 'staff'>, role: StaffRole): boolean {
  return Array.isArray(state.staff) && state.staff.includes(role);
}

/** Bu işte kaç kişi çalışıyor? */
export function headCount(state: Pick<GameState, 'staff'>, role: StaffRole): number {
  return Array.isArray(state.staff) ? state.staff.filter((r) => r === role).length : 0;
}

/** Ekip büyüklüğünün etki çarpanı: bir kişi 1, iki kişi 1,5, üç kişi 1,8. */
export function teamFactor(count: number): number {
  const n = Math.max(0, Math.min(CREW.maxPerRole, Math.floor(safe(count))));
  return CREW.teamFactor[n] ?? 0;
}

/** Çalışanın kaydı; kayıt yoksa (eski kayıtlar) varsayılan değerler. */
export function crewMember(state: Pick<GameState, 'crew'>, role: StaffRole): CrewMember {
  return state.crew?.[role] ?? newCrewMember();
}

/** Operasyon odasının ortalama sıcaklığı (°C). */
export function opsRoomTemp(temps: readonly number[]): number {
  const room = ROOMS.find((r) => r.id === 'operasyon');
  if (!room) return CONFIG.thermal.ambient;
  let sum = 0;
  let n = 0;
  for (let z = room.z0; z <= room.z1; z++) {
    for (let x = room.x0; x <= room.x1; x++) {
      sum += safe(temps[cellIndex(x, z)], CONFIG.thermal.ambient);
      n++;
    }
  }
  return n > 0 ? sum / n : CONFIG.thermal.ambient;
}

export function onShift(member: Pick<CrewMember, 'shift'>, minute: number): boolean {
  const shift = CREW.shift[member.shift] ?? CREW.shift.tam;
  const hour = (Math.max(0, safe(minute)) % 1440) / 60;
  return hour >= shift.from && hour < shift.to;
}

/** Moralin yaklaştığı değer: maaş düzeyi belirler, sıcak oda düşürür. */
export function moraleTarget(member: Pick<CrewMember, 'pay'>, opsTemp: number): number {
  const base = (CREW.pay[member.pay] ?? CREW.pay.normal).morale;
  const t = safe(opsTemp, CONFIG.thermal.ambient);
  const penalty = t >= CREW.hotTemp ? CREW.hotMoralePenalty : t > CREW.comfortTemp ? CREW.warmMoralePenalty : 0;
  return clamp(base - penalty, 0, 100);
}

export function moraleFactor(morale: number): number {
  const m = clamp(morale, 0, 100);
  for (const [limit, factor] of CREW.moraleSteps) if (m >= limit) return factor;
  return 0.5;
}

/** Sıcak odada çalışan yavaşlar. */
export function roomHeatFactor(opsTemp: number): number {
  const t = safe(opsTemp, CONFIG.thermal.ambient);
  return t >= CREW.veryHotTemp ? 0.5 : t >= CREW.hotTemp ? 0.75 : 1;
}

/** Rolün şu anki verimi: 0 = ekipte yok ya da vardiyası dışında; 1 = tek kişi, normal; morali yüksekse ve ekip büyükse artar. */
export function staffEfficiency(state: Pick<GameState, 'staff' | 'crew' | 'temps' | 'minute'>, role: StaffRole): number {
  if (!hired(state, role)) return 0;
  const member = crewMember(state, role);
  if (!onShift(member, state.minute)) return 0;
  return moraleFactor(member.morale) * roomHeatFactor(opsRoomTemp(state.temps)) * teamFactor(headCount(state, role));
}

/** Bir indirimin inebileceği en düşük çarpan: ekip ne kadar büyürse büyüsün etki sıfıra inmez. */
const EFFECT_FLOOR = 0.15;

/** Bir etkiyi verimle ölçekler: verim 1 iken `base`, 0 iken etkisiz (1); büyük ekipte etki `base`i aşar. */
export function scaleEffect(base: number, efficiency: number): number {
  if (efficiency === 1) return base;
  const value = 1 + (base - 1) * Math.max(0, efficiency);
  return base < 1 ? Math.max(EFFECT_FLOOR, value) : value;
}

/** Bir çalışanın günlük maaşı: rolün maaşı × maaş düzeyi × vardiya. Ekipte herkes aynı maaşı alır. */
export function staffWage(state: Pick<GameState, 'crew'>, role: StaffRole): number {
  const member = crewMember(state, role);
  return STAFF[role].wage * (CREW.pay[member.pay] ?? CREW.pay.normal).wage * (CREW.shift[member.shift] ?? CREW.shift.tam).wage;
}

export function moraleLabel(morale: number): string {
  const m = clamp(morale, 0, 100);
  return m >= 80 ? 'Çok iyi' : m >= 50 ? 'İyi' : m >= 25 ? 'Düşük' : 'Çok düşük';
}

/**
 * Bir adımda ekiplerin moralini günceller (ekip başına bir kez). Morali uzun süre dipte kalan ekipten bir kişi istifa eder;
 * istifa edilen rollerin listesini döner (durumu yerinde değiştirir).
 */
export function stepCrew(state: GameState): StaffRole[] {
  const staff = Array.isArray(state.staff) ? state.staff : [];
  if (!state.crew) state.crew = {};
  const quit: StaffRole[] = [];
  if (staff.length === 0) return quit;
  const temp = opsRoomTemp(state.temps);
  const k = 1 - Math.exp(-TICK_DAYS / CREW.moraleTauDays);
  const limit = Math.round(CREW.quitAfterHours / TICK_HOURS);
  for (const role of new Set(staff)) {
    const member = state.crew[role] ?? newCrewMember();
    state.crew[role] = member;
    const target = moraleTarget(member, temp);
    member.morale = clamp(member.morale + (target - member.morale) * k, 0, 100);
    member.lowTicks = member.morale < CREW.quitBelow ? member.lowTicks + 1 : 0;
    if (member.lowTicks >= limit) quit.push(role);
  }
  for (const role of quit) removeOne(state, role);
  return quit;
}

/** Ekipten bir kişiyi çıkarır; son kişi de gittiyse ekibin kaydını siler. */
export function removeOne(state: GameState, role: StaffRole): void {
  const at = state.staff.lastIndexOf(role);
  if (at < 0) return;
  state.staff = state.staff.filter((_, i) => i !== at);
  if (headCount(state, role) > 0) {
    const member = state.crew[role];
    if (member) member.lowTicks = 0;
    return;
  }
  delete state.crew[role];
  if (role === 'teknisyen') state.techRackId = null;
}

// ---------------------------------------------------------------------------------------------
// Sahnedeki çalışanlar
// ---------------------------------------------------------------------------------------------

/** Bir çalışanın sahnede durduğu yer: bağlı olduğu nesne ve o nesnenin yerel eksenlerindeki konumu [x, z]. */
export interface StaffSpot {
  /** Kişinin kimliği: rol ve ekip içindeki sırası (`teknisyen#2`). */
  key: string;
  role: StaffRole;
  objectId: number;
  local: [number, number];
  /** sit: masasında oturuyor; work: bir rafın başında çalışıyor. */
  pose: 'sit' | 'work';
}

/** Masadaki sandalyenin masaya göre yeri (masa modeliyle aynı). */
const SEAT: [number, number] = [0, 0.26];

/**
 * Vardiyadaki çalışanların sahnedeki yerleri. Her çalışan, işe alınma sırasına göre bir masaya oturur;
 * bakım teknisyeni çağrıldığı arızanın ya da atandığı rafın başındadır. Masası olmayan ya da vardiyası bitmiş çalışan görünmez.
 */
export function staffSpots(state: Pick<GameState, 'staff' | 'crew' | 'objects' | 'incidents' | 'techRackId' | 'minute'>): StaffSpot[] {
  const desks = state.objects.filter((o) => objectDef(o.type)?.kind === 'desk').sort((a, b) => a.id - b.id);
  const spots: StaffSpot[] = [];
  const seen: Partial<Record<StaffRole, number>> = {};
  (state.staff ?? []).forEach((role, index) => {
    const nth = (seen[role] ?? 0) + 1;
    seen[role] = nth;
    const key = `${role}#${nth}`;
    if (!onShift(crewMember(state, role), state.minute)) return;
    const desk = desks[index];
    if (!desk) return;
    // Arızaya ya da atanan rafa ekipten bir teknisyen gider; ötekiler masasında kalır.
    if (role === 'teknisyen' && nth === 1) {
      const job = state.incidents.find((i) => i.technicianEta !== null);
      const rack = state.objects.find((o) => o.id === (job ? job.rackId : state.techRackId) && objectDef(o.type)?.kind === 'rack');
      if (rack) {
        spots.push({ key, role, objectId: rack.id, local: [0, (objectDef(rack.type)?.d ?? 1) / 2 + 0.42], pose: 'work' });
        return;
      }
    }
    spots.push({ key, role, objectId: desk.id, local: [...SEAT], pose: 'sit' });
  });
  return spots;
}
