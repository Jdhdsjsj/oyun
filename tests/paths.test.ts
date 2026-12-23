import assert from 'node:assert/strict';
import { test } from 'node:test';
import { placeObject } from '../src/sim/actions';
import { CONFIG, WALLS } from '../src/sim/config';
import { createNewGame } from '../src/sim/engine';
import { blockedCells, findPath, nearestFree, simplifyPath, wallBetween, type Cell } from '../src/sim/paths';
import type { GameState } from '../src/sim/types';
import { must } from './helpers';

const NONE = new Set<number>();
const key = (c: Cell): number => c.z * CONFIG.grid.w + c.x;
const rich = (): GameState => ({ ...createNewGame(2), money: 1_000_000 });

/** Yolun her adımı komşu kareye gider, duvardan geçmez ve dolu kareye girmez (uçlar hariç). */
function assertWalkable(path: Cell[], blocked: ReadonlySet<number>): void {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]!;
    const b = path[i]!;
    const dx = Math.abs(a.x - b.x);
    const dz = Math.abs(a.z - b.z);
    assert.ok(dx <= 1 && dz <= 1 && dx + dz > 0, `adım ${i}: (${a.x},${a.z}) → (${b.x},${b.z})`);
    if (dx === 1 && dz === 1) {
      // Çapraz adım köşe kesmez: iki dik komşu da boş ve duvarsız olmalı.
      const c1 = { x: b.x, z: a.z };
      const c2 = { x: a.x, z: b.z };
      assert.ok(!blocked.has(key(c1)) && !blocked.has(key(c2)), `çapraz adım dolu köşeyi kesiyor (${a.x},${a.z}) → (${b.x},${b.z})`);
      assert.ok(!wallBetween(a, c1) && !wallBetween(c1, b) && !wallBetween(a, c2) && !wallBetween(c2, b), 'çapraz adım duvar köşesini kesiyor');
    } else {
      assert.ok(!wallBetween(a, b), `duvardan geçiyor (${a.x},${a.z}) → (${b.x},${b.z})`);
    }
    if (i < path.length - 1) assert.ok(!blocked.has(key(b)), `dolu kareye giriyor (${b.x},${b.z})`);
  }
}

test('duvarlar: bölme duvarı komşu kareleri ayırır, kapı aralığı geçişe izin verir', () => {
  // x = 10 duvarı: 9. ve 10. sütunların arası; kapılar 2-3, 7-8 ve 11-12. satırlarda.
  assert.equal(wallBetween({ x: 9, z: 0 }, { x: 10, z: 0 }), true);
  assert.equal(wallBetween({ x: 10, z: 0 }, { x: 9, z: 0 }), true, 'iki yönde de');
  assert.equal(wallBetween({ x: 9, z: 2 }, { x: 10, z: 2 }), false, 'kapı');
  assert.equal(wallBetween({ x: 9, z: 3 }, { x: 10, z: 3 }), false, 'kapı iki kare genişliğinde');
  assert.equal(wallBetween({ x: 9, z: 4 }, { x: 10, z: 4 }), true);
  // z = 6 duvarı: enerji ile operasyon odasının arası (x 10..17); kapılar 11-12 ve 15-16. sütunlarda.
  assert.equal(wallBetween({ x: 10, z: 5 }, { x: 10, z: 6 }), true);
  assert.equal(wallBetween({ x: 11, z: 5 }, { x: 11, z: 6 }), false);
  assert.equal(wallBetween({ x: 16, z: 6 }, { x: 16, z: 5 }), false);
  assert.equal(wallBetween({ x: 5, z: 5 }, { x: 5, z: 6 }), false, 'sunucu odasının içinde duvar yok');
  assert.equal(wallBetween({ x: 3, z: 3 }, { x: 4, z: 3 }), false);
  // Üst kat duvarları da aynı kurala uyar.
  assert.equal(wallBetween({ x: 37, z: 0 }, { x: 38, z: 0 }), true);
  assert.equal(wallBetween({ x: 37, z: 7 }, { x: 38, z: 7 }), false);
  // Katların arası ve ızgaranın dışı geçilemez.
  assert.equal(wallBetween({ x: 27, z: 5 }, { x: 28, z: 5 }), true, 'zemin kat ile 1. kat yan yana tutulur ama komşu değildir');
  assert.equal(wallBetween({ x: 0, z: 0 }, { x: -1, z: 0 }), true);
  assert.equal(wallBetween({ x: 0, z: 13 }, { x: 0, z: 14 }), true);
  assert.ok(WALLS.length >= 6);
});

test('yol: aynı odada düz gider, uçları içerir', () => {
  const path = findPath({ x: 1, z: 1 }, { x: 5, z: 1 }, NONE)!;
  assert.deepEqual(path[0], { x: 1, z: 1 });
  assert.deepEqual(path.at(-1), { x: 5, z: 1 });
  assert.equal(path.length, 5);
  assertWalkable(path, NONE);
  assert.deepEqual(findPath({ x: 4, z: 4 }, { x: 4, z: 4 }, NONE), [{ x: 4, z: 4 }], 'aynı kare');
  const diagonal = findPath({ x: 1, z: 1 }, { x: 4, z: 4 }, NONE)!;
  assert.equal(diagonal.length, 4, 'boş alanda çapraz yürür');
});

