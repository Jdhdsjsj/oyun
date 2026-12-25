import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISP_PLANS, ISP_PROVIDERS, OBJECT_NAMES } from '../src/sim/catalog';
import { ddosResidualMbps } from '../src/sim/hazards';
import { CONFIG, OBJECT_IDS, OBJECTS, TICKS_PER_DAY, type ObjectDef, type ObjectTypeId } from '../src/sim/config';
import { speed } from '../src/sim/format';
import { placeObject, removeObject, setIspPlan } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { networkSummary } from '../src/sim/network';
import type { GameState } from '../src/sim/types';
import { add, calm, contract, must, SPEC } from './helpers';

function base(): { state: GameState; rackId: number } {
  let s: GameState = calm({ ...createNewGame(4), money: 300_000 });
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'bal', 2);
  s = must(placeObject(s, 'cool_s', 5, 4, 0));
  return { state: { ...s, contracts: [contract(1, { cpu: 24, ram: 64, storage: 2, net: 100 }, 900)] }, rackId };
}

test('ağ yokken çalışan sunucular hizmet veremez; arayüz nedenini söyler', () => {
  const { state, rackId } = base();
  const snap = computeSnapshot(state);
  assert.equal(snap.racks[rackId]!.connected, false);
  assert.equal(snap.nominal.cpu, 0, 'bağlantısız rafın kapasitesi sayılmaz');
  assert.equal(snap.service, 0);
  assert.ok(snap.power.serversKw > 0, 'sunucular yine de elektrik çeker');
  assert.match(snap.netProblem ?? '', /Ağ anahtarı yok/);
  const tick = runTicks(state, 2);
  assert.ok(tick.events.some((e) => e.kind === 'notice' && /Ağ anahtarı yok/.test(e.text)));
  assert.equal(tick.state.ledger.income, 0, 'hizmet yoksa gelir yok');
});

test('anahtar bağlar ama internet tarifesi olmadan ağ kapasitesi sıfırdır', () => {
  const { state, rackId } = base();
  const s = must(placeObject(state, 'sw_s', 3, 4, 0));
  const snap = computeSnapshot(s);
  assert.equal(snap.racks[rackId]!.connected, true);
  assert.equal(snap.nominal.cpu, 2 * SPEC.bal.cpu);
  assert.equal(snap.net.capacityMbps, 0);
  assert.equal(snap.ratios.net, 0);
  assert.equal(snap.service, 0, 'ağ isteyen sözleşme karşılanamaz');
  assert.match(snap.netProblem ?? '', /İnternet tarifesi seçilmedi/);
});

test('tarife seçilince hizmet başlar; internet günlük gidere yansır', () => {
  const { state } = base();
  let s = must(placeObject(state, 'sw_s', 3, 4, 0));
  const before = s.money;
  s = must(setIspPlan(s, 'isp_s'));
  const plan = ISP_PLANS.find((p) => p.id === 'isp_s')!;
  assert.equal(s.money, before - plan.setupFee);
  const snap = computeSnapshot(s);
  assert.equal(snap.net.capacityMbps, plan.mbps);
  assert.equal(snap.service, 1);
  assert.equal(snap.netProblem, null);
  assert.equal(snap.dailyInternet, plan.dailyCost);
  const day = runTicks(s, TICKS_PER_DAY).state;
  assert.ok(Math.abs(day.history[0]!.internet - plan.dailyCost) < 0.01);
  assert.equal(setIspPlan(s, 'isp_s').ok, false, 'aynı tarife yeniden alınmaz');
});

