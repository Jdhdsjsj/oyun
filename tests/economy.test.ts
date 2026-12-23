import { parseSave, serializeSave } from '../src/sim/save';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISP_PLANS } from '../src/sim/catalog';
import { CONFIG, OBJECTS, TICKS_PER_DAY, OBJECT_IDS } from '../src/sim/config';
import {
  acceptMission, acceptOffer, callTechnician, fillRack, installTemplate, objectResaleValue, placeObject, refreshOffers,
  removeObject, removeServer, repairCost, repairServer, replacePart, setAllCoolers, setIspPlan, toggleObject, toggleServer, moveObject } from '../src/sim/actions';
import { computeSnapshot, createNewGame, FREE_MODE_MONEY, ledgerCashChange, runTicks, stepTick } from '../src/sim/engine';
import { createRng } from '../src/sim/rng';
import type { ActionResult, GameState } from '../src/sim/types';
import { add, calm, contract, must, online, SPEC } from './helpers';

/** Küçük ama çalışan bir tesis: 1 raf, 3 ekonomik sunucu, 1 soğutucu, ağ. */
function starter(): GameState {
  let s = online(createNewGame(5));
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, 'eco', 3);
  s = must(placeObject(s, 'cool_s', 5, 4, 0));
  return s;
}

function assertFinite(state: GameState): void {
  const numbers: number[] = [
    state.money, state.reputation, state.minute, state.seed, state.nextId, state.power.upsCharge, ...state.temps,
    ...Object.values(state.ledger), ...state.contracts.flatMap((c) => [c.satisfaction, c.earned, c.dailyIncome]),
    ...state.objects.flatMap((o) => o.servers.flatMap((s) => [s.health, s.parts.disk, s.parts.fan, s.parts.psu])),
  ];
  for (const n of numbers) assert.ok(Number.isFinite(n), `sonlu olmayan değer: ${n}`);
  const snap = computeSnapshot(state);
  for (const n of [snap.service, snap.load, snap.pressure, snap.dailyNet, snap.maxRackTemp, snap.power.factor, snap.roomTemp, snap.net.capacityMbps]) {
    assert.ok(Number.isFinite(n), `sonlu olmayan türetilmiş değer: ${n}`);
  }
  for (const o of state.objects) for (const s of o.servers) {
    assert.ok(s.health >= 0 && s.health <= 100);
    for (const v of Object.values(s.parts)) assert.ok(v >= 0 && v <= 100);
  }
}

test('başlangıç bütçesi çalışan bir tesis kurmaya yeter: raf, sunucular, soğutma, ağ ve ilk sözleşme', () => {
  let s = calm(createNewGame(5));
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, 'eco', 3);
  s = must(placeObject(s, 'cool_s', 5, 4, 0));
  s = must(placeObject(s, 'sw_s', 3, 4, 0));
  s = must(setIspPlan(s, 'isp_s'));
  assert.ok(s.money > 2000, `kalan para ${s.money}`);
  const offer = s.offers.slice().sort((a, b) => a.req.cpu - b.req.cpu)[0]!;
  s = must(acceptOffer(s, offer.id));
  const snap = computeSnapshot(s);
  assert.equal(snap.nominal.cpu, 3 * SPEC.eco.cpu);
  assert.equal(snap.power.factor, 1, 'bina hattı ilk kurulumu taşır');
  assert.equal(snap.service, 1);
  assert.equal(snap.netProblem, null);
  const day = runTicks(s, TICKS_PER_DAY);
  assert.ok(day.state.ledger.day === 2 && day.state.history[0]!.income > 0);
});

