import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assemblyIssues, CABLE_IDS, CABLE_LABEL, defaultBuild, emptyAssembly, evaluateBuild, fullAssembly, LEGACY_SPECS, PSU_HEADROOM, requiredCables, suggestPsu, syncAssembly,
  toggleCable, toggleMount,
} from '../src/sim/build';
import { BOARDS, CATALOG_DISCLAIMER, CHASSIS, CPUS, DRIVES, GPUS, partName, PREBUILT, PSUS, RAMS, type BuildParts } from '../src/sim/catalog';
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

test('her kasa, işlemci ve hızlandırıcı bileşimi için yeten bir güç kaynağı vardır (yedeklisi de)', () => {
  let checked = 0;
  for (const chassis of CHASSIS) {
    for (const board of BOARDS) {
      const ram = RAMS.filter((r) => r.type === board.ramType).at(-1)!;
      for (const cpu of CPUS.filter((c) => c.socket === board.socket)) {
        for (const gpu of [null, ...GPUS]) {
          if (gpu && chassis.gpuBays === 0) continue;
          // En ağır kurulum: tüm bellek, disk ve hızlandırıcı yuvaları dolu.
          const parts = {
            chassis: chassis.id, board: board.id, cpu: cpu.id, ram: ram.id, ramCount: board.ramSlots, drive: DRIVES.at(-1)!.id, driveCount: chassis.driveBays,
            gpu: gpu ? gpu.id : null, gpuCount: gpu ? chassis.gpuBays : 0, cooling: 'cool_liq',
          };
          const enough = PSUS.filter((psu) => evaluateBuild({ ...parts, psu: psu.id }, 'deneme').ok);
          const what = `${chassis.id} + ${cpu.id} + ${parts.gpuCount} × ${gpu?.id ?? 'hızlandırıcı yok'}`;
          assert.ok(enough.length > 0, `${what}: hiçbir güç kaynağı yetmiyor`);
          assert.ok(enough.some((psu) => psu.redundant), `${what}: yeten yedekli güç kaynağı yok`);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 40);
});

test('güç kaynakları çeşitlidir: küçükten büyüğe, yedekli ve yüksek verimli seçenekler', () => {
  assert.ok(PSUS.length >= 10, `en az on seçenek (${PSUS.length})`);
  assert.equal(new Set(PSUS.map((p) => p.id)).size, PSUS.length);
  assert.ok(PSUS.filter((p) => p.redundant).length >= 4, 'en az dört yedekli seçenek');
  assert.ok(PSUS.some((p) => p.efficiency >= 0.96), 'yüksek verimli (titanyum) seçenek');
  assert.ok(Math.max(...PSUS.map((p) => p.capacityKw)) >= 4.8, 'dört büyük hızlandırıcıyı taşıyan seçenek');
  for (const psu of PSUS) assert.ok(psu.price > 0 && psu.efficiency > 0.85 && psu.efficiency < 1 && psu.capacityKw > 0, psu.id);
  // Aynı türde (yedekli / yedeksiz, standart verim) büyük kaynak daha pahalıdır.
  for (const redundant of [false, true]) {
    const line = PSUS.filter((p) => p.redundant === redundant && p.efficiency < 0.96).sort((a, b) => a.capacityKw - b.capacityKw);
    for (let i = 1; i < line.length; i++) assert.ok(line[i]!.price > line[i - 1]!.price, `${line[i]!.id} > ${line[i - 1]!.id}`);
  }
});

test('uygun güç kaynağı önerisi: sistemi taşıyan en ucuz kaynağı bulur', () => {
  const heavy = { ...defaultBuild(), chassis: 'c4u', board: 'b_am5', cpu: 'cpu_am64', ram: 'ram5_64', ramCount: 8, drive: 'ssd4', driveCount: 4, gpu: 'gpu_l', gpuCount: 4, psu: 'psu045' };
  assert.equal(evaluateBuild(heavy, 'ağır').ok, false, 'küçük güç kaynağı yetmez');
  const pick = suggestPsu(heavy);
  assert.ok(pick, 'bir öneri vardır');
  const fixed = evaluateBuild({ ...heavy, psu: pick!.id }, 'ağır');
  assert.equal(fixed.ok, true, fixed.issues.map((i) => i.text).join(' '));
  const cheaper = PSUS.filter((p) => p.price < pick!.price && evaluateBuild({ ...heavy, psu: p.id }, 'ağır').ok);
  assert.deepEqual(cheaper, [], 'daha ucuz yeterli kaynak yoktur');
  assert.equal(suggestPsu(heavy, true)!.redundant, true, 'istenirse yedekli önerir');
  const light = defaultBuild();
  assert.equal(suggestPsu(light)!.id, 'psu045', 'küçük sisteme en küçük kaynak yeter');
});

test('montaj: anakart, işlemci ve güç kaynağı takılmadan, kablolar bağlanmadan sunucu tamamlanmaz', () => {
  const build = { ...base(), gpu: 'gpu_m', gpuCount: 2, psu: 'psu16' };
  assert.deepEqual(requiredCables(build), ['mb', 'cpu', 'drive', 'gpu']);
  assert.deepEqual(requiredCables({ ...build, gpu: null, gpuCount: 0 }), ['mb', 'cpu', 'drive'], 'hızlandırıcı yoksa hızlandırıcı kablosu gerekmez');
  for (const id of CABLE_IDS) assert.ok(CABLE_LABEL[id].length > 5);

  const full = fullAssembly(build);
  assert.deepEqual(full, { board: true, cpu: true, psu: true, cables: ['mb', 'cpu', 'drive', 'gpu'] });
  assert.deepEqual(assemblyIssues(build, full), [], 'tam montajda eksik yoktur');

  const empty = emptyAssembly();
  assert.deepEqual(empty, { board: false, cpu: false, psu: false, cables: [] });
  const issues = assemblyIssues(build, empty);
  assert.deepEqual(issues.map((i) => i.part), ['board', 'cpu', 'psu', 'cable', 'cable', 'cable', 'cable']);
  assert.match(issues[0]!.text, /Anakart takılı değil/);
  assert.match(issues.at(-1)!.text, /Ekran kartı güç kablosu/);

  const oneMissing = assemblyIssues(build, { ...full, cables: ['mb', 'cpu', 'drive'] });
  assert.equal(oneMissing.length, 1);
  assert.equal(oneMissing[0]!.part, 'cable');
});

test('montaj adımları: parça sökülünce ona bağlı parçalar ve kablolar da ayrılır', () => {
  const build = { ...base(), gpu: 'gpu_m', gpuCount: 1, psu: 'psu16' };
  const full = fullAssembly(build);
  // İşlemci anakarta takılır: anakart yokken işlemci takılamaz.
  assert.equal(toggleMount(build, emptyAssembly(), 'cpu').ok, false);
  const withBoard = toggleMount(build, emptyAssembly(), 'board');
  assert.ok(withBoard.ok && withBoard.assembly.board);
  const withCpu = toggleMount(build, withBoard.ok ? withBoard.assembly : emptyAssembly(), 'cpu');
  assert.ok(withCpu.ok && withCpu.assembly.cpu);
  // İşlemci takılıyken anakart sökülemez.
  const stuck = toggleMount(build, full, 'board');
  assert.equal(stuck.ok, false);
  if (!stuck.ok) assert.match(stuck.reason, /Önce işlemciyi sök/);
  // İşlemci sökülünce işlemci güç kablosu ayrılır.
  const noCpu = toggleMount(build, full, 'cpu');
  assert.ok(noCpu.ok && !noCpu.assembly.cpu);
  if (noCpu.ok) assert.deepEqual(noCpu.assembly.cables, ['mb', 'drive', 'gpu']);
  // Güç kaynağı sökülünce bütün kablolar ayrılır.
  const noPsu = toggleMount(build, full, 'psu');
  assert.ok(noPsu.ok && !noPsu.assembly.psu);
  if (noPsu.ok) assert.deepEqual(noPsu.assembly.cables, []);

  // Kablo: güç kaynağı ve hedef parça takılı olmalı.
  const noPower = toggleCable(build, { ...full, psu: false, cables: [] }, 'mb');
  assert.equal(noPower.ok, false);
  if (!noPower.ok) assert.match(noPower.reason, /güç kaynağı/i);
  assert.equal(toggleCable(build, { board: true, cpu: false, psu: true, cables: [] }, 'cpu').ok, false, 'işlemci yokken işlemci kablosu takılmaz');
  assert.equal(toggleCable({ ...build, gpu: null, gpuCount: 0 }, fullAssembly({ ...build, gpu: null, gpuCount: 0 }), 'gpu').ok, false, 'hızlandırıcı yokken kablosu takılmaz');
  const plugged = toggleCable(build, { board: true, cpu: true, psu: true, cables: [] }, 'gpu');
  assert.ok(plugged.ok);
  if (plugged.ok) assert.deepEqual(plugged.assembly.cables, ['gpu']);
  const unplugged = toggleCable(build, full, 'gpu');
  assert.ok(unplugged.ok);
  if (unplugged.ok) assert.deepEqual(unplugged.assembly.cables, ['mb', 'cpu', 'drive']);

  // Yapılandırma değişince artık gerekmeyen kablolar düşer.
  assert.deepEqual(syncAssembly({ ...build, gpu: null, gpuCount: 0 }, full).cables, ['mb', 'cpu', 'drive']);
});

test('işlemci çeşitliliği: iki platformda da geniş seçenek; ucuz-tüketen ve pahalı-verimli modeller var', () => {
  assert.ok(CPUS.length >= 20, `en az 20 işlemci (${CPUS.length})`);
  assert.equal(new Set(CPUS.map((c) => c.id)).size, CPUS.length, 'kimlikler benzersiz');
  assert.equal(new Set(CPUS.map((c) => c.name.real)).size, CPUS.length, 'adlar benzersiz');
  for (const socket of ['AM', 'IN'] as const) {
    const list = CPUS.filter((c) => c.socket === socket);
    assert.ok(list.length >= 10, `${socket}: en az 10 model (${list.length})`);
    assert.ok(new Set(list.map((c) => c.cores)).size >= 6, `${socket}: en az 6 farklı çekirdek sayısı`);
    assert.ok(Math.max(...list.map((c) => c.cores)) >= 4 * Math.min(...list.map((c) => c.cores)), 'küçükten büyüğe');
    // Aynı çekirdek sayısında bir takas: biri ucuz ama çok tüketir, öteki pahalı ama az tüketir.
    const trade = list.some((a) => list.some((b) => a.cores === b.cores && a.price < b.price && a.powerKw > b.powerKw));
    assert.ok(trade, `${socket}: fiyat / tüketim takası sunan iki model`);
    const board = BOARDS.find((b) => b.socket === socket)!;
    const ram = RAMS.find((r) => r.type === board.ramType)!;
    for (const cpu of list) {
      assert.ok(cpu.cores > 0 && cpu.price > 0 && cpu.powerKw > 0 && cpu.note.length > 5, cpu.id);
      const build = { ...base(), board: board.id, cpu: cpu.id, ram: ram.id };
      const psu = suggestPsu(build);
      assert.ok(psu, `${cpu.id}: yeten bir güç kaynağı var`);
      const r = evaluateBuild({ ...build, psu: psu!.id }, cpu.id);
      assert.deepEqual(r.issues, [], `${cpu.id} kendi platformunun anakartında sorunsuz çalışır`);
      assert.equal(r.spec.cpu, cpu.cores);
    }
  }
  // Eski kayıtların ve hazır sunucuların kullandığı işlemciler yerinde.
  for (const id of ['cpu_am8', 'cpu_am24', 'cpu_am64', 'cpu_in8', 'cpu_in20', 'cpu_in56']) assert.ok(CPUS.some((c) => c.id === id), id);
});
