import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hireStaff, installBuild, placeObject, saveTemplate, startResearch, unlockRoom } from '../src/sim/actions';
import { PREBUILT } from '../src/sim/catalog';
import { createNewGame } from '../src/sim/engine';
import { RESEARCH } from '../src/sim/research';
import type { GameState } from '../src/sim/types';
import { GUIDE_CHAPTERS, guideProgress, guideSteps, type GuideContext } from '../src/game/guide';
import { add, must, online } from './helpers';

const CTX: GuideContext = { speed: 0, selectedRackId: null, floor: 0 };
const rich = (seed = 3): GameState => ({ ...createNewGame(seed), money: 2_000_000 });
const byId = (state: GameState, ctx: GuideContext = CTX): Record<string, ReturnType<typeof guideSteps>[number]> =>
  Object.fromEntries(guideSteps(state, ctx).map((s) => [s.id, s]));

test('rehber: dört bölüm, ilk bölüm altı temel adım; kimlikler benzersiz ve her adımın açıklaması var', () => {
  const steps = guideSteps(createNewGame(1), CTX);
  assert.equal(GUIDE_CHAPTERS.length, 4);
  assert.deepEqual(steps.filter((s) => s.chapter === 0).map((s) => s.id), ['raf', 'sunucu', 'ag', 'sogutma', 'sozlesme', 'baslat']);
  assert.equal(new Set(steps.map((s) => s.id)).size, steps.length);
  assert.ok(steps.length >= 16, `${steps.length} adım`);
  for (let c = 0; c < GUIDE_CHAPTERS.length; c++) assert.ok(steps.filter((s) => s.chapter === c).length >= 3, `bölüm ${c}`);
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i]!.chapter >= steps[i - 1]!.chapter, 'bölümler sıralı');
  for (const s of steps) {
    assert.ok(s.title.length > 5 && s.body.length > 30, s.id);
    assert.equal(s.done, false, `${s.id}: yeni oyunda hiçbir adım tamam değil`);
  }
  for (const id of ['guc', 'topla', 'arastirma', 'masa', 'ekip', 'yedek_guc', 'guvenlik', 'oda', 'ust_kat', 'sira']) assert.ok(steps.some((s) => s.id === id), id);
});

test('rehber: sıradaki adım, bölümü ve ilerleme sayıları', () => {
  let s = rich();
  let p = guideProgress(guideSteps(s, CTX));
  assert.equal(p.current?.id, 'raf');
  assert.equal(p.index, 0);
  assert.equal(p.done, 0);
  assert.equal(p.chapter, 0);
  assert.equal(p.chapterSteps.length, 6);
  assert.equal(p.chapterIndex, 0);
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  p = guideProgress(guideSteps(s, CTX));
  assert.equal(p.current?.id, 'sunucu');
  assert.equal(p.done, 1);
  assert.equal(p.chapterIndex, 1);
  assert.equal(p.total, guideSteps(s, CTX).length);
  // Hepsi tamamsa sıradaki adım yoktur.
  const all = guideSteps(s, CTX).map((step) => ({ ...step, done: true }));
  const end = guideProgress(all);
  assert.equal(end.current, null);
  assert.equal(end.done, end.total);
  assert.equal(end.chapter, GUIDE_CHAPTERS.length - 1);
});

test('temel adımlar: raf, sunucu, ağ, soğutma, sözleşme ve başlatma durumdan anlaşılır', () => {
  let s = rich();
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  const rackId = s.objects.at(-1)!.id;
  assert.equal(byId(s).raf!.done, true);
  assert.deepEqual(byId(s).sunucu!.action, { kind: 'select', id: rackId, label: 'Rafı seç' });
  assert.equal(byId(s, { ...CTX, selectedRackId: rackId }).sunucu!.action, undefined, 'raf seçiliyken düğme gerekmez');
  s = add(s, rackId, 'eco');
  assert.equal(byId(s).sunucu!.done, true);
  assert.deepEqual(byId(s).ag!.action, { kind: 'place', type: 'sw_s', label: 'Anahtar seç' });
  s = must(placeObject(s, 'sw_s', 5, 3, 0));
  assert.equal(byId(s).ag!.done, false, 'tarife seçilmeden ağ tamam değil');
  assert.deepEqual(byId(s).ag!.action, { kind: 'open', modal: 'network', label: 'Ağ penceresi' });
  s.net.plan = 'isp_s';
  assert.equal(byId(s).ag!.done, true);
  s = must(placeObject(s, 'cool_s', 4, 5, 0));
  assert.equal(byId(s).sogutma!.done, true);
  assert.equal(byId(s).sozlesme!.done, false);
  s.flags.everAccepted = true;
  assert.equal(byId(s).sozlesme!.done, true);
  assert.equal(byId(s).baslat!.done, false);
  s.flags.started = true;
  assert.equal(byId(s, { ...CTX, speed: 1 }).baslat!.done, true);
  assert.equal(guideProgress(guideSteps(s, { ...CTX, speed: 1 })).chapter, 1, 'temel bölüm bitince büyüme bölümüne geçilir');
});

