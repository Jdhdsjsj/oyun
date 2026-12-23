import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { chooseSaveSlot, DEFAULT_PREFS, deleteSlot, MANUAL_SLOTS, readPrefs, readSlot, recordScenario, SLOT_LABEL, slotKey, THEMES, writePrefs, writeSlot, type Slot, type SlotRead } from '../src/game/storage';
import { createNewGame } from '../src/sim/engine';
import { serializeSave } from '../src/sim/save';

const disk = new Map<string, string>();
(globalThis as unknown as { window: unknown }).window = {
  localStorage: {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => { disk.set(key, value); },
    removeItem: (key: string) => { disk.delete(key); },
  },
};
beforeEach(() => disk.clear());

const reads = (): { slot: Slot; read: SlotRead }[] => [...MANUAL_SLOTS, 'auto' as const].map((slot) => ({ slot, read: readSlot(slot) }));

test('kayıt yuvaları: üç elle kayıt yuvası ve otomatik kayıt; anahtarlar masaüstü sürümünün kabul ettiği biçimde', () => {
  assert.deepEqual([...MANUAL_SLOTS], ['manual', 'manualb', 'manualc']);
  assert.deepEqual(MANUAL_SLOTS.map((s) => SLOT_LABEL[s]), ['Kayıt 1', 'Kayıt 2', 'Kayıt 3']);
  assert.equal(SLOT_LABEL.auto, 'Otomatik kayıt');
  const keys = [...MANUAL_SLOTS, 'auto' as const].map(slotKey);
  assert.equal(new Set(keys).size, 4, 'her yuvanın kendi anahtarı var');
  for (const key of keys) assert.match(key, /^servercore\.[a-z.]{1,40}$/, key);
  assert.equal(slotKey('manual'), 'servercore.save.manual', 'ilk yuva eski tek kayıt yuvasıdır');
});

test('yuvalar birbirinden bağımsızdır: yaz, oku, sil', () => {
  const a = createNewGame(101);
  const b = { ...createNewGame(202), money: 4321 };
  assert.deepEqual(writeSlot('manual', a), { ok: true });
  assert.deepEqual(writeSlot('manualc', b), { ok: true });
  const first = readSlot('manual');
  const third = readSlot('manualc');
  assert.ok(first.status === 'ok' && first.state.runId === a.runId);
  assert.ok(third.status === 'ok' && third.state.runId === b.runId && third.state.money === 4321);
  assert.equal(readSlot('manualb').status, 'empty');
  assert.equal(readSlot('auto').status, 'empty');
  deleteSlot('manualc');
  assert.equal(readSlot('manualc').status, 'empty');
  assert.equal(readSlot('manual').status, 'ok', 'öteki yuva yerinde kalır');
});

test('eski sürümün tek kaydı Kayıt 1 olarak açılır', () => {
  disk.set('servercore.save.manual', serializeSave(createNewGame(77)));
  const read = readSlot('manual');
  assert.ok(read.status === 'ok' && read.state.runId === 77);
});

test('kaydet düğmesi yuvayı kendi seçer: aynı oyun kendi yuvasına, yeni oyun boş yuvaya', () => {
  assert.equal(chooseSaveSlot(reads(), 5), 'manual', 'hepsi boşken ilk yuva');
  writeSlot('manual', createNewGame(101));
  assert.equal(chooseSaveSlot(reads(), 101), 'manual', 'aynı oyun kendi yuvasının üzerine yazar');
  assert.equal(chooseSaveSlot(reads(), 202), 'manualb', 'başka oyunun kaydına dokunmaz, boş yuvaya gider');
  writeSlot('manualb', createNewGame(202));
  writeSlot('manualc', createNewGame(303));
  assert.equal(chooseSaveSlot(reads(), 303), 'manualc');
  assert.equal(chooseSaveSlot(reads(), 404), null, 'boş yuva yoksa seçimi oyuncuya bırakır');
  // Bozuk kayıt boş sayılmaz: kendiliğinden üzerine yazılmaz.
  disk.set(slotKey('manualb'), '{bozuk');
  assert.equal(readSlot('manualb').status, 'corrupt');
  assert.equal(chooseSaveSlot(reads(), 404), null);
});

