import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, STAFF, TICKS_PER_DAY } from '../src/sim/config';
import { callTechnician, fireStaff, hireStaff, placeObject } from '../src/sim/actions';
import { previewService } from '../src/sim/capacity';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { parseSave, serializeSave } from '../src/sim/save';
import type { ContractOffer, GameState } from '../src/sim/types';
import { add, must, online, res } from './helpers';

function facility(servers = 2): { state: GameState; rackId: number } {
  let s: GameState = online({ ...createNewGame(51), money: 100_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'bal', servers);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  return { state: { ...s, offers: [] }, rackId };
}

function offer(id: number, cpu: number, customer: string): ContractOffer {
  return { id, customer, blurb: '', profile: 'web', req: res({ cpu, ram: 8, storage: 1, net: 10 }), dailyIncome: cpu * 20, durationDays: 5, penalty: 500, expiresDay: 99, sla: 0.99 };
}

test('işe alım: ücret bir kez kesilir, maaş her gün işler, işten çıkarınca durur', () => {
  const { state } = facility();
  assert.deepEqual(state.staff, [], 'yeni oyunda çalışan yoktur; işe alım isteğe bağlıdır');
  const hired = must(hireStaff(state, 'satis'));
  assert.deepEqual(hired.staff, ['satis']);
  assert.equal(state.money - hired.money, STAFF.satis.hireFee);
  assert.equal(hired.ledger.fees - state.ledger.fees, STAFF.satis.hireFee);
  assert.equal(hireStaff(hired, 'satis').ok, false, 'aynı rol iki kez alınmaz');
  assert.equal(hireStaff(state, 'aşçı').ok, false);
  assert.equal(hireStaff({ ...state, money: 10 }, 'satis').ok, false, 'işe alım ücreti yoksa alınamaz');
  assert.equal(computeSnapshot(hired).dailyWages, STAFF.satis.wage);
  assert.equal(computeSnapshot(hired).dailyNet, computeSnapshot(state).dailyNet - STAFF.satis.wage, 'günlük net tahmini maaşı içerir');

  // Maaşın deftere etkisi: yan etkisi olmayan rolle (arıza yokken teknisyen) ölçülür.
  const tech = must(hireStaff(state, 'teknisyen'));
  const day = runTicks(tech, TICKS_PER_DAY);
  const report = day.state.history.at(-1)!;
  assert.ok(Math.abs(report.wages - STAFF.teknisyen.wage) < 1e-6, `günlük maaş deftere yazılır (${report.wages})`);
  const base = runTicks(state, TICKS_PER_DAY).state.history.at(-1)!;
  assert.ok(Math.abs(base.operatingNet - report.operatingNet - STAFF.teknisyen.wage - STAFF.teknisyen.hireFee) < 1e-6, 'işletme neti maaş ve işe alım ücreti kadar düşer');
  assert.ok(Math.abs(base.cashChange - report.cashChange - STAFF.teknisyen.wage - STAFF.teknisyen.hireFee) < 1e-6, 'günün nakit değişimi de aynı kadar düşer');

  const both = must(hireStaff(hired, 'teknisyen'));
  assert.equal(computeSnapshot(both).dailyWages, STAFF.satis.wage + STAFF.teknisyen.wage);
  const fired = must(fireStaff(both, 'satis'));
  assert.deepEqual(fired.staff, ['teknisyen']);
  assert.equal(fired.money, both.money, 'çıkarmanın bedeli yok');
  assert.equal(fireStaff(fired, 'satis').ok, false);
});

test('satış temsilcisi kapasiteye sığan teklifleri imzalar, sığmayanı imzalamaz', () => {
  const { state } = facility(2); // 48 çekirdek
  const withOffers: GameState = { ...state, offers: [offer(901, 20, 'Küçük Müşteri'), offer(902, 400, 'Dev Müşteri'), offer(903, 24, 'Orta Müşteri'), offer(904, 16, 'Sığmayan Üçüncü')] };

  // Çalışan yokken hiçbir teklif kendiliğinden imzalanmaz.
  const alone = runTicks(withOffers, 12).state;
  assert.equal(alone.contracts.length, 0);
  assert.equal(alone.offers.length, 4);

  const hired = must(hireStaff(withOffers, 'satis'));
  const r = runTicks(hired, 12);
  const signed = r.state.contracts.map((c) => c.customer);
  assert.deepEqual(signed, ['Küçük Müşteri', 'Orta Müşteri'], 'sığan iki teklif sırayla imzalanır');
  assert.deepEqual(r.state.offers.map((o) => o.customer), ['Dev Müşteri', 'Sığmayan Üçüncü'], 'kapasiteyi aşanlar masada kalır');
  assert.equal(computeSnapshot(r.state).service, 1, 'temsilci hizmeti asla %100 altına düşürmez');
  assert.ok(r.events.some((e) => e.kind === 'notice' && /Satış temsilcin Küçük Müşteri ile 5 günlük sözleşme imzaladı/.test(e.text)));
  assert.equal(r.state.flags.everAccepted, true);

  // Kapasite eklenince bekleyen teklif de imzalanır.
  const rackId = r.state.objects.find((o) => o.type === 'rack_l')!.id;
  const bigger = add(r.state, rackId, 'bal', 1);
  const later = runTicks(bigger, 12).state;
  assert.ok(later.contracts.some((c) => c.customer === 'Sığmayan Üçüncü'));
  assert.ok(later.offers.some((o) => o.customer === 'Dev Müşteri'), 'kapasiteyi aşan teklif yine imzalanmaz');
  assert.equal(computeSnapshot(later).service, 1);
});

test('satış temsilcisi ağ, GPU gibi her kaynağa bakar ve görev için ayrılan kapasiteye dokunmaz', () => {
  const { state } = facility(2);
  const gpuOffer: ContractOffer = { ...offer(910, 8, 'GPU İsteyen'), req: res({ cpu: 8, gpu: 4, ram: 8, storage: 1, net: 10 }) };
  const netOffer: ContractOffer = { ...offer(911, 8, 'Hız İsteyen'), req: res({ cpu: 8, ram: 8, storage: 1, net: 5000 }) };
  let s = must(hireStaff({ ...state, offers: [gpuOffer, netOffer] }, 'satis'));
  s = runTicks(s, 12).state;
  assert.equal(s.contracts.length, 0, 'GPU ya da ağ yetmiyorsa imzalamaz');

  const mission = { id: 1, defId: 'acilis', title: 'Açılış gecesi', customer: 'X', story: '', profile: 'oyun' as const, req: res({ cpu: 40, ram: 16, storage: 1, net: 10 }), reward: 1000, prepDays: 3, eventDays: 1, startMinute: 3 * 1440, endMinute: 4 * 1440, serviceAcc: 0, ticks: 0, downTicks: 0 };
  let held = must(hireStaff({ ...state, mission, offers: [offer(920, 20, 'Görev Varken')] }, 'satis'));
  held = runTicks(held, 12).state;
  assert.equal(held.contracts.length, 0, '48 çekirdeğin 40\'ı göreve ayrılmışken 20\'lik iş alınmaz');
  const free = previewService(computeSnapshot(state).demand, computeSnapshot(state).effective, offer(920, 20, 'x').req).ratio;
  assert.equal(free, 1, 'görev olmasa bu teklif sığardı');
});

test('bakım teknisyeni: arızaya çağrı ücreti olmadan, kendiliğinden ve iki kat hızlı müdahale eder', () => {
  const { state, rackId } = facility(3);
  const broken = (s: GameState): GameState => {
    const c = structuredClone(s);
    c.objects.find((o) => o.id === rackId)!.servers[0]!.parts.fan = CONFIG.faults.warnBelow + 0.01;
    return c;
  };
  // Çalışan yokken arıza açık kalır ve kimse çağrılmaz.
  const alone = runTicks(broken(state), 20).state;
  assert.equal(alone.incidents.length, 1);
  assert.equal(alone.incidents[0]!.technicianEta, null);
  // Elle çağrı: ücretli ve tam süre.
  const paid = must(callTechnician(alone, alone.incidents[0]!.id));
  assert.ok(Math.abs(alone.money - paid.money - CONFIG.economy.technicianFee) < 1e-6);
  assert.equal(paid.incidents[0]!.technicianEta, paid.minute + CONFIG.economy.technicianMinutes);

  const hired = must(hireStaff(broken(state), 'teknisyen'));
  let r = runTicks(hired, 1);
  const events = [...r.events];
  for (let i = 0; i < 20 && r.state.incidents.length === 0; i++) { r = runTicks(r.state, 1); events.push(...r.events); }
  const inc = r.state.incidents[0]!;
  assert.ok(inc.technicianEta !== null, 'kendiliğinden ilgilenir');
  assert.ok(events.some((e) => e.kind === 'notice' && /Bakım teknisyenin ilgileniyor/.test(e.text)));
  assert.equal(r.state.ledger.repairs, 0, 'çağrı ücreti kesilmez');
  const half = CONFIG.economy.technicianMinutes / 2 / CONFIG.time.tickMinutes;
  const done = runTicks(r.state, half + 2).state;
  assert.equal(done.incidents.length, 0, 'yarı sürede bitirir');
  assert.ok(done.objects.find((o) => o.id === rackId)!.servers[0]!.parts.fan > 99);
  assert.ok(done.ledger.repairs > 0 && done.ledger.repairs < CONFIG.economy.technicianFee, 'yalnızca parça parası ödenir');

  // Teknisyen ekipteyken elle çağrı da ücretsizdir.
  const manual = must(callTechnician({ ...hired, incidents: alone.incidents.map((i) => ({ ...i })) }, alone.incidents[0]!.id));
  assert.equal(manual.money, hired.money);
});

test('çalışanlar kayıtta korunur; çalışan bilgisi olmayan eski kayıt boş ekiple açılır', () => {
  const { state } = facility();
  const s = must(hireStaff(must(hireStaff(state, 'satis')), 'teknisyen'));
  const loaded = parseSave(serializeSave(s, 5));
  assert.ok(loaded.ok);
  if (loaded.ok) assert.deepEqual(loaded.state.staff, ['satis', 'teknisyen']);

  const old = JSON.parse(serializeSave(state, 5)) as { state: Record<string, unknown> };
  delete old.state.staff;
  delete (old.state.ledger as Record<string, unknown>).wages;
  const legacy = parseSave(JSON.stringify(old));
  assert.ok(legacy.ok, legacy.ok ? '' : legacy.error);
  if (legacy.ok) {
    assert.deepEqual(legacy.state.staff, []);
    assert.equal(legacy.state.ledger.wages, 0);
    assert.equal(runTicks(legacy.state, 30).state.minute, legacy.state.minute + 300);
  }
  const junk = JSON.parse(serializeSave(s, 5)) as { state: Record<string, unknown> };
  junk.state.staff = ['satis', 'hayalet', 42, 'satis'];
  const cleaned = parseSave(JSON.stringify(junk));
  assert.ok(cleaned.ok);
  if (cleaned.ok) assert.deepEqual(cleaned.state.staff, ['satis'], 'bilinmeyen ve yinelenen roller ayıklanır');
});
