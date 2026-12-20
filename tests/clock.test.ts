import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, TICKS_PER_DAY } from '../src/sim/config';
import { acceptOffer, installTemplate, placeObject } from '../src/sim/actions';
import { advanceClock, gameMinutesPerSecond } from '../src/sim/clock';
import { createNewGame, stepTick } from '../src/sim/engine';
import type { GameState } from '../src/sim/types';

/** `seconds` gerçek saniyeyi verilen kare hızında oynatır; atılan adım sayısını döner. */
function play(fps: number, seconds: number, speed: number): number {
  let carry = 0;
  let ticks = 0;
  const frames = Math.round(fps * seconds);
  for (let i = 0; i < frames; i++) {
    const step = advanceClock(carry, 1 / fps, speed);
    carry = step.carryMinutes;
    ticks += step.ticks;
  }
  return ticks;
}

test('duraklatıldığında saat ilerlemez', () => {
  assert.equal(play(60, 30, 0), 0);
  assert.deepEqual(advanceClock(7, 1, 0), { ticks: 0, carryMinutes: 7 });
});

test('1× hızda bir oyun günü yapılandırılan gerçek süre kadar sürer', () => {
  assert.equal(gameMinutesPerSecond(1), 1440 / CONFIG.time.realSecondsPerDay);
  const ticks = play(60, CONFIG.time.realSecondsPerDay, 1);
  assert.ok(Math.abs(ticks - TICKS_PER_DAY) <= 1, `${ticks} adım`);
});

test('kare hızı simülasyon hızını değiştirmez', () => {
  const counts = [20, 30, 60, 75, 144, 240].map((fps) => play(fps, 30, 1));
  const min = Math.min(...counts);
  const max = Math.max(...counts);
  assert.ok(max - min <= 1, `adım sayıları: ${counts.join(', ')}`);
});

test('hızlandırma orantılıdır: 2× iki kat, 4× dört kat adım atar', () => {
  const x1 = play(60, 36, 1);
  const x2 = play(60, 36, 2);
  const x4 = play(60, 36, 4);
  assert.ok(Math.abs(x2 - 2 * x1) <= 1);
  assert.ok(Math.abs(x4 - 4 * x1) <= 1);
});

test('uzun duraksama (arka plandaki sekme) oyunu ileri sarmaz', () => {
  const step = advanceClock(0, 600, 4);
  assert.ok(step.ticks <= CONFIG.time.maxTicksPerFrame);
  const capped = advanceClock(0, CONFIG.time.maxFrameSeconds, 4);
  assert.deepEqual(step, capped);
  assert.deepEqual(advanceClock(Number.NaN, Number.NaN, 1), { ticks: 0, carryMinutes: 0 });
});

test('aynı adım sayısı her zaman aynı duruma götürür (30 ve 144 karede aynı sonuç)', () => {
  let base: GameState = createNewGame(21);
  const place = placeObject(base, 'rack_s', 3, 3, 0);
  if (!place.ok) throw new Error(place.reason);
  base = place.state;
  const add = installTemplate(base, base.objects[0]!.id, 'eco');
  if (!add.ok) throw new Error(add.reason);
  base = add.state;
  const accept = acceptOffer(base, base.offers[0]!.id);
  if (!accept.ok) throw new Error(accept.reason);
  base = accept.state;

  const run = (fps: number): GameState => {
    let state = base;
    let carry = 0;
    let done = 0;
    const want = 300;
    while (done < want) {
      const step = advanceClock(carry, 1 / fps, 2);
      carry = step.carryMinutes;
      for (let i = 0; i < step.ticks && done < want; i++) {
        state = stepTick(state).state;
        done++;
      }
    }
    return state;
  };
  assert.deepEqual(run(30), run(144));
});
