import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, OBJECTS, TICKS_PER_DAY } from '../src/sim/config';
import { placeObject } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks, stepTick } from '../src/sim/engine';
import { isOutage } from '../src/sim/power';
import type { GameEvent, GameState } from '../src/sim/types';
import { add, contract, must, online, SPEC } from './helpers';

const TICK = CONFIG.time.tickMinutes;

/** 2 sunuculu, sözleşmeli küçük tesis; kesinti `at` dakikasında başlar ve `minutes` sürer. */
function facility(at = 60, minutes = 180): GameState {
  let s: GameState = online({ ...createNewGame(41), money: 300_000 });
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal', 2);
  s = must(placeObject(s, 'cool_s', 5, 4, 0));
  s = { ...s, contracts: [contract(1, { cpu: 40, ram: 64, storage: 4, net: 50 }, 2000, 60)] };
  return { ...s, power: { ...s.power, nextOutage: at, nextOutageMinutes: minutes } };
}

function notices(events: GameEvent[]): string[] {
  return events.flatMap((e) => (e.kind === 'notice' ? [e.text] : []));
}

test('kesinti önceden duyurulur', () => {
  const s = facility(CONFIG.outage.warningMinutes + 30);
  const r = runTicks(s, 4);
  assert.ok(notices(r.events).some((t) => /Elektrik idaresi duyurdu.*şebeke kesintisi/.test(t)));
  assert.equal(isOutage(r.state.power, r.state.minute), false);
});

test('yedek güç yoksa kesintide tesis durur: hizmet ve gelir sıfırlanır, şebeke faturası işlemez', () => {
  const s = facility();
  const before = runTicks(s, 6);
  assert.equal(computeSnapshot(before.state).service, 1);
  const incomeBefore = before.state.ledger.income;
  const during = runTicks(before.state, 6);
  const snap = computeSnapshot(during.state);
  assert.equal(snap.power.outage, true);
  assert.equal(snap.power.factor, 0);
  assert.equal(snap.service, 0);
  assert.equal(snap.power.gridKw, 0);
  assert.ok(notices(during.events).some((t) => /Şebeke elektriği kesildi/.test(t)));
  assert.ok(during.events.some((e) => e.kind === 'outage' && e.phase === 'start'));
  assert.ok(during.state.ledger.income - incomeBefore < (2000 / TICKS_PER_DAY) * 1.01, 'kesinti boyunca gelir akmaz');
  const energy = during.state.ledger.energyKwh;
  assert.equal(runTicks(during.state, 3).state.ledger.energyKwh, energy, 'şebekeden enerji çekilmez');
  assert.ok(during.state.contracts[0]!.satisfaction < before.state.contracts[0]!.satisfaction);

  const after = runTicks(during.state, 180 / TICK);
  assert.equal(computeSnapshot(after.state).power.outage, false);
  assert.equal(computeSnapshot(after.state).service, 1);
  assert.ok(notices(after.events).some((t) => /Şebeke elektriği geri geldi/.test(t)));
  const crisis = after.state.chronicle.find((e) => e.kind === 'kriz')!;
  assert.match(crisis.title, /Kesintide tesis durdu/);
  assert.match(crisis.text, /Yedek güç.*yetersiz kaldı/);
  assert.ok(after.state.power.nextOutage > after.state.minute + CONFIG.outage.minGapDays * 1440 - TICK, 'sonraki kesinti günler sonra');
});

test('UPS yükü şarjı bitene kadar taşır, sonra tesis düşer', () => {
  let s = facility(60, 180);
  s = must(placeObject(s, 'ups', 12, 4, 0));
  s = runTicks(s, 7).state;
  let snap = computeSnapshot(s);
  assert.equal(snap.power.outage, true);
  assert.equal(snap.power.factor, 1, 'UPS devrede');
  assert.equal(snap.service, 1);
  assert.ok(snap.power.upsKw > 0 && snap.power.generatorKw === 0);
  const chargeEarly = s.power.upsCharge;
  s = runTicks(s, 6).state;
  assert.ok(s.power.upsCharge < chargeEarly, 'şarj azalır');
  // 9 kWh'lik UPS ~1,6 kW yükü saatlerce taşır; büyük yükte çabuk biter.
  const heavy = structuredClone(s);
  heavy.power.upsCharge = 0.0001;
  const dead = runTicks(heavy, 2).state;
  assert.equal(dead.power.upsCharge, 0);
  assert.equal(computeSnapshot(dead).power.factor, 0, 'şarj bitince güç kesilir');
  snap = computeSnapshot(runTicks(s, 180 / TICK).state);
  assert.equal(snap.power.outage, false);
});