test('gün sonu raporu: defter toplamı kasadaki değişime eşittir (para gizlice değişmez)', () => {
  let s = starter();
  s = { ...s, contracts: [contract(900, { cpu: 16, ram: 32, storage: 1, net: 20 }, 520)] };
  const startMoney = s.money;
  const purchasesBefore = s.ledger.purchases;
  const { state, events } = runTicks(s, TICKS_PER_DAY);
  const dayEnd = events.find((e) => e.kind === 'dayEnd');
  assert.ok(dayEnd && dayEnd.kind === 'dayEnd');
  if (!dayEnd || dayEnd.kind !== 'dayEnd') return;
  const r = dayEnd.report;
  assert.ok(Math.abs(state.money - startMoney - r.operatingNet) < 0.05);
  assert.ok(Math.abs(ledgerCashChange(r) - (r.operatingNet - purchasesBefore)) < 0.05);
  assert.ok(Math.abs(r.income - 520) < 0.01, 'tam hizmette günlük gelir sözleşme bedelidir');
  const expectedEnergy = r.energyKwh * CONFIG.economy.electricityPrice;
  assert.ok(Math.abs(r.electricityServers + r.electricityCooling - expectedEnergy) < 0.01);
  assert.ok(r.electricityCooling > 0 && r.electricityServers > 0);
  assert.ok(Math.abs(r.facility - CONFIG.economy.facilityFeePerDay) < 0.01);
  assert.ok(Math.abs(r.internet - ISP_PLANS.find((p) => p.id === 'isp_m')!.dailyCost) < 0.01, 'internet gideri rapora yansır');
  assert.equal(state.history.length, 1);
  assert.equal(state.ledger.day, 2);
  assert.equal(state.ledger.income, 0, 'yeni gün temiz defterle başlar');
});

test('anlık günlük net tahmini, gerçekleşen gün sonucuyla uyumludur', () => {
  let s = starter();
  s = { ...s, contracts: [contract(900, { cpu: 16, ram: 32, storage: 1, net: 20 }, 520)] };
  const estimate = computeSnapshot(runTicks(s, 6).state).dailyNet;
  const { events } = runTicks(s, TICKS_PER_DAY);
  const dayEnd = events.find((e) => e.kind === 'dayEnd');
  if (!dayEnd || dayEnd.kind !== 'dayEnd') throw new Error('gün sonu yok');
  assert.ok(Math.abs(dayEnd.report.operatingNet - estimate) < 2, `${dayEnd.report.operatingNet} ≈ ${estimate}`);
});

test('elektrik yetersizliği performansı ve geliri düşürür, uyarı verir', () => {
  let s: GameState = online({ ...createNewGame(3), money: 500_000 });
  s = must(placeObject(s, 'rack_l', 3, 3, 0));
  s = add(s, s.objects.at(-1)!.id, 'perf', 6);
  s = must(placeObject(s, 'cool_l', 4, 3, 0));
  s = { ...s, contracts: [contract(901, { cpu: 6 * SPEC.perf.cpu, ram: 64, storage: 1, net: 10 }, 6000)] };
  const snap = computeSnapshot(s);
  assert.ok(snap.power.factor < 0.5);
  assert.ok(snap.service < 0.5, 'güç yetmezse talep karşılanamaz');
  const { state, events } = stepTick(s);
  assert.ok(events.some((e) => e.kind === 'notice' && /Güç yetersiz/.test(e.text)));
  assert.equal(state.flags.powerAlert, true);
  assert.ok(state.ledger.income < (6000 / TICKS_PER_DAY) * 0.5);

  const fixed = must(placeObject(state, 'pdu_l', 12, 0, 0));
  assert.equal(computeSnapshot(fixed).power.factor, 1);
  const next = stepTick(fixed);
  assert.ok(next.events.some((e) => e.kind === 'notice' && /Güç dengesi düzeldi/.test(e.text)));
});