test('temalar: tam siyah varsayılan; Buz ve Gece Mavisi seçenek; kaldırılan temayı seçmiş olan varsayılana döner', () => {
  assert.deepEqual(THEMES.map((t) => t.id), ['siyah', 'buz', 'gece']);
  assert.equal(readPrefs().theme, 'siyah', 'tercih yokken siyah tema');
  assert.equal(readPrefs().sound, true, 'ses varsayılan açık');
  // Siyah tema gelmeden önce kaydedilmiş tercih bir kereliğine siyaha geçer; sonra oyuncunun seçimi korunur.
  disk.set('servercore.prefs', JSON.stringify({ theme: 'buz', sound: false }));
  assert.equal(readPrefs().theme, 'siyah', 'eski sürümden kalan tercih');
  assert.equal(readPrefs().sound, false, 'öteki tercihler korunur');
  writePrefs({ ...readPrefs(), theme: 'buz' });
  assert.equal(readPrefs().theme, 'buz', 'siyah temadan sonra yapılan seçim kalıcıdır');
  writePrefs({ ...readPrefs(), theme: 'gece' });
  assert.equal(readPrefs().theme, 'gece');
  for (const gone of ['karbon', 'terminal', 'neon']) {
    disk.set('servercore.prefs', JSON.stringify({ theme: gone, themeRev: 2 }));
    assert.equal(readPrefs().theme, 'siyah', gone);
  }
});

test('tercihler: müzik ve ses düzeyleri, geçilen rehber adımları ve senaryo sonuçları saklanır; bozuk değerler varsayılana döner', () => {
  const fresh = readPrefs();
  assert.equal(fresh.music, true);
  assert.equal(fresh.musicVolume, DEFAULT_PREFS.musicVolume);
  assert.equal(fresh.soundVolume, DEFAULT_PREFS.soundVolume);
  assert.ok(fresh.musicVolume > 0 && fresh.musicVolume <= 1 && fresh.soundVolume > 0 && fresh.soundVolume <= 1);
  assert.deepEqual(fresh.guideSkipped, []);
  assert.deepEqual(fresh.scenarioBest, {});
  writePrefs({ ...fresh, music: false, musicVolume: 0.25, soundVolume: 0.6, guideSkipped: ['topla', 'sira'], scenarioBest: { hizli: 31, firtina: 28 } });
  const saved = readPrefs();
  assert.equal(saved.music, false);
  assert.equal(saved.musicVolume, 0.25);
  assert.equal(saved.soundVolume, 0.6);
  assert.deepEqual(saved.guideSkipped, ['topla', 'sira']);
  assert.deepEqual(saved.scenarioBest, { hizli: 31, firtina: 28 });
  disk.set('servercore.prefs', JSON.stringify({ musicVolume: 7, soundVolume: -2, music: 'evet', guideSkipped: ['a', 5, null, 'a', 'b'], scenarioBest: { hizli: -3, firtina: 'x', zirve: 44.6 } }));
  const fixed = readPrefs();
  assert.equal(fixed.musicVolume, 1, 'düzey 0-1 arasına çekilir');
  assert.equal(fixed.soundVolume, 0);
  assert.equal(fixed.music, true);
  assert.deepEqual(fixed.guideSkipped, ['a', 'b'], 'metin olmayanlar ve tekrarlar atılır');
  assert.deepEqual(fixed.scenarioBest, { zirve: 45 }, 'geçersiz günler atılır');
});

test('senaryo sonucu: en erken tamamlanan gün tutulur', () => {
  assert.deepEqual(recordScenario({}, 'hizli', 30), { hizli: 30 });
  assert.deepEqual(recordScenario({ hizli: 30 }, 'hizli', 40), { hizli: 30 }, 'daha geç sonuç kaydı değiştirmez');
  assert.deepEqual(recordScenario({ hizli: 30 }, 'hizli', 22), { hizli: 22 });
  assert.deepEqual(recordScenario({ hizli: 30 }, 'firtina', 28), { hizli: 30, firtina: 28 });
  const input = { hizli: 30 };
  recordScenario(input, 'hizli', 1);
  assert.deepEqual(input, { hizli: 30 }, 'girdi değişmez');
  assert.deepEqual(recordScenario({ hizli: 30 }, 'hizli', Number.NaN), { hizli: 30 });
});