test('UPS şebeke gelince yeniden dolar', () => {
  let s = facility(60, 60);
  s = must(placeObject(s, 'ups', 12, 4, 0));
  s = { ...s, power: { ...s.power, upsCharge: 0.3, nextOutage: 9_000_000 } };
  const later = runTicks(s, 6 * 6).state;
  assert.equal(later.power.upsCharge, 1, 'altı saatte tam şarj');
});

test('jeneratör gecikmeyle devreye girer; UPS aradaki boşluğu kapatır ve hizmet hiç kesilmez', () => {
  let s = facility(60, 180);
  s = must(placeObject(s, 'ups', 12, 4, 0));
  s = must(placeObject(s, 'gen', 10, 4, 0));
  let minService = 1;
  let sawUps = false;
  let sawGen = false;
  const events: GameEvent[] = [];
  let fuelBefore = 0;
  for (let i = 0; i < (60 + 180 + 30) / TICK; i++) {
    const snap = computeSnapshot(s);
    if (snap.power.outage) {
      minService = Math.min(minService, snap.service);
      if (snap.power.upsKw > 0 && !snap.power.generatorRunning) sawUps = true;
      if (snap.power.generatorRunning) {
        sawGen = true;
        assert.equal(snap.power.upsKw, 0, 'jeneratör çalışırken UPS boşalmaz');
      }
    } else if (!sawGen) fuelBefore = s.ledger.fuel;
    const r = stepTick(s);
    s = r.state;
    events.push(...r.events);
  }
  assert.equal(minService, 1, 'kesinti boyunca hizmet tam');
  assert.ok(sawUps && sawGen);
  assert.ok(events.some((e) => e.kind === 'outage' && e.phase === 'generator'));
  assert.ok(notices(events).some((t) => /Jeneratör devreye girdi/.test(t)));
  const hours = (180 - OBJECTS.gen.startDelayMinutes) / 60;
  assert.ok(Math.abs(s.ledger.fuel - fuelBefore - hours * OBJECTS.gen.fuelPerHour) < OBJECTS.gen.fuelPerHour * 0.2, `yakıt gideri ${s.ledger.fuel}`);
  assert.match(s.chronicle.find((e) => e.kind === 'kriz')!.title, /Kesinti sorunsuz atlatıldı/);
  assert.match(s.chronicle.find((e) => e.kind === 'kriz')!.text, /Yedek güç yatırımı karşılığını verdi/);
});

test('yalnız jeneratör: devreye girene kadar hizmet durur, sonra döner', () => {
  let s = facility(60, 180);
  s = must(placeObject(s, 'gen', 10, 4, 0));
  s = runTicks(s, 7).state;
  assert.equal(computeSnapshot(s).power.factor, 0, 'jeneratör henüz çalışmıyor');
  s = runTicks(s, OBJECTS.gen.startDelayMinutes / TICK).state;
  const snap = computeSnapshot(s);
  assert.equal(snap.power.generatorRunning, true);
  assert.equal(snap.service, 1);
});

test('yedek güç dağıtım kapasitesini aşamaz ve yetmezse kısmi güç verir', () => {
  let s = facility(60, 180);
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'rack_l', 8, 3, 0));
  s = add(s, s.objects.at(-1)!.id, 'perf', 6);
  s = must(placeObject(s, 'ups', 12, 4, 0));
  s = { ...s, contracts: [contract(1, { cpu: 400, ram: 64, storage: 4, net: 50 }, 9000, 60)] };
  s = runTicks(s, 7).state;
  const snap = computeSnapshot(s);
  assert.equal(snap.power.outage, true);
  assert.ok(snap.power.demandKw > OBJECTS.ups.backupKw * 0.5);
  assert.ok(snap.power.capacityKw <= OBJECTS.ups.backupKw + 1e-9);
  assert.ok(snap.power.factor > 0 && snap.power.factor <= 1);
  assert.ok(SPEC.perf.powerKw > 0);
});
