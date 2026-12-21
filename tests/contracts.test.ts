import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CUSTOMER_RULES, CONFIG, TICKS_PER_DAY, TICK_DAYS } from '../src/sim/config';
import { acceptOffer, placeObject, refreshOffers, refreshOffersBlocker } from '../src/sim/actions';
import { previewService } from '../src/sim/capacity';
import {
  completionReputationDelta, contractIncome, fillOffers, nextSatisfaction, PROFILES, reputationCpuCap, slaInfo,
} from '../src/sim/contracts';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { createRng } from '../src/sim/rng';
import type { GameState, JobType } from '../src/sim/types';
import { add, contract, must, online, res, SPEC } from './helpers';

const C = CONFIG.contracts;
const ctx = (cpu: number, gpu: number, rep: number) => ({ day: 1, nominalCpu: cpu, nominalGpu: gpu, reputation: rep });

function facility(servers: number, template = 'bal'): GameState {
  let s: GameState = online({ ...createNewGame(11), money: 400_000 });
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, template, servers);
  return must(placeObject(s, 'cool_l', 5, 4, 0));
}

test('teklifler: aynı tohum aynı teklifleri üretir, adlar tekrar etmez', () => {
  const a = createNewGame(123);
  const b = createNewGame(123);
  const c = createNewGame(124);
  assert.deepEqual(a.offers, b.offers);
  assert.notDeepEqual(a.offers, c.offers);
  assert.equal(a.offers.length, C.offerCount);
  assert.equal(new Set(a.offers.map((o) => o.customer)).size, C.offerCount);
  for (const o of a.offers) {
    assert.ok(o.req.cpu > 0 && o.req.ram > 0 && o.req.storage > 0 && o.req.net > 0);
    assert.ok(o.dailyIncome > 0 && o.durationDays >= 2);
    assert.equal(o.penalty, o.dailyIncome * C.penaltyDays);
    assert.ok([0.95, 0.99, 0.999].includes(o.sla));
    assert.ok(o.expiresDay > 1);
  }
});

test('ilk teklifler başlangıç bütçesiyle karşılanabilecek boyutta; GPU işi listeyi doldurmaz', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const offers = createNewGame(seed).offers;
    const plain = offers.filter((o) => o.req.gpu === 0);
    assert.ok(plain.length >= 3, `tohum ${seed}: GPU'suz tesise en fazla bir GPU işi`);
    assert.ok(Math.min(...plain.map((o) => o.req.cpu)) <= 3 * SPEC.eco.cpu, `tohum ${seed}`);
  }
});

test('iş türleri farklı kaynakları ister', () => {
  const avg = (type: JobType) => {
    const rng = createRng(99);
    const reqs = Array.from({ length: 200 }, (_, i) => fillOffers(rng, [], [], i, ctx(200, 40, 90)).offers).flat().filter((o) => o.profile === type).map((o) => o.req);
    assert.ok(reqs.length > 10, `${type} tekliflerinden yeterince var`);
    const mean = (k: 'cpu' | 'gpu' | 'ram' | 'storage' | 'net') => reqs.reduce((s, r) => s + r[k], 0) / reqs.length;
    return { cpu: mean('cpu'), gpu: mean('gpu'), ram: mean('ram'), storage: mean('storage'), net: mean('net') };
  };
  const web = avg('web');
  const ai = avg('ai');
  const oyun = avg('oyun');
  const video = avg('video');
  const yedek = avg('yedek');
  assert.equal(web.gpu, 0);
  assert.equal(oyun.gpu, 0);
  assert.equal(yedek.gpu, 0);
  assert.ok(ai.gpu > 0 && video.gpu > 0, 'yapay zekâ ve video GPU ister');
  assert.ok(ai.ram / ai.cpu > web.ram / web.cpu * 1.5, 'yapay zekâ çekirdek başına daha çok bellek ister');
  assert.ok(yedek.storage / yedek.cpu > web.storage / web.cpu * 4, 'yedekleme depolama ağırlıklıdır');
  assert.ok(oyun.net / oyun.cpu > web.net / web.cpu * 1.5, 'oyun sunucusu geniş ağ ister');
  assert.ok(video.storage / video.cpu > web.storage / web.cpu * 2, 'video hızlı depolama ister');
  assert.equal(Object.keys(PROFILES).length, 5);
});