test('aşırı ısınma: soğutmasız yoğun raf ısınır, yavaşlar, yıpranır ve sonunda arızalanır', () => {
  let s: GameState = online({ ...createNewGame(3), money: 500_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'rack_l', 3, 3, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'perf', 6);
  const heavy = (id: number) => contract(id, { cpu: 6 * SPEC.perf.cpu, ram: 64, storage: 1, net: 10 }, 6000, 60);
  s = { ...s, contracts: [heavy(902)] };

  const day = runTicks(s, TICKS_PER_DAY);
  const snap = computeSnapshot(day.state);
  assert.ok(snap.maxRackTemp > CONFIG.thermal.throttleEnd, `raf ${snap.maxRackTemp}°C`);
  assert.ok(snap.racks[rackId]!.thermalPerf < 1);
  assert.ok(snap.service < 0.8);
  assert.ok(day.events.some((e) => e.kind === 'notice' && /°C/.test(e.text)), 'sıcaklık uyarısı verilir');
  const rack = (st: GameState) => st.objects.find((o) => o.id === rackId)!;
  assert.ok(rack(day.state).servers.every((x) => x.health < 100 && x.health > 0), 'sıcakta sağlık azalır ama bir günde bitmez: tepki süresi var');

  let hot = day.state;
  const seen: string[] = [];
  for (let d = 0; d < 5; d++) {
    if (hot.contracts.length === 0) hot = { ...hot, contracts: [heavy(903 + d)] };
    const next = runTicks(hot, TICKS_PER_DAY);
    hot = next.state;
    for (const e of next.events) if (e.kind === 'notice') seen.push(e.text);
  }
  assert.ok(seen.some((text) => /aşırı ısıdan arızalandı/.test(text)));
  assert.ok(computeSnapshot(hot).failedServers > 0);

  const cooled = must(placeObject(s, 'cool_l', 4, 3, 0));
  const ok = runTicks(cooled, TICKS_PER_DAY);
  const okSnap = computeSnapshot(ok.state);
  assert.ok(okSnap.maxRackTemp < CONFIG.thermal.throttleStart, `soğutmalı raf ${okSnap.maxRackTemp}°C`);
  assert.ok(rack(ok.state).servers.every((x) => x.health === 100));
  assert.equal(okSnap.service, 1);
});

test('soğutucular tek tek ve toplu açılıp kapatılır; kapalı soğutucu elektrik çekmez ve soğutmaz', () => {
  let s = starter();
  const coolerId = s.objects.find((o) => o.type === 'cool_s')!.id;
  assert.ok(computeSnapshot(s).power.coolingKw > 0);
  s = must(toggleObject(s, coolerId));
  let snap = computeSnapshot(s);
  assert.equal(snap.power.coolingKw, 0);
  assert.equal(snap.coolingKw, 0);
  assert.equal(toggleObject(s, s.objects.find((o) => o.type === 'rack_s')!.id).ok, false);
  s = must(setAllCoolers(s, true));
  snap = computeSnapshot(s);
  assert.ok(snap.coolingKw > 0);
  assert.equal(setAllCoolers(s, true).ok, false, 'değişecek bir şey yoksa söyler');
});

test('onarım ve geri satış değerleri sağlığa bağlıdır', () => {
  let s = starter();
  const rack = s.objects.find((o) => o.type === 'rack_s')!;
  const index = s.objects.indexOf(rack);
  const server = rack.servers[0]!;
  const worn: GameState = structuredClone(s);
  worn.objects[index]!.servers[0]!.health = 40;
  assert.equal(repairCost(worn.objects[index]!.servers[0]!), Math.round(SPEC.eco.price * CONFIG.economy.repairRatio * 0.6));
  const repaired = must(repairServer(worn, rack.id, server.id));
  assert.equal(repaired.objects[index]!.servers[0]!.health, 100);
  assert.equal(repaired.money, worn.money - repairCost(worn.objects[index]!.servers[0]!));

  const dead: GameState = structuredClone(s);
  dead.objects[index]!.servers[0]!.health = 0;
  assert.equal(toggleServer(dead, rack.id, server.id).ok, false, 'arızalı sunucu açılamaz');
  const scrap = must(removeServer(dead, rack.id, server.id));
  assert.equal(scrap.money, dead.money + Math.round(SPEC.eco.price * CONFIG.economy.scrapRatio));

  assert.equal(objectResaleValue(rack), OBJECTS.rack_s.price * 0.5 + 3 * Math.round(SPEC.eco.price * 0.5));
  const count = s.objects.length;
  s = must(removeObject(s, rack.id));
  assert.equal(s.objects.length, count - 1);
});

test('iflas: gün sonunda kasa ekside kalırsa oyun durur; serbest modda bütçe sınırsızdır', () => {
  const s: GameState = { ...starter(), money: 20 };
  const { state, events } = runTicks(s, TICKS_PER_DAY);
  assert.ok(events.some((e) => e.kind === 'notice' && /Kasa ekside/.test(e.text)), 'önce uyarı gelir');
  assert.ok(events.some((e) => e.kind === 'bankrupt'));
  assert.equal(state.flags.bankrupt, true);
  assert.ok(state.money < 0);
  assert.equal(stepTick(state).state, state, 'iflastan sonra simülasyon ilerlemez');
  assert.equal(placeObject(state, 'cable', 0, 0, 0).ok, false);

  let free = calm(createNewGame(8, { mode: 'serbest' }));
  assert.equal(free.money, FREE_MODE_MONEY);
  free = must(placeObject(free, 'gen', 10, 0, 0));
  free = must(placeObject(free, 'rack_l', 5, 5, 0));
  free = add(free, free.objects.at(-1)!.id, 'gpu', 6);
  assert.equal(free.money, FREE_MODE_MONEY, 'alımlar bütçeyi azaltmaz');
  const later = runTicks(free, TICKS_PER_DAY * 2);
  assert.equal(later.state.flags.bankrupt, false);
  assert.equal(later.state.money, FREE_MODE_MONEY);
});

test('başarı: kapasite ve itibar hedefi birlikte tutunca bir kez tetiklenir', () => {
  let s: GameState = online({ ...createNewGame(9), money: 5_000_000, reputation: 90 });
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'pdu_l', 13, 1, 0));
  s = must(placeObject(s, 'rack_l', 2, 2, 0));
  s = must(fillRack(s, s.objects.at(-1)!.id, 'bal'));
  s = must(placeObject(s, 'rack_l', 4, 2, 0));
  s = must(fillRack(s, s.objects.at(-1)!.id, 'bal'));
  s = must(placeObject(s, 'cool_l', 2, 5, 0));
  assert.equal(s.objects.filter((o) => o.type === 'rack_l').every((r) => r.servers.length === 12), true, 'raf doldur: 12 yuva');
  assert.ok(computeSnapshot(s).nominal.cpu >= CONFIG.goals.cpu);
  const first = stepTick(s);
  assert.equal(first.events.filter((e) => e.kind === 'won').length, 1);
  assert.equal(first.state.flags.won, true);
  assert.ok(first.state.chronicle.some((e) => e.kind === 'donum'));
  const second = stepTick(first.state);
  assert.equal(second.events.filter((e) => e.kind === 'won').length, 0, 'tekrar tetiklenmez');
  assert.equal(second.state.flags.bankrupt, false, 'oyun devam eder');
});