test('büyüme adımları: güç ünitesi, parçalardan toplama, araştırma ve ilk hedef', () => {
  let s = rich();
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  const rackId = s.objects.at(-1)!.id;
  assert.deepEqual(byId(s).guc!.action, { kind: 'place', type: 'pdu_s', label: 'Güç ünitesi seç' });
  s = must(placeObject(s, 'pdu_s', 11, 2, 0));
  assert.equal(byId(s).guc!.done, true);
  // Hazır sunucu "toplama" sayılmaz; kendi kurduğu ya da şablon olarak sakladığı sayılır.
  s = add(s, rackId, 'eco');
  assert.equal(byId(s).topla!.done, false);
  assert.deepEqual(byId(s).topla!.action, { kind: 'builder', rackId, label: 'Toplama ekranını aç' });
  const build = PREBUILT.find((t) => t.id === 'bal')!.build;
  const built = must(installBuild(s, rackId, build, 'Benim sunucum'));
  assert.equal(byId(built).topla!.done, true);
  assert.equal(byId(must(saveTemplate(s, 'Şablonum', build))).topla!.done, true);
  assert.equal(byId(s).arastirma!.done, false);
  const first = RESEARCH.find((r) => r.requires === null)!;
  assert.equal(byId(must(startResearch(online(s), first.id))).arastirma!.done, true);
  assert.equal(byId(s).hedef!.done, false);
  assert.equal(byId({ ...s, stage: 1 }).hedef!.done, true);
  assert.deepEqual(byId(s).hedef!.action, { kind: 'open', modal: 'progress', label: 'Hedefleri aç' });
});

test('ekip ve güvenlik adımları: masa, işe alım, yedek güç ve felaket önlemi', () => {
  let s = rich();
  assert.deepEqual(byId(s).masa!.action, { kind: 'place', type: 'desk', label: 'Masa seç' });
  assert.deepEqual(byId(s).ekip!.action, { kind: 'place', type: 'desk', label: 'Önce masa seç' }, 'masa yokken işe alım düğmesi masaya götürür');
  s = must(placeObject(s, 'desk', 11, 8, 0));
  assert.equal(byId(s).masa!.done, true);
  assert.deepEqual(byId(s).ekip!.action, { kind: 'open', modal: 'facility', label: 'Ekip penceresi' });
  s = must(hireStaff(s, 'teknisyen'));
  assert.equal(byId(s).ekip!.done, true);
  assert.equal(byId(s).yedek_guc!.done, false);
  assert.equal(byId(must(placeObject(s, 'ups', 12, 2, 0))).yedek_guc!.done, true);
  assert.equal(byId(must(placeObject(s, 'gen', 12, 3, 0))).yedek_guc!.done, true);
  assert.equal(byId(s).guvenlik!.done, false);
  assert.equal(byId(must(placeObject(s, 'camera', 6, 6, 0))).guvenlik!.done, true);
  assert.equal(byId(must(placeObject(s, 'fire_sup', 6, 6, 0))).guvenlik!.done, true);
});

test('ileri adımlar: oda açma, üst kat, iki kişilik ekip ve bir rakibi geçme', () => {
  let s = rich();
  assert.deepEqual(byId(s).oda!.action, { kind: 'open', modal: 'facility', label: 'Tesis penceresi' });
  s = must(unlockRoom(s, 'sunucu2'));
  assert.equal(byId(s).oda!.done, true);
  assert.equal(byId(s).ust_kat!.done, false, 'zemin kattaki salon üst kat sayılmaz');
  assert.deepEqual(byId(s).ust_kat!.action, { kind: 'floor', floor: 1, label: '1. kata çık' });
  assert.deepEqual(byId(s, { ...CTX, floor: 1 }).ust_kat!.action, { kind: 'open', modal: 'facility', label: 'Tesis penceresi' }, 'üst kattayken düğme oda satın almaya götürür');
  s = must(unlockRoom(s, 'kat1a'));
  assert.equal(byId(s).ust_kat!.done, true);
  s = must(placeObject(s, 'desk', 11, 8, 0));
  s = must(placeObject(s, 'desk', 12, 8, 0));
  s = must(hireStaff(s, 'satis'));
  assert.equal(byId(s).ikili_ekip!.done, false);
  s = must(hireStaff(s, 'satis'));
  assert.equal(byId(s).ikili_ekip!.done, true);
  assert.equal(byId(s).sira!.done, false, 'kapasitesi olmayan tesis son sıradadır');
  // Ağa bağlı 72 çekirdek en küçük rakibi geçer.
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  s = online(add(s, s.objects.at(-1)!.id, 'bal', 3));
  assert.equal(byId(s).sira!.done, true);
});

test('rehber: geçilen adım atlanır ama tamamlanmış sayılmaz', () => {
  const steps = guideSteps(rich(), CTX);
  const p = guideProgress(steps, ['raf', 'sunucu']);
  assert.equal(p.current?.id, 'ag');
  assert.equal(p.done, 0);
  assert.equal(p.chapterIndex, 2);
  assert.equal(p.index, 2);
  assert.equal(guideProgress(steps, steps.map((s) => s.id)).current, null, 'hepsi geçilirse sıradaki adım kalmaz');
  assert.equal(guideProgress(steps, ['yok']).current?.id, 'raf', 'bilinmeyen kimlik yok sayılır');
});
