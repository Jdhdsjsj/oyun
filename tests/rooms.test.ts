import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeObject } from '../src/sim/actions';
import { CONFIG, roomAt, ROOM_MAP, ROOMS, WALLS } from '../src/sim/config';
import { createNewGame, remapTemps } from '../src/sim/engine';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { must } from './helpers';

const area = (id: string): number => { const r = ROOMS.find((x) => x.id === id)!; return (r.x1 - r.x0 + 1) * (r.z1 - r.z0 + 1); };

test('odalar büyüdü: enerji odası iki katına, operasyon odası dört katına, sunucu salonları %40 büyüdü', () => {
  assert.deepEqual(CONFIG.grid, { w: 28, d: 14 });
  assert.equal(area('enerji'), 48, 'enerji odası 4×6 yerine 8×6');
  assert.equal(area('operasyon'), 64, 'operasyon odası 4×4 yerine 8×8');
  assert.equal(area('sunucu'), 140, 'sunucu odası 10×10 yerine 10×14');
  assert.equal(area('sunucu2'), 140, 'ikinci salon 10×10 yerine 10×14');
  // Odalar ızgarayı boşluksuz ve çakışmadan kaplar.
  assert.equal(ROOM_MAP.length, CONFIG.grid.w * CONFIG.grid.d);
  assert.ok(ROOM_MAP.every((i) => i >= 0), 'oda dışı kare yok');
  assert.equal(ROOMS.reduce((sum, r) => sum + area(r.id), 0), CONFIG.grid.w * CONFIG.grid.d);
  // Duvarlar ızgaranın içinde, kapılar duvarın üzerinde.
  for (const w of WALLS) {
    assert.ok(w.from >= 0 && w.to <= (w.axis === 'x' ? CONFIG.grid.d : CONFIG.grid.w) && w.at > 0 && w.at < (w.axis === 'x' ? CONFIG.grid.w : CONFIG.grid.d));
    assert.ok(w.doors.length >= 2, 'büyüyen duvarlarda en az iki kapı');
    for (const [a, b] of w.doors) assert.ok(a >= w.from && b <= w.to && b > a);
  }
});

test('eski yerleşimler geçerli kalır: ilk üç odadaki eski kareler aynı odadadır', () => {
  const old: [string, number, number, number, number][] = [['sunucu', 0, 9, 0, 9], ['enerji', 10, 13, 0, 5], ['operasyon', 10, 13, 6, 9]];
  for (const [id, x0, x1, z0, z1] of old) {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) assert.equal(roomAt(x, z)?.id, id, `${x},${z}`);
  }
  // Yeni alan kullanılabilir: enerji odasının yeni kısmına güç ünitesi, operasyon odasının yeni kısmına masa konur.
  let s: GameState = { ...createNewGame(5), money: 200_000 };
  s = must(placeObject(s, 'pdu_l', 16, 2, 0));
  s = must(placeObject(s, 'desk', 16, 12, 0));
  s = must(placeObject(s, 'rack_l', 4, 11, 0));
  assert.equal(s.objects.length, 3);
});

test('eski kayıt (v3) yeni yerleşime taşınır: ikinci salondaki nesneler salonla birlikte kayar, sıcaklıklar yerini korur', () => {
  let s: GameState = { ...createNewGame(6), money: 500_000, unlocked: ['sunucu2'] };
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  s = must(placeObject(s, 'pdu_l', 12, 1, 0));
  s = must(placeObject(s, 'desk', 11, 7, 0));
  s = must(placeObject(s, 'rack_s', 19, 4, 0)); // yeni yerleşimde ikinci salon
  const env = JSON.parse(serializeSave(s)) as { version: number; state: { objects: { id: number; x: number; z: number; type: string }[]; temps: number[]; version: number } };
  // Kaydı v3 biçimine çevir: 24×10 ızgara, ikinci salon x=14'ten başlar.
  env.version = 3; env.state.version = 3;
  env.state.objects[3]!.x = 15;
  const oldTemps = new Array<number>(24 * 10).fill(21);
  oldTemps[4 * 24 + 15] = 33.5; // ikinci salondaki raf
  oldTemps[3 * 24 + 3] = 29.25; // sunucu odasındaki raf
  oldTemps[7 * 24 + 11] = 25.5; // operasyon odası
  env.state.temps = oldTemps;
  const loaded = parseSave(JSON.stringify(env));
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.error);
  if (!loaded.ok) return;
  assert.equal(loaded.migratedFrom, 3);
  const st = loaded.state;
  assert.equal(st.version, CONFIG.saveVersion);
  assert.deepEqual(st.objects.map((o) => [o.type, o.x, o.z]), [['rack_s', 3, 3], ['pdu_l', 12, 1], ['desk', 11, 7], ['rack_s', 19, 4]]);
  assert.deepEqual(st.objects.map((o) => roomAt(o.x, o.z)?.id), ['sunucu', 'enerji', 'operasyon', 'sunucu2'], 'her nesne kendi odasında kaldı');
  assert.equal(st.temps.length, 28 * 14);
  assert.equal(st.temps[4 * 28 + 19], 33.5);
  assert.equal(st.temps[3 * 28 + 3], 29.25);
  assert.equal(st.temps[7 * 28 + 11], 25.5);
  assert.equal(st.temps[13 * 28 + 27], CONFIG.thermal.ambient, 'yeni kareler ortam sıcaklığıyla başlar');
  // Tanınmayan boyuttaki harita ortam sıcaklığıyla başlar.
  assert.ok(remapTemps([1, 2, 3]).every((t) => t === CONFIG.thermal.ambient));
});