test('yetersiz ağ kapasitesi hizmeti ve memnuniyeti düşürür', () => {
  const { state } = base();
  let s = must(placeObject(state, 'sw_s', 3, 4, 0));
  s = must(setIspPlan(s, 'isp_s'));
  s = { ...s, contracts: [contract(1, { cpu: 24, ram: 64, storage: 2, net: 400 }, 900)] };
  const snap = computeSnapshot(s);
  assert.equal(snap.ratios.net, 0.5);
  assert.equal(snap.bottleneck, 'net');
  assert.equal(snap.service, 0.5);
  const day = runTicks(s, TICKS_PER_DAY);
  assert.ok(day.events.some((e) => e.kind === 'notice' && /ağ kapasitesi talebi karşılamıyor/.test(e.text)));
  assert.ok(day.state.contracts[0]!.satisfaction < 75);
  // Daha hızlı tarife yetmez: anahtar 1 Gbps ile sınırlı değil, 400 Mbps için 1 Gbps tarife yeter.
  const up = must(setIspPlan(s, 'isp_m'));
  assert.equal(computeSnapshot(up).service, 1);
  // 10 Gbps tarife alınsa da 1 Gbps'lik anahtar darboğaz olur.
  const top = computeSnapshot(must(setIspPlan(s, 'isp_l')));
  assert.equal(top.net.capacityMbps, OBJECTS.sw_s.mbps, 'kapasite = tarife ile anahtarın küçüğü');
});

test('anahtarın yuvası dolunca fazladan raflar bağlantısız kalır; ikinci anahtar çözer', () => {
  let s: GameState = calm({ ...createNewGame(4), money: 900_000 });
  s = must(placeObject(s, 'sw_s', 0, 0, 0));
  for (let i = 0; i < 10; i++) s = must(placeObject(s, 'rack_s', i % 9 + (i >= 9 ? 0 : 0), i >= 9 ? 4 : 2, 0));
  let net = networkSummary(s.objects, s.net);
  assert.equal(net.switches[0]!.used, OBJECTS.sw_s.ports);
  assert.equal(net.unconnected.length, 2);
  assert.match(computeSnapshot(s).netProblem ?? '', /2 raf ağa bağlı değil/);
  s = must(placeObject(s, 'sw_s', 9, 0, 0));
  net = networkSummary(s.objects, s.net);
  assert.equal(net.unconnected.length, 0);
  assert.equal(net.switches.reduce((n, sw) => n + sw.used, 0), 10);
});

test('raflar en yakın boş anahtara bağlanır', () => {
  let s: GameState = calm({ ...createNewGame(4), money: 900_000 });
  s = must(placeObject(s, 'sw_s', 0, 5, 0));
  const left = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'sw_s', 9, 5, 0));
  const right = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'rack_s', 2, 5, 0));
  const a = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'rack_s', 8, 5, 0));
  const b = s.objects.at(-1)!.id;
  const net = networkSummary(s.objects, s.net);
  assert.equal(net.links[a], left);
  assert.equal(net.links[b], right);
});

test('eski kayıttan gelen tesis yerleşik hatla bağlı sayılır', () => {
  const { state, rackId } = base();
  const legacy = { ...state, net: { plan: null, legacyUplink: true }, contracts: [contract(1, { cpu: 24, ram: 64, storage: 2 }, 900)] };
  const snap = computeSnapshot(legacy);
  assert.equal(snap.racks[rackId]!.connected, true);
  assert.equal(snap.net.capacityMbps, CONFIG.network.legacyMbps);
  assert.equal(snap.service, 1);
  assert.equal(snap.netProblem, null);
});

