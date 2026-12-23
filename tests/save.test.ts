import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { LEGACY_SPECS } from '../src/sim/build';
import { CONFIG, TICKS_PER_DAY } from '../src/sim/config';
import {
  acceptOffer, installBuild, keepMemento, placeObject, saveTemplate, setCompany, setIspPlan, setSettings,
} from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks, remapTemps } from '../src/sim/engine';
import { parseSave, serializeSave, SAVE_APP } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { add, must, online } from './helpers';

const FIXTURE_V1 = readFileSync(new URL('./fixtures/save-v1.json', import.meta.url), 'utf8');

/** Yeni sistemlerin hepsine dokunan, oynanmış bir v2 oyunu. */
function played(): GameState {
  let s: GameState = online({ ...createNewGame(31), money: 80_000 });
  s = must(placeObject(s, 'rack_s', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'eco', 2);
  s = must(installBuild(s, rackId, { chassis: 'c1u', board: 'b_am5', cpu: 'cpu_am24', ram: 'ram5_32', ramCount: 4, drive: 'hdd8', driveCount: 2, gpu: null, gpuCount: 0, psu: 'psu08r', cooling: 'cool_fan' }, 'Özel Düğüm'));
  s = must(saveTemplate(s, 'Şablonum', { chassis: 'c2u', board: 'b_am5', cpu: 'cpu_am24', ram: 'ram5_32', ramCount: 2, drive: 'ssd4', driveCount: 1, gpu: 'gpu_s', gpuCount: 1, psu: 'psu08', cooling: null }));
  s = must(placeObject(s, 'cool_s', 5, 4, 1));
  s = must(placeObject(s, 'rack_l', 8, 2, 1));
  s = must(placeObject(s, 'ups', 10, 0, 0));
  s = must(placeObject(s, 'gen', 11, 0, 0));
  s = must(setIspPlan(s, 'isp_s'));
  s = must(setCompany(s, { name: 'Kuzey Veri', color: 'mercan', logo: 'altigen' }));
  s = must(setSettings(s, { hintLevel: 2, autoTechnician: true, realNames: false }));
  s = must(acceptOffer(s, s.offers.filter((o) => o.req.gpu === 0)[0]!.id));
  s = runTicks(s, TICKS_PER_DAY * 3 + 37).state;
  s = structuredClone(s);
  const rack = s.objects.find((o) => o.id === rackId)!;
  rack.servers[0]!.parts.disk = 0;
  s.incidents.push({ id: s.nextId++, part: 'disk', rackId, serverId: rack.servers[0]!.id, startedMinute: s.minute, failed: true, diagnosed: false, technicianEta: s.minute + 120 });
  s = must(keepMemento(s, rackId, rack.servers[1]!.id));
  return s;
}

function envelope(mutate: (state: Record<string, unknown>) => void, version: number = CONFIG.saveVersion): string {
  const data = JSON.parse(serializeSave(played(), 1000)) as { version: number; state: Record<string, unknown> };
  data.version = version;
  mutate(data.state);
  return JSON.stringify(data);
}

test('kaydet → yükle: tesis, sözleşmeler ve tüm yeni sistemler birebir korunur', () => {
  const state = played();
  assert.ok(state.missionOffer || state.mission || state.nextMissionDay > 0);
  const loaded = parseSave(serializeSave(state, 123456));
  assert.ok(loaded.ok);
  if (!loaded.ok) return;
  assert.equal(loaded.savedAt, 123456);
  assert.equal(loaded.migratedFrom, null);
  assert.deepEqual(loaded.state, state);
  assert.equal(loaded.state.company.name, 'Kuzey Veri');
  assert.equal(loaded.state.templates.length, 1);
  assert.equal(loaded.state.incidents.length, 1);
  assert.equal(loaded.state.mementos.length, 1);
  assert.equal(loaded.state.settings.hintLevel, 2);
  assert.equal(loaded.state.settings.realNames, true, 'parça adı ayarı kaldırıldı: her zaman gerçek ürün aileleri');
  assert.equal(loaded.state.net.plan, 'isp_s');
  assert.deepEqual(computeSnapshot(loaded.state), computeSnapshot(state));
  assert.deepEqual(runTicks(loaded.state, 300).state, runTicks(state, 300).state, 'yüklenen oyun aynı şekilde devam eder');
});

test('v1 kaydı güncel sürüme taşınır: nesneler, sunucular, para, sözleşmeler ve geçmiş korunur', () => {
  const v1 = JSON.parse(FIXTURE_V1) as { version: number; state: Record<string, any> };
  assert.equal(v1.version, 1);
  const r = parseSave(FIXTURE_V1);
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  assert.equal(r.migratedFrom, 1);
  const s = r.state;
  assert.equal(s.version, CONFIG.saveVersion);
  assert.equal(s.money, v1.state.money);
  assert.equal(s.minute, v1.state.minute);
  assert.equal(s.reputation, v1.state.reputation);
  assert.equal(s.runId, v1.state.runId);
  assert.equal(s.objects.length, v1.state.objects.length);
  for (const [i, old] of v1.state.objects.entries()) {
    const now = s.objects[i]!;
    assert.deepEqual([now.id, now.type, now.x, now.z, now.rot, now.enabled], [old.id, old.type, old.x, old.z, old.rot, old.enabled]);
    assert.equal(now.servers.length, old.servers.length);
    for (const [j, srv] of old.servers.entries()) {
      const moved = now.servers[j]!;
      assert.deepEqual(moved.spec, LEGACY_SPECS[srv.type], 'sunucu özellikleri v1 ile aynı');
      assert.equal(moved.health, srv.health);
      assert.equal(moved.enabled, srv.enabled);
      assert.deepEqual(moved.parts, { disk: 100, fan: 100, psu: 100 });
    }
  }
  assert.equal(s.contracts.length, v1.state.contracts.length);
  assert.equal(s.contracts[0]!.customer, v1.state.contracts[0].customer);
  assert.equal(s.contracts[0]!.dailyIncome, v1.state.contracts[0].dailyIncome);
  assert.equal(s.contracts[0]!.satisfaction, v1.state.contracts[0].satisfaction);
  assert.equal(s.contracts[0]!.req.cpu, v1.state.contracts[0].req.cpu);
  assert.deepEqual([s.contracts[0]!.req.gpu, s.contracts[0]!.req.net], [0, 0], 'eski sözleşmeler yeni kaynak istemez');
  assert.equal(s.history.length, v1.state.history.length);
  assert.equal(s.history[0]!.income, v1.state.history[0].income);
  assert.equal(v1.state.temps.length, CONFIG.legacyGridW * CONFIG.oldLayout.d, 'eski kayıt dar ızgarayla kaydedilmişti');
  assert.equal(s.temps.length, CONFIG.grid.w * CONFIG.grid.d);
  assert.deepEqual(s.temps, remapTemps(v1.state.temps), 'sıcaklık haritası kare kare yeni ızgaraya taşınır');
  for (let z = 0; z < CONFIG.oldLayout.d; z++) for (let x = 0; x < CONFIG.legacyGridW; x++) assert.equal(s.temps[z * CONFIG.grid.w + x], v1.state.temps[z * CONFIG.legacyGridW + x]);
  assert.deepEqual(s.unlocked, [], 'ikinci salon kilitli başlar');
  assert.equal(s.net.legacyUplink, true);
  assert.equal(s.mode, 'kariyer');
  assert.ok(s.chronicle.some((e) => /yeni sürüme taşındı/.test(e.text)));
});

test('taşınan v1 tesisi çalışmaya devam eder: hizmet ve gelir kesilmez', () => {
  const r = parseSave(FIXTURE_V1);
  if (!r.ok) throw new Error(r.error);
  const snap = computeSnapshot(r.state);
  assert.equal(snap.service, 1, 'eski sözleşme tam hizmet almaya devam eder');
  assert.equal(snap.netProblem, null);
  assert.ok(snap.dailyIncome > 0);
  assert.ok(Object.values(snap.racks).every((rack) => rack.connected));
  const later = runTicks(r.state, TICKS_PER_DAY * 2);
  assert.equal(later.state.flags.bankrupt, false);
  assert.ok(later.state.history.at(-1)!.income > 0);
  assert.equal(later.state.offers.length, CONFIG.contracts.offerCount, 'yeni türde teklifler gelir');
  assert.ok(later.state.offers.every((o) => o.req.net > 0));
  // Taşınan oyun yeni biçimde kaydedilip yeniden yüklenebilir.
  const again = parseSave(serializeSave(later.state, 5));
  assert.ok(again.ok && again.migratedFrom === null);
  if (again.ok) assert.deepEqual(again.state, later.state);
});

test('bozuk v1 kaydı taşınmaz, anlaşılır hata verir; özgün veri değişmez', () => {
  const v1 = JSON.parse(FIXTURE_V1);
  v1.state.objects[0].servers[0].type = 'kuantum';
  const text = JSON.stringify(v1);
  const r = parseSave(text);
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /Kayıt bozuk: Bilinmeyen sunucu türü: "kuantum"/);
  assert.equal(JSON.stringify(v1), text, 'taşıma girdiyi değiştirmez');
});

