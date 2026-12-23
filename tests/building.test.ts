import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG } from '../src/sim/config';
import { buildBuilding, STOREY } from '../src/three/building';
import { WALL_HEIGHT } from '../src/three/room';

test('bina: kat yüksekliği duvar yüksekliğinden büyüktür; alt kat cephesi yalnızca üst kattayken görünür', () => {
  assert.ok(STOREY > WALL_HEIGHT && STOREY < WALL_HEIGHT + 1, `kat yüksekliği ${STOREY}`);
  const b = buildBuilding();
  assert.equal(b.info().level, 0);
  assert.equal(b.info().storeysBelow, 0, 'zemin katta altta kat yok');
  assert.equal(b.info().siteY, 0, 'zemin katta avlu ve yer aynı düzeydedir');
  b.setLevel(1);
  assert.equal(b.info().storeysBelow, 1, '1. kattayken zemin kat aşağıda görünür');
  assert.ok(Math.abs(b.info().siteY + STOREY) < 1e-9, 'yer bir kat aşağıdadır');
  assert.ok(b.info().windows >= 12, `cephede pencereler var (${b.info().windows})`);
  // Geçiş sırasında yer yavaş yavaş iner; cephe ilk andan görünür.
  b.setLevel(0.4);
  assert.equal(b.info().storeysBelow, 1);
  assert.ok(Math.abs(b.info().siteY + STOREY * 0.4) < 1e-9);
  b.setLevel(0);
  assert.equal(b.info().storeysBelow, 0);
  // Geçersiz değerler sınıra çekilir.
  b.setLevel(99);
  assert.equal(b.info().level, CONFIG.floors - 1);
  b.setLevel(Number.NaN);
  assert.equal(b.info().level, 0);
  b.dispose();
});

test('bina: merdiven kulesi bütün katları aşar ve binanın ayak izinin dışındadır', () => {
  const b = buildBuilding();
  const t = b.info().tower;
  assert.ok(t.height >= CONFIG.floors * STOREY, `kule ${t.height} birim yüksek`);
  const halfW = CONFIG.floorW / 2;
  const halfD = CONFIG.grid.d / 2;
  const outside = t.x + t.width / 2 <= -halfW + 0.001 || t.x - t.width / 2 >= halfW - 0.001 || t.z + t.depth / 2 <= -halfD + 0.001 || t.z - t.depth / 2 >= halfD - 0.001;
  assert.ok(outside, 'kule odaların içine girmez');
  assert.equal(b.info().doors, CONFIG.floors, 'her katta bir kule kapısı');
  b.dispose();
});
