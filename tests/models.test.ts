import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OBJECT_IDS, OBJECTS } from '../src/sim/config';
import { objectParts, statusLeds } from '../src/three/parts';

/** Ayrıntılı modelde her nesne türünün en az kaç parçası olmalı. */
const MIN_DETAILED: Record<string, number> = {
  rack_s: 18, rack_l: 18, cool_s: 15, cool_l: 16, pdu_s: 15, pdu_l: 18, sw_s: 12, sw_l: 15, ups: 13, gen: 16, desk: 16,
  fire_sup: 13, camera: 8, pump: 9, firewall: 10, cable: 9,
  modem: 14, sw_m: 17, sw_xl: 24, sw_40: 26, sw_100: 36, firewall_l: 16,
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

test('ağ cihazları: her modelin kendi görünümü var; ışık sayısı raf girişi büyüdükçe artar', () => {
  const top = (type: (typeof OBJECT_IDS)[number], detail = true): number => Math.max(...objectParts(type, detail).map((p) => p.pos[1] + p.size[1] / 2));
  // Kabin tipi anahtarlar: her yama paneli sırasında altı ışık; büyük cihazda daha çok sıra.
  const rows = (['sw_s', 'sw_m', 'sw_l', 'sw_xl', 'sw_40'] as const).map((t) => statusLeds(t).length / 6);
  assert.deepEqual(rows, [2, 3, 5, 6, 7]);
  for (const type of ['modem', 'sw_s', 'sw_m', 'sw_l', 'sw_xl', 'sw_40', 'sw_100'] as const) {
    const def = OBJECTS[type];
    for (const led of statusLeds(type)) {
      assert.ok(led.pos[1] > 0.05 && led.pos[1] < def.height, `${type}: ışık gövdenin üstünde (${led.pos[1].toFixed(2)})`);
      assert.ok(Math.abs(led.pos[0]) < def.w / 2 && Math.abs(led.pos[2]) < def.d / 2, `${type}: ışık ayak izinde`);
    }
    assert.ok(top(type) > def.height + 0.3, `${type}: tavana çıkan kablo`);
  }
  // Modem: dört ışık, kutunun üstüne çıkan antenler (silindir), kabin değil küçük bir kutu.
  assert.equal(statusLeds('modem').length, 4);
  const antennas = objectParts('modem', true).filter((p) => p.geo === 'cyl' && p.mat === 'frameDark');
  assert.equal(antennas.length, 3, 'ayrıntılı modelde üç anten');
  assert.equal(objectParts('modem', false).filter((p) => p.geo === 'cyl' && p.mat === 'frameDark').length, 2, 'yalın modelde iki anten');
  assert.ok(antennas.every((p) => p.pos[1] + p.size[1] / 2 > OBJECTS.modem.height), 'antenler kutunun üstüne çıkar');
  assert.ok(objectParts('modem', false).every((p) => p.size[0] <= 0.6), 'modem dar bir ayak üstünde durur');
  // Omurga kasası: yatay yama panelleri yerine sekiz dikey hat kartı.
  const cards = objectParts('sw_100', false).filter((p) => p.mat === 'bezel' && p.size[1] > 1);
  assert.equal(cards.length, 8);
  assert.equal(objectParts('sw_40', false).filter((p) => p.mat === 'bezel' && p.size[1] > 1).length, 0);
  assert.equal(statusLeds('sw_100').length, 12);
  // Kurumsal güvenlik duvarı: küçüğünün üç katı ön panel.
  const red = (type: 'firewall' | 'firewall_l'): number => objectParts(type, false).filter((p) => p.color === 0x8f2f2a).length;
  assert.equal(red('firewall'), 1);
  assert.equal(red('firewall_l'), 3);
  assert.equal(statusLeds('firewall_l').length, statusLeds('firewall').length);
});

test('eski ağ anahtarlarının ve güvenlik duvarının modeli değişmedi', () => {
  // Parça sayıları 4.2.0 ile aynıdır: eski tesislerin görünümü bozulmaz.
  assert.deepEqual([objectParts('sw_s', false).length, objectParts('sw_s', true).length], [11, 17]);
  assert.deepEqual([objectParts('sw_l', false).length, objectParts('sw_l', true).length], [17, 23]);
  assert.deepEqual([objectParts('firewall', false).length, objectParts('firewall', true).length], [7, 10]);
  assert.equal(statusLeds('sw_s').length, 12);
  assert.equal(statusLeds('sw_l').length, 30);
});