test('bozuk kayıtlar anlaşılır hatayla reddedilir', () => {
  const cases: [string, string | null, RegExp][] = [
    ['boş', '', /boş/],
    ['null', null, /boş/],
    ['JSON değil', '{"app":"servercore", bozuk', /veri bozulmuş/],
    ['başka uygulama', JSON.stringify({ app: 'baska', version: 1, state: {} }), /SERVERCORE kaydı değil/],
    ['dizi', '[]', /SERVERCORE kaydı değil/],
    ['sürümsüz', JSON.stringify({ app: SAVE_APP, state: {} }), /sürümü okunamadı/],
    ['durum yok', JSON.stringify({ app: SAVE_APP, version: 2 }), /Kayıt bozuk/],
  ];
  for (const [name, text, pattern] of cases) {
    const r = parseSave(text);
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.match(r.error, pattern, name);
  }
});

test('daha yeni sürümün kaydı açılmaz ve neden söylenir', () => {
  const r = parseSave(envelope(() => undefined, CONFIG.saveVersion + 1));
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /daha yeni bir sürümüyle/);
});

test('yapısal bozukluklar yakalanır', () => {
  const broken: [string, (s: Record<string, any>) => void, RegExp][] = [
    ['para sayı değil', (s) => { s.money = 'çok'; }, /kasa/],
    ['para null (NaN kaydı)', (s) => { s.money = null; }, /kasa/],
    ['nesne listesi yok', (s) => { delete s.objects; }, /Nesne listesi/],
    ['bilinmeyen tür', (s) => { s.objects[0].type = 'ufo'; }, /Bilinmeyen nesne türü/],
    ['oda dışı', (s) => { s.objects[0].x = 99; }, /sınırlarının dışında/],
    ['üst üste', (s) => { s.objects[1].x = s.objects[0].x; s.objects[1].z = s.objects[0].z; }, /aynı kareyi/],
    ['geçersiz yön', (s) => { s.objects[0].rot = 7; }, /yönü geçersiz/],
    ['fazla sunucu', (s) => {
      const rack = s.objects.find((o: any) => o.type === 'rack_s');
      for (let i = 0; i < 9; i++) rack.servers.push({ ...structuredClone(rack.servers[0]), id: 9000 + i });
    }, /yuva sayısından fazla/],
    ['özelliği olmayan sunucu', (s) => { delete s.objects.find((o: any) => o.type === 'rack_s').servers[0].spec; }, /özellikleri eksik/],
    ['bozuk sunucu gücü', (s) => { s.objects.find((o: any) => o.type === 'rack_s').servers[0].spec.powerKw = 'çok'; }, /güç tüketimi/],
    ['çakışan kimlik', (s) => { s.objects[1].id = s.objects[0].id; }, /kimlikleri çakışıyor/],
    ['bozuk sözleşme', (s) => { s.contracts[0].req = null; }, /gereksinimi/],
    ['ters tarihli sözleşme', (s) => { s.contracts[0].endMinute = -5; }, /bitişi başlangıcından önce/],
  ];
  for (const [name, mutate, pattern] of broken) {
    const r = parseSave(envelope(mutate));
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.match(r.error, pattern, name);
  }
});

