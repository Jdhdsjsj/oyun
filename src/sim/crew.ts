/**
 * Çalışan derinliği: moral, maaş düzeyi, vardiya ve operasyon odasının sıcaklığı.
 *
 * - Her çalışanın morali (0–100) maaş düzeyinin belirlediği hedefe doğru yavaşça kayar.
 * - Operasyon odası ısınırsa hedef düşer; oda sıcakken çalışan ayrıca yavaşlar.
 * - Verim = moral çarpanı × oda çarpanı; vardiyası dışındaki çalışanın verimi 0'dır.
 *   Rollerin etkileri (indirim, hız, özen) bu verimle ölçeklenir.
 * - Morali uzun süre dipte kalan çalışan istifa eder.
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

/** Rolün şu anki verimi: 0 = ekipte yok ya da vardiyası dışında; 1 = normal; 1,1 = morali yüksek. */
export function staffEfficiency(state: Pick<GameState, 'staff' | 'crew' | 'temps' | 'minute'>, role: StaffRole): number {
  if (!hired(state, role)) return 0;
  const member = crewMember(state, role);
  if (!onShift(member, state.minute)) return 0;
  return moraleFactor(member.morale) * roomHeatFactor(opsRoomTemp(state.temps));
}

/** Bir etkiyi verimle ölçekler: verim 1 iken `base`, 0 iken etkisiz (1). */
export function scaleEffect(base: number, efficiency: number): number {
  if (efficiency === 1) return base;
  return 1 + (base - 1) * Math.max(0, efficiency);
}

/** Çalışanın günlük maaşı: rolün maaşı × maaş düzeyi × vardiya. */
export function staffWage(state: Pick<GameState, 'crew'>, role: StaffRole): number {
  const member = crewMember(state, role);
  return STAFF[role].wage * (CREW.pay[member.pay] ?? CREW.pay.normal).wage * (CREW.shift[member.shift] ?? CREW.shift.tam).wage;
}

export function moraleLabel(morale: number): string {
  const m = clamp(morale, 0, 100);
  return m >= 80 ? 'Çok iyi' : m >= 50 ? 'İyi' : m >= 25 ? 'Düşük' : 'Çok düşük';
}

/** Bir adımda morali günceller; istifa eden rollerin listesini döner (durumu yerinde değiştirir). */
export function stepCrew(state: GameState): StaffRole[] {
  const staff = Array.isArray(state.staff) ? state.staff : [];
  if (!state.crew) state.crew = {};
  const quit: StaffRole[] = [];
  if (staff.length === 0) return quit;
  const temp = opsRoomTemp(state.temps);
  const k = 1 - Math.exp(-TICK_DAYS / CREW.moraleTauDays);
  const limit = Math.round(CREW.quitAfterHours / TICK_HOURS);
  for (const role of staff) {
    const member = state.crew[role] ?? newCrewMember();
    state.crew[role] = member;
    const target = moraleTarget(member, temp);
    member.morale = clamp(member.morale + (target - member.morale) * k, 0, 100);
    member.lowTicks = member.morale < CREW.quitBelow ? member.lowTicks + 1 : 0;
    if (member.lowTicks >= limit) quit.push(role);
  }
  for (const role of quit) {
    state.staff = state.staff.filter((r) => r !== role);
    delete state.crew[role];
    if (role === 'teknisyen') state.techRackId = null;
  }
  return quit;
}

// ---------------------------------------------------------------------------------------------
// Sahnedeki çalışanlar
// ---------------------------------------------------------------------------------------------

/** Bir çalışanın sahnede durduğu yer: bağlı olduğu nesne ve o nesnenin yerel eksenlerindeki konumu [x, z]. */
export interface StaffSpot {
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
  (state.staff ?? []).forEach((role, index) => {
    if (!onShift(crewMember(state, role), state.minute)) return;
    const desk = desks[index];
    if (!desk) return;
    if (role === 'teknisyen') {
      const job = state.incidents.find((i) => i.technicianEta !== null);
      const rack = state.objects.find((o) => o.id === (job ? job.rackId : state.techRackId) && objectDef(o.type)?.kind === 'rack');
      if (rack) {
        spots.push({ role, objectId: rack.id, local: [0, (objectDef(rack.type)?.d ?? 1) / 2 + 0.42], pose: 'work' });
        return;
      }
    }
    spots.push({ role, objectId: desk.id, local: [...SEAT], pose: 'sit' });
  });
  return spots;
}
