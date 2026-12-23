import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, OBJECTS, ROOMS, roomAt } from '../src/sim/config';
import { placeObject } from '../src/sim/actions';
import { createNewGame } from '../src/sim/engine';
import {
  canPlace, cellsOf, distanceToFootprint, footprintOf, inBounds, objectAt, overlaps, describePlacementFailure } from '../src/sim/grid';
import type { PlacedObject } from '../src/sim/types';

const W = CONFIG.grid.w;
const D = CONFIG.grid.d;

function obj(id: number, type: PlacedObject['type'], x: number, z: number, rot: PlacedObject['rot'] = 0): PlacedObject {
  return { id, type, x, z, rot, enabled: true, servers: [] };
}

test('ayak izi: döndürünce genişlik ve derinlik yer değiştirir', () => {
  assert.deepEqual(footprintOf('rack_l', 2, 3, 0), { x: 2, z: 3, w: 1, d: 2 });
  assert.deepEqual(footprintOf('rack_l', 2, 3, 1), { x: 2, z: 3, w: 2, d: 1 });
  assert.deepEqual(footprintOf('rack_l', 2, 3, 2), { x: 2, z: 3, w: 1, d: 2 });
  assert.deepEqual(footprintOf('cool_l', 0, 0, 3), { x: 0, z: 0, w: 1, d: 2 });
  assert.equal(footprintOf('yok', 0, 0, 0), null);
  assert.equal(cellsOf({ x: 1, z: 1, w: 2, d: 2 }).length, 4);
});

test('sınır: oda dışına taşan ayak izi geçersiz', () => {
  assert.equal(inBounds({ x: 0, z: 0, w: 1, d: 1 }), true);
  assert.equal(inBounds({ x: W - 1, z: D - 1, w: 1, d: 1 }), true);
  assert.equal(inBounds({ x: W, z: 0, w: 1, d: 1 }), false);
  assert.equal(inBounds({ x: -1, z: 0, w: 1, d: 1 }), false);
  assert.equal(inBounds({ x: 0, z: D - 1, w: 1, d: 2 }), false);
  assert.equal(inBounds({ x: 0.5, z: 0, w: 1, d: 1 }), false);
});

test('çakışma: ortak karesi olan ayak izleri çakışır, komşular çakışmaz', () => {
  assert.equal(overlaps({ x: 2, z: 2, w: 1, d: 2 }, { x: 2, z: 3, w: 1, d: 1 }), true);
  assert.equal(overlaps({ x: 2, z: 2, w: 1, d: 2 }, { x: 3, z: 2, w: 1, d: 2 }), false);
  assert.equal(overlaps({ x: 2, z: 2, w: 2, d: 1 }, { x: 3, z: 1, w: 1, d: 3 }), true);
});

test('canPlace: boş alan kabul, dolu alan ve oda dışı ret', () => {
  const objects = [obj(1, 'rack_l', 4, 4)];
  assert.equal(canPlace(objects, 'cool_s', 3, 4, 0).ok, true);
  const over = canPlace(objects, 'cool_s', 4, 5, 0);
  assert.deepEqual(over, { ok: false, reason: 'overlap', blockerId: 1 });
    assert.deepEqual(canPlace(objects, 'cool_l', W - 1, 0, 0), { ok: false, reason: 'bounds' });
  assert.equal(canPlace(objects, 'cool_l', W - 1, 0, 1).ok, true, 'döndürünce sığar');
  assert.deepEqual(canPlace(objects, 'hayalet', 0, 0, 0), { ok: false, reason: 'unknown' });
  assert.equal(objectAt(objects, 4, 5)?.id, 1);
  assert.equal(objectAt(objects, 5, 5), undefined);
});

test('yerleştirme eylemi: çakışan ya da oda dışı yerleştirme para düşmez, durumu değiştirmez', () => {
  let state = createNewGame(1);
  const first = placeObject(state, 'rack_s', 3, 3, 0);
  assert.ok(first.ok);
  if (!first.ok) return;
  state = first.state;
  assert.equal(state.money, CONFIG.economy.startMoney - OBJECTS.rack_s.price);

  const overlap = placeObject(state, 'cool_s', 3, 3, 0);
  assert.equal(overlap.ok, false);
  if (!overlap.ok) assert.match(overlap.reason, /çakışıyor/);

  const outside = placeObject(state, 'rack_l', 0, D - 1, 0);
  assert.equal(outside.ok, false);
  if (!outside.ok) assert.match(outside.reason, /sınır/);

  const negative = placeObject(state, 'rack_s', -1, 0, 0);
  assert.equal(negative.ok, false);
  assert.equal(state.objects.length, 1);
  assert.equal(state.money, CONFIG.economy.startMoney - OBJECTS.rack_s.price);
});

test('yerleştirme eylemi: para yetmezse reddedilir ve neden söylenir', () => {
  const state = { ...createNewGame(1), money: 100 };
  const result = placeObject(state, 'rack_s', 0, 0, 0);
  assert.equal(result.ok, false);
  if (!result.ok) assert.match(result.reason, /Yeterli paran yok/);
});

test('uzaklık: ayak izinin içindeki kare 0, dışındaki kare en yakın kareye göre ölçülür', () => {
  const fp = { x: 4, z: 4, w: 1, d: 2 };
  assert.equal(distanceToFootprint(4, 5, fp), 0);
  assert.equal(distanceToFootprint(6, 4, fp), 2);
  assert.equal(distanceToFootprint(4, 8, fp), 3);
  assert.ok(Math.abs(distanceToFootprint(5, 6, fp) - Math.SQRT2) < 1e-9);
});

