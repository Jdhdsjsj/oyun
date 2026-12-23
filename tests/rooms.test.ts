import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillRack, hireStaff, placeObject, unlockRoom } from '../src/sim/actions';
import { cellName, CONFIG, FLOOR_NAMES, floorOf, roomAt, roomFloor, ROOM_MAP, ROOMS, STAFF, WALLS } from '../src/sim/config';
import { computeSnapshot, createNewGame, lockedRooms, objectLabel, remapTemps, runTicks } from '../src/sim/engine';
import { cellCenter, cellFromWorld, objectBounds, roomSize } from '../src/three/layout';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { contract, must, online, SPEC } from './helpers';

const area = (id: string): number => { const r = ROOMS.find((x) => x.id === id)!; return (r.x1 - r.x0 + 1) * (r.z1 - r.z0 + 1); };

test('odalar büyüdü: enerji odası iki katına, operasyon odası dört katına, sunucu salonları %40 büyüdü', () => {
  assert.equal(CONFIG.floorW, 28);
  assert.equal(CONFIG.grid.d, 14);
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
  assert.equal(st.temps.length, CONFIG.grid.w * CONFIG.grid.d);
  const W = CONFIG.grid.w;
  assert.equal(st.temps[4 * W + 19], 33.5);
  assert.equal(st.temps[3 * W + 3], 29.25);
  assert.equal(st.temps[7 * W + 11], 25.5);
  assert.equal(st.temps[13 * W + 27], CONFIG.thermal.ambient, 'yeni kareler ortam sıcaklığıyla başlar');
  // Tanınmayan boyuttaki harita ortam sıcaklığıyla başlar.
  assert.ok(remapTemps([1, 2, 3]).every((t) => t === CONFIG.thermal.ambient));
});

// ---------------------------------------------------------------------------------------------
// Katlar
// ---------------------------------------------------------------------------------------------

const FW = CONFIG.floorW;

test('bina iki katlıdır: üst kat zemin katla aynı ölçüde dört oda içerir, hepsi satın alınarak açılır', () => {
  assert.equal(CONFIG.floors, 2);
  assert.deepEqual(CONFIG.grid, { w: FW * 2, d: 14 });
  assert.deepEqual([...FLOOR_NAMES], ['Zemin kat', '1. kat']);
  assert.deepEqual([0, 27, 28, 55].map(floorOf), [0, 0, 1, 1]);
  const ground = ROOMS.filter((r) => roomFloor(r) === 0);
  const upper = ROOMS.filter((r) => roomFloor(r) === 1);
  assert.equal(ground.length, 4);
  assert.equal(upper.length, 4);
  // Üst kattaki her oda, zemin kattaki karşılığıyla aynı yerde ve aynı boyuttadır.
  assert.deepEqual(upper.map((r) => [r.x0 - FW, r.x1 - FW, r.z0, r.z1]), ground.map((r) => [r.x0, r.x1, r.z0, r.z1]));
  for (const room of upper) {
    assert.ok(room.price !== undefined && room.price > 0, `${room.name} satın alınır`);
    assert.match(room.name, /^1\. kat /);
  }
  assert.ok(upper.filter((r) => r.kinds.includes('rack')).length === 2, 'iki sunucu salonu');
  assert.ok(upper.some((r) => r.kinds.includes('pdu') && r.kinds.includes('generator')), 'bir enerji odası');
  assert.ok(upper.some((r) => r.kinds.includes('desk')), 'bir ofis');
  assert.deepEqual(lockedRooms(createNewGame(1)).sort(), [...upper.map((r) => r.id), 'sunucu2'].sort(), 'yeni oyunda üst kat kilitlidir');
  assert.equal(roomAt(FW * 2, 0), null);
});

