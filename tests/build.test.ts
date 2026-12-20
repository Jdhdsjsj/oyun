import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultBuild, evaluateBuild, LEGACY_SPECS, PSU_HEADROOM } from '../src/sim/build';
import { CATALOG_DISCLAIMER, CPUS, GPUS, partName, PREBUILT, type BuildParts } from '../src/sim/catalog';
import { deleteTemplate, fillRack, installBuild, installTemplate, placeObject, saveTemplate, templateSpec } from '../src/sim/actions';
import { computeSnapshot, createNewGame } from '../src/sim/engine';
import type { GameState } from '../src/sim/types';
import { contract, must, online, SPEC } from './helpers';

const base = (): BuildParts => ({ chassis: 'c2u', board: 'b_am5', cpu: 'cpu_am24', ram: 'ram5_32', ramCount: 4, drive: 'ssd4', driveCount: 2, gpu: null, gpuCount: 0, psu: 'psu08', cooling: null });

function withRack(money = 200_000): { state: GameState; rackId: number } {
  const state = must(placeObject(online({ ...createNewGame(2), money }), 'rack_s', 3, 3, 0));
  return { state, rackId: state.objects.at(-1)!.id };
}

test('uyumlu parçalarla sunucu oluşur; özellikler parçaların toplamıdır', () => {
  const r = evaluateBuild(base(), 'Deneme');
  assert.equal(r.ok, true);
  assert.deepEqual(r.issues, []);
  assert.equal(r.spec.cpu, 24);
  assert.equal(r.spec.ram, 4 * 32);
  assert.equal(r.spec.storage, 8);
  assert.equal(r.spec.gpu, 0);
  assert.equal(r.spec.slots, 2);
  assert.equal(r.spec.price, 320 + 380 + 900 + 4 * 150 + 2 * 390 + 160);
  assert.ok(Math.abs(r.spec.powerKw - r.loadKw / 0.92) < 0.001, 'prizden çekilen güç = yük / güç kaynağı verimi');
  assert.equal(r.spec.name, 'Deneme');
});

test('hazır sunucuların hepsi kendi kurallarına göre uyumludur', () => {
  for (const t of PREBUILT) assert.equal(evaluateBuild(t.build, t.name).ok, true, t.name);
  assert.ok(SPEC.gpu.gpu > 0 && SPEC.sto.storage > SPEC.bal.storage && SPEC.perf.cpu > SPEC.bal.cpu);
  assert.equal(evaluateBuild(defaultBuild(), 'x').ok, true);
});

test('uyumsuz işlemci/anakart Türkçe açıklanır', () => {
  const r = evaluateBuild({ ...base(), cpu: 'cpu_in20' }, 'x', true);
  assert.equal(r.ok, false);
  assert.match(r.issues.find((i) => i.part === 'cpu')!.text, /İşlemci bu anakarta takılamaz.*Intel platformu.*AMD platformu/);
  const fict = evaluateBuild({ ...base(), cpu: 'cpu_in20' }, 'x', false);
  assert.match(fict.issues[0]!.text, /Boreal platformu.*Atlas platformu/, 'kurgusal ad setinde marka adı geçmez');
});

test('bellek türü ve yuva sayısı denetlenir', () => {
  const type = evaluateBuild({ ...base(), ram: 'ram4_32' }, 'x');
  assert.match(type.issues.find((i) => i.part === 'ram')!.text, /DDR4.*yalnızca DDR5/);
  const many = evaluateBuild({ ...base(), board: 'b_am4', ram: 'ram4_32', ramCount: 9 }, 'x');
  assert.match(many.issues.find((i) => i.part === 'ram')!.text, /8 bellek yuvası var; 9 modül sığmaz/);
});

test('kasa disk ve hızlandırıcı yuvalarını sınırlar', () => {
  const drives = evaluateBuild({ ...base(), chassis: 'c1u', driveCount: 5 }, 'x');
  assert.match(drives.issues.find((i) => i.part === 'drive')!.text, /4 disk yuvası var; 5 disk sığmaz/);
  const gpu1u = evaluateBuild({ ...base(), chassis: 'c1u', gpu: 'gpu_s', gpuCount: 1, psu: 'psu16' }, 'x');
  assert.match(gpu1u.issues.find((i) => i.part === 'gpu')!.text, /Bu kasa hızlandırıcı almaz/);
  const gpu3 = evaluateBuild({ ...base(), gpu: 'gpu_s', gpuCount: 3, psu: 'psu16' }, 'x');
  assert.match(gpu3.issues.find((i) => i.part === 'gpu')!.text, /2 hızlandırıcı yuvası var; 3 tane sığmaz/);
});

test('yetersiz güç kaynağı açıklanır; yeterli olanla sorun kalkar', () => {
  const build = { ...base(), cpu: 'cpu_am64', gpu: 'gpu_m', gpuCount: 2 };
  const weak = evaluateBuild(build, 'x');
  const issue = weak.issues.find((i) => i.part === 'psu')!;
  assert.match(issue.text, /Güç kaynağı yetersiz: sistem \d+ W çekiyor.*kaynak 800 W/);
  assert.ok(weak.loadKw * PSU_HEADROOM > 0.8);
  assert.equal(evaluateBuild({ ...build, psu: 'psu24r' }, 'x').ok, true);
  assert.equal(evaluateBuild({ ...build, psu: 'psu24r' }, 'x').spec.redundantPsu, true);
});

