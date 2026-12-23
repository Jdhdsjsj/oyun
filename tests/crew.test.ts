import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, CREW, roomAt, roomFloor, ROOMS, STAFF, STAFF_EFFECTS, TICKS_PER_DAY } from '../src/sim/config';
import { blockedCells } from '../src/sim/paths';
import { fireStaff, giveStaffBonus, hireStaff, placeObject, setStaffPay, setStaffShift } from '../src/sim/actions';
import { crewMember, headCount, moraleFactor, moraleTarget, onShift, opsRoomTemp, roomHeatFactor, scaleEffect, staffEfficiency, staffSpots, staffWage, teamFactor } from '../src/sim/crew';
import { computeSnapshot, createNewGame, electricityPrice, lockedRooms, runTicks, technicianMinutes } from '../src/sim/engine';
import { guardCatches } from '../src/sim/hazards';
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

// ---------------------------------------------------------------------------------------------
// Ekipler: aynı işe birden çok çalışan
// ---------------------------------------------------------------------------------------------

/** Operasyon odasına fazladan masa koyar (büyüyen odada yer var). */
function moreDesks(state: GameState, count: number): GameState {
  let s = state;
  for (let i = 0; i < count; i++) s = must(placeObject(s, 'desk', 10 + (i % 8), 10 + Math.floor(i / 8), 0));
  return s;
}

test('aynı işe birden çok çalışan alınır: her biri masa ve işe alım ücreti ister, rol başına en çok üç kişi', () => {
  assert.equal(CREW.maxPerRole, 3);
  let s = moreDesks(facility(), 4);
  const before = s.money;
  s = must(hireStaff(s, 'teknisyen'));
  s = must(hireStaff(s, 'teknisyen'));
  assert.equal(headCount(s, 'teknisyen'), 2);
  assert.deepEqual(s.staff, ['teknisyen', 'teknisyen']);
  assert.equal(before - s.money, STAFF.teknisyen.hireFee * 2, 'her işe alım ayrı ücretlidir');
  s = must(hireStaff(s, 'teknisyen'));
  const fourth = hireStaff(s, 'teknisyen');
  assert.equal(fourth.ok, false);
  if (!fourth.ok) assert.match(fourth.reason, /en çok 3/);
  assert.equal(headCount(s, 'satis'), 0);
  // Masa: ekipteki herkes için bir masa gerekir.
  const tight = must(hireStaff(must(hireStaff(facility(), 'satis')), 'satis'));
  const full = must(hireStaff(must(hireStaff(tight, 'musteri')), 'musteri'));
  const noDesk = hireStaff(full, 'enerji');
  assert.equal(noDesk.ok, false, 'dört masa, dört kişi: beşinciye yer yok');
  if (!noDesk.ok) assert.match(noDesk.reason, /Boş masa yok/);
});

test('ekip büyüdükçe etki artar ama azalan verimle: iki kişi 1,5 kat, üç kişi 1,8 kat', () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(teamFactor), [0, 1, 1.5, 1.8, 1.8]);
  const one = must(hireStaff(moreDesks(facility(), 4), 'enerji'));
  const two = must(hireStaff(one, 'enerji'));
  const three = must(hireStaff(two, 'enerji'));
  assert.equal(staffEfficiency(one, 'enerji'), 1);
  assert.equal(staffEfficiency(two, 'enerji'), 1.5);
  assert.equal(staffEfficiency(three, 'enerji'), 1.8);
  assert.ok(electricityPrice(three) < electricityPrice(two) && electricityPrice(two) < electricityPrice(one), 'elektrik indirimi büyür');
  // Maaş kişi başınadır.
  assert.equal(computeSnapshot(three).dailyWages, STAFF.enerji.wage * 3);
  // İki teknisyen arızayı tek teknisyenden hızlı giderir.
  const t1 = must(hireStaff(moreDesks(facility(), 4), 'teknisyen'));
  const t2 = must(hireStaff(t1, 'teknisyen'));
  assert.ok(technicianMinutes(t2) < technicianMinutes(t1) && technicianMinutes(t1) < technicianMinutes(facility()));
  // Etki ne kadar büyürse büyüsün bir indirim sıfıra inmez.
  assert.ok(scaleEffect(0.5, 1.98) >= 0.15);
  assert.equal(scaleEffect(0.5, 1), 0.5);
  assert.equal(scaleEffect(1.25, 1.5), 1.375, 'artış etkileri de ölçeklenir');
});

