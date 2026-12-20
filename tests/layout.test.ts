import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG } from '../src/sim/config';
import {
  cellCenter, cellFromWorld, objectBounds, pickObject, rayAabb, rayPlaneY, rotationAngle,
} from '../src/three/layout';
import type { PlacedObject } from '../src/sim/types';

const W = CONFIG.grid.w;
const D = CONFIG.grid.d;

function obj(id: number, type: PlacedObject['type'], x: number, z: number, rot: PlacedObject['rot'] = 0): PlacedObject {
  return { id, type, x, z, rot, enabled: true, servers: [] };
}

test('kare merkezi ↔ dünya konumu tutarlı çevrilir', () => {
  for (const [x, z] of [[0, 0], [W - 1, D - 1], [3, 7]] as const) {
    const c = cellCenter(x, z);
    assert.deepEqual(cellFromWorld(c.x, c.z), { x, z });
  }
  assert.deepEqual(cellCenter(0, 0), { x: -W / 2 + 0.5, y: 0, z: -D / 2 + 0.5 });
  assert.equal(cellFromWorld(W / 2 + 0.01, 0), null, 'oda dışı');
  assert.equal(cellFromWorld(0, -D / 2 - 0.01), null);
  assert.equal(cellFromWorld(Number.NaN, 0), null);
  assert.equal(rotationAngle(1), -Math.PI / 2);
});

test('sınır kutusu döndürülmüş ayak izini izler', () => {
  const upright = objectBounds(obj(1, 'rack_l', 0, 0, 0));
  const turned = objectBounds(obj(1, 'rack_l', 0, 0, 1));
  assert.equal(upright.max.x - upright.min.x, 1);
  assert.equal(upright.max.z - upright.min.z, 2);
  assert.equal(turned.max.x - turned.min.x, 2);
  assert.equal(turned.max.z - turned.min.z, 1);
  assert.equal(upright.min.y, 0);
  assert.ok(upright.max.y > 1.5);
});

test('ışın: zemin kesişimi ve kutu kesişimi', () => {
  const hit = rayPlaneY({ x: 0, y: 10, z: 0 }, { x: 0.6, y: -0.8, z: 0 });
  assert.ok(hit && Math.abs(hit.x - 7.5) < 1e-9 && hit.y === 0);
  assert.equal(rayPlaneY({ x: 0, y: 10, z: 0 }, { x: 1, y: 0, z: 0 }), null, 'yere paralel ışın');
  assert.equal(rayPlaneY({ x: 0, y: 10, z: 0 }, { x: 0, y: 1, z: 0 }), null, 'yukarı bakan ışın');

  const box = { min: { x: -1, y: 0, z: -1 }, max: { x: 1, y: 2, z: 1 } };
  assert.equal(rayAabb({ x: 0, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, box), 3);
  assert.equal(rayAabb({ x: 5, y: 5, z: 0 }, { x: 0, y: -1, z: 0 }, box), null);
  assert.equal(rayAabb({ x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }, box), null, 'kutu arkada');
  assert.equal(rayAabb({ x: -5, y: 1, z: 0 }, { x: 1, y: 0, z: 0 }, box), 4);
});

test('ışınla seçme: öndeki nesne arkadakini kapatır, boşluk null döner', () => {
  const objects = [obj(1, 'rack_l', 5, 4), obj(2, 'cool_s', 8, 4)];
  const a = cellCenter(5, 4);
  const b = cellCenter(8, 4);
  assert.equal(pickObject({ x: a.x, y: 10, z: a.z + 0.2 }, { x: 0, y: -1, z: 0 }, objects), 1);
  assert.equal(pickObject({ x: b.x, y: 10, z: b.z }, { x: 0, y: -1, z: 0 }, objects), 2);
  assert.equal(pickObject({ x: 0, y: 10, z: -4.5 }, { x: 0, y: -1, z: 0 }, objects), null);
  // Yatay ışın: önce soğutucuya (x büyük) çarpar.
  assert.equal(pickObject({ x: 20, y: 0.5, z: a.z }, { x: -1, y: 0, z: 0 }, objects), 2);
});