test('küçük tutarsızlıklar onarılır, oyun yine açılır', () => {
  const r = parseSave(envelope((s) => {
    s.temps = [1, 2, 3];
    s.reputation = 250;
    s.nextId = 1;
    const rack = (s.objects as any[]).find((o) => o.type === 'rack_s');
    rack.servers[0].health = 999;
    rack.servers[0].parts = { disk: -5, fan: 'x' };
    s.log = 'bozuk';
    s.history = [{ day: 'x' }, null];
    delete s.flags;
    s.company = { name: 42, color: 'gökkuşağı', logo: null };
    s.templates = [{ id: 5, name: 'Bozuk', build: { chassis: 'yok' } }, 'x'];
    s.incidents = [{ id: 1, part: 'anten', rackId: 1, serverId: 1 }, { id: 2, part: 'disk', rackId: 999999, serverId: 1 }];
    s.mission = { id: 'x' };
    s.net = { plan: 'yok-böyle-tarife' };
    s.settings = { hintLevel: 9 };
    s.power = null;
    s.mode = 'tuhaf';
  }));
  assert.ok(r.ok, r.ok ? '' : r.error);
  if (!r.ok) return;
  const s = r.state;
  assert.equal(s.temps.length, CONFIG.grid.w * CONFIG.grid.d);
  assert.equal(s.reputation, 100);
  const server = s.objects.find((o) => o.type === 'rack_s')!.servers[0]!;
  assert.equal(server.health, 100);
  assert.deepEqual(server.parts, { disk: 0, fan: 100, psu: 100 });
  const maxId = Math.max(...s.objects.flatMap((o) => [o.id, ...o.servers.map((x) => x.id)]));
  assert.ok(s.nextId > maxId, 'yeni nesneler eski kimliklerle çakışmaz');
  assert.deepEqual(s.log, []);
  assert.deepEqual(s.history, []);
  assert.equal(s.flags.bankrupt, false);
  assert.deepEqual(s.company, { name: 'Servercore Veri Merkezi', color: 'turkuaz', logo: 'katman' });
  assert.deepEqual(s.templates, []);
  assert.deepEqual(s.incidents, []);
  assert.equal(s.mission, null);
  assert.equal(s.net.plan, null);
  assert.equal(s.settings.hintLevel, 0);
  assert.equal(s.mode, 'kariyer');
  assert.ok(s.power.nextOutage > s.minute, 'kesinti takvimi yeniden kurulur');
  assert.equal(runTicks(s, 50).state.minute, s.minute + 500, 'onarılan kayıt oynanabilir');
});