test('ekipten çıkarma ve istifa kişi kişidir; ekibin ayarları son kişi gidene kadar kalır', () => {
  let s = must(hireStaff(must(hireStaff(moreDesks(facility(), 2), 'teknisyen')), 'teknisyen'));
  s = must(setStaffPay(s, 'teknisyen', 'yuksek'));
  const rack = s.objects.find((o) => o.type === 'rack_l')!;
  s = { ...s, techRackId: rack.id };
  let less = must(fireStaff(s, 'teknisyen'));
  assert.equal(headCount(less, 'teknisyen'), 1);
  assert.equal(crewMember(less, 'teknisyen').pay, 'yuksek', 'ekibin maaş düzeyi korunur');
  assert.equal(less.techRackId, rack.id, 'kalan teknisyen rafına bakmayı sürdürür');
  less = must(fireStaff(less, 'teknisyen'));
  assert.equal(headCount(less, 'teknisyen'), 0);
  assert.equal(less.crew.teknisyen, undefined);
  assert.equal(less.techRackId, null);
  // Moral ekip başına bir kez işler: üç kişilik ekip tek kişilik ekipten hızlı moral kaybetmez.
  const solo = must(setStaffPay(must(hireStaff(moreDesks(facility(), 2), 'satis')), 'satis', 'dusuk'));
  const trio = must(hireStaff(must(hireStaff(solo, 'satis')), 'satis'));
  assert.equal(crewMember(runTicks(trio, 40).state, 'satis').morale, crewMember(runTicks(solo, 40).state, 'satis').morale);
  // İstifa: morali dipte kalan ekipten bir kişi ayrılır, ekip dağılmaz.
  const sad = structuredClone(trio);
  sad.crew.satis = { ...crewMember(sad, 'satis'), morale: 0, lowTicks: Math.round(CREW.quitAfterHours / (CONFIG.time.tickMinutes / 60)) };
  const heated = heatOps(sad, CREW.veryHotTemp + 5);
  const out = runTicks(heated, 1);
  assert.equal(headCount(out.state, 'satis'), 2, 'bir kişi istifa etti');
  assert.ok(out.events.some((e) => e.kind === 'notice' && /istifa etti/.test(e.text)));
});

test('prim ekipteki herkese verilir; kayıt ekipleri saklar', () => {
  let s = must(hireStaff(must(hireStaff(moreDesks(facility(), 2), 'musteri')), 'musteri'));
  const before = s.money;
  s = must(giveStaffBonus(s, 'musteri'));
  assert.equal(before - s.money, STAFF.musteri.wage * CREW.bonusDays * 2, 'iki kişiye iki prim');
  const back = parseSave(serializeSave(s));
  assert.ok(back.ok);
  if (!back.ok) return;
  assert.deepEqual(back.state.staff, ['musteri', 'musteri']);
  // Bozuk kayıt: rol başına sınır aşılmaz, bilinmeyen roller atılır.
  const raw = JSON.parse(serializeSave(s)) as { state: { staff: unknown[] } };
  raw.state.staff = ['musteri', 'musteri', 'musteri', 'musteri', 'musteri', 'yok', 7, 'satis'];
  const cleaned = parseSave(JSON.stringify(raw));
  assert.ok(cleaned.ok);
  if (cleaned.ok) assert.deepEqual(cleaned.state.staff, ['musteri', 'musteri', 'musteri', 'satis']);
});

test('sahnede ekip: herkesin kendi masası ve kendi anahtarı var; arızaya bir teknisyen gider, öteki masasında kalır', () => {
  let s = must(hireStaff(must(hireStaff(moreDesks(facility(), 2), 'teknisyen')), 'teknisyen'));
  s = must(hireStaff(s, 'satis'));
  const rack = s.objects.find((o) => o.type === 'rack_l')!;
  const desks = s.objects.filter((o) => o.type === 'desk').map((o) => o.id);
  const idle = staffSpots(s);
  assert.deepEqual(idle.map((p) => [p.key, p.objectId, p.pose]), [['teknisyen#1', desks[0], 'sit'], ['teknisyen#2', desks[1], 'sit'], ['satis#1', desks[2], 'sit']]);
  const busy = staffSpots({ ...s, techRackId: rack.id });
  assert.deepEqual(busy.map((p) => [p.key, p.objectId, p.pose]), [['teknisyen#1', rack.id, 'work'], ['teknisyen#2', desks[1], 'sit'], ['satis#1', desks[2], 'sit']]);
  assert.equal(new Set(busy.map((p) => p.key)).size, busy.length);
});

test('iki güvenlik görevlisi kamerasız odada da hırsızı kesin yakalar', () => {
  assert.equal(guardCatches(1, false, 0.99), false, 'tek görevli kamerasız odada şansa kalır');
  assert.equal(guardCatches(1, false, 0), true);
  assert.equal(guardCatches(1, true, 0.99), true, 'kamera varsa tek görevli yeter');
  assert.equal(guardCatches(2, false, 0.99), true, 'iki görevli kamerasız odayı da tutar');
  assert.equal(guardCatches(0, true, 0), false, 'görevli yoksa kimse yakalamaz');
});

