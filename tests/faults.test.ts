import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, TICKS_PER_DAY } from '../src/sim/config';
import { callTechnician, diagnose, placeObject, replacePart, setSettings } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks, stepTick } from '../src/sim/engine';
import { incidentText, partQuality, readingFlags, replaceCost, serverReadings, wearPerDay } from '../src/sim/faults';
import type { GameState, PartKind } from '../src/sim/types';
import { add, contract, must, online, SPEC } from './helpers';

function facility(template = 'bal', count = 3): { state: GameState; rackId: number } {
  let s: GameState = online({ ...createNewGame(31), money: 300_000 });
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, template, count);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  s = { ...s, contracts: [contract(1, { cpu: SPEC.bal.cpu * 2, ram: 64, storage: 12, net: 50 }, 1500, 200)] };
  return { state: s, rackId };
}

/** Belirli bir sunucunun bir parçasını istenen sağlığa getirir. */
function setPart(state: GameState, rackId: number, index: number, part: PartKind, value: number): GameState {
  const s = structuredClone(state);
  s.objects.find((o) => o.id === rackId)!.servers[index]!.parts[part] = value;
  return s;
}

test('yıpranma: yük ve sıcaklık hızlandırır, mekanik disk daha çabuk eskir', () => {
  const { state, rackId } = facility();
  const server = state.objects.find((o) => o.id === rackId)!.servers[0]!;
  assert.ok(wearPerDay(server, 'disk', 1, 22) > wearPerDay(server, 'disk', 0, 22));
  assert.ok(wearPerDay(server, 'disk', 0.5, 40) > wearPerDay(server, 'disk', 0.5, 22));
  assert.ok(wearPerDay(server, 'fan', 0.5, 40) > wearPerDay(server, 'fan', 0.5, 22));
  assert.ok(wearPerDay(server, 'psu', 1, 22) > wearPerDay(server, 'psu', 0.1, 22));
  const hdd = { ...server, spec: { ...server.spec, hdd: true } };
  assert.ok(wearPerDay(hdd, 'disk', 0.5, 22) > wearPerDay(server, 'disk', 0.5, 22) * 1.5);
  const qualities = Array.from({ length: 300 }, (_, i) => partQuality(i + 1, 'disk'));
  assert.ok(Math.min(...qualities) >= 0.5 && Math.max(...qualities) <= 5.5);
  assert.ok(qualities.filter((q) => q > 3).length < qualities.length * 0.3, 'çoğu parça uzun yaşar');
  assert.notEqual(partQuality(7, 'disk', 0), partQuality(7, 'disk', 1), 'yeni takılan parçanın kalitesi öncekinden bağımsız');
});

test('arıza önce belirti verir, sonra gerçekleşir', () => {
  const { state, rackId } = facility();
  let s = setPart(state, rackId, 1, 'disk', CONFIG.faults.warnBelow + 0.02);
  const first = runTicks(s, 20);
  s = first.state;
  assert.equal(s.incidents.length, 1, 'eşik aşılınca arıza kaydı açılır');
  assert.equal(s.incidents[0]!.failed, false);
  assert.ok(first.events.some((e) => e.kind === 'notice' && e.severity === 'warn' && /disk sağlığı düşük/.test(e.text)));
  assert.equal(computeSnapshot(s).alertCount, 1);
  assert.equal(computeSnapshot(s).service, 1, 'belirti aşamasında hizmet sürer');

  s = setPart(s, rackId, 1, 'disk', 0.001);
  const second = runTicks(s, 3);
  assert.equal(second.state.incidents.length, 1, 'aynı parça için ikinci kayıt açılmaz');
  assert.equal(second.state.incidents[0]!.failed, true);
  assert.ok(second.events.some((e) => e.kind === 'notice' && e.severity === 'danger' && /disk arızalandı/.test(e.text)));
});

test('parça arızalarının etkileri: disk depolamayı, fan ısı ve hızı, güç kaynağı sunucuyu götürür', () => {
  const made = facility();
  const rackId = made.rackId;
  const state = { ...made.state, contracts: [contract(1, { cpu: SPEC.bal.cpu * 2, ram: 64, storage: SPEC.bal.storage * 2.5, net: 50 }, 1500, 200)] };
  const base = computeSnapshot(state);
  assert.equal(base.service, 1);

  const disk = computeSnapshot(setPart(state, rackId, 0, 'disk', 0));
  assert.equal(disk.nominal.storage, base.nominal.storage - SPEC.bal.storage);
  assert.equal(disk.nominal.cpu, base.nominal.cpu, 'sunucu çalışmaya devam eder');
  assert.ok(disk.service < 1, 'depolama isteyen müşteri etkilenir');
  assert.equal(disk.bottleneck, 'storage');

  const fan = computeSnapshot(setPart(state, rackId, 0, 'fan', 0));
  assert.ok(fan.heatKw > base.heatKw * 1.15, 'fanı duran sunucu rafı ısıtır');
  assert.ok(fan.effective.cpu < base.effective.cpu, 've yavaşlar');

  const psu = computeSnapshot(setPart(state, rackId, 0, 'psu', 0));
  assert.equal(psu.nominal.cpu, base.nominal.cpu - SPEC.bal.cpu);
  assert.equal(psu.runningServers, base.runningServers - 1);
});