test('dayanıklılık: rastgele eylemlerle uzun oyunda hiçbir değer NaN, sonsuz ya da aralık dışı olmaz', () => {
  const rng = createRng(1234);
  let s: GameState = { ...createNewGame(77), money: 90_000 };
  const templates = ['eco', 'bal', 'perf', 'sto', 'gpu'];
  for (let step = 0; step < 3000; step++) {
    const roll = rng.int(0, 15);
    let r: ActionResult | null = null;
    const racks = s.objects.filter((o) => OBJECTS[o.type].kind === 'rack');
    const rack = racks.length > 0 ? rng.pick(racks) : undefined;
    const anyObj = s.objects.length > 0 ? rng.pick(s.objects) : undefined;
    const server = rack && rack.servers.length > 0 ? rng.pick(rack.servers) : undefined;
    if (roll === 0) r = placeObject(s, rng.pick(OBJECT_IDS), rng.int(-1, CONFIG.grid.w), rng.int(-1, CONFIG.grid.d), rng.int(0, 3) as 0 | 1 | 2 | 3);
    else if (roll === 1 && rack) r = installTemplate(s, rack.id, rng.pick(templates), rng.int(1, 3));
    else if (roll === 2 && s.offers[0]) r = acceptOffer(s, rng.pick(s.offers).id);
    else if (roll === 3 && rack && server) r = toggleServer(s, rack.id, server.id);
    else if (roll === 4 && anyObj) r = toggleObject(s, anyObj.id);
    else if (roll === 5 && anyObj && rng.next() < 0.12) r = removeObject(s, anyObj.id);
    else if (roll === 6 && rack && server) r = repairServer(s, rack.id, server.id);
    else if (roll === 7 && rack && server && rng.next() < 0.3) r = removeServer(s, rack.id, server.id);
    else if (roll === 8 && rng.next() < 0.2) r = refreshOffers(s);
    else if (roll === 9) r = setIspPlan(s, rng.pick([null, 'isp_s', 'isp_m', 'isp_l']));
    else if (roll === 10 && s.missionOffer) r = acceptMission(s);
    else if (roll === 11 && s.incidents[0]) r = callTechnician(s, rng.pick(s.incidents).id);
    else if (roll === 12 && rack && server) r = replacePart(s, rack.id, server.id, rng.pick(['disk', 'fan', 'psu'] as const));
    if (r && r.ok) s = r.state;
    s = stepTick(s).state;
    if (step % 50 === 0) assertFinite(s);
    if (s.flags.bankrupt) s = { ...s, money: 40_000, flags: { ...s.flags, bankrupt: false } };
  }
  assertFinite(s);
  assert.ok(s.history.length <= CONFIG.limits.historyDays);
  assert.ok(s.log.length <= CONFIG.limits.logEntries);
  assert.ok(s.chronicle.length <= 60);
});