test('teklif boyutu tesis kapasitesiyle büyür, düşük itibar büyük müşteriyi engeller', () => {
  const big = fillOffers(createRng(5), [], [], 1, ctx(400, 0, 90)).offers;
  const small = fillOffers(createRng(5), [], [], 1, ctx(0, 0, 90)).offers;
  assert.ok(Math.max(...big.map((o) => o.req.cpu)) > Math.max(...small.map((o) => o.req.cpu)) * 3);
  const lowRep = fillOffers(createRng(5), [], [], 1, ctx(400, 0, 40)).offers;
  assert.ok(lowRep.every((o) => o.req.cpu <= reputationCpuCap(40)));
  assert.ok(reputationCpuCap(90) > reputationCpuCap(40));
});

test('gelir formülü beş kaynağın birim fiyatını kullanır; yüksek süreklilik daha çok öder', () => {
  const income = contractIncome(res({ cpu: 10, gpu: 4, ram: 40, storage: 2, net: 50 }), 1);
  const raw = 10 * C.cpuRate + 4 * C.gpuRate + 40 * C.ramRate + 2 * C.storageRate + 50 * C.netRate;
  assert.ok(Math.abs(income - raw) <= 2.5, 'en yakın 5 liraya yuvarlanır');
  assert.ok(slaInfo(0.999).margin > slaInfo(0.99).margin && slaInfo(0.99).margin > slaInfo(0.95).margin);
  assert.ok(slaInfo(0.999).loss > slaInfo(0.99).loss);
});

test('sözleşme kabulü: teklif listeden çıkar, talep artar; yetersiz kapasite önceden görülebilir', () => {
  let s = facility(1);
  const offer = s.offers.filter((o) => o.req.gpu === 0).sort((a, b) => b.req.cpu - a.req.cpu)[0]!;
  const before = computeSnapshot(s);
  const preview = previewService(before.demand, before.effective, res({ cpu: 200, ram: 10, storage: 1, net: 5 }));
  assert.ok(preview.ratio < 0.2, 'önizleme eksik kapasiteyi gösterir');
  assert.equal(preview.bottleneck, 'cpu');
  const gpuPreview = previewService(before.demand, before.effective, res({ cpu: 4, gpu: 10, ram: 8 }));
  assert.equal(gpuPreview.ratio, 0, 'GPU yokken GPU işi hiç karşılanamaz');
  assert.equal(gpuPreview.bottleneck, 'gpu');

  s = must(acceptOffer(s, offer.id));
  assert.equal(s.offers.length, C.offerCount - 1);
  assert.equal(s.contracts.length, 1);
  assert.equal(s.flags.everAccepted, true);
  assert.equal(computeSnapshot(s).demand.cpu, offer.req.cpu);
  assert.equal(acceptOffer(s, offer.id).ok, false, 'aynı teklif iki kez kabul edilemez');
});

test('GPU eksiği yalnızca GPU isteyen müşteriyi etkiler', () => {
  let s = facility(2, 'gpu');
  s = { ...s, contracts: [
    contract(1, { cpu: 20, ram: 64, storage: 2, net: 40 }, 600),
    contract(2, { cpu: 8, gpu: SPEC.gpu.gpu * 4, ram: 64, storage: 2, net: 20 }, 3000, 30, { profile: 'ai' }),
  ] };
  const snap = computeSnapshot(s);
  assert.equal(snap.contractService[1], 1);
  assert.equal(snap.contractService[2], 0.5);
  assert.equal(snap.bottleneck, 'gpu');
  const day = runTicks(s, TICKS_PER_DAY).state;
  assert.ok(day.contracts.find((c) => c.id === 1)!.satisfaction > C.startSatisfaction, 'web müşterisi memnun');
  assert.ok(day.contracts.find((c) => c.id === 2)!.satisfaction < C.startSatisfaction, 'yapay zekâ müşterisi mutsuz');
  assert.ok(Math.abs(day.history[0]!.income - (600 + 1500)) < 0.5);
});

test('tam hizmette gelir tam ödenir ve memnuniyet artar', () => {
  let s = facility(4);
  const offer = s.offers.filter((o) => o.req.gpu === 0).sort((a, b) => a.req.cpu - b.req.cpu)[0]!;
  s = must(acceptOffer(s, offer.id));
  assert.equal(computeSnapshot(s).service, 1);
  const { state, events } = runTicks(s, TICKS_PER_DAY);
  const report = events.find((e) => e.kind === 'dayEnd');
  if (!report || report.kind !== 'dayEnd') throw new Error('gün sonu yok');
  assert.ok(Math.abs(report.report.income - offer.dailyIncome) < 0.01);
  assert.ok(state.contracts[0]!.satisfaction > C.startSatisfaction);
  assert.ok(Math.abs(state.contracts[0]!.earned - offer.dailyIncome) < 0.01);
});