test('yedekli güç kaynağı tek arızada sunucuyu ayakta tutar', () => {
  const { state, rackId } = facility('gpu', 2);
  const s = structuredClone(state);
  const rack = s.objects.find((o) => o.id === rackId)!;
  rack.servers[0]!.spec.redundantPsu = true;
  rack.servers[0]!.parts.psu = 0;
  rack.servers[1]!.parts.psu = 0;
  const snap = computeSnapshot(s);
  assert.equal(snap.runningServers, 1, 'yedekli olan çalışır, olmayan durur');
});

test('belirtiler arızalı parçaya işaret eder', () => {
  const { state, rackId } = facility();
  const server = state.objects.find((o) => o.id === rackId)!.servers[0]!;
  const healthy = serverReadings(server, 24, 0.7);
  assert.deepEqual(readingFlags(healthy, 24, server.parts), { fan: false, disk: false, psu: false });
  const badFan = { ...server, parts: { ...server.parts, fan: 8 } };
  const fanR = serverReadings(badFan, 24, 0.7);
  assert.ok(fanR.exhaust > healthy.exhaust + 5);
  assert.deepEqual(readingFlags(fanR, 24, badFan.parts), { fan: true, disk: false, psu: false });
  const badDisk = { ...server, parts: { ...server.parts, disk: 10 } };
  assert.ok(serverReadings(badDisk, 24, 0.7).diskErrors > 1);
  assert.equal(readingFlags(serverReadings(badDisk, 24, 0.7), 24, badDisk.parts).disk, true);
  const badPsu = { ...server, parts: { ...server.parts, psu: 5 } };
  assert.ok(serverReadings(badPsu, 24, 0.7).ripple > 100);
  assert.equal(readingFlags(serverReadings(badPsu, 24, 0.7), 24, badPsu.parts).psu, true);
});

test('yardım seviyesi yükseldikçe bildirim daha az şey söyler', () => {
  const ctx = { rackLabel: 'Tam Boy Raf E5', serverIndex: 2, serverName: 'Dengeli Sunucu', health: 21 };
  const guided = incidentText({ part: 'disk', failed: false }, ctx, 0);
  const balanced = incidentText({ part: 'disk', failed: false }, ctx, 1);
  const expert = incidentText({ part: 'disk', failed: false }, ctx, 2);
  assert.match(guided, /Tam Boy Raf E5 › 2\. sunucu.*disk sağlığı düşük \(%21\).*depolaması devre dışı kalır/);
  assert.match(balanced, /Tam Boy Raf E5: disk hata oranı yükseliyor/);
  assert.doesNotMatch(balanced, /2\. sunucu/);
  assert.match(expert, /Tesiste disk hata oranı yükseliyor/);
  assert.doesNotMatch(expert, /Raf/);
  assert.match(incidentText({ part: 'fan', failed: true }, ctx, 1), /bir fan durdu/);
});

test('doğru parçayı değiştirmek arızayı kapatır; sağlam parçayı değiştirmek parayı boşa harcar', () => {
  const { state, rackId } = facility();
  let s = setPart(state, rackId, 1, 'fan', CONFIG.faults.warnBelow + 0.01);
  s = runTicks(s, 20).state;
  assert.equal(s.incidents.length, 1);
  const rack = () => s.objects.find((o) => o.id === rackId)!;
  const victim = rack().servers[1]!;
  const other = rack().servers[0]!;

  const money = s.money;
  const wrong = replacePart(s, rackId, other.id, 'fan');
  assert.ok(wrong.ok);
  if (!wrong.ok) return;
  assert.match(wrong.message, /Bu fan sağlamdı.*sorun başka yerde olabilir/);
  assert.equal(wrong.state.money, money - replaceCost(other, 'fan'));
  assert.equal(wrong.state.incidents.length, 1, 'arıza sürüyor');

  const right = replacePart(s, rackId, victim.id, 'fan');
  assert.ok(right.ok);
  if (!right.ok) return;
  assert.match(right.message, /Sorunlu fan değiştirildi; arıza giderildi/);
  assert.equal(right.state.incidents.length, 0);
  assert.equal(right.state.objects.find((o) => o.id === rackId)!.servers[1]!.parts.fan, 100);
  assert.equal(right.state.ledger.repairs - s.ledger.repairs, replaceCost(victim, 'fan'), 'bedel deftere yazılır');
});

