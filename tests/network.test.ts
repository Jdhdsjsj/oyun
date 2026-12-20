import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISP_PLANS } from '../src/sim/catalog';
import { CONFIG, OBJECTS, TICKS_PER_DAY } from '../src/sim/config';
import { placeObject, setIspPlan } from '../src/sim/actions';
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