test('üst kat: oda satın alınmadan kurulamaz; alınınca raf kurulur, güç ve ağ zemin katla ortaktır, ısı ayrıdır', () => {
  let s: GameState = online({ ...createNewGame(12), money: 900_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'sw_s', 1, 12, 0));
  const hall = ROOMS.find((r) => roomFloor(r) === 1 && r.kinds.includes('rack'))!;
  const early = placeObject(s, 'rack_l', hall.x0 + 3, 3, 0);
  assert.equal(early.ok, false);
  if (!early.ok) assert.match(early.reason, /henüz açılmadı/);
  const before = s.money;
  s = must(unlockRoom(s, hall.id));
  assert.equal(before - s.money, hall.price);
  s = must(placeObject(s, 'rack_l', hall.x0 + 3, 3, 0));
  const rack = s.objects.at(-1)!;
  s = must(fillRack(s, rack.id, 'bal'));
  const snap = computeSnapshot(s);
  assert.equal(snap.racks[rack.id]!.connected, true, 'üst kattaki raf zemin kattaki anahtara bağlanır');
  assert.equal(snap.nominal.cpu, SPEC.bal.cpu * s.objects.find((o) => o.id === rack.id)!.servers.length);
  assert.ok(snap.nominal.cpu > 0);
  // Isı: üst kattaki raf, zemin katta aynı yerdeki kareyi ısıtmaz.
  const busy: GameState = { ...s, settings: { ...s.settings, disasters: false }, contracts: [contract(1, { cpu: 80, ram: 8, storage: 1, net: 10 }, 2000, 75)] };
  const later = runTicks(busy, 150).state;
  const W = CONFIG.grid.w;
  assert.ok(later.temps[3 * W + hall.x0 + 3]! > CONFIG.thermal.ambient + 1, 'üst kat salonu ısınır');
  assert.ok(Math.abs(later.temps[3 * W + hall.x0 + 3 - FW]! - CONFIG.thermal.ambient) < 0.01, 'zemin katta aynı yer etkilenmez');
  // Üst kattaki ofise konan masa da çalışan için sayılır.
  const office = ROOMS.find((r) => roomFloor(r) === 1 && r.kinds.includes('desk'))!;
  s = must(unlockRoom(s, office.id));
  s = must(placeObject(s, 'desk', office.x0 + 1, office.z0 + 1, 0));
  s = must(hireStaff(s, 'enerji'));
  assert.deepEqual(s.staff, ['enerji']);
  assert.ok(STAFF.enerji.wage > 0);
});

test('sahne yerleşimi: katlar aynı yerde çizilir; kareden dünyaya ve dünyadan kareye dönüşüm katı korur', () => {
  assert.deepEqual(roomSize(), { width: FW, depth: CONFIG.grid.d }, 'görünen alan tek katın genişliğindedir');
  assert.deepEqual(cellCenter(5 + FW, 4), cellCenter(5, 4), 'üst kattaki kare zemin kattaki karşılığıyla aynı yerde çizilir');
  const c = cellCenter(5, 4);
  assert.deepEqual(cellFromWorld(c.x, c.z), { x: 5, z: 4 });
  assert.deepEqual(cellFromWorld(c.x, c.z, 1), { x: 5 + FW, z: 4 }, 'etkin kat verilince kare o kattadır');
  assert.equal(cellFromWorld(FW / 2 + 0.01, 0, 1), null, 'katın dışı');
  const lower = objectBounds({ id: 1, type: 'rack_s', x: 3, z: 3, rot: 0, enabled: true, servers: [] });
  const upper = objectBounds({ id: 2, type: 'rack_s', x: 3 + FW, z: 3, rot: 0, enabled: true, servers: [] });
  assert.deepEqual(upper, lower);
});

test('tek katlı kayıt (v4) iki katlı düzene taşınır: zemin kat aynen kalır, üst kat boş ve serin başlar', () => {
  let s: GameState = { ...createNewGame(6), money: 500_000 };
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  s = must(placeObject(s, 'pdu_l', 16, 1, 0));
  const env = JSON.parse(serializeSave(s)) as { version: number; state: { temps: number[]; version: number } };
  env.version = 4; env.state.version = 4;
  const oldTemps = new Array<number>(28 * 14).fill(21);
  oldTemps[3 * 28 + 3] = 30.5;
  oldTemps[13 * 28 + 27] = 24.25;
  env.state.temps = oldTemps;
  const loaded = parseSave(JSON.stringify(env));
  assert.ok(loaded.ok, loaded.ok ? '' : loaded.error);
  if (!loaded.ok) return;
  assert.equal(loaded.migratedFrom, 4);
  assert.equal(loaded.state.version, CONFIG.saveVersion);
  assert.equal(CONFIG.saveVersion, 6);
  const W = CONFIG.grid.w;
  assert.equal(loaded.state.temps.length, W * 14);
  assert.equal(loaded.state.temps[3 * W + 3], 30.5);
  assert.equal(loaded.state.temps[13 * W + 27], 24.25);
  assert.equal(loaded.state.temps[3 * W + 3 + FW], CONFIG.thermal.ambient);
  assert.deepEqual(loaded.state.objects.map((o) => [o.type, o.x, o.z]), [['rack_s', 3, 3], ['pdu_l', 16, 1]]);
});

test('nesne adları: sütun harfi kat içindeki yere göredir; 26. sütundan sonra çift harf, üst katta kat adı eklenir', () => {
  const at = (x: number, z: number): string => objectLabel({ id: 1, type: 'rack_s', x, z, rot: 0, enabled: true, servers: [] });
  assert.equal(at(3, 4), 'Kompakt Raf D5');
  assert.equal(at(25, 0), 'Kompakt Raf Z1');
  assert.equal(at(26, 0), 'Kompakt Raf AA1', 'ikinci salonun son sütunları');
  assert.equal(at(27, 13), 'Kompakt Raf AB14');
  assert.equal(at(3 + FW, 4), 'Kompakt Raf D5 (1. kat)');
  assert.equal(cellName(27 + FW, 0), 'AB1 (1. kat)');
  assert.ok(!/\?/.test(at(55, 13)));
});
