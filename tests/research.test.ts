import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, TICKS_PER_DAY } from '../src/sim/config';
import { placeObject, startResearch } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { RESEARCH, RESEARCH_BRANCHES, researchBlocker, researchDef, researchMods, SOLAR_PEAK_KW, sunFactor } from '../src/sim/research';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { add, must, online } from './helpers';

function lab(): { state: GameState; rackId: number } {
  let s: GameState = online({ ...createNewGame(31), money: 200_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'ups', 11, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'perf', 4);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  return { state: { ...s, offers: [], settings: { ...s.settings, disasters: false } }, rackId };
}

const known = (s: GameState, ...ids: string[]): GameState => ({ ...s, research: { done: ids, active: null } });
const at = (s: GameState, hour: number): GameState => ({ ...s, minute: hour * 60 });
const near = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) < eps;

test('araştırma ağacı: üç dalda üçer konu; her konu bir öncekine bağlıdır', () => {
  assert.equal(RESEARCH.length, 9);
  assert.deepEqual(Object.keys(RESEARCH_BRANCHES).sort(), ['donanim', 'enerji', 'sogutma']);
  for (const branch of Object.keys(RESEARCH_BRANCHES)) {
    const nodes = RESEARCH.filter((r) => r.branch === branch).sort((a, b) => a.tier - b.tier);
    assert.deepEqual(nodes.map((n) => n.tier), [1, 2, 3]);
    assert.equal(nodes[0]!.requires, null);
    assert.equal(nodes[1]!.requires, nodes[0]!.id);
    assert.equal(nodes[2]!.requires, nodes[1]!.id);
    assert.ok(nodes[0]!.cost < nodes[1]!.cost && nodes[1]!.cost < nodes[2]!.cost, 'üst kademe daha pahalı');
  }
  for (const id of ['sivi', 'gunes', 'verimli']) assert.ok(researchDef(id), `${id} ağaçta var`);
  assert.equal(new Set(RESEARCH.map((r) => r.id)).size, 9);
});

test('araştırma: bedeli peşin kesilir, süresi dolunca tamamlanır, aynı anda tek konu çalışılır', () => {
  const { state } = lab();
  assert.deepEqual(state.research, { done: [], active: null });
  const def = researchDef('hava')!;
  assert.equal(researchBlocker(state, 'sivi'), `Önce "${def.name}" araştırılmalı.`);
  assert.equal(startResearch(state, 'sivi').ok, false, 'ön koşul sağlanmadan başlamaz');
  assert.equal(startResearch(state, 'uzay').ok, false);
  assert.equal(startResearch({ ...state, money: 100 }, 'hava').ok, false, 'parası yetmezse başlamaz');

  const started = must(startResearch(state, 'hava'));
  assert.equal(state.money - started.money, def.cost);
  assert.equal(started.ledger.purchases - state.ledger.purchases, def.cost);
  assert.deepEqual(started.research.active, { id: 'hava', startMinute: 0, endMinute: def.days * 1440 });
  assert.equal(startResearch(started, 'verimli').ok, false, 'aynı anda ikinci araştırma başlamaz');
  assert.ok(near(computeSnapshot(started).coolingKw, computeSnapshot(state).coolingKw), 'bitmeden etkisi yoktur');

  const almost = runTicks(started, def.days * TICKS_PER_DAY - 1);
  assert.deepEqual(almost.state.research.done, []);
  const finished = runTicks(almost.state, 1);
  assert.deepEqual(finished.state.research, { done: ['hava'], active: null });
  assert.ok(finished.events.some((e) => e.kind === 'notice' && /Araştırma tamamlandı/.test(e.text) && e.text.includes(def.name)));
  assert.ok(finished.state.chronicle.some((c) => c.title.includes(def.name)), 'şirket geçmişine yazılır');
  assert.equal(startResearch(finished.state, 'hava').ok, false, 'tamamlanan konu yeniden araştırılmaz');
  assert.equal(startResearch(finished.state, 'sivi').ok, true, 'ön koşul sağlanınca bir üst konu açılır');
});

test('soğutma dalı: güçlü soğutucular, daha az sunucu ısısı, daha az soğutma elektriği', () => {
  const { state } = lab();
  const base = computeSnapshot(state);
  assert.ok(base.coolingKw > 0 && base.heatKw > 0 && base.power.coolingKw > 0);
  assert.ok(near(computeSnapshot(known(state, 'hava')).coolingKw / base.coolingKw, 1.15));
  assert.ok(near(computeSnapshot(known(state, 'hava', 'sivi')).heatKw / base.heatKw, 0.8));
  assert.ok(near(computeSnapshot(known(state, 'hava', 'sivi', 'serbest')).power.coolingKw / base.power.coolingKw, 0.65));
  assert.ok(near(computeSnapshot(known(state, 'hava')).heatKw, base.heatKw), 'her konu yalnızca kendi etkisini getirir');
});

test('donanım dalı: sunucular az tüketir, parçalar yavaş yıpranır, bakım ucuzlar', () => {
  const { state, rackId } = lab();
  const base = computeSnapshot(state);
  assert.ok(near(computeSnapshot(known(state, 'verimli')).power.serversKw / base.power.serversKw, 0.9));
  assert.ok(near(computeSnapshot(known(state, 'verimli', 'dayanikli', 'otomasyon')).dailyMaintenance / base.dailyMaintenance, 0.8));
  const wear = (s: GameState): number => 100 - runTicks(s, 150).state.objects.find((o) => o.id === rackId)!.servers[0]!.parts.disk;
  const normal = wear(state);
  const tough = wear(known(state, 'verimli', 'dayanikli'));
  // Verimli donanım yükü (dolayısıyla ısıyı) biraz düşürdüğü için oran 0,7'nin hafif altına inebilir.
  assert.ok(normal > 0 && tough / normal > 0.6 && tough / normal < 0.72, `yıpranma %30 yavaşlar (${(tough / normal).toFixed(3)})`);
});

