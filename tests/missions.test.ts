import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, TICKS_PER_DAY } from '../src/sim/config';
import { acceptMission, declineMission, placeObject } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { generateMission, MISSION_DEFS, missionOutcome, startMission } from '../src/sim/missions';
import { createRng } from '../src/sim/rng';
import type { ActiveMission, GameState } from '../src/sim/types';
import { add, must, online, res } from './helpers';

function facility(servers = 6): GameState {
  let s: GameState = online({ ...createNewGame(21), money: 600_000 }, 'isp_l');
  s.objects = s.objects.map((o) => (o.type === 'sw_s' ? { ...o, type: 'sw_l' as const } : o));
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal', servers);
  return must(placeObject(s, 'cool_l', 5, 4, 0));
}

function mission(partial: Partial<ActiveMission>): ActiveMission {
  return {
    id: 1, defId: 'acilis', title: 'Açılış gecesi', customer: 'Kırlangıç Oyun Atölyesi', story: '', profile: 'oyun',
    req: res({ cpu: 100, ram: 200, storage: 4, net: 300 }), reward: 10000, prepDays: 3, eventDays: 1,
    startMinute: 1440, endMinute: 2880, serviceAcc: 0, ticks: 0, downTicks: 0, ...partial,
  };
}

test('görev teklifi belirlenen günde gelir; gereksinimleri ve hazırlık süresini içerir', () => {
  const s = facility();
  const days = runTicks(s, TICKS_PER_DAY * (CONFIG.missions.firstDay - 1));
  assert.ok(days.state.missionOffer, `gün ${CONFIG.missions.firstDay} başında teklif gelir`);
  const offer = days.state.missionOffer!;
  assert.ok(days.events.some((e) => e.kind === 'notice' && /Özel görev teklifi/.test(e.text)));
  assert.ok(MISSION_DEFS.some((d) => d.id === offer.defId));
  assert.ok(offer.story.length > 40 && offer.prepDays >= 3 && offer.eventDays >= 1 && offer.reward > 0);
  assert.ok(offer.req.cpu > 0 && offer.req.net > 0);
  const gone = runTicks(days.state, TICKS_PER_DAY * CONFIG.missions.offerDays).state;
  assert.equal(gone.missionOffer, null, 'süresi dolan teklif kalkar');
});

test('görev boyutu tesisin kapasitesine göre ölçeklenir; aynı görev art arda gelmez', () => {
  const small = generateMission(createRng(3), { id: 1, day: 3, nominalCpu: 48, nominalGpu: 0, reputation: 70, lastDefId: null });
  const big = generateMission(createRng(3), { id: 1, day: 3, nominalCpu: 480, nominalGpu: 0, reputation: 70, lastDefId: null });
  assert.equal(small.defId, big.defId);
  assert.ok(big.req.cpu > small.req.cpu * 4 && big.reward > small.reward * 3);
  for (let seed = 1; seed < 30; seed++) {
    const m = generateMission(createRng(seed), { id: 1, day: 3, nominalCpu: 100, nominalGpu: 20, reputation: 70, lastDefId: 'acilis' });
    assert.notEqual(m.defId, 'acilis');
  }
});

test('kabul edilen görev hazırlık süresi sonunda talebi artırır; reddedilen görev kalkar', () => {
  let s = facility();
  s = runTicks(s, TICKS_PER_DAY * (CONFIG.missions.firstDay - 1)).state;
  const offer = s.missionOffer!;
  const declined = must(declineMission(s));
  assert.equal(declined.missionOffer, null);
  assert.ok(declined.nextMissionDay > CONFIG.missions.firstDay);

  s = must(acceptMission(s));
  assert.equal(s.missionOffer, null);
  assert.equal(s.mission!.startMinute, s.minute + offer.prepDays * 1440);
  assert.equal(acceptMission(s).ok, false);
  assert.equal(computeSnapshot(s).missionActive, false, 'hazırlık sürerken talep eklenmez');
  const before = computeSnapshot(s).demand.cpu;
  const started = runTicks(s, TICKS_PER_DAY * offer.prepDays + 1);
  const snap = computeSnapshot(started.state);
  assert.equal(snap.missionActive, true);
  assert.ok(snap.demand.cpu >= before + offer.req.cpu - 1e-9, 'etkinlik talebi toplam talebe eklenir');
  assert.ok(started.events.some((e) => e.kind === 'notice' && new RegExp(`"${offer.title}" başladı`).test(e.text)));
});

