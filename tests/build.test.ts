import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assemblyIssues, buildCpuCount, CABLE_IDS, CABLE_LABEL, clickCpuSocket, defaultBuild, emptyAssembly, evaluateBuild, fullAssembly, gpuCapacity, gpuHint, LEGACY_SPECS, mountLabel, PSU_HEADROOM, requiredCables,
  specFromTemplate, suggestPsu, syncAssembly, toggleCable, toggleMount, withBoard, withCpuCount,
} from '../src/sim/build';
import { parseSave, serializeSave } from '../src/sim/save';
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

test('kasa disk ve ekran kartı yuvalarını sınırlar', () => {
  const drives = evaluateBuild({ ...base(), chassis: 'c1u', driveCount: 5 }, 'x');
  assert.match(drives.issues.find((i) => i.part === 'drive')!.text, /4 disk yuvası var; 5 disk sığmaz/);
  const gpu1u = evaluateBuild({ ...base(), chassis: 'c1u', gpu: 'gpu_s', gpuCount: 1, psu: 'psu16' }, 'x');
  assert.match(gpu1u.issues.find((i) => i.part === 'gpu')!.text, /Bu kasa ekran kartı almaz/);
  const gpu3 = evaluateBuild({ ...base(), gpu: 'gpu_s', gpuCount: 3, psu: 'psu16' }, 'x');
  assert.match(gpu3.issues.find((i) => i.part === 'gpu')!.text, /2 ekran kartı yeri var; 3 tane sığmaz/);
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
  assert.ok(gpu.heatFactor > plain.heatFactor, 'ekran kartı ısıyı artırır');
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

test('her kasa, anakart, işlemci ve ekran kartı bileşimi için yeten bir güç kaynağı vardır (yedeklisi de)', () => {
  let checked = 0;
  for (const chassis of CHASSIS) {
    for (const board of BOARDS) {
      if (chassis.slots < (board.minSlots ?? 1)) continue;
      const ram = RAMS.filter((r) => r.type === board.ramType).at(-1)!;
      for (const cpu of CPUS.filter((c) => c.socket === board.socket)) {
        for (const gpu of [null, ...GPUS]) {
          if (gpu && chassis.gpuBays === 0) continue;
          // En ağır kurulum: tüm bellek ve disk yuvaları dolu; kasanın ve anakartın aldığı kadar ekran kartı.
          const parts = {
            chassis: chassis.id, board: board.id, cpu: cpu.id, cpuCount: board.cpuSockets, ram: ram.id, ramCount: board.ramSlots, drive: DRIVES.at(-1)!.id, driveCount: chassis.driveBays,
            gpu: gpu ? gpu.id : null, gpuCount: gpu ? Math.min(chassis.gpuBays, board.gpuSlots) : 0, cooling: 'cool_liq',
          };
          const enough = PSUS.filter((psu) => evaluateBuild({ ...parts, psu: psu.id }, 'deneme').ok);
          const what = `${chassis.id} + ${board.id} + ${parts.cpuCount} × ${cpu.id} + ${parts.gpuCount} × ${gpu?.id ?? 'ekran kartı yok'}`;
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
  assert.ok(Math.max(...PSUS.map((p) => p.capacityKw)) >= 4.8, 'dört büyük ekran kartını taşıyan seçenek');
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
  assert.deepEqual(requiredCables({ ...build, gpu: null, gpuCount: 0 }), ['mb', 'cpu', 'drive'], 'ekran kartı yoksa ekran kartı kablosu gerekmez');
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
  assert.equal(toggleCable({ ...build, gpu: null, gpuCount: 0 }, fullAssembly({ ...build, gpu: null, gpuCount: 0 }), 'gpu').ok, false, 'ekran kartı yokken kablosu takılmaz');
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


// ---------------------------------------------------------------------------------------------
// Çok işlemcili anakartlar
// ---------------------------------------------------------------------------------------------

const dual = (): BuildParts => ({ chassis: 'c2u', board: 'b_am5d', cpu: 'cpu_am24', cpuCount: 2, ram: 'ram5_32', ramCount: 4, drive: 'ssd4', driveCount: 2, gpu: null, gpuCount: 0, psu: 'psu12', cooling: null });

test('çok işlemcili anakartlar: iki platformda çift yuvalı, Intel platformunda dört yuvalı model var; eski anakartlar tek yuvalı kalır', () => {
  for (const id of ['b_am4', 'b_am5', 'b_in4', 'b_in5']) assert.equal(BOARDS.find((b) => b.id === id)!.cpuSockets, 1, id);
  assert.deepEqual(BOARDS.slice(0, 4).map((b) => b.id), ['b_am4', 'b_am5', 'b_in4', 'b_in5'], 'eski anakartların sırası ve kimliği değişmez');
  assert.deepEqual(BOARDS.slice(0, 4).map((b) => b.price), [180, 380, 170, 400]);
  for (const socket of ['AM', 'IN'] as const) {
    for (const ramType of ['DDR4', 'DDR5'] as const) {
      const two = BOARDS.find((b) => b.socket === socket && b.ramType === ramType && b.cpuSockets === 2);
      const one = BOARDS.find((b) => b.socket === socket && b.ramType === ramType && b.cpuSockets === 1)!;
      assert.ok(two, `${socket} ${ramType}: çift işlemcili anakart`);
      assert.ok(two.price > one.price * 1.8, 'çift yuvalı anakart tek yuvalının iki katından pahalıdır');
      assert.ok(two.ramSlots > one.ramSlots, 'daha çok bellek yuvası');
    }
  }
  const quad = BOARDS.filter((b) => b.cpuSockets === 4);
  assert.ok(quad.length >= 1);
  assert.ok(quad.every((b) => b.socket === 'IN'), 'dört yuvalı anakart yalnızca Intel platformunda');
  assert.ok(quad.every((b) => (b.minSlots ?? 1) >= 2), 'dört yuvalı anakart ince kasaya sığmaz');
  assert.equal(new Set(BOARDS.map((b) => b.id)).size, BOARDS.length);
  for (const b of BOARDS) {
    assert.ok([1, 2, 4].includes(b.cpuSockets), b.id);
    assert.ok(b.cpuSockets === 1 || /çift|dört/i.test(b.name.real), `${b.id}: adı yuva sayısını söyler (${b.name.real})`);
  }
  assert.ok(Math.max(...BOARDS.map((b) => b.cpuSockets)) === 4);
});

test('işlemci sayısı kapasiteyi, işlemci fiyatını ve işlemci gücünü çarpar', () => {
  const one = evaluateBuild({ ...dual(), cpuCount: 1 }, 'Tek');
  const two = evaluateBuild(dual(), 'Çift');
  assert.equal(one.ok, true);
  assert.equal(two.ok, true, JSON.stringify(two.issues));
  assert.equal(one.spec.cpu, 24);
  assert.equal(two.spec.cpu, 48);
  const cpu = CPUS.find((c) => c.id === 'cpu_am24')!;
  assert.equal(two.spec.price - one.spec.price, cpu.price);
  assert.ok(Math.abs(two.loadKw - one.loadKw - cpu.powerKw) < 1e-9, 'ikinci işlemci kendi gücü kadar yük ekler');
  assert.equal(two.spec.ram, one.spec.ram, 'bellek değişmez');
  assert.equal(two.spec.build?.cpuCount, 2);
  // Dört işlemci
  const four = evaluateBuild({ ...dual(), board: 'b_in5q', cpu: 'cpu_in24', cpuCount: 4, psu: 'psu32' }, 'Dörtlü');
  assert.equal(four.ok, true, JSON.stringify(four.issues));
  assert.equal(four.spec.cpu, 4 * CPUS.find((c) => c.id === 'cpu_in24')!.cores);
  // Çok yuvalı anakartın kendisi de biraz daha çok tüketir.
  const single = evaluateBuild({ ...dual(), board: 'b_am5', cpuCount: 1 }, 'x');
  assert.ok(one.loadKw > single.loadKw, 'çift yuvalı anakart tek işlemciyle de biraz daha çok çeker');
  assert.ok(one.loadKw - single.loadKw < 0.1);
});

test('işlemci sayısı anakartın yuvalarını aşamaz; dört işlemcili anakart 1U kasaya sığmaz', () => {
  const tooMany = evaluateBuild({ ...dual(), board: 'b_am5', cpuCount: 2 }, 'x');
  assert.equal(tooMany.ok, false);
  const issue = tooMany.issues.find((i) => i.part === 'cpu');
  assert.ok(issue, 'işlemci sorunu bildirilir');
  assert.match(issue.text, /tek işlemci yuvası/, issue.text);
  assert.match(issue.text, /çift ya da dört işlemcili/, 'ne yapılacağını söyler');
  const three = evaluateBuild({ ...dual(), cpuCount: 3 }, 'x');
  assert.match(three.issues.find((i) => i.part === 'cpu')!.text, /2 işlemci yuvası var; 3/);
  const thin = evaluateBuild({ ...dual(), chassis: 'c1u', board: 'b_in5q', cpu: 'cpu_in24', cpuCount: 2, driveCount: 1, psu: 'psu16' }, 'x');
  assert.equal(thin.ok, false);
  assert.match(thin.issues.find((i) => i.part === 'board')!.text, /2U/);
  assert.equal(evaluateBuild({ ...dual(), chassis: 'c2u', board: 'b_in5q', cpu: 'cpu_in24', cpuCount: 2, psu: 'psu16' }, 'x').ok, true);
  // Çift işlemcili anakart ince kasaya da sığar.
  assert.equal(evaluateBuild({ ...dual(), chassis: 'c1u', driveCount: 1 }, 'x').ok, true);
  // Geçersiz sayılar tek işlemciye çekilir.
  for (const bad of [0, -3, Number.NaN, 1.4]) assert.equal(evaluateBuild({ ...dual(), cpuCount: bad }, 'x').spec.cpu, 24, String(bad));
});

test('işlemci sayısı yazmayan eski kurulumlar tek işlemcilidir ve özellikleri değişmez', () => {
  const old = base();
  assert.equal('cpuCount' in old, false);
  const r = evaluateBuild(old, 'Eski');
  assert.equal(r.spec.cpu, 24);
  assert.equal('cpuCount' in r.spec.build!, false, 'tek işlemcili kurulumun kaydı eskisiyle aynı biçimdedir');
  assert.deepEqual(evaluateBuild({ ...old, cpuCount: 1 }, 'Eski').spec, r.spec);
  // Hazır sunucuların değerleri değişmedi.
  const prebuilt = Object.fromEntries(PREBUILT.map((t) => [t.id, specFromTemplate(t)]));
  assert.equal(prebuilt.eco!.cpu, 8);
  assert.equal(prebuilt.bal!.cpu, 24);
  assert.equal(prebuilt.perf!.cpu, 64);
  for (const t of PREBUILT) assert.equal('cpuCount' in specFromTemplate(t).build!, false, t.id);
});

test('çok işlemcili kurulum için uygun güç kaynağı önerilir; en ağır dört işlemcili kuruluma yeten kaynak vardır', () => {
  const one = suggestPsu({ ...dual(), cpu: 'cpu_am96', cpuCount: 1 })!;
  const two = suggestPsu({ ...dual(), cpu: 'cpu_am96', cpuCount: 2 })!;
  assert.ok(two.capacityKw > one.capacityKw, `${one.id} → ${two.id}`);
  assert.equal(evaluateBuild({ ...dual(), cpu: 'cpu_am96', cpuCount: 2, psu: two.id }, 'x').ok, true);
  const heavy: BuildParts = { chassis: 'c4u', board: 'b_in5q', cpu: 'cpu_in56', cpuCount: 4, ram: 'ram5_64', ramCount: 32, drive: 'ssd4', driveCount: 8, gpu: GPUS.at(-1)!.id, gpuCount: 4, psu: 'psu045', cooling: 'cool_liq' };
  const psu = suggestPsu(heavy);
  assert.ok(psu, 'en ağır kuruluma yeten güç kaynağı var');
  assert.ok(suggestPsu(heavy, true), 'yedeklisi de var');
  assert.equal(evaluateBuild({ ...heavy, psu: psu.id }, 'x').ok, true);
});

test('çok işlemcili sunucu rafa takılır, kapasiteye yansır ve kayıttan aynen döner', () => {
  const { state, rackId } = withRack(500_000);
  const built = must(installBuild(state, rackId, dual(), 'Çift İşlemcili'));
  const server = built.objects.find((o) => o.id === rackId)!.servers[0]!;
  assert.equal(server.spec.cpu, 48);
  assert.equal(server.spec.build?.cpuCount, 2);
  assert.equal(state.money - built.money, evaluateBuild(dual(), 'x').spec.price);
  assert.equal(computeSnapshot(built).nominal.cpu, 48);
  const loaded = parseSave(serializeSave(built));
  assert.ok(loaded.ok);
  const again = loaded.state.objects.find((o) => o.id === rackId)!.servers[0]!;
  assert.deepEqual(again.spec, server.spec);
  // Şablon olarak saklanan çift işlemcili kurulum da aynı kalır.
  const saved = must(saveTemplate(built, 'Çiftli', dual()));
  const reloaded = parseSave(serializeSave(saved));
  assert.ok(reloaded.ok);
  assert.equal(reloaded.state.templates.at(-1)!.build.cpuCount, 2);
  // İşlemci sayısı yazmayan eski kayıt tek işlemcili okunur.
  const raw = JSON.parse(serializeSave(built)) as { state: { objects: { id: number; servers: { spec: { build: Record<string, unknown> } }[] }[] } };
  delete raw.state.objects.find((o) => o.id === rackId)!.servers[0]!.spec.build.cpuCount;
  const old = parseSave(JSON.stringify(raw));
  assert.ok(old.ok);
  assert.equal('cpuCount' in old.state.objects.find((o) => o.id === rackId)!.servers[0]!.spec.build!, false);
});

test('anakart değişince işlemci sayısı yeni anakartın yuvalarına sığdırılır; sayı 1 ise alan yazılmaz', () => {
  const four: BuildParts = { ...dual(), board: 'b_in5q', cpu: 'cpu_in24', cpuCount: 4 };
  assert.equal(withBoard(four, 'b_in5d').cpuCount, 2, 'dört işlemci çift yuvalı anakartta ikiye iner');
  const single = withBoard(four, 'b_in5');
  assert.equal(single.board, 'b_in5');
  assert.equal('cpuCount' in single, false, 'tek yuvalı anakartta alan kalkar');
  assert.equal(withBoard(dual(), 'b_in5q').cpuCount, 2, 'daha çok yuvalı anakartta sayı korunur');
  assert.equal(withBoard(dual(), 'yok').board, 'yok', 'bilinmeyen anakartta sayı tek işlemciye iner');
  assert.equal('cpuCount' in withBoard(dual(), 'yok'), false);
  assert.deepEqual(four, { ...dual(), board: 'b_in5q', cpu: 'cpu_in24', cpuCount: 4 }, 'girdi değişmez');
  // İşlemci sayısını doğrudan ayarlama
  assert.equal(withCpuCount(dual(), 1).cpuCount, undefined);
  assert.equal(withCpuCount({ ...dual(), cpuCount: 1 }, 2).cpuCount, 2);
  assert.equal(withCpuCount(dual(), 9).cpuCount, 2, 'anakartın yuvalarını aşmaz');
  assert.equal(withCpuCount(dual(), 0).cpuCount, undefined, 'en az bir işlemci');
});

test('işlemci yuvasına tıklama: boş yuva işlemci ekler, dolu yuva çıkarır; son işlemci sökülür', () => {
  const build: BuildParts = { ...dual(), cpuCount: 1 };
  const mounted = { ...emptyAssembly(), board: true, cpu: true, psu: true, cables: ['mb', 'cpu'] as ('mb' | 'cpu')[] };
  // Takılı değilken: tıklama işlemcileri takar (anakart yoksa nedenini söyler).
  const blocked = clickCpuSocket(build, emptyAssembly(), 0, false);
  assert.equal(blocked.ok, false);
  const first = clickCpuSocket(build, { ...emptyAssembly(), board: true }, 0, false);
  assert.ok(first.ok);
  assert.equal(first.assembly.cpu, true);
  assert.equal(buildCpuCount(first.build), 1);
  // Boş ikinci yuvaya tıklama: ikinci işlemci eklenir.
  const added = clickCpuSocket(build, mounted, 1, false);
  assert.ok(added.ok);
  assert.equal(added.build.cpuCount, 2);
  assert.deepEqual(added.assembly, mounted, 'montaj değişmez');
  // Dolu yuvaya tıklama: bir işlemci çıkar.
  const removed = clickCpuSocket(added.build, mounted, 1, true);
  assert.ok(removed.ok);
  assert.equal(buildCpuCount(removed.build), 1);
  assert.equal(removed.assembly.cpu, true);
  // Son işlemciye tıklama: işlemci sökülür, güç kablosu ayrılır.
  const last = clickCpuSocket(removed.build, mounted, 0, true);
  assert.ok(last.ok);
  assert.equal(last.assembly.cpu, false);
  assert.deepEqual(last.assembly.cables, ['mb']);
  assert.equal(buildCpuCount(last.build), 1);
  // Yuvalar dolduktan sonra daha çok eklenemez.
  const full = clickCpuSocket({ ...dual(), cpuCount: 2 }, mounted, 5, false);
  assert.ok(full.ok);
  assert.equal(full.build.cpuCount, 2);
});

test('montaj metni işlemci sayısını söyler', () => {
  assert.match(assemblyIssues(dual(), { ...emptyAssembly(), board: true })[0]!.text, /İşlemciler takılı değil/);
  assert.match(assemblyIssues({ ...dual(), cpuCount: 1 }, { ...emptyAssembly(), board: true })[0]!.text, /İşlemci takılı değil/);
  assert.equal(mountLabel(dual(), 'cpu'), 'İşlemciler (2)');
  assert.equal(mountLabel({ ...dual(), cpuCount: 1 }, 'cpu'), 'İşlemci');
  assert.equal(mountLabel(dual(), 'board'), 'Anakart');
});


// ---------------------------------------------------------------------------------------------
// Gerçek ekran kartları, çok ekran kartı yuvalı anakartlar ve büyük GPU kasaları
// ---------------------------------------------------------------------------------------------

test('ekran kartları: en az 15 gerçek model, üç üretici; RTX PRO 6000 Blackwell Server Edition de var', () => {
  assert.ok(GPUS.length >= 15, `en az 15 ekran kartı (${GPUS.length})`);
  assert.equal(new Set(GPUS.map((g) => g.id)).size, GPUS.length, 'kimlikler benzersiz');
  assert.equal(new Set(GPUS.map((g) => g.name.real)).size, GPUS.length, 'adlar benzersiz');
  for (const gpu of GPUS) {
    assert.match(gpu.name.real, /^(NVIDIA|AMD|Intel) /, `${gpu.id}: gerçek ad üreticiyle başlar (${gpu.name.real})`);
    assert.match(gpu.name.real, / · \d+ GB$/, `${gpu.id}: ad belleği söyler (${gpu.name.real})`);
    assert.doesNotMatch(gpu.name.real, /sınıfı|hızlandırıcı/, `${gpu.id}: belirli bir model`);
    assert.doesNotMatch(gpu.name.fict, /NVIDIA|AMD|Intel|GeForce|Radeon|Arc/, `${gpu.id}: kurgusal ad marka içermez`);
    assert.ok(['NVIDIA', 'AMD', 'Intel'].includes(gpu.brand), gpu.id);
    assert.ok(gpu.name.real.startsWith(gpu.brand), `${gpu.id}: marka alanı adla uyumlu`);
    assert.ok(Number.isInteger(gpu.units) && gpu.units >= 1 && gpu.price > 0 && gpu.powerKw > 0.03 && gpu.powerKw <= 0.75 && gpu.note.length > 8, gpu.id);
  }
  for (const brand of ['NVIDIA', 'AMD', 'Intel'] as const) assert.ok(GPUS.some((g) => g.brand === brand), `${brand} kartı var`);
  assert.ok(GPUS.filter((g) => /GeForce RTX/.test(g.name.real)).length >= 4, 'oyuncu kartları (GeForce RTX)');
  const se = GPUS.find((g) => /RTX PRO 6000 Blackwell Server Edition/.test(g.name.real));
  assert.ok(se, 'RTX PRO 6000 Blackwell Server Edition');
  assert.match(se.name.real, /96 GB/);
  assert.equal(se.powerKw, 0.6);
  // Liste küçükten büyüğe dizilidir.
  for (let i = 1; i < GPUS.length; i++) {
    const a = GPUS[i - 1]!, b = GPUS[i]!;
    assert.ok(a.units < b.units || (a.units === b.units && a.price <= b.price), `${a.id} → ${b.id}`);
  }
  assert.ok(Math.max(...GPUS.map((g) => g.units)) >= 10 * Math.min(...GPUS.map((g) => g.units)), 'küçükten büyüğe geniş aralık');
});

test('ekran kartları: eski üç kimlik aynı değerlerle durur; hiçbir kart bir başkasından her yönden kötü değildir', () => {
  const old = (id: string): [number, number, number] => { const g = GPUS.find((x) => x.id === id)!; return [g.units, g.powerKw, g.price]; };
  assert.deepEqual(old('gpu_s'), [4, 0.15, 1400]);
  assert.deepEqual(old('gpu_m'), [10, 0.3, 3400]);
  assert.deepEqual(old('gpu_l'), [24, 0.6, 8500]);
  for (const a of GPUS) {
    const worse = GPUS.find((b) => b !== a && b.units >= a.units && b.price <= a.price && b.powerKw <= a.powerKw);
    assert.equal(worse, undefined, `${a.id}: ${worse?.id} daha çok birim verir, daha ucuzdur ve daha az tüketir`);
  }
  // Takas: oyuncu kartları birim başına ucuz ama çok tüketir; veri merkezi kartları pahalı ama verimlidir.
  const per = (g: (typeof GPUS)[number]): { price: number; watt: number } => ({ price: g.price / g.units, watt: (g.powerKw * 1000) / g.units });
  const gamer = GPUS.filter((g) => /GeForce|Radeon RX/.test(g.name.real)).map(per);
  const center = GPUS.filter((g) => /NVIDIA (H100|H200|A100|L40S|L4) /.test(g.name.real)).map(per);
  assert.ok(gamer.length >= 5 && center.length >= 4);
  assert.ok(Math.max(...gamer.map((g) => g.price)) < Math.min(...center.map((g) => g.price)), 'oyuncu kartları birim başına daha ucuz');
  assert.ok(Math.min(...gamer.map((g) => g.watt)) > Math.max(...center.map((g) => g.watt)), 'veri merkezi kartları birim başına daha az tüketir');
});

test('her ekran kartı 2U kasada sorunsuz çalışır ve değerleri sunucuya yansır', () => {
  for (const gpu of GPUS) {
    const build = { ...base(), gpu: gpu.id, gpuCount: 2 };
    const psu = suggestPsu(build);
    assert.ok(psu, `${gpu.id}: yeten bir güç kaynağı var`);
    const r = evaluateBuild({ ...build, psu: psu.id }, gpu.id);
    assert.deepEqual(r.issues, [], gpu.id);
    assert.equal(r.spec.gpu, 2 * gpu.units);
    assert.equal(r.spec.price - evaluateBuild({ ...base(), psu: psu.id }, 'x').spec.price, 2 * gpu.price);
  }
});

test('anakartlar: en az 15 model; hepsinde ekran kartı yuvası sayısı yazar; eski dokuz anakart dört yuvalıdır', () => {
  assert.ok(BOARDS.length >= 15, `en az 15 anakart (${BOARDS.length})`);
  assert.equal(new Set(BOARDS.map((b) => b.id)).size, BOARDS.length);
  assert.equal(new Set(BOARDS.map((b) => b.name.real)).size, BOARDS.length, 'adlar benzersiz');
  const oldIds = ['b_am4', 'b_am5', 'b_in4', 'b_in5', 'b_am4d', 'b_am5d', 'b_in4d', 'b_in5d', 'b_in5q'];
  assert.deepEqual(BOARDS.slice(0, 9).map((b) => b.id), oldIds, 'eski anakartların sırası ve kimliği değişmez');
  assert.deepEqual(BOARDS.slice(0, 9).map((b) => b.price), [180, 380, 170, 400, 390, 790, 370, 830, 1900]);
  for (const b of BOARDS.slice(0, 9)) assert.equal(b.gpuSlots, 4, `${b.id}: dört ekran kartı yuvası`);
  for (const b of BOARDS) assert.ok(Number.isInteger(b.gpuSlots) && b.gpuSlots >= 1 && b.gpuSlots <= 10 && b.price > 0 && b.note.length > 8, b.id);
});

test('GPU anakartları: iki platformda 6, 8 ve 10 ekran kartı yuvalı modeller; çok yuva daha pahalıdır', () => {
  const rich = BOARDS.filter((b) => b.gpuSlots > 4);
  assert.ok(rich.length >= 6, `en az altı GPU anakartı (${rich.length})`);
  for (const socket of ['AM', 'IN'] as const) {
    const list = rich.filter((b) => b.socket === socket);
    for (const slots of [6, 8, 10]) assert.ok(list.some((b) => b.gpuSlots === slots), `${socket}: ${slots} yuvalı anakart`);
    assert.ok(list.some((b) => b.cpuSockets === 1) && list.some((b) => b.cpuSockets === 2), `${socket}: tek ve çift işlemcili GPU anakartı`);
  }
  for (const b of rich) {
    assert.match(b.name.real, /GPU/, `${b.id}: adı GPU anakartı olduğunu söyler`);
    assert.match(b.note, new RegExp(`${['Altı', 'Sekiz', 'On'][[6, 8, 10].indexOf(b.gpuSlots)]} ekran kartı`), `${b.id}: açıklaması yuva sayısını söyler`);
    // Aynı platform, bellek türü ve işlemci yuvası sayısındaki sıradan anakarttan pahalıdır.
    const plain = BOARDS.find((x) => x.gpuSlots === 4 && x.socket === b.socket && x.ramType === b.ramType && x.cpuSockets === b.cpuSockets);
    if (plain) assert.ok(b.price > plain.price, `${b.id} > ${plain.id}`);
  }
  // Aynı platformda yuva arttıkça fiyat artar.
  for (const socket of ['AM', 'IN'] as const) {
    const byPrice = rich.filter((b) => b.socket === socket).sort((a, b) => a.gpuSlots - b.gpuSlots || a.cpuSockets - b.cpuSockets);
    for (let i = 1; i < byPrice.length; i++) assert.ok(byPrice[i]!.price > byPrice[i - 1]!.price, `${byPrice[i]!.id} > ${byPrice[i - 1]!.id}`);
  }
});

test('büyük GPU kasaları: 8 ve 10 ekran kartı alan kasalar var; eski kasalar aynı kalır', () => {
  const old = (id: string): [number, number, number, number] => { const c = CHASSIS.find((x) => x.id === id)!; return [c.slots, c.driveBays, c.gpuBays, c.price]; };
  assert.deepEqual(old('c1u'), [1, 4, 0, 150]);
  assert.deepEqual(old('c2u'), [2, 12, 2, 320]);
  assert.deepEqual(old('c4u'), [4, 8, 4, 650]);
  assert.ok(CHASSIS.some((c) => c.gpuBays === 8), '8 ekran kartlık kasa');
  assert.ok(CHASSIS.some((c) => c.gpuBays === 10), '10 ekran kartlık kasa');
  assert.equal(Math.max(...CHASSIS.map((c) => c.gpuBays)), Math.max(...BOARDS.map((b) => b.gpuSlots)), 'en büyük kasa en çok yuvalı anakartla aynı sayıda kart alır');
  for (const c of CHASSIS) assert.ok(c.slots >= 1 && c.slots <= 8 && c.price > 0, c.id);
});

const rig = (): BuildParts => ({ chassis: 'c4g', board: 'b_am5dg', cpu: 'cpu_am32', cpuCount: 2, ram: 'ram5_64', ramCount: 8, drive: 'ssd4', driveCount: 4, gpu: 'gpu_l40s', gpuCount: 8, psu: 'psu64', cooling: null });

test('ekran kartı sayısı anakartın yuvalarını ve kasanın yerini aşamaz', () => {
  const ok = evaluateBuild(rig(), 'Sekizli');
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.spec.gpu, 8 * GPUS.find((g) => g.id === 'gpu_l40s')!.units);
  assert.equal(ok.spec.slots, 4);
  // Sıradan anakart büyük kasada da dört kartla sınırlıdır.
  const plain = evaluateBuild({ ...rig(), board: 'b_am5d' }, 'x');
  assert.match(plain.issues.find((i) => i.part === 'gpu')!.text, /Anakartta 4 ekran kartı yuvası var; 8 tane sığmaz\. Daha çok yuvalı bir GPU anakartı seç\./);
  assert.equal(evaluateBuild({ ...rig(), board: 'b_am5d', gpuCount: 4 }, 'x').ok, true);
  // GPU anakartı küçük kasada kasanın yeriyle sınırlıdır.
  const small = evaluateBuild({ ...rig(), chassis: 'c4u' }, 'x');
  assert.match(small.issues.find((i) => i.part === 'gpu')!.text, /Kasada 4 ekran kartı yeri var; 8 tane sığmaz\./);
  assert.equal(small.issues.filter((i) => i.part === 'gpu').length, 1, 'tek açıklama: önce kasa');
  // On kart: 10 yuvalı anakart ve 10 kartlık kasa birlikte gerekir.
  const ten = { ...rig(), chassis: 'c5g', board: 'b_am5x', gpuCount: 10, psu: 'psu120' };
  assert.deepEqual(evaluateBuild(ten, 'x').issues, []);
  assert.equal(evaluateBuild(ten, 'x').spec.slots, 5);
  assert.match(evaluateBuild({ ...ten, board: 'b_am5dg' }, 'x').issues.find((i) => i.part === 'gpu')!.text, /Anakartta 8 ekran kartı yuvası var; 10 tane sığmaz/);
  assert.match(evaluateBuild({ ...ten, gpuCount: 11 }, 'x').issues.find((i) => i.part === 'gpu')!.text, /Kasada 10 ekran kartı yeri var; 11 tane sığmaz/);
});

test('en ağır ekran kartı kurulumuna yeten güç kaynağı vardır (yedeklisi de); öneri onu bulur', () => {
  const top = GPUS.reduce((a, b) => (b.powerKw >= a.powerKw ? b : a));
  const heavy: BuildParts = { chassis: 'c5g', board: 'b_am5x', cpu: 'cpu_am96', cpuCount: 2, ram: 'ram5_64', ramCount: 32, drive: 'hdd16', driveCount: 12, gpu: top.id, gpuCount: 10, psu: 'psu045', cooling: 'cool_liq' };
  const weak = evaluateBuild(heavy, 'x');
  assert.ok(weak.loadKw > 9, `on büyük kart ve iki işlemci 9 kW'ı aşar (${weak.loadKw.toFixed(2)})`);
  const psu = suggestPsu(heavy);
  assert.ok(psu, 'yeten güç kaynağı var');
  assert.ok(psu.capacityKw >= 10);
  assert.equal(evaluateBuild({ ...heavy, psu: psu.id }, 'x').ok, true);
  const redundant = suggestPsu(heavy, true);
  assert.ok(redundant?.redundant, 'yedeklisi de var');
  assert.equal(evaluateBuild({ ...heavy, psu: redundant.id }, 'x').spec.redundantPsu, true);
  assert.ok(Math.max(...PSUS.map((p) => p.capacityKw)) >= 12);
});

test('sekiz ekran kartlı sunucu rafa takılır, kapasiteye yansır ve kayıttan aynen döner', () => {
  const { state, rackId } = withRack(900_000);
  const built = must(installBuild(state, rackId, rig(), 'Sekizli'));
  const server = built.objects.find((o) => o.id === rackId)!.servers[0]!;
  assert.equal(server.spec.gpu, 8 * 14);
  assert.equal(server.spec.build?.gpuCount, 8);
  assert.equal(computeSnapshot(built).nominal.gpu, 8 * 14);
  const loaded = parseSave(serializeSave(built));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.state.objects.find((o) => o.id === rackId)!.servers[0]!.spec, server.spec);
  // 5U kasa kısa rafa (4 yuva) sığmaz; tam boy rafa sığar.
  const ten = { ...rig(), chassis: 'c5g', board: 'b_am5x', gpuCount: 10, psu: 'psu120' };
  const { state: empty, rackId: shortRack } = withRack(900_000);
  assert.equal(installBuild(empty, shortRack, ten, 'Onlu').ok, false);
  const tall = must(placeObject(empty, 'rack_l', 6, 3, 0));
  const tallId = tall.objects.at(-1)!.id;
  const placed = must(installBuild(tall, tallId, ten, 'Onlu'));
  assert.equal(placed.objects.find((o) => o.id === tallId)!.servers[0]!.spec.slots, 5);
});

test('ekran kartı ipucu: kasa ve anakartın sınırını ve bir üstüne nasıl çıkılacağını söyler', () => {
  assert.equal(gpuCapacity(base()), 2);
  assert.equal(gpuCapacity({ chassis: 'c1u', board: 'b_am5' }), 0);
  assert.equal(gpuCapacity({ chassis: 'c4g', board: 'b_am5' }), 4);
  assert.equal(gpuCapacity({ chassis: 'c4g', board: 'b_am5g' }), 8);
  assert.equal(gpuCapacity({ chassis: 'c5g', board: 'b_am5x' }), 10);
  assert.equal(gpuCapacity({ chassis: 'yok', board: 'b_am5x' }), 0);
  assert.match(gpuHint({ chassis: 'c1u', board: 'b_am5' }), /Bu kasa ekran kartı almaz/);
  assert.match(gpuHint({ chassis: 'c4g', board: 'b_am5' }), /^En çok 4 ekran kartı: kasa 8 kart alır ama anakartta 4 yuva var\. Daha çoğu için GPU anakartı seç\.$/);
  assert.match(gpuHint({ chassis: 'c4u', board: 'b_am5g' }), /^En çok 4 ekran kartı: anakartta 8 yuva var ama kasa 4 kart alır\. Daha çoğu için büyük GPU kasası seç\.$/);
  assert.match(gpuHint({ chassis: 'c2u', board: 'b_am5' }), /^En çok 2 ekran kartı: anakartta 4 yuva var ama kasa 2 kart alır\./);
  assert.equal(gpuHint({ chassis: 'c4u', board: 'b_am5' }), 'En çok 4 ekran kartı takılır. Daha çoğu için daha çok yuvalı bir GPU anakartı ve daha büyük bir GPU kasası seç.');
  assert.equal(gpuHint({ chassis: 'c5g', board: 'b_am5x' }), 'En çok 10 ekran kartı takılır.');
  assert.equal(gpuHint({ chassis: 'yok', board: 'b_am5x' }), '');
});