test('enerji dalı: güç dağıtımı güçlenir, altyapı az ısınır, UPS iki kat dayanır', () => {
  const { state } = lab();
  const base = computeSnapshot(state);
  const dist = computeSnapshot(known(state, 'dagitim'));
  assert.ok(near(dist.power.gridCapacityKw, CONFIG.power.baseCapacityKw + 24 * 1.1));
  assert.ok(base.infraHeatKw > 0 && near(dist.infraHeatKw / base.infraHeatKw, 0.5));
  assert.ok(near(computeSnapshot(known(state, 'dagitim', 'gunes', 'batarya')).power.upsEnergyKwh / base.power.upsEnergyKwh, 2));
});

test('güneş panelleri: gündüz şebekeden çekilen güç azalır, gece etkisi yoktur', () => {
  assert.equal(sunFactor(0), 0);
  assert.equal(sunFactor(6 * 60), 0);
  assert.ok(near(sunFactor(12 * 60), 1));
  assert.ok(sunFactor(9 * 60) > 0.6 && sunFactor(9 * 60) < 0.8);
  assert.equal(sunFactor(20 * 60), 0);
  assert.ok(near(sunFactor(1440 + 12 * 60), 1), 'ertesi gün de aynı');

  const { state } = lab();
  const solar = known(state, 'dagitim', 'gunes');
  assert.equal(researchMods(at(solar, 12)).solarKw, SOLAR_PEAK_KW);
  assert.equal(researchMods(at(state, 12)).solarKw, 0, 'araştırılmadan panel yoktur');
  const noon = computeSnapshot(at(solar, 12)).power;
  const noonBase = computeSnapshot(at(state, 12)).power;
  const used = Math.min(SOLAR_PEAK_KW, noonBase.consumedKw);
  assert.ok(used > 1, 'tesis güneşi kullanacak kadar tüketiyor');
  assert.ok(near(noon.solarKw, used));
  assert.ok(near(noon.gridKw, noonBase.gridKw - used), 'şebekeden o kadar az çekilir');
  assert.ok(near(noon.consumedKw, noonBase.consumedKw), 'cihazların tükettiği güç değişmez');
  const night = computeSnapshot(at(solar, 2)).power;
  assert.equal(night.solarKw, 0);
  assert.ok(near(night.gridKw, computeSnapshot(at(state, 2)).power.gridKw));

  // Bir günün faturası düşer; tüketilen enerji aynı kalır.
  const a = runTicks(state, TICKS_PER_DAY).state.history.at(-1)!;
  const b = runTicks(solar, TICKS_PER_DAY).state.history.at(-1)!;
  const billA = a.electricityServers + a.electricityCooling;
  const billB = b.electricityServers + b.electricityCooling;
  assert.ok(billB < billA * 0.9, `fatura düşer (${billA.toFixed(0)} → ${billB.toFixed(0)})`);
  assert.ok(computeSnapshot(solar).dailyElectricity < computeSnapshot(state).dailyElectricity, 'günlük tahmin de güneşi hesaba katar');
});

test('güneş panelleri şebeke kesintisinde gündüz yedek güç olur', () => {
  const { state } = lab();
  const noUps: GameState = { ...state, objects: state.objects.filter((o) => o.type !== 'ups') };
  const outage = (s: GameState, hour: number): GameState => ({ ...at(s, hour), power: { ...s.power, outageStart: hour * 60 - 30, outageEnd: hour * 60 + 120 } });
  const dark = computeSnapshot(outage(noUps, 12)).power;
  assert.equal(dark.outage, true);
  assert.equal(dark.factor, 0, 'yedeksiz tesis kesintide durur');
  const sunny = computeSnapshot(outage(known(noUps, 'dagitim', 'gunes'), 12)).power;
  assert.ok(sunny.factor > 0.3 && sunny.solarKw > 0, `güneş kesintide yükün bir kısmını taşır (${sunny.factor.toFixed(2)})`);
  assert.equal(sunny.gridKw, 0);
  assert.equal(computeSnapshot(outage(known(noUps, 'dagitim', 'gunes'), 2)).power.factor, 0, 'gece kesintisinde güneş yoktur');
});

test('araştırmalar kayıtta korunur; araştırma bilgisi olmayan eski kayıt boş ağaçla açılır', () => {
  const { state } = lab();
  const s = must(startResearch(known(state, 'hava'), 'sivi'));
  const loaded = parseSave(serializeSave(s, 1));
  assert.ok(loaded.ok);
  if (!loaded.ok) return;
  assert.deepEqual(loaded.state.research, s.research);

  const old = JSON.parse(serializeSave(s, 1)) as { version: number; state: Record<string, unknown> };
  delete old.state.research;
  old.version = 2;
  const migrated = parseSave(JSON.stringify(old));
  assert.ok(migrated.ok && migrated.migratedFrom === 2);
  if (migrated.ok) assert.deepEqual(migrated.state.research, { done: [], active: null });

  const broken = JSON.parse(serializeSave(s, 1)) as { state: { research: unknown } };
  broken.state.research = { done: ['hava', 'hava', 'uydurma', 'serbest'], active: { id: 'yok', startMinute: 0, endMinute: 10 } };
  const fixed = parseSave(JSON.stringify(broken));
  assert.ok(fixed.ok);
  if (fixed.ok) assert.deepEqual(fixed.state.research, { done: ['hava'], active: null }, 'tanınmayan, yinelenen ve ön koşulu eksik konular atılır');
});
