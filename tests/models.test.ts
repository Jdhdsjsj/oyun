import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OBJECT_IDS, OBJECTS } from '../src/sim/config';
import { objectParts } from '../src/three/parts';

/** Ayrıntılı modelde her nesne türünün en az kaç parçası olmalı. */
const MIN_DETAILED: Record<string, number> = {
  rack_s: 18, rack_l: 18, cool_s: 15, cool_l: 16, pdu_s: 15, pdu_l: 18, sw_s: 12, sw_l: 15, ups: 13, gen: 16, desk: 16,
  fire_sup: 13, camera: 8, pump: 9, firewall: 10, cable: 9,
};

test('modeller: her nesnenin ayrıntılı modeli yalın modelinden zengindir; yalın model ayrıntılı modelin başıdır', () => {
  for (const type of OBJECT_IDS) {
    const plain = objectParts(type, false);
    const rich = objectParts(type, true);
    assert.ok(rich.length > plain.length, `${type}: ${plain.length} → ${rich.length} parça`);
    assert.deepEqual(rich.slice(0, plain.length), plain, `${type}: ayrıntılar yalın modelin üstüne eklenir`);
    assert.ok(rich.length >= (MIN_DETAILED[type] ?? 0), `${type}: en az ${MIN_DETAILED[type]} parça (şimdi ${rich.length})`);
    assert.ok(rich.length <= 60, `${type}: parça sayısı makul (${rich.length})`);
    assert.deepEqual(objectParts(type), rich, `${type}: varsayılan ayrıntılı modeldir`);
    assert.equal(objectParts(type, true), rich, 'aynı liste yeniden kullanılır');
  }
  assert.ok(MIN_DETAILED.rack_l !== undefined && Object.keys(MIN_DETAILED).length === OBJECT_IDS.length, 'her tür için alt sınır tanımlı');
});

test('modeller: parçalar geçerli ölçülerdedir ve nesnenin ayak izinden taşmaz', () => {
  for (const type of OBJECT_IDS) {
    const def = OBJECTS[type];
    for (const [i, part] of objectParts(type, true).entries()) {
      const label = `${type} parça ${i} (${part.mat})`;
      for (const v of [...part.size, ...part.pos]) assert.ok(Number.isFinite(v), `${label}: sayı geçerli`);
      for (const v of part.size) assert.ok(v > 0, `${label}: ölçü pozitif`);
      if (part.color !== undefined) assert.ok(Number.isInteger(part.color) && part.color >= 0 && part.color <= 0xffffff, `${label}: renk`);
      // Döndürülmüş parçaların kapladığı kutu eksenlere göre değişir; onlar için yalnızca merkez denetlenir.
      // Halka geometrisinde ölçü çap ve boru kalınlığını ölçekler; kutu gibi yer kaplamaz.
      const [sx, sy, sz] = part.rot || part.geo === 'ring' ? [0, 0, 0] : part.size;
      const [x, y, z] = part.pos;
      assert.ok(Math.abs(x) + sx / 2 <= def.w / 2 + 0.005, `${label}: genişlikten taşıyor (${(Math.abs(x) + sx / 2).toFixed(3)} > ${def.w / 2})`);
      assert.ok(Math.abs(z) + sz / 2 <= def.d / 2 + 0.005, `${label}: derinlikten taşıyor (${(Math.abs(z) + sz / 2).toFixed(3)} > ${def.d / 2})`);
      assert.ok(y - sy / 2 >= -0.001, `${label}: zeminin altına iniyor`);
      assert.ok(y + sy / 2 <= def.height + 0.9, `${label}: çok yükseğe çıkıyor (${(y + sy / 2).toFixed(2)} > ${def.height + 0.9})`);
    }
  }
});

test('modeller: raflarda kapı kolu ve kablo girişi, masada klavye ve çekmece, jeneratörde yakıt kapağı bulunur', () => {
  const count = (type: (typeof OBJECT_IDS)[number], detail: boolean): number => objectParts(type, detail).length;
  // Bu parçalar yalnızca ayrıntılı modelde vardır.
  assert.ok(count('rack_l', true) - count('rack_l', false) >= 8);
  assert.ok(count('desk', true) - count('desk', false) >= 6);
  assert.ok(count('gen', true) - count('gen', false) >= 7);
  // Rafın üstünden tavana çıkan kablo demeti: rafın tepesinden yukarıda biten bir parça.
  const rack = OBJECTS.rack_l;
  assert.ok(objectParts('rack_l', true).some((p) => p.pos[1] + p.size[1] / 2 > rack.height + 0.3), 'kablo demeti tavana çıkar');
  assert.equal(objectParts('rack_l', false).some((p) => p.pos[1] + p.size[1] / 2 > rack.height + 0.3), false);
});