test('sahnede devriye: güvenlik görevlisi açık odaları sırayla dolaşır, kilitli odaya ve dolu kareye girmez', () => {
  let s = must(hireStaff(facility(), 'guvenlik'));
  const blocked = blockedCells(s.objects);
  const visited = new Set<string>();
  for (let hour = 0; hour < 24; hour++) {
    const spot = staffSpots(at(s, hour))[0]!;
    assert.equal(spot.key, 'guvenlik#1');
    assert.equal(spot.pose, 'work', 'devriyede ayaktadır');
    assert.ok(spot.cell, `saat ${hour}: devriye noktası bir karedir`);
    assert.equal(spot.objectId, -1);
    const room = roomAt(spot.cell.x, spot.cell.z);
    assert.ok(room, 'devriye noktası bir odanın içindedir');
    assert.equal(lockedRooms(s).includes(room.id), false, `kilitli odaya girilmez (${room.id})`);
    assert.equal(roomFloor(room), 0, 'masasının olduğu katta dolaşır');
    assert.equal(blocked.has(spot.cell.z * CONFIG.grid.w + spot.cell.x), false, 'dolu kareye basmaz');
    visited.add(room.id);
  }
  assert.deepEqual([...visited].sort(), ['enerji', 'operasyon', 'sunucu'], 'bir günde açık üç odanın hepsine uğrar');
  // Devriye noktası iki oyun saatinde bir değişir.
  assert.deepEqual(staffSpots(at(s, 4))[0]!.cell, staffSpots({ ...s, minute: 4 * 60 + CREW.patrolMinutes - 10 })[0]!.cell);
  assert.notDeepEqual(staffSpots(at(s, 4))[0]!.cell, staffSpots({ ...s, minute: 4 * 60 + CREW.patrolMinutes })[0]!.cell);
  // Yeni açılan salon devriyeye eklenir.
  const open = { ...s, unlocked: ['sunucu2'] };
  const rooms = new Set<string>();
  for (let hour = 0; hour < 24; hour++) rooms.add(roomAt(staffSpots(at(open, hour))[0]!.cell!.x, staffSpots(at(open, hour))[0]!.cell!.z)!.id);
  assert.ok(rooms.has('sunucu2'));
  // İkinci görevli aynı anda başka bir odadadır.
  s = must(hireStaff(s, 'guvenlik'));
  const pair = staffSpots(at(s, 6));
  assert.deepEqual(pair.map((p) => p.key), ['guvenlik#1', 'guvenlik#2']);
  assert.notDeepEqual(pair[0]!.cell, pair[1]!.cell);
  // Vardiya dışındaki görevli görünmez.
  s = must(setStaffShift(s, 'guvenlik', 'gunduz'));
  assert.deepEqual(staffSpots(at(s, 2)), []);
});

test('sahnede enerji mühendisi: sabah ve öğleden sonra güç cihazının başında, öteki saatlerde masasında', () => {
  const s = must(hireStaff(facility(), 'enerji'));
  const pdu = s.objects.find((o) => o.type === 'pdu_l')!;
  const desk = s.objects.find((o) => o.type === 'desk')!;
  assert.deepEqual(staffSpots(at(s, 8)).map((p) => [p.objectId, p.pose]), [[desk.id, 'sit']]);
  const round = staffSpots(at(s, 10))[0]!;
  assert.deepEqual([round.objectId, round.pose], [pdu.id, 'work']);
  assert.ok(Math.abs(round.local[1]) > 0.5, 'cihazın önünde durur, içinde değil');
  assert.deepEqual(staffSpots(at(s, 13)).map((p) => [p.objectId, p.pose]), [[desk.id, 'sit']]);
  assert.deepEqual(staffSpots(at(s, 16)).map((p) => [p.objectId, p.pose]), [[pdu.id, 'work']]);
  const noPower = { ...s, objects: s.objects.filter((o) => o.id !== pdu.id) };
  assert.deepEqual(staffSpots(at(noPower, 10)).map((p) => [p.objectId, p.pose]), [[desk.id, 'sit']], 'güç cihazı yoksa masasında kalır');
});

test('sahnede teknisyen ekibi: iki arıza varsa iki teknisyen ayrı raflara gider', () => {
  let s = moreDesks(facility(), 2);
  s = must(placeObject(s, 'rack_l', 7, 8, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal', 1);
  s = must(hireStaff(must(hireStaff(s, 'teknisyen')), 'teknisyen'));
  const [rackA, rackB] = s.objects.filter((o) => o.type === 'rack_l');
  const desks = s.objects.filter((o) => o.type === 'desk').map((o) => o.id);
  const job = (id: number, rack: typeof rackA): GameState['incidents'][number] => ({ id, part: 'fan', rackId: rack!.id, serverId: rack!.servers[0]!.id, startedMinute: 0, failed: true, diagnosed: true, technicianEta: 200 });
  const two = staffSpots({ ...s, incidents: [job(1, rackA), job(2, rackB)] });
  assert.deepEqual(two.map((p) => [p.key, p.objectId, p.pose]), [['teknisyen#1', rackA!.id, 'work'], ['teknisyen#2', rackB!.id, 'work']]);
  const one = staffSpots({ ...s, incidents: [job(1, rackB)] });
  assert.deepEqual(one.map((p) => [p.key, p.objectId, p.pose]), [['teknisyen#1', rackB!.id, 'work'], ['teknisyen#2', desks[1], 'sit']]);
  // Aynı raftaki iki arızaya tek teknisyen bakar; öteki masasında kalır.
  const same = staffSpots({ ...s, incidents: [job(1, rackA), job(2, rackA)] });
  assert.deepEqual(same.map((p) => [p.key, p.objectId]), [['teknisyen#1', rackA!.id], ['teknisyen#2', desks[1]]]);
});