test('sonuç kapasiteye ve güvenilirliğe bağlıdır', () => {
  const perfect = missionOutcome(mission({ serviceAcc: 144, ticks: 144 }));
  assert.equal(perfect.grade, 'kusursuz');
  assert.equal(perfect.payout, 10000);
  assert.ok(perfect.reputation > 0);
  const fair = missionOutcome(mission({ serviceAcc: 144 * 0.9, ticks: 144 }));
  assert.equal(fair.grade, 'kabul');
  assert.equal(fair.payout, 6000);
  const weak = missionOutcome(mission({ serviceAcc: 144 * 0.6, ticks: 144 }));
  assert.equal(weak.grade, 'basarisiz');
  assert.equal(weak.payout, 0);
  assert.ok(weak.reputation < 0);
  // Aynı ortalama hizmet, kesintiyle daha kötü sonuç verir.
  const steady = missionOutcome(mission({ serviceAcc: 144 * 0.98, ticks: 144, downTicks: 0 }));
  const outage = missionOutcome(mission({ serviceAcc: 144 * 0.98, ticks: 144, downTicks: 20 }));
  assert.equal(steady.grade, 'kusursuz');
  assert.notEqual(outage.grade, 'kusursuz');
  assert.ok(outage.score < steady.score);
  assert.equal(missionOutcome(mission({})).grade, 'basarisiz', 'hiç ölçüm yoksa sıfır sayılır, NaN olmaz');
});

test('yeterli altyapıyla görev kusursuz tamamlanır: ödül, itibar ve şirket geçmişi', () => {
  let s = facility(12);
  const m = startMission({ ...generateMission(createRng(5), { id: 900, day: 1, nominalCpu: 60, nominalGpu: 0, reputation: 70, lastDefId: 'yz' }), defId: 'acilis', title: 'Açılış gecesi', profile: 'oyun', req: res({ cpu: 120, ram: 400, storage: 10, net: 800 }), reward: 9000, prepDays: 1, eventDays: 1 }, 0);
  s = { ...s, mission: m };
  const rep = s.reputation;
  const end = runTicks(s, TICKS_PER_DAY * 2);
  assert.equal(end.state.mission, null);
  const text = end.events.filter((e) => e.kind === 'notice').map((e) => (e.kind === 'notice' ? e.text : '')).find((t) => /"Açılış gecesi" bitti/.test(t)) ?? '';
  assert.match(text, /Kusursuz.*Ödül ₺9\.000/);
  assert.equal(end.state.history.reduce((sum, r) => sum + r.bonuses, 0), 9000);
  assert.ok(end.state.reputation > rep);
  const entry = end.state.chronicle.find((e) => e.kind === 'gorev')!;
  assert.match(entry.title, /Açılış gecesi — Kusursuz/);
  assert.match(entry.text, /sorunsuz geçti/);
});

test('yetersiz altyapıyla görev başarısız olur: ödül yok, itibar düşer, neden yazılır', () => {
  let s = facility(2);
  const m = startMission({ ...generateMission(createRng(5), { id: 901, day: 1, nominalCpu: 60, nominalGpu: 0, reputation: 70, lastDefId: 'yz' }), defId: 'acilis', title: 'Açılış gecesi', profile: 'oyun', req: res({ cpu: 200, ram: 400, storage: 10, net: 800 }), reward: 9000, prepDays: 1, eventDays: 1 }, 0);
  s = { ...s, mission: m };
  const rep = s.reputation;
  const end = runTicks(s, TICKS_PER_DAY * 2);
  const text = end.events.filter((e) => e.kind === 'notice').map((e) => (e.kind === 'notice' ? e.text : '')).find((t) => /bitti/.test(t)) ?? '';
  assert.match(text, /Başarısız.*Ortalama hizmet %24.*Ödül yok/);
  assert.ok(end.state.reputation < rep);
  assert.match(end.state.chronicle.find((e) => e.kind === 'gorev')!.text, /sunucular yetmedi/);
  assert.ok(end.state.nextMissionDay >= 3 + CONFIG.missions.gapDays - 1, 'bir sonraki görev birkaç gün sonra gelir');
});