test('taşıma: nesne para kaybı olmadan, içindekilerle birlikte yeni yerine gider', () => {
  let s: GameState = online({ ...createNewGame(77), money: 60_000 });
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'bal', 3);
  s = must(placeObject(s, 'cool_s', 5, 4, 0));
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  const pduId = s.objects.at(-1)!.id;
  const before = structuredClone(s);
  const snapBefore = computeSnapshot(s);

  const moved = moveObject(s, rackId, 7, 6, 1);
  assert.ok(moved.ok);
  if (!moved.ok) return;
  assert.match(moved.message, /taşındı/);
  const rack = moved.state.objects.find((o) => o.id === rackId)!;
  assert.deepEqual([rack.x, rack.z, rack.rot], [7, 6, 1]);
  assert.deepEqual(rack.servers, before.objects.find((o) => o.id === rackId)!.servers, 'sunucular aynen korunur');
  assert.equal(moved.state.money, before.money, 'taşıma ücretsizdir');
  assert.deepEqual(moved.state.ledger, before.ledger, 'deftere gider ya da satış yazılmaz');
  assert.equal(moved.state.objects.length, before.objects.length);
  assert.equal(computeSnapshot(moved.state).nominal.cpu, snapBefore.nominal.cpu, 'kapasite değişmez');
  assert.equal(before.objects.find((o) => o.id === rackId)!.x, 4, 'önceki durum değişmez');

  // Bir kare kaydırma: hedef, nesnenin eski yeriyle çakışsa da olur.
  assert.ok(moveObject(s, rackId, 4, 5, 0).ok);
  // Dolu kareye, oda dışına ve yanlış odaya taşınamaz.
  const onCooler = moveObject(s, rackId, 5, 3, 0);
  assert.equal(onCooler.ok, false);
  if (!onCooler.ok) assert.match(onCooler.reason, /Bu alan dolu/);
  const outside = moveObject(s, rackId, 4, CONFIG.grid.d - 1, 0);
  assert.equal(outside.ok, false);
  const wrongRoom = moveObject(s, rackId, 11, 4, 0);
  assert.equal(wrongRoom.ok, false);
  if (!wrongRoom.ok) assert.match(wrongRoom.reason, /Yeri: Sunucu odası/);
  const pduWrong = moveObject(s, pduId, 2, 2, 0);
  assert.equal(pduWrong.ok, false);
  if (!pduWrong.ok) assert.match(pduWrong.reason, /Yeri: Enerji odası/);
  assert.ok(moveObject(s, pduId, 10, 5, 0).ok, 'güç ünitesi enerji odası içinde taşınır');
  const same = moveObject(s, rackId, 4, 4, 0);
  assert.equal(same.ok, false);
  assert.equal(moveObject(s, 999999, 1, 1, 0).ok, false);
});

test('eski kayıtlardan gelen, yanlış odadaki nesneler yerinde kalır ve çalışır', () => {
  let s: GameState = online({ ...createNewGame(78), money: 60_000 });
  // Oda kuralından önce kaydedilmiş bir tesis gibi: güç ünitesi sunucu odasında, raf enerji odasında.
  s = structuredClone(s);
  s.objects.push({ id: s.nextId++, type: 'pdu_l', x: 2, z: 2, rot: 0, enabled: true, servers: [] });
  s.objects.push({ id: s.nextId++, type: 'rack_s', x: 12, z: 4, rot: 0, enabled: true, servers: [] });
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'eco', 2);
  const snap = computeSnapshot(s);
  assert.ok(snap.power.gridCapacityKw > CONFIG.power.baseCapacityKw, 'güç ünitesi sayılır');
  assert.equal(snap.nominal.cpu, SPEC.eco.cpu * 2, 'raf çalışır');
  const loaded = parseSave(serializeSave(s, 1));
  assert.ok(loaded.ok, 'kayıt reddedilmez');
  if (loaded.ok) assert.equal(loaded.state.objects.length, s.objects.length);
  assert.equal(runTicks(s, 200).state.objects.length, s.objects.length, 'oyun nesneleri kendiliğinden kaldırmaz');
});