test('odalar: her nesne türü yalnızca kendi odasına konur, duvarın üstüne taşamaz', () => {
  assert.equal(roomAt(0, 0)?.id, 'sunucu');
  assert.equal(roomAt(9, 9)?.id, 'sunucu');
  assert.equal(roomAt(10, 0)?.id, 'enerji');
  assert.equal(roomAt(13, 5)?.id, 'enerji');
  assert.equal(roomAt(10, 6)?.id, 'operasyon');
  assert.equal(roomAt(13, 9)?.id, 'operasyon');
  assert.equal(roomAt(18, 0)?.id, 'sunucu2');
  assert.equal(roomAt(27, 13)?.id, 'sunucu2');
  assert.equal(roomAt(CONFIG.grid.w, 0), null);
  // Her kare tam olarak bir odaya aittir.
  for (let z = 0; z < D; z++) for (let x = 0; x < W; x++) assert.equal(ROOMS.filter((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1).length, 1, `${x},${z}`);
  for (const type of ['rack_s', 'rack_l', 'sw_s', 'sw_l'] as const) {
    assert.equal(canPlace([], type, 3, 3, 0).ok, true, `${type} sunucu odasına konur`);
    const wrong = canPlace([], type, 11, 3, 0);
    assert.deepEqual(wrong, { ok: false, reason: 'room', allowed: 'Sunucu odası, İkinci sunucu salonu, 1. kat A salonu ya da 1. kat B salonu' }, `${type} enerji odasına konamaz`);
    assert.equal(canPlace([], type, 20, 3, 0).ok, true, `${type} ikinci salona konur`);
  }
  for (const type of ['pdu_s', 'pdu_l', 'ups', 'gen'] as const) {
    assert.equal(canPlace([], type, 11, 3, 0).ok, true, `${type} enerji odasına konur`);
    assert.deepEqual(canPlace([], type, 3, 3, 0), { ok: false, reason: 'room', allowed: 'Enerji odası ya da 1. kat enerji odası' });
  }
  assert.equal(canPlace([], 'desk', 11, 7, 0).ok, true, 'masa operasyon odasına konur');
  assert.deepEqual(canPlace([], 'desk', 3, 3, 0), { ok: false, reason: 'room', allowed: 'Operasyon odası ya da 1. kat ofis' });
  assert.deepEqual(canPlace([], 'desk', 11, 3, 0), { ok: false, reason: 'room', allowed: 'Operasyon odası ya da 1. kat ofis' });
  assert.deepEqual(canPlace([], 'ups', 11, 7, 0), { ok: false, reason: 'room', allowed: 'Enerji odası ya da 1. kat enerji odası' });
  // Jeneratör (2×1) döndürülünce enerji ile operasyon odası arasındaki duvara taşamaz.
  assert.deepEqual(canPlace([], 'gen', 11, 5, 1), { ok: false, reason: 'wall' });
  // Soğutucu her odaya konabilir: enerji ve operasyon odası da ısınır.
  for (const [x, z] of [[3, 3], [11, 3], [11, 7], [20, 3]] as const) assert.equal(canPlace([], 'cool_s', x, z, 0).ok, true, `soğutucu (${x},${z})`);
  // Kilitli oda: satın alınmadan hiçbir şey konamaz.
  const lockedCheck = canPlace([], 'rack_s', 20, 3, 0, CONFIG.grid, null, ['sunucu2']);
  assert.deepEqual(lockedCheck, { ok: false, reason: 'locked', allowed: 'İkinci sunucu salonu' });
  assert.match(describePlacementFailure(lockedCheck), /İkinci sunucu salonu henüz açılmadı/);
  assert.equal(canPlace([], 'rack_s', 3, 3, 0, CONFIG.grid, null, ['sunucu2']).ok, true, 'kilit yalnızca o odayı etkiler');
  assert.deepEqual(canPlace([], 'cool_l', 17, 2, 0), { ok: false, reason: 'wall' }, 'enerji odası ile ikinci salon arasındaki duvar');
  assert.equal(canPlace([], 'cable', 3, 3, 0).ok, true);
  assert.equal(canPlace([], 'cable', 12, 3, 0).ok, true, 'kablo kanalı her odaya döşenir');
  // İki kare genişliğindeki klima duvarın üstüne gelemez.
  assert.deepEqual(canPlace([], 'cool_l', 9, 2, 0), { ok: false, reason: 'wall' });
  assert.equal(canPlace([], 'cool_l', 8, 2, 0).ok, true);
  assert.match(describePlacementFailure(canPlace([], 'gen', 2, 2, 0)), /Yeri: Enerji odası/);
  assert.match(describePlacementFailure(canPlace([], 'cool_l', 9, 2, 0)), /duvarın üstüne/);
  // Özel boyutlu ızgaralarda (testler, araçlar) oda kuralı uygulanmaz.
  assert.equal(canPlace([], 'gen', 0, 0, 0, { w: 6, d: 6 }).ok, true);
});

test('taşıma: canPlace taşınan nesnenin kendi yerini boş sayar', () => {
  const objects = [obj(1, 'rack_l', 4, 4), obj(2, 'cool_s', 5, 4)];
  assert.equal(canPlace(objects, 'rack_l', 4, 5, 0).ok, false, 'normalde kendi yeriyle çakışır');
  assert.equal(canPlace(objects, 'rack_l', 4, 5, 0, CONFIG.grid, 1).ok, true, 'taşırken bir kare kaydırılabilir');
  assert.deepEqual(canPlace(objects, 'rack_l', 5, 3, 0, CONFIG.grid, 1), { ok: false, reason: 'overlap', blockerId: 2 }, 'başka nesneyle yine çakışır');
});