test('internet sağlayıcıları: dört sağlayıcı, on dört tarife; hız sırasına dizili, eski tarifeler yerinde', () => {
  assert.ok(ISP_PLANS.length >= 14, `en az 14 tarife (${ISP_PLANS.length})`);
  assert.equal(new Set(ISP_PLANS.map((p) => p.id)).size, ISP_PLANS.length);
  assert.ok(ISP_PROVIDERS.length >= 4);
  for (const provider of ISP_PROVIDERS) {
    assert.ok(provider.name.length > 3 && provider.note.length > 10, provider.id);
    assert.ok(ISP_PLANS.filter((p) => p.provider === provider.id).length >= 3, `${provider.name}: en az üç tarife`);
  }
  for (const plan of ISP_PLANS) {
    assert.ok(ISP_PROVIDERS.some((p) => p.id === plan.provider), plan.id);
    assert.ok(plan.mbps > 0 && plan.dailyCost > 0 && plan.setupFee >= 0 && plan.note.length > 5, plan.id);
  }
  // Liste hıza, aynı hızda günlük ücrete göre sıralıdır (en uygun tarife önce görünür).
  for (let i = 1; i < ISP_PLANS.length; i++) {
    const a = ISP_PLANS[i - 1]!, b = ISP_PLANS[i]!;
    assert.ok(a.mbps < b.mbps || (a.mbps === b.mbps && a.dailyCost <= b.dailyCost), `${a.id} → ${b.id}`);
  }
  // Eski kayıtların kullandığı tarifeler aynı hız ve ücretle duruyor.
  const old = (id: string): [number, number, number] => { const p = ISP_PLANS.find((x) => x.id === id)!; return [p.mbps, p.dailyCost, p.setupFee]; };
  assert.deepEqual(old('isp_s'), [200, 40, 100]);
  assert.deepEqual(old('isp_m'), [1000, 150, 300]);
  assert.deepEqual(old('isp_l'), [10000, 600, 900]);
  // Takaslar: kurulum ücretsiz ama günlüğü pahalı bir seçenek; saldırı süzen ama pahalı bir seçenek.
  assert.ok(ISP_PLANS.some((a) => a.setupFee === 0 && ISP_PLANS.some((b) => b.mbps === a.mbps && b.setupFee > 0 && b.dailyCost < a.dailyCost)), 'taahhütsüz tarife');
  assert.ok(ISP_PLANS.some((a) => (a.scrubMbps ?? 0) > 0 && ISP_PLANS.some((b) => b.mbps === a.mbps && !b.scrubMbps && b.dailyCost < a.dailyCost)), 'korumalı tarife');
});

test('saldırı korumalı tarife DDoS trafiğini güvenlik duvarı olmadan da süzer', () => {
  const shielded = ISP_PLANS.find((p) => (p.scrubMbps ?? 0) > 0)!;
  const plain = ISP_PLANS.find((p) => p.mbps === shielded.mbps && !p.scrubMbps)!;
  const attack = (plan: string, mbps: number): number => {
    const s = must(setIspPlan({ ...createNewGame(8), money: 100_000 }, plan));
    s.hazards.active = { kind: 'ddos', roomId: null, objectId: null, startMinute: 0, endMinute: 600, mitigated: false, mbps };
    return ddosResidualMbps(s, s.objects);
  };
  const size = shielded.scrubMbps! + 300;
  assert.equal(attack(plain.id, size), size, 'korumasız hatta saldırının tamamı gelir');
  assert.equal(attack(shielded.id, size), 300, 'korumalı hat kendi payını süzer');
  assert.equal(attack(shielded.id, shielded.scrubMbps! - 50), 0, 'küçük saldırı tümüyle süzülür');
});

// ---------------------------------------------------------------------------------------------
// Ağ cihazı çeşitliliği (modemden omurga anahtarına) ve 100 Gbps
// ---------------------------------------------------------------------------------------------

const NET_DEVICES = OBJECT_IDS.filter((id) => OBJECTS[id].kind === 'switch');
const netDef = (id: ObjectTypeId): { ports: number; mbps: number; price: number; powerKw: number; maintenance: number; name: string } => {
  const def: ObjectDef = OBJECTS[id];
  return { ports: def.ports ?? 0, mbps: def.mbps ?? 0, price: def.price, powerKw: def.powerKw ?? 0, maintenance: def.maintenance, name: def.name };
};