test('teşhis: yanlış tahmin reddedilir ve ipucu verir, doğru tahmin işaretlenir', () => {
  const { state, rackId } = facility();
  let s = must(setSettings(state, { hintLevel: 1 }));
  s = setPart(s, rackId, 2, 'psu', CONFIG.faults.warnBelow + 0.005);
  s = runTicks(s, 20).state;
  const inc = s.incidents[0]!;
  assert.equal(inc.diagnosed, false, 'rehbersiz modda teşhis oyuncuya kalır');
  const rack = s.objects.find((o) => o.id === rackId)!;
  const wrong = diagnose(s, inc.id, rack.servers[2]!.id, 'disk');
  assert.equal(wrong.ok, false);
  if (!wrong.ok) assert.match(wrong.reason, /Teşhis tutmadı.*dalgalanma güç kaynağına işaret eder/);
  const right = must(diagnose(s, inc.id, rack.servers[2]!.id, 'psu'));
  assert.equal(right.incidents[0]!.diagnosed, true);
  const guided = runTicks(setPart(must(setSettings(state, { hintLevel: 0 })), rackId, 0, 'disk', CONFIG.faults.warnBelow + 0.01), 20).state;
  assert.equal(guided.incidents[0]!.diagnosed, true, 'rehberli modda arıza doğrudan gösterilir');
});

test('teknisyen: ücret alır, süre sonunda sorunu bulup parçayı değiştirir', () => {
  const { state, rackId } = facility();
  let s = setPart(state, rackId, 0, 'disk', 0.001);
  s = runTicks(s, 2).state;
  const inc = s.incidents[0]!;
  assert.equal(inc.failed, true);
  const money = s.money;
  s = must(callTechnician(s, inc.id));
  assert.ok(Math.abs(money - s.money - CONFIG.economy.technicianFee) < 1e-6);
  assert.equal(callTechnician(s, inc.id).ok, false, 'aynı arızaya ikinci kez çağrılmaz');
  const mid = runTicks(s, CONFIG.economy.technicianMinutes / CONFIG.time.tickMinutes - 3).state;
  assert.equal(mid.incidents.length, 1, 'iş sürerken arıza açık kalır');
  const end = runTicks(mid, 4);
  assert.equal(end.state.incidents.length, 0);
  assert.ok(end.state.objects.find((o) => o.id === rackId)!.servers[0]!.parts.disk > 99);
  assert.ok(end.events.some((e) => e.kind === 'notice' && /Teknisyen işi bitirdi.*disk değiştirildi/.test(e.text)));
});

test('otomatik teknisyen ayarı arızada kendiliğinden çağırır', () => {
  const { state, rackId } = facility();
  let s = must(setSettings(state, { autoTechnician: true }));
  s = setPart(s, rackId, 0, 'fan', CONFIG.faults.warnBelow + 0.01);
  const money = s.money;
  const r = runTicks(s, 20);
  assert.ok(r.state.incidents[0]!.technicianEta !== null);
  assert.ok(r.events.some((e) => e.kind === 'notice' && /Teknisyen yola çıktı/.test(e.text)));
  assert.ok(r.state.ledger.repairs >= CONFIG.economy.technicianFee);
  assert.ok(r.state.money < money);
});

test('uzun oyunda arızalar zaman içinde, belirti vererek ortaya çıkar', () => {
  const { state } = facility('bal', 10);
  const warnings: number[] = [];
  let failuresWithoutWarning = 0;
  let s = state;
  const warned = new Set<string>();
  for (let day = 1; day <= 40; day++) {
    const r = runTicks(s, TICKS_PER_DAY);
    s = r.state;
    for (const inc of s.incidents) {
      const key = `${inc.serverId}:${inc.part}`;
      if (!warned.has(key)) {
        warned.add(key);
        warnings.push(day);
        if (inc.failed && inc.startedMinute >= s.minute - 20) failuresWithoutWarning++;
      }
    }
    if (s.contracts.length === 0) s = { ...s, contracts: [contract(100 + day, { cpu: 48, ram: 64, storage: 12, net: 50 }, 1500, 200)] };
  }
  assert.ok(warnings.length >= 2, `40 günde en az birkaç belirti beklenir (${warnings.length})`);
  assert.ok(warnings.length <= 24, `arızalar oyunu boğmamalı (${warnings.length})`);
  assert.ok(warnings[0]! >= 3, `ilk günlerde arıza olmaz (ilk: gün ${warnings[0]})`);
  assert.equal(failuresWithoutWarning, 0, 'hiçbir parça belirti vermeden arızalanmaz');
});

test('sökülen sunucunun arıza kaydı da kapanır', () => {
  const { state, rackId } = facility();
  let s = setPart(state, rackId, 0, 'disk', 0.001);
  s = runTicks(s, 2).state;
  assert.equal(s.incidents.length, 1);
  const st = structuredClone(s);
  st.objects.find((o) => o.id === rackId)!.servers.splice(0, 1);
  assert.equal(stepTick(st).state.incidents.length, 0);
});