test('parça seçimi kapasite, güç ve ısıya yansır: GPU ve ek soğutma', () => {
  const plain = evaluateBuild({ ...base(), psu: 'psu16' }, 'x').spec;
  const gpu = evaluateBuild({ ...base(), psu: 'psu16', gpu: 'gpu_m', gpuCount: 2 }, 'x').spec;
  const cooled = evaluateBuild({ ...base(), psu: 'psu16', gpu: 'gpu_m', gpuCount: 2, cooling: 'cool_liq' }, 'x').spec;
  assert.equal(gpu.gpu, 2 * GPUS.find((g) => g.id === 'gpu_m')!.units);
  assert.ok(gpu.powerKw > plain.powerKw + 0.5);
  assert.ok(gpu.heatFactor > plain.heatFactor, 'hızlandırıcı ısıyı artırır');
  assert.ok(cooled.heatFactor < gpu.heatFactor, 'sıvı soğutma ısıyı azaltır');
  assert.ok(cooled.price > gpu.price);
  assert.equal(evaluateBuild({ ...base(), drive: 'hdd16' }, 'x').spec.hdd, true);
});

test('toplanan sunucu rafa takılınca değerleri oyuna yansır', () => {
  const { state, rackId } = withRack();
  const build = { ...base(), psu: 'psu16', gpu: 'gpu_m', gpuCount: 2 };
  const spec = evaluateBuild(build, 'YZ Düğümü').spec;
  let s = must(installBuild(state, rackId, build, 'YZ Düğümü'));
  assert.equal(s.money, state.money - spec.price);
  s = { ...s, contracts: [contract(1, { cpu: spec.cpu, gpu: spec.gpu, ram: 16, storage: 1, net: 5 }, 900, 9, { profile: 'ai' })] };
  const snap = computeSnapshot(s);
  assert.equal(snap.nominal.cpu, spec.cpu);
  assert.equal(snap.nominal.gpu, spec.gpu);
  assert.equal(snap.nominal.ram, spec.ram);
  assert.equal(snap.load, 1);
  assert.ok(Math.abs(snap.power.serversKw - spec.powerKw) < 1e-9, 'tam yükte etiket gücünü çeker');
  assert.ok(Math.abs(snap.heatKw - spec.powerKw * spec.heatFactor) < 1e-9, 'ısı = güç × ısı çarpanı');
  assert.equal(s.objects.at(-1)!.servers[0]!.first, true, 'ilk sunucu işaretlenir');
});

test('uyumsuz sistem satın alınamaz ve neden söylenir; raf doluyken de alınamaz', () => {
  const { state, rackId } = withRack();
  const bad = installBuild(state, rackId, { ...base(), cpu: 'cpu_in8' }, 'x');
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.reason, /Bu sistem toplanamaz: İşlemci bu anakarta takılamaz/);
  let s = must(installBuild(state, rackId, base(), 'A'));
  s = must(installBuild(s, rackId, base(), 'B'));
  const full = installBuild(s, rackId, base(), 'C');
  assert.equal(full.ok, false);
  if (!full.ok) assert.match(full.reason, /boş yuva yok/);
  assert.equal(s.objects.at(-1)!.servers.length, 2);
});

test('şablon: kaydet, tek tıkla ve toplu kur, rafı doldur, sil', () => {
  const { state, rackId } = withRack();
  let s = must(saveTemplate(state, 'Web Düğümü', { ...base(), chassis: 'c1u' }));
  assert.equal(s.templates.length, 1);
  const ref = `t${s.templates[0]!.id}`;
  const spec = templateSpec(s, ref)!;
  assert.equal(spec.name, 'Web Düğümü');
  assert.equal(spec.slots, 1);
  s = must(installTemplate(s, rackId, ref, 3));
  assert.equal(s.objects.at(-1)!.servers.length, 3);
  assert.equal(s.money, state.money - 3 * spec.price, 'toplu alım toplam bedeli düşer');
  const tooMany = installTemplate(s, rackId, ref, 2);
  assert.equal(tooMany.ok, false);
  if (!tooMany.ok) assert.match(tooMany.reason, /2 sunucu 2 yuva ister, 1 yuva boş/);
  s = must(fillRack(s, rackId, ref));
  assert.equal(s.objects.at(-1)!.servers.length, 4);
  assert.equal(fillRack(s, rackId, ref).ok, false);

  assert.equal(saveTemplate(s, 'Bozuk', { ...base(), cpu: 'cpu_in8' }).ok, false, 'uyumsuz sistem şablon olamaz');
  const after = must(deleteTemplate(s, s.templates[0]!.id));
  assert.equal(after.templates.length, 0);
  assert.equal(after.objects.at(-1)!.servers.length, 4, 'şablon silinince takılı sunucular kalır');
  assert.equal(installTemplate(after, rackId, ref).ok, false);
  assert.equal(templateSpec(after, 'eco')!.name, 'Ekonomik Sunucu');
});

test('rafı doldur bütçeyle de sınırlıdır', () => {
  const { state, rackId } = withRack(1500 + SPEC.eco.price * 2 + 10);
  const s = must(fillRack(state, rackId, 'eco'));
  assert.equal(s.objects.at(-1)!.servers.length, 2);
  assert.ok(s.money < SPEC.eco.price);
});

test('katalog: iki ad seti, veri odaklı yapı ve uyarı metni', () => {
  const cpu = CPUS.find((c) => c.id === 'cpu_am24')!;
  assert.match(partName(cpu.name, true), /AMD EPYC/);
  assert.doesNotMatch(partName(cpu.name, false), /AMD|Intel|NVIDIA|Samsung|Seagate|Western/);
  assert.match(CATALOG_DISCLAIMER, /gerçek ürün özellikleri değildir/);
  assert.match(CATALOG_DISCLAIMER, /sponsorlukları yoktur/);
  assert.equal(LEGACY_SPECS.eco!.cpu, 8);
});