test('ağ cihazları: en az yedi model, modemden 100 Gbps omurga anahtarına; eski iki anahtar aynı kalır', () => {
  assert.ok(NET_DEVICES.length >= 7, `en az yedi ağ cihazı (${NET_DEVICES.length})`);
  assert.deepEqual([OBJECTS.sw_s.ports, OBJECTS.sw_s.mbps, OBJECTS.sw_s.price], [8, 1000, 1200]);
  assert.deepEqual([OBJECTS.sw_l.ports, OBJECTS.sw_l.mbps, OBJECTS.sw_l.price], [24, 10000, 4800]);
  const list = NET_DEVICES.map((id) => ({ id, ...netDef(id) })).sort((a, b) => a.mbps - b.mbps);
  assert.equal(new Set(list.map((d) => d.mbps)).size, list.length, 'her cihazın hızı farklı');
  assert.equal(list.at(-1)!.mbps, 100_000, 'en hızlı cihaz 100 Gbps');
  assert.ok(list[0]!.mbps < 1000, 'en küçük cihaz 1 Gbps altında');
  assert.match(list[0]!.name, /Modem/, 'en küçük cihaz modemdir');
  assert.ok(list[0]!.price < OBJECTS.sw_s.price / 2, 'modem en ucuz anahtarın yarısından ucuz');
  for (const d of list) {
    assert.ok(d.ports >= 2 && d.mbps > 0 && d.price > 0 && d.powerKw > 0 && d.maintenance > 0, d.id);
    assert.equal(OBJECTS[d.id].w, 1);
    assert.equal(OBJECTS[d.id].d, 1);
    assert.match(OBJECTS[d.id].desc, new RegExp(`${d.ports} rafı`), `${d.id}: açıklama raf sayısını söyler`);
    const names = OBJECT_NAMES[d.id];
    assert.ok(names && names.real.length > 8 && names.fict === d.name, `${d.id}: gerçek ve kurgusal ad`);
    assert.doesNotMatch(names.fict, /Cisco|Arista|Juniper|MikroTik|Zyxel|NVIDIA/);
  }
  assert.equal(new Set(list.map((d) => OBJECT_NAMES[d.id]!.real)).size, list.length);
  // Büyüdükçe: daha çok raf, daha pahalı, daha çok elektrik ve bakım; Mbps başına ucuzlar, raf girişi başına pahalanır.
  for (let i = 1; i < list.length; i++) {
    const a = list[i - 1]!, b = list[i]!;
    assert.ok(b.ports > a.ports && b.price > a.price && b.powerKw > a.powerKw && b.maintenance > a.maintenance, `${a.id} → ${b.id}`);
    assert.ok(b.price / b.mbps < a.price / a.mbps, `${a.id} → ${b.id}: Mbps başına ucuzlar`);
    assert.ok(b.price / b.ports > a.price / a.ports, `${a.id} → ${b.id}: raf girişi başına pahalanır`);
    assert.ok(OBJECTS[b.id].height >= OBJECTS[a.id].height, `${a.id} → ${b.id}: daha yüksek kabin`);
  }
});

test('modem dört rafı bağlar ve hızı 300 Mbps ile sınırlar; beşinci raf bağlantısız kalır', () => {
  const modem = NET_DEVICES.find((id) => /Modem/.test(OBJECTS[id].name))!;
  assert.deepEqual([netDef(modem).ports, netDef(modem).mbps], [4, 300]);
  let s: GameState = calm({ ...createNewGame(4), money: 900_000 });
  s = must(placeObject(s, modem, 0, 0, 0));
  for (let i = 0; i < 5; i++) s = must(placeObject(s, 'rack_s', 2 + i, 3, 0));
  s = must(setIspPlan(s, 'isp_m'));
  const snap = computeSnapshot(s);
  assert.equal(snap.net.switches[0]!.used, 4);
  assert.equal(snap.net.unconnected.length, 1);
  assert.equal(snap.net.capacityMbps, 300, '1 Gbps tarifede modem darboğaz olur');
  assert.match(snap.netProblem ?? '', /1 raf ağa bağlı değil/);
  // Modem her sunucu salonuna kurulur, enerji odasına kurulmaz.
  assert.equal(placeObject(s, modem, 12, 2, 0).ok, false);
});

