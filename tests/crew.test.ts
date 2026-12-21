import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, CREW, ROOMS, STAFF, STAFF_EFFECTS, TICKS_PER_DAY } from '../src/sim/config';
import { fireStaff, giveStaffBonus, hireStaff, placeObject, setStaffPay, setStaffShift } from '../src/sim/actions';
import { crewMember, moraleFactor, moraleTarget, onShift, opsRoomTemp, roomHeatFactor, staffEfficiency, staffSpots, staffWage } from '../src/sim/crew';
import { computeSnapshot, createNewGame, electricityPrice, runTicks } from '../src/sim/engine';
import { cellIndex } from '../src/sim/grid';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { add, must, online } from './helpers';

function facility(): GameState {
  let s: GameState = online({ ...createNewGame(77), money: 100_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal', 2);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  for (const x of [10, 11, 12, 13]) s = must(placeObject(s, 'desk', x, 7, 0));
  return { ...s, offers: [], settings: { ...s.settings, disasters: false } };
}

/** Operasyon odasının her karesini verilen sıcaklığa getirir. */
function heatOps(state: GameState, temp: number): GameState {
  const s = structuredClone(state);
  const room = ROOMS.find((r) => r.id === 'operasyon')!;
  for (let z = room.z0; z <= room.z1; z++) for (let x = room.x0; x <= room.x1; x++) s.temps[cellIndex(x, z)] = temp;
  return s;
}

const at = (state: GameState, hour: number): GameState => ({ ...state, minute: hour * 60 });

test('yeni çalışan: moral başlangıç değerinde, normal maaşla, 7/24 çalışır ve tam verim verir', () => {
  const s = must(hireStaff(facility(), 'enerji'));
  const m = crewMember(s, 'enerji');
  assert.equal(m.morale, CREW.startMorale);
  assert.equal(m.pay, 'normal');
  assert.equal(m.shift, 'tam');
  assert.equal(staffEfficiency(s, 'enerji'), 1);
  assert.equal(staffEfficiency(s, 'satis'), 0, 'işe alınmamış rolün verimi yoktur');
  assert.equal(staffWage(s, 'enerji'), STAFF.enerji.wage);
  assert.equal(electricityPrice(s), CONFIG.economy.electricityPrice * STAFF_EFFECTS.electricityFactor);
});

test('maaş düzeyi: düşük maaş gideri azaltır ama morali düşürür, yüksek maaş morali ve verimi yükseltir', () => {
  const hired = must(hireStaff(facility(), 'enerji'));
  const low = must(setStaffPay(hired, 'enerji', 'dusuk'));
  const high = must(setStaffPay(hired, 'enerji', 'yuksek'));
  assert.equal(computeSnapshot(low).dailyWages, STAFF.enerji.wage * CREW.pay.dusuk.wage);
  assert.equal(computeSnapshot(high).dailyWages, STAFF.enerji.wage * CREW.pay.yuksek.wage);
  assert.equal(setStaffPay(hired, 'enerji', 'bedava').ok, false);
  assert.equal(setStaffPay(hired, 'satis', 'yuksek').ok, false, 'ekipte olmayan çalışanın maaşı değişmez');
  assert.equal(setStaffPay(hired, 'enerji', 'normal').ok, false, 'aynı düzey yeniden seçilemez');

  const days = 6 * TICKS_PER_DAY;
  const lowAfter = crewMember(runTicks(low, days).state, 'enerji').morale;
  const sameAfter = crewMember(runTicks(hired, days).state, 'enerji').morale;
  const highAfter = crewMember(runTicks(high, days).state, 'enerji').morale;
  assert.ok(Math.abs(sameAfter - CREW.pay.normal.morale) < 1, `normal maaşta moral yerinde kalır (${sameAfter.toFixed(1)})`);
  assert.ok(lowAfter < 50 && lowAfter > CREW.pay.dusuk.morale - 1, `düşük maaşta moral ${CREW.pay.dusuk.morale} civarına iner (${lowAfter.toFixed(1)})`);
  assert.ok(highAfter > 88, `yüksek maaşta moral yükselir (${highAfter.toFixed(1)})`);

  assert.equal(moraleFactor(95), 1.1, 'yüksek moral %10 fazla verim');
  assert.equal(moraleFactor(70), 1);
  assert.equal(moraleFactor(40), 0.75);
  assert.equal(moraleFactor(10), 0.5);
});

test('verim rolün etkisini ölçekler: morali düşük enerji mühendisi daha az tasarruf sağlar', () => {
  const hired = must(hireStaff(facility(), 'enerji'));
  const sad: GameState = { ...hired, crew: { ...hired.crew, enerji: { ...crewMember(hired, 'enerji'), morale: 40 } } };
  assert.equal(staffEfficiency(sad, 'enerji'), 0.75);
  const saving = 1 - STAFF_EFFECTS.electricityFactor;
  assert.ok(Math.abs(electricityPrice(sad) / CONFIG.economy.electricityPrice - (1 - saving * 0.75)) < 1e-9);
  const happy: GameState = { ...hired, crew: { ...hired.crew, enerji: { ...crewMember(hired, 'enerji'), morale: 95 } } };
  assert.ok(electricityPrice(happy) < electricityPrice(hired), 'morali yüksek mühendis daha çok tasarruf sağlar');
});

test('vardiya: gündüz vardiyası maaşı düşürür, çalışan yalnızca 08–20 arasında iş görür', () => {
  const hired = must(hireStaff(facility(), 'enerji'));
  const day = must(setStaffShift(hired, 'enerji', 'gunduz'));
  assert.equal(crewMember(day, 'enerji').shift, 'gunduz');
  assert.equal(computeSnapshot(day).dailyWages, STAFF.enerji.wage * CREW.shift.gunduz.wage);
  assert.equal(setStaffShift(hired, 'enerji', 'gece').ok, false);
  assert.equal(setStaffShift(hired, 'enerji', 'tam').ok, false, 'aynı vardiya yeniden seçilemez');

  assert.equal(onShift(crewMember(day, 'enerji'), 12 * 60), true);
  assert.equal(onShift(crewMember(day, 'enerji'), 8 * 60), true);
  assert.equal(onShift(crewMember(day, 'enerji'), 20 * 60), false);
  assert.equal(onShift(crewMember(day, 'enerji'), 1440 + 3 * 60), false, 'ertesi gece de çalışmaz');
  assert.equal(onShift(crewMember(hired, 'enerji'), 3 * 60), true, '7/24 vardiya gece de çalışır');

  assert.equal(staffEfficiency(at(day, 12), 'enerji'), 1);
  assert.equal(staffEfficiency(at(day, 2), 'enerji'), 0);
  assert.equal(electricityPrice(at(day, 2)), CONFIG.economy.electricityPrice, 'gece indirim yok');
  assert.equal(electricityPrice(at(day, 12)), CONFIG.economy.electricityPrice * STAFF_EFFECTS.electricityFactor);

  // Bir günlük fatura: gündüzcü mühendis, 7/24 çalışanın sağladığı tasarrufun yarısını sağlar.
  const bill = (s: GameState): number => { const r = runTicks(s, TICKS_PER_DAY).state.history.at(-1)!; return r.electricityServers + r.electricityCooling; };
  const none = bill(facility());
  const full = bill(hired);
  const half = bill(day);
  assert.ok(full < half && half < none, `fatura: 7/24 ${full.toFixed(0)} < gündüz ${half.toFixed(0)} < çalışansız ${none.toFixed(0)}`);
  assert.ok(Math.abs((none - half) / (none - full) - 0.5) < 0.02, 'tasarruf yarıya iner');
});

test('sıcak operasyon odası morali düşürür ve çalışanı yavaşlatır', () => {
  const hired = must(hireStaff(facility(), 'enerji'));
  assert.ok(opsRoomTemp(hired.temps) < CREW.comfortTemp, 'oda başta serin');
  assert.equal(roomHeatFactor(24), 1);
  assert.equal(roomHeatFactor(CREW.hotTemp), 0.75);
  assert.equal(roomHeatFactor(CREW.veryHotTemp + 1), 0.5);

  const m = crewMember(hired, 'enerji');
  assert.equal(moraleTarget(m, 24), CREW.pay.normal.morale);
  assert.equal(moraleTarget(m, 28), CREW.pay.normal.morale - CREW.warmMoralePenalty);
  assert.equal(moraleTarget(m, 33), CREW.pay.normal.morale - CREW.hotMoralePenalty);

  const hot = heatOps(hired, 33);
  assert.ok(Math.abs(opsRoomTemp(hot.temps) - 33) < 1e-9);
  assert.equal(staffEfficiency(hot, 'enerji'), 0.75, 'sıcak odada verim düşer');
  assert.equal(computeSnapshot(hot).opsTemp, 33);
  const after = runTicks(hot, 3).state;
  assert.ok(crewMember(after, 'enerji').morale < CREW.startMorale, 'sıcak odada moral düşmeye başlar');
  const cool = runTicks(hired, 3).state;
  assert.equal(crewMember(cool, 'enerji').morale, CREW.startMorale, 'serin odada moral aynı kalır');
});

test('prim: moral yükselir, bedeli kesilir, art arda verilemez', () => {
  const hired = must(hireStaff(facility(), 'teknisyen'));
  const sad: GameState = { ...hired, crew: { teknisyen: { ...crewMember(hired, 'teknisyen'), morale: 40 } } };
  const paid = must(giveStaffBonus(sad, 'teknisyen'));
  const cost = STAFF.teknisyen.wage * CREW.bonusDays;
  assert.equal(sad.money - paid.money, cost);
  assert.equal(paid.ledger.wages - sad.ledger.wages, cost, 'prim maaş giderine yazılır');
  assert.equal(crewMember(paid, 'teknisyen').morale, 40 + CREW.bonusMorale);
  assert.equal(giveStaffBonus(paid, 'teknisyen').ok, false, 'aynı gün ikinci prim verilemez');
  const later = runTicks(paid, CREW.bonusCooldownDays * TICKS_PER_DAY).state;
  assert.equal(giveStaffBonus(later, 'teknisyen').ok, true, 'bekleme süresi dolunca yeniden verilebilir');
  assert.equal(giveStaffBonus({ ...sad, money: 5 }, 'teknisyen').ok, false);
  assert.equal(giveStaffBonus(sad, 'satis').ok, false);
});

test('morali dibe vuran çalışan istifa eder; masası boşalır', () => {
  const hired = must(setStaffPay(must(hireStaff(facility(), 'musteri')), 'musteri', 'dusuk'));
  const miserable: GameState = heatOps({ ...hired, crew: { musteri: { ...crewMember(hired, 'musteri'), morale: 2 } } }, 36);
  // Oda sıcak kalsın diye her adımda yeniden ısıtılır (gerçekte: klimasız, kalabalık bir oda).
  let s = miserable;
  const notices: string[] = [];
  for (let i = 0; i < TICKS_PER_DAY * 2 && s.staff.includes('musteri'); i++) {
    const r = runTicks(heatOps(s, 36), 1);
    s = r.state;
    for (const e of r.events) if (e.kind === 'notice') notices.push(e.text);
  }
  assert.deepEqual(s.staff, [], 'çalışan ekipten ayrılır');
  assert.equal(s.crew.musteri, undefined);
  assert.ok(notices.some((t) => /istifa etti/.test(t)), 'istifa duyurulur');
  assert.equal(must(hireStaff(s, 'satis')).staff.length, 1, 'masası boşalmıştır');
});

test('işten çıkarılan çalışanın kaydı silinir; yeniden alınan çalışan sıfırdan başlar', () => {
  const hired = must(setStaffPay(must(hireStaff(facility(), 'satis')), 'satis', 'yuksek'));
  const fired = must(fireStaff(hired, 'satis'));
  assert.equal(fired.crew.satis, undefined);
  assert.equal(crewMember(must(hireStaff(fired, 'satis')), 'satis').pay, 'normal');
});

test('çalışan ayrıntıları kayıtta korunur; ayrıntısız eski kayıt varsayılanlarla açılır', () => {
  let s = must(hireStaff(facility(), 'enerji'));
  s = must(setStaffPay(s, 'enerji', 'yuksek'));
  s = must(setStaffShift(s, 'enerji', 'gunduz'));
  s = { ...s, crew: { enerji: { ...crewMember(s, 'enerji'), morale: 83.5 } } };
  const loaded = parseSave(serializeSave(s, 1));
  assert.ok(loaded.ok);
  if (!loaded.ok) return;
  assert.deepEqual(loaded.state.crew, s.crew);

  const old = JSON.parse(serializeSave(s, 1)) as { version: number; state: Record<string, unknown> };
  delete old.state.crew;
  old.version = 2;
  const migrated = parseSave(JSON.stringify(old));
  assert.ok(migrated.ok);
  if (!migrated.ok) return;
  assert.deepEqual(migrated.state.staff, ['enerji']);
  assert.deepEqual(crewMember(migrated.state, 'enerji'), { morale: CREW.startMorale, pay: 'normal', shift: 'tam', lowTicks: 0, bonusDay: 0 });

  const broken = JSON.parse(serializeSave(s, 1)) as { state: { crew: Record<string, unknown> } };
  broken.state.crew = { enerji: { morale: 'çok', pay: 'altın', shift: 7 }, hayalet: { morale: 50 } };
  const fixed = parseSave(JSON.stringify(broken));
  assert.ok(fixed.ok && fixed.state.crew.enerji!.pay === 'normal' && fixed.state.crew.enerji!.morale === CREW.startMorale);
  assert.ok(fixed.ok && Object.keys(fixed.state.crew).length === 1, 'tanınmayan rol atılır');
});

test('sahnedeki çalışanlar: vardiyadakiler masasında oturur, vardiya dışındakiler görünmez', () => {
  let s = facility();
  assert.deepEqual(staffSpots(s), [], 'ekip yokken kimse görünmez');
  s = must(hireStaff(s, 'satis'));
  s = must(hireStaff(s, 'musteri'));
  const desks = s.objects.filter((o) => o.type === 'desk').map((o) => o.id);
  const spots = staffSpots(at(s, 10));
  assert.deepEqual(spots.map((p) => [p.role, p.objectId, p.pose]), [['satis', desks[0], 'sit'], ['musteri', desks[1], 'sit']], 'işe alınma sırasıyla masalara oturur');
  assert.deepEqual(spots[0]!.local, [0, 0.26], 'sandalyenin yeri');
  s = must(setStaffShift(s, 'musteri', 'gunduz'));
  assert.deepEqual(staffSpots(at(s, 10)).map((p) => p.role), ['satis', 'musteri'], 'gündüz vardiyası 10:00\'da iş başında');
  assert.deepEqual(staffSpots(at(s, 23)).map((p) => p.role), ['satis'], 'gece yalnızca 7/24 çalışan kalır');
  // Bir masa kalkarsa çalışan boştaki başka masaya geçer; hiç masası kalmayan çalışan sahnede gösterilmez.
  const moved = { ...s, objects: s.objects.filter((o) => o.id !== desks[1]) };
  assert.deepEqual(staffSpots(at(moved, 10)).map((p) => [p.role, p.objectId]), [['satis', desks[0]], ['musteri', desks[2]]]);
  const oneDesk = { ...s, objects: s.objects.filter((o) => o.type !== 'desk' || o.id === desks[0]) };
  assert.deepEqual(staffSpots(at(oneDesk, 10)).map((p) => p.role), ['satis']);
});

test('sahnedeki teknisyen: arıza varken o rafın başında, bakım ataması varken atandığı rafta, yoksa masasında', () => {
  let s = must(hireStaff(facility(), 'teknisyen'));
  const rack = s.objects.find((o) => o.type === 'rack_l')!;
  const desk = s.objects.find((o) => o.type === 'desk')!;
  assert.deepEqual(staffSpots(s).map((p) => [p.objectId, p.pose]), [[desk.id, 'sit']]);
  const assigned = { ...s, techRackId: rack.id };
  assert.deepEqual(staffSpots(assigned).map((p) => [p.objectId, p.pose]), [[rack.id, 'work']]);
  assert.ok(staffSpots(assigned)[0]!.local[1] > 0.5, 'rafın önünde durur, içinde değil');
  const incident = { id: 1, part: 'fan' as const, rackId: rack.id, serverId: rack.servers[0]!.id, startedMinute: 0, failed: true, diagnosed: true, technicianEta: 120 };
  const repairing = { ...s, incidents: [incident] };
  assert.deepEqual(staffSpots(repairing).map((p) => [p.objectId, p.pose]), [[rack.id, 'work']]);
  assert.deepEqual(staffSpots({ ...s, incidents: [{ ...incident, technicianEta: null }] }).map((p) => p.pose), ['sit'], 'çağrılmadıysa masasında');
  assert.deepEqual(staffSpots({ ...s, techRackId: 9999 }).map((p) => [p.objectId, p.pose]), [[desk.id, 'sit']], 'raf yoksa masasına döner');
  s = must(setStaffShift(s, 'teknisyen', 'gunduz'));
  assert.deepEqual(staffSpots(at({ ...s, techRackId: rack.id }, 2)), [], 'vardiya dışında rafın başında da değildir');
});
