import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, OBJECTS } from '../src/sim/config';
import { freeSlots, installBlocker, installServers, placeObject, removeServer, setRackPower, toggleServer } from '../src/sim/actions';
import {
  contractService, effectiveCapacity, healthPerformance, nominalCapacity, resourceRatios, serviceInfo, utilization,
} from '../src/sim/capacity';
import { computeSnapshot, createNewGame } from '../src/sim/engine';
import { powerCapacityKw, powerSummary, serverDrawKw } from '../src/sim/power';
import type { GameState } from '../src/sim/types';
import { add, must, online, res, SPEC } from './helpers';

function rich(): GameState {
  return online({ ...createNewGame(1), money: 1_000_000 });
}

test('sunucu tüketimi: boşta düşük, tam yükte etiket değeri', () => {
  assert.equal(serverDrawKw(SPEC.bal, 1), SPEC.bal.powerKw);
  assert.equal(serverDrawKw(SPEC.bal, 0), SPEC.bal.powerKw * CONFIG.power.idleDrawRatio);
  assert.equal(serverDrawKw(SPEC.bal, 5), SPEC.bal.powerKw, 'yük 1 ile sınırlanır');
});

test('güç: talep kapasiteyi aşınca çarpan 1 altına iner, güç ünitesi düzeltir', () => {
  let s = must(placeObject(rich(), 'rack_l', 2, 2, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'perf', 6);
  const before = powerSummary(s.objects, 1);
  assert.equal(before.capacityKw, CONFIG.power.baseCapacityKw);
  assert.ok(Math.abs(before.serversKw - 6 * SPEC.perf.powerKw) < 1e-9);
  assert.ok(before.networkKw > 0, 'ağ anahtarı da elektrik çeker');
  assert.ok(before.factor < 1);
  assert.equal(before.consumedKw, before.capacityKw, 'fatura kapasiteyi aşamaz');

  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  const after = powerSummary(s.objects, 1);
  assert.equal(powerCapacityKw(s.objects), CONFIG.power.baseCapacityKw + OBJECTS.pdu_l.capacityKw);
  assert.equal(after.factor, 1);
});

test('kapasite: güç ve sıcaklık işlem ve GPU gücünü düşürür, belleği düşürmez', () => {
  let s = must(placeObject(rich(), 'rack_s', 2, 2, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'gpu');
  const cool = effectiveCapacity(s.objects, () => 22, 1);
  const hot = effectiveCapacity(s.objects, () => 38, 1);
  const weak = effectiveCapacity(s.objects, () => 22, 0.5);
  assert.equal(cool.cpu, SPEC.gpu.cpu);
  assert.equal(cool.gpu, SPEC.gpu.gpu);
  assert.ok(hot.cpu < cool.cpu && hot.gpu < cool.gpu);
  assert.equal(weak.cpu, SPEC.gpu.cpu * 0.5);
  assert.equal(hot.ram, SPEC.gpu.ram);
  assert.equal(weak.storage, SPEC.gpu.storage);
});

test('hizmet: her sözleşme yalnızca kullandığı kaynaklardaki eksikten etkilenir', () => {
  const demand = res({ cpu: 10, gpu: 20, ram: 100, storage: 1, net: 50 });
  const effective = res({ cpu: 20, gpu: 10, ram: 200, storage: 10, net: 100 });
  const ratios = resourceRatios(demand, effective);
  assert.equal(ratios.gpu, 0.5);
  assert.equal(ratios.cpu, 1);
  assert.equal(contractService(res({ cpu: 5, ram: 10 }), ratios), 1, 'GPU istemeyen iş GPU eksiğinden etkilenmez');
  assert.equal(contractService(res({ cpu: 5, gpu: 4 }), ratios), 0.5);
  const info = serviceInfo(demand, effective);
  assert.equal(info.bottleneck, 'gpu');
  assert.equal(info.ratio, 0.5);
  assert.equal(serviceInfo(res({}), res({})).ratio, 1);
  assert.equal(serviceInfo(res({ cpu: 8 }), res({})).ratio, 0);
  assert.equal(utilization(res({ cpu: 12 }), res({ cpu: 24 })), 0.5);
  assert.equal(utilization(res({ cpu: 12 }), res({})), 0);
  assert.equal(utilization(res({ cpu: 6, gpu: 9 }), res({ cpu: 24, gpu: 10 })), 0.9, 'GPU yükü de sunucuları çalıştırır');
});

test('kapasite iki kez sayılmaz: toplam talep kapasiteyi aşınca herkes aynı oranda eksik alır', () => {
  let s = must(placeObject(rich(), 'rack_s', 2, 2, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal');
  const one = { id: 1, customer: 'A', blurb: '', profile: 'web' as const, req: res({ cpu: 18, ram: 16, storage: 1, net: 10 }), dailyIncome: 500, durationDays: 9, penalty: 0, sla: 0.99, startMinute: 0, endMinute: 9999, satisfaction: 75, earned: 0, started: true, lateTicks: 0, dayAcc: 0, dayTicks: 0, shortTicks: 0, complainedDay: 0 };
  const two = { ...one, id: 2, customer: 'B' };
  const alone = computeSnapshot({ ...s, contracts: [one] });
  assert.equal(alone.contractService[1], 1);
  const both = computeSnapshot({ ...s, contracts: [one, two] });
  const expected = SPEC.bal.cpu / 36;
  assert.ok(Math.abs(both.contractService[1]! - expected) < 1e-9);
  assert.ok(Math.abs(both.contractService[2]! - expected) < 1e-9);
  assert.ok(Math.abs(both.dailyIncome - 1000 * expected) < 1e-6, 'gelir, verilebilen kapasiteyle sınırlı');
});

test('sunucu ekleme: boş yuva ve para yoksa reddedilir, nedeni açıklanır', () => {
  let s = must(placeObject(rich(), 'rack_s', 1, 1, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'eco', 3);
  assert.equal(freeSlots(s.objects.at(-1)!), 1);

  const twoSlot = installServers(s, rackId, SPEC.perf);
  assert.equal(twoSlot.ok, false);
  if (!twoSlot.ok) assert.match(twoSlot.reason, /2 yuva ister, 1 yuva boş/);

  s = add(s, rackId, 'eco');
  const full = installServers(s, rackId, SPEC.eco);
  assert.equal(full.ok, false);
  if (!full.ok) assert.match(full.reason, /boş yuva yok/);
  assert.equal(s.objects.at(-1)!.servers.length, 4);

  const poor = { ...must(placeObject(rich(), 'rack_s', 1, 1, 0)), money: 500 };
  const noMoney = installServers(poor, poor.objects.at(-1)!.id, SPEC.eco);
  assert.equal(noMoney.ok, false);
  if (!noMoney.ok) assert.match(noMoney.reason, /Yeterli paran yok/);
  assert.equal(poor.objects.at(-1)!.servers.length, 0);
  assert.equal(poor.money, 500, 'başarısız alımda para değişmez');
  assert.match(installBlocker(poor, 999, SPEC.eco) ?? '', /raf seç/);
});

test('sunucu kapatma, toplu kapatma ve sökme: kapasite ve para doğru değişir', () => {
  let s = must(placeObject(rich(), 'rack_s', 1, 1, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'bal', 2);
  const serverId = s.objects.at(-1)!.servers[0]!.id;
  assert.equal(nominalCapacity(s.objects).cpu, 2 * SPEC.bal.cpu);

  s = must(toggleServer(s, rackId, serverId));
  assert.equal(nominalCapacity(s.objects).cpu, SPEC.bal.cpu);
  s = must(setRackPower(s, rackId, false));
  assert.equal(nominalCapacity(s.objects).cpu, 0);
  assert.equal(computeSnapshot(s).power.serversKw, 0, 'kapalı sunucu elektrik çekmez');
  s = must(setRackPower(s, rackId, true));
  assert.equal(nominalCapacity(s.objects).cpu, 2 * SPEC.bal.cpu);

  const money = s.money;
  s = must(removeServer(s, rackId, serverId));
  assert.equal(s.money, money + Math.round(SPEC.bal.price * CONFIG.economy.resaleRatio));
  assert.equal(s.objects.at(-1)!.servers.length, 1);
});

test('sağlık performansı: eşik üstünde tam, sıfırda çalışmaz', () => {
  assert.equal(healthPerformance(100), 1);
  assert.equal(healthPerformance(CONFIG.health.degradeBelow), 1);
  assert.ok(healthPerformance(30) < 1 && healthPerformance(30) > CONFIG.health.minPerf);
  assert.equal(healthPerformance(0), 0);
  assert.equal(healthPerformance(Number.NaN), 0);
});