test('100 Gbps: omurga anahtarı ile 100 Gbps tarife birlikte 100.000 Mbps sunar; küçük olan sınırlar', () => {
  const spine = NET_DEVICES.find((id) => netDef(id).mbps === 100_000)!;
  const plan = ISP_PLANS.find((p) => p.mbps === 100_000 && !p.scrubMbps && p.setupFee > 0)!;
  let s: GameState = calm({ ...createNewGame(4), money: 2_000_000 });
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  s = must(placeObject(s, 'sw_l', 2, 4, 0));
  s = must(setIspPlan(s, plan.id));
  assert.equal(computeSnapshot(s).net.capacityMbps, 10_000, '10 Gbps anahtar 100 Gbps hattı sınırlar');
  const core = s.objects.find((o) => o.type === 'sw_l')!.id;
  s = must(removeObject(s, core));
  s = must(placeObject(s, spine, 2, 4, 0));
  const snap = computeSnapshot(s);
  assert.equal(snap.net.capacityMbps, 100_000);
  assert.equal(snap.dailyInternet, plan.dailyCost);
  assert.equal(computeSnapshot(must(setIspPlan(s, 'isp_l'))).net.capacityMbps, 10_000, 'hat küçükse hat sınırlar');
  // 64 raf tek cihaza bağlanır.
  assert.ok(netDef(spine).ports >= 64);
});

test('internet tarifeleri: en hızlısı 100 Gbps; 25, 40 ve 100 Gbps basamakları, kurulumsuz ve korumalı seçenekleriyle', () => {
  assert.equal(Math.max(...ISP_PLANS.map((p) => p.mbps)), 100_000);
  for (const mbps of [25_000, 40_000, 100_000]) assert.ok(ISP_PLANS.some((p) => p.mbps === mbps), `${mbps} Mbps tarife`);
  for (const mbps of [25_000, 100_000]) {
    const tier = ISP_PLANS.filter((p) => p.mbps === mbps);
    const plain = tier.find((p) => !p.scrubMbps && p.setupFee > 0)!;
    const flexible = tier.find((p) => p.setupFee === 0)!;
    const shielded = tier.find((p) => (p.scrubMbps ?? 0) > 0)!;
    assert.ok(plain && flexible && shielded, `${mbps}: standart, kurulumsuz ve korumalı tarife`);
    assert.ok(flexible.dailyCost > plain.dailyCost, 'kurulumsuz tarifenin günlüğü pahalıdır');
    assert.ok(shielded.dailyCost > plain.dailyCost && shielded.scrubMbps! >= mbps, 'korumalı tarife pahalıdır ve hattı kadar saldırı süzer');
  }
  // Standart tarifelerde Mbps başına günlük ücret hız arttıkça düşer.
  const standard = ISP_PLANS.filter((p) => p.provider === 'anadolu').sort((a, b) => a.mbps - b.mbps);
  assert.equal(standard.at(-1)!.mbps, 100_000);
  for (let i = 1; i < standard.length; i++) {
    assert.ok(standard[i]!.dailyCost / standard[i]!.mbps < standard[i - 1]!.dailyCost / standard[i - 1]!.mbps, `${standard[i - 1]!.id} → ${standard[i]!.id}`);
    assert.ok(standard[i]!.dailyCost > standard[i - 1]!.dailyCost && standard[i]!.setupFee > standard[i - 1]!.setupFee);
  }
  // Tarifenin hızını taşıyan bir ağ cihazı vardır; açıklaması hangi cihazın gerektiğini söyler.
  for (const plan of ISP_PLANS.filter((p) => p.mbps > 10_000)) {
    assert.ok(NET_DEVICES.some((id) => netDef(id).mbps >= plan.mbps), plan.id);
    assert.match(plan.note, /anahtar/, `${plan.id}: açıklama gereken anahtarı söyler`);
  }
  assert.equal(new Set(ISP_PLANS.map((p) => p.name.fict)).size, ISP_PLANS.length, 'tarife adları benzersiz');
});

test('hız yazımı: 1.000 Mbps altı Mbps, üstü Gbps', () => {
  assert.equal(speed(500), '500 Mbps');
  assert.equal(speed(1000), '1 Gbps');
  assert.equal(speed(2500), '2,5 Gbps');
  assert.equal(speed(10_000), '10 Gbps');
  assert.equal(speed(100_000), '100 Gbps');
  assert.equal(speed(0), '0 Mbps');
});
