import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GPUS } from '../src/sim/catalog';
import { BOARD_AREA, CHASSIS_BOX, DRIVE_ZONE_Z, GPU_BRAND_COLOR, gpuBays } from '../src/three/assembly-layout';

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;

test('montaj görünümü: dört yuvaya kadar ekran kartları eski yerlerinde durur (ikişerli iki sıra)', () => {
  assert.deepEqual(gpuBays(0), []);
  assert.deepEqual(gpuBays(-3), []);
  const expected = [[1.45, -1.9], [1.91, -1.9], [1.45, -0.15], [1.91, -0.15]] as const;
  for (const count of [1, 2, 3, 4]) {
    const bays = gpuBays(count);
    assert.equal(bays.length, count);
    for (const [i, b] of bays.entries()) {
      assert.ok(near(b.x, expected[i]![0]) && near(b.z, expected[i]![1]), `${count} karttan ${i + 1}.: (${b.x}, ${b.z})`);
      assert.ok(b.w === 0.34 && b.d === 1.6, 'kartlar boyuna durur');
    }
  }
});

test('montaj görünümü: 6, 8 ve 10 ekran kartı kasaya sığar; birbirine, anakarta ve disk yuvalarına değmez', () => {
  for (const count of [1, 2, 3, 4, 6, 8, 10]) {
    const bays = gpuBays(count);
    assert.equal(bays.length, count);
    for (const [i, b] of bays.entries()) {
      const label = `${count} karttan ${i + 1}.`;
      assert.ok(b.w > 0.2 && b.d > 0.2, `${label} ölçü`);
      assert.ok(Math.abs(b.x) + b.w / 2 <= CHASSIS_BOX.w / 2 - 0.05, `${label} yan duvara değmez`);
      assert.ok(b.z - b.d / 2 >= -CHASSIS_BOX.d / 2 + 0.05, `${label} arka duvara değmez`);
      assert.ok(b.z + b.d / 2 <= DRIVE_ZONE_Z - 0.05, `${label} disk yuvalarına değmez (${(b.z + b.d / 2).toFixed(2)})`);
      assert.ok(b.x - b.w / 2 >= BOARD_AREA.x1 + 0.05, `${label} anakartın sağında durur (${(b.x - b.w / 2).toFixed(2)})`);
      for (const [j, o] of bays.entries()) {
        if (j <= i) continue;
        const apartX = Math.abs(b.x - o.x) >= (b.w + o.w) / 2 + 0.04;
        const apartZ = Math.abs(b.z - o.z) >= (b.d + o.d) / 2 + 0.04;
        assert.ok(apartX || apartZ, `${label} ile ${j + 1}. kart üst üste biniyor`);
      }
    }
  }
  // Çok kartlı kasada kartlar arkadan öne tek sıra dizilir: hepsi aynı hizada, aynı ölçüde.
  const ten = gpuBays(10);
  assert.equal(new Set(ten.map((b) => b.x)).size, 1);
  assert.equal(new Set(ten.map((b) => `${b.w}x${b.d}`)).size, 1);
  for (let i = 1; i < ten.length; i++) assert.ok(ten[i]!.z > ten[i - 1]!.z, 'arkadan öne sıralı');
  assert.ok(ten[0]!.w > ten[0]!.d, 'kartlar yan durur');
});

test('montaj görünümü: her üreticinin kart şeridi ayrı renktedir', () => {
  const colors = [...new Set(GPUS.map((g) => g.brand))].map((brand) => GPU_BRAND_COLOR[brand]);
  assert.equal(colors.length, 3);
  assert.equal(new Set(colors).size, 3);
  for (const c of colors) assert.ok(Number.isInteger(c) && c > 0 && c <= 0xffffff);
});
