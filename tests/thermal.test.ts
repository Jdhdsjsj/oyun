import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG } from '../src/sim/config';
import {
  footprintTemperature, healthLossPerHour, heatColor, relaxTemperatures, roomTemperature, targetTemperatures,
  tempBand, tempPerformance,
} from '../src/sim/thermal';

const T = CONFIG.thermal;
const W = CONFIG.grid.w;
const rackAt = (x: number, z: number) => ({ x, z, w: 1, d: 1 });
const at = (temps: number[], x: number, z: number): number => temps[z * W + x] ?? NaN;

test('ısı yokken her kare ortam sıcaklığında', () => {
  const temps = targetTemperatures([], []);
  assert.equal(temps.length, CONFIG.grid.w * CONFIG.grid.d);
  assert.ok(temps.every((t) => t === T.ambient));
});

test('raf kendi karesini en çok ısıtır, uzaklaştıkça etki azalır', () => {
  const temps = targetTemperatures([{ fp: rackAt(6, 5), kw: 4 }], []);
  assert.ok(at(temps, 6, 5) > at(temps, 7, 5));
  assert.ok(at(temps, 7, 5) > at(temps, 8, 5));
  assert.ok(at(temps, 8, 5) > at(temps, 12, 5));
});

test('yakındaki soğutucu, uzaktaki aynı soğutucudan daha çok serinletir', () => {
  const heat = [{ fp: rackAt(6, 5), kw: 4 }];
  const near = targetTemperatures(heat, [{ fp: rackAt(7, 5), kw: 5, radius: 3 }]);
  const far = targetTemperatures(heat, [{ fp: rackAt(13, 0), kw: 5, radius: 3 }]);
  const none = targetTemperatures(heat, []);
  assert.ok(at(near, 6, 5) < at(far, 6, 5) - 3, 'konum fark yaratmalı');
  assert.ok(at(far, 6, 5) < at(none, 6, 5), 'uzaktaki soğutucu yine de odayı serinletir');
});

test('toplam soğutma yetmezse tüm oda ısınır', () => {
  assert.equal(roomTemperature(1, 0), T.ambient, 'oda kendi kaybıyla küçük yükü kaldırır');
  assert.ok(roomTemperature(10, 0) > roomTemperature(10, 5));
  assert.equal(roomTemperature(10, 20), T.ambient);
  const temps = targetTemperatures([{ fp: rackAt(2, 2), kw: 12 }], []);
  assert.ok(at(temps, 13, 9) > T.ambient + 5, 'uzak köşe bile ısınır');
});

test('sıcaklık hedefe yumuşak yaklaşır ve adım boyundan bağımsızdır', () => {
  const current = new Array<number>(4).fill(20);
  const target = new Array<number>(4).fill(40);
  const one = relaxTemperatures(current, target, 60);
  const two = relaxTemperatures(relaxTemperatures(current, target, 30), target, 30);
  assert.ok(Math.abs((one[0] ?? 0) - (two[0] ?? 0)) < 1e-9);
  assert.ok((one[0] ?? 0) > 20 && (one[0] ?? 0) < 40);
  const long = relaxTemperatures(current, target, 6000);
  assert.ok(Math.abs((long[0] ?? 0) - 40) < 0.01);
});

test('performans ve sağlık eşikleri', () => {
  assert.equal(tempPerformance(T.throttleStart), 1);
  assert.ok(tempPerformance(35) < 1 && tempPerformance(35) > T.throttleMin);
  assert.equal(tempPerformance(T.throttleEnd), T.criticalPerf);
  assert.equal(healthLossPerHour(T.damageStart), 0);
  assert.ok(healthLossPerHour(T.damageStart + 4) > 0);
  assert.equal(tempBand(22), 'ideal');
  assert.equal(tempBand(34), 'hot');
  assert.equal(tempBand(45), 'critical');
});

test('geçersiz girdiler NaN üretmez', () => {
  const temps = targetTemperatures(
    [{ fp: rackAt(3, 3), kw: Number.NaN }, { fp: rackAt(4, 4), kw: Number.POSITIVE_INFINITY }],
    [{ fp: rackAt(5, 5), kw: Number.NaN, radius: 3 }],
  );
  assert.ok(temps.every((t) => Number.isFinite(t) && t >= T.minTemp && t <= T.maxTemp));
  const relaxed = relaxTemperatures([Number.NaN, 20], [30, Number.NaN], Number.NaN);
  assert.ok(relaxed.every(Number.isFinite));
  assert.equal(tempPerformance(Number.NaN), 1);
  assert.ok(Number.isFinite(footprintTemperature([Number.NaN], { x: 0, z: 0, w: 1, d: 1 })));
  assert.ok(heatColor(Number.NaN).every(Number.isFinite));
});