test('eksik hizmette gelir aynı oranda düşer, memnuniyet azalır, sonunda müşteri cezayla ayrılır', () => {
  let s = facility(1);
  s = { ...s, contracts: [contract(5000, { cpu: SPEC.bal.cpu * 2, ram: 16, storage: 1, net: 10 }, 1000, 30, { customer: 'Sabırsız Müşteri' })] };
  assert.equal(computeSnapshot(s).service, 0.5);
  const few = runTicks(s, 12);
  assert.ok(Math.abs(few.state.ledger.income - 1000 * 0.5 * 12 * TICK_DAYS) < 0.01, 'gelir hizmet oranıyla çarpılır');
  assert.ok(few.state.contracts[0]!.satisfaction < C.startSatisfaction);
  assert.ok(few.events.some((e) => e.kind === 'notice' && /Hizmet %50/.test(e.text)));

  const startRep = s.reputation;
  const later = runTicks(s, TICKS_PER_DAY * 3);
  assert.equal(later.state.contracts.length, 0, 'müşteri ayrıldı');
  assert.ok(later.events.some((e) => e.kind === 'notice' && /feshetti/.test(e.text)));
  const penalties = later.state.history.reduce((sum, r) => sum + r.penalties, 0) + later.state.ledger.penalties;
  // Fesih cezasına ek olarak, müşterinin ayrılmadan önceki günü için SLA cezası da kesilir (yarım hizmet → en yüksek oran).
  assert.equal(penalties, 2000 + 1000 * CUSTOMER_RULES.slaPenaltyMax);
  assert.ok(later.state.reputation < startRep, 'itibar düşer');
  assert.ok(later.state.chronicle.some((e) => e.kind === 'yorum' && /ayrıldı/.test(e.title)), 'şirket geçmişine yazılır');
});

test('yüksek süreklilik bekleyen müşteri aynı aksamada daha hızlı küser', () => {
  assert.ok(nextSatisfaction(60, 0.8, 1, 0.999) < nextSatisfaction(60, 0.8, 1, 0.99));
  assert.ok(nextSatisfaction(60, 0.8, 1, 0.99) < nextSatisfaction(60, 0.8, 1, 0.95));
  assert.equal(nextSatisfaction(60, 1, 1, 0.999), nextSatisfaction(60, 1, 1, 0.95), 'tam hizmette fark yok');
});

test('süresi dolan sözleşme sonuçlarıyla kapanır', () => {
  let s = facility(4);
  s = { ...s, contracts: [contract(5001, { cpu: 24, ram: 32, storage: 1, net: 10 }, 800, 2, { customer: 'Kısa İş', satisfaction: 88 })] };
  const startRep = s.reputation;
  const { state, events } = runTicks(s, TICKS_PER_DAY * 2);
  assert.equal(state.contracts.length, 0);
  const done = events.find((e) => e.kind === 'notice' && /tamamlandı/.test(e.text));
  assert.ok(done && done.kind === 'notice' && /Memnuniyet primi/.test(done.text), 'yüksek memnuniyet prim getirir');
  assert.equal(state.history.reduce((sum, r) => sum + r.bonuses, 0), 400);
  assert.ok(state.reputation > startRep);
});

test('memnuniyet ve itibar kuralları', () => {
  assert.ok(nextSatisfaction(50, 1, 1) > 50);
  assert.ok(nextSatisfaction(50, 0.9, 1) < 50);
  assert.ok(nextSatisfaction(50, 0.5, 1) < nextSatisfaction(50, 0.9, 1), 'eksik büyüdükçe kayıp büyür');
  assert.equal(nextSatisfaction(99, 1, 10), 100);
  assert.equal(nextSatisfaction(5, 0, 10), 0);
  assert.ok(completionReputationDelta(100) > 0);
  assert.ok(completionReputationDelta(20) < 0);
});

test('teklifler kontrollü yenilenir: gün dönümünde süresi dolanlar değişir, elle yenileme günde bir kez ve ücretli', () => {
  let s = facility(2);
  const firstIds = s.offers.map((o) => o.id);
  const after = runTicks(s, TICKS_PER_DAY * 4).state;
  assert.equal(after.offers.length, C.offerCount, 'liste hep dolu kalır');
  assert.ok(after.offers.every((o) => !firstIds.includes(o.id)), '3 günden eski teklif kalmaz');
  assert.ok(after.offers.every((o) => o.expiresDay > 4));

  const money = s.money;
  s = must(refreshOffers(s));
  assert.equal(s.money, money - CONFIG.economy.refreshOffersCost);
  assert.ok(s.offers.every((o) => !firstIds.includes(o.id)));
  assert.match(refreshOffersBlocker(s) ?? '', /bugün zaten yenilendi/);
  assert.equal(refreshOffers(s).ok, false);
  assert.equal(refreshOffersBlocker(runTicks(s, TICKS_PER_DAY).state), null);
});