test('yol: komşu odaya yalnızca kapıdan geçer', () => {
  // Sunucu odasından enerji odasına: duvarın tam karşısındaki kareye kapıdan dolaşarak gider.
  const path = findPath({ x: 9, z: 0 }, { x: 10, z: 0 }, NONE)!;
  assert.ok(path.length > 2, 'duvardan geçemez, dolaşır');
  assertWalkable(path, NONE);
  const crossing = path.findIndex((c) => c.x >= 10);
  const before = path[crossing - 1]!;
  assert.ok(before.z === 2 || before.z === 3, `kapıdan geçer (satır ${before.z})`);
  // Enerji odasından operasyon odasına: z = 6 duvarındaki kapıdan.
  const down = findPath({ x: 13, z: 1 }, { x: 13, z: 10 }, NONE)!;
  assertWalkable(down, NONE);
  const at = down.findIndex((c) => c.z >= 6);
  assert.ok([11, 12, 15, 16].includes(down[at]!.x), `kapı sütunu ${down[at]!.x}`);
  // Sunucu odasından ikinci salona: iki duvar, iki kapı.
  const far = findPath({ x: 2, z: 6 }, { x: 25, z: 6 }, NONE)!;
  assertWalkable(far, NONE);
  assert.deepEqual(far.at(-1), { x: 25, z: 6 });
});

test('yol: dolu karelerin çevresinden dolaşır; uçlar dolu olsa da yol bulunur', () => {
  let s = rich();
  for (let z = 2; z <= 8; z += 2) s = must(placeObject(s, 'rack_l', 5, z, 0));
  const blocked = blockedCells(s.objects);
  assert.equal(blocked.has(key({ x: 5, z: 2 })), true);
  assert.equal(blocked.has(key({ x: 5, z: 3 })), true, 'iki karelik rafın iki karesi de dolu');
  assert.equal(blocked.has(key({ x: 5, z: 10 })), false);
  const path = findPath({ x: 3, z: 5 }, { x: 7, z: 5 }, blocked)!;
  assert.ok(path.length > 5, 'raf sırasının çevresinden dolaşır');
  assertWalkable(path, blocked);
  // Masada oturan çalışanın karesi doludur; oradan çıkıp bir rafın karesine varabilmelidir.
  s = must(placeObject(s, 'desk', 12, 9, 0));
  const all = blockedCells(s.objects);
  const out = findPath({ x: 12, z: 9 }, { x: 5, z: 4 }, all)!;
  assert.ok(out, 'dolu uçlar arasında yol var');
  assertWalkable(out, all);
  // Hariç tutulan nesnenin kareleri dolu sayılmaz.
  const desk = s.objects.at(-1)!;
  assert.equal(blockedCells(s.objects, [desk.id]).has(key({ x: 12, z: 9 })), false);
});

test('yol: kapalı kalan hedefe yol yoksa null döner; başka kata yol yoktur', () => {
  // (0,0) köşesini üç yandan kapat.
  const wall = new Set<number>([key({ x: 1, z: 0 }), key({ x: 0, z: 1 }), key({ x: 1, z: 1 })]);
  assert.equal(findPath({ x: 5, z: 5 }, { x: 0, z: 0 }, wall), null);
  assert.equal(findPath({ x: 5, z: 5 }, { x: 30, z: 5 }, NONE), null, 'katlar arasında yürünmez');
  assert.equal(findPath({ x: -1, z: 0 }, { x: 3, z: 3 }, NONE), null, 'ızgara dışı');
  assert.ok(findPath({ x: 30, z: 5 }, { x: 50, z: 9 }, NONE), 'üst katın içinde yol var');
});

test('en yakın boş kare: kendisi boşsa kendisi, doluysa en yakın boş komşu; aynı odada kalır', () => {
  assert.deepEqual(nearestFree({ x: 4, z: 4 }, NONE), { x: 4, z: 4 });
  const blocked = new Set<number>([key({ x: 4, z: 4 })]);
  const near = nearestFree({ x: 4, z: 4 }, blocked)!;
  assert.ok(Math.abs(near.x - 4) + Math.abs(near.z - 4) === 1, `(${near.x},${near.z})`);
  // Duvar dibindeki dolu kare için duvarın öte yanındaki kare seçilmez.
  const edge = new Set<number>([key({ x: 9, z: 0 }), key({ x: 8, z: 0 }), key({ x: 9, z: 1 })]);
  const pick = nearestFree({ x: 9, z: 0 }, edge)!;
  assert.ok(pick.x <= 9, `sunucu odasında kalır (${pick.x},${pick.z})`);
  const full = new Set<number>();
  for (let z = 0; z < CONFIG.grid.d; z++) for (let x = 0; x < CONFIG.grid.w; x++) full.add(key({ x, z }));
  assert.equal(nearestFree({ x: 4, z: 4 }, full), null);
});

test('yol sadeleştirme: aynı doğrultudaki ara kareler atılır, köşeler kalır', () => {
  assert.deepEqual(simplifyPath([{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }]), [{ x: 0, z: 0 }, { x: 3, z: 0 }]);
  assert.deepEqual(
    simplifyPath([{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 1 }, { x: 2, z: 2 }, { x: 3, z: 3 }]),
    [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 2 }, { x: 3, z: 3 }],
  );
  assert.deepEqual(simplifyPath([{ x: 1, z: 1 }]), [{ x: 1, z: 1 }]);
  assert.deepEqual(simplifyPath([]), []);
});
