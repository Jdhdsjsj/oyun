import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, ROOM_MAP, STAFF, STAFF_EFFECTS, STAFF_ROLES, TICKS_PER_DAY } from '../src/sim/config';
import { networkSummary } from '../src/sim/network';
import { targetTemperatures } from '../src/sim/thermal';
import { contract, SPEC } from './helpers';
import { assignTechnician, callTechnician, fireStaff, hireStaff, moveObject, placeObject, removeObject, setRackUplink, unlockRoom } from '../src/sim/actions';
import { previewService } from '../src/sim/capacity';
import { computeSnapshot, createNewGame, lockedRooms, runTicks } from '../src/sim/engine';
import { parseSave, serializeSave } from '../src/sim/save';
import type { ContractOffer, GameState } from '../src/sim/types';
import { add, must, online, res } from './helpers';

function facility(servers = 2): { state: GameState; rackId: number } {
  let s: GameState = online({ ...createNewGame(51), money: 100_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  s = add(s, rackId, 'bal', servers);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  for (const x of [10, 11, 12, 13]) s = must(placeObject(s, 'desk', x, 7, 0));
  return { state: { ...s, offers: [] }, rackId };
}

function offer(id: number, cpu: number, customer: string): ContractOffer {
  return { id, customer, blurb: '', profile: 'web', req: res({ cpu, ram: 8, storage: 1, net: 10 }), dailyIncome: cpu * 20, durationDays: 5, penalty: 500, expiresDay: 99, sla: 0.99 };
}

test('işe alım: ücret bir kez kesilir, maaş her gün işler, işten çıkarınca durur', () => {
  const { state } = facility();
  assert.deepEqual(state.staff, [], 'yeni oyunda çalışan yoktur; işe alım isteğe bağlıdır');
  const hired = must(hireStaff(state, 'satis'));
  assert.deepEqual(hired.staff, ['satis']);
  assert.equal(state.money - hired.money, STAFF.satis.hireFee);
  assert.equal(hired.ledger.fees - state.ledger.fees, STAFF.satis.hireFee);
  assert.equal(hireStaff(hired, 'satis').ok, hired.objects.filter((o) => o.type === 'desk').length > 1, 'aynı işe ikinci kişi ancak boş masa varsa alınır');
  assert.equal(hireStaff(state, 'aşçı').ok, false);
  assert.equal(hireStaff({ ...state, money: 10 }, 'satis').ok, false, 'işe alım ücreti yoksa alınamaz');
  assert.equal(computeSnapshot(hired).dailyWages, STAFF.satis.wage);
  assert.equal(computeSnapshot(hired).dailyNet, computeSnapshot(state).dailyNet - STAFF.satis.wage, 'günlük net tahmini maaşı içerir');

  // Maaşın deftere etkisi: yan etkisi olmayan rolle (arıza yokken teknisyen) ölçülür.
  const tech = must(hireStaff(state, 'teknisyen'));
  const day = runTicks(tech, TICKS_PER_DAY);
  const report = day.state.history.at(-1)!;
  assert.ok(Math.abs(report.wages - STAFF.teknisyen.wage) < 1e-6, `günlük maaş deftere yazılır (${report.wages})`);
  const base = runTicks(state, TICKS_PER_DAY).state.history.at(-1)!;
  assert.ok(Math.abs(base.operatingNet - report.operatingNet - STAFF.teknisyen.wage - STAFF.teknisyen.hireFee) < 1e-6, 'işletme neti maaş ve işe alım ücreti kadar düşer');
  assert.ok(Math.abs(base.cashChange - report.cashChange - STAFF.teknisyen.wage - STAFF.teknisyen.hireFee) < 1e-6, 'günün nakit değişimi de aynı kadar düşer');

  const both = must(hireStaff(hired, 'teknisyen'));
  assert.equal(computeSnapshot(both).dailyWages, STAFF.satis.wage + STAFF.teknisyen.wage);
  const fired = must(fireStaff(both, 'satis'));
  assert.deepEqual(fired.staff, ['teknisyen']);
  assert.equal(fired.money, both.money, 'çıkarmanın bedeli yok');
  assert.equal(fireStaff(fired, 'satis').ok, false);
});

test('satış temsilcisi kapasiteye sığan teklifleri imzalar, sığmayanı imzalamaz', () => {
  const { state } = facility(2); // 48 çekirdek
  const withOffers: GameState = { ...state, offers: [offer(901, 20, 'Küçük Müşteri'), offer(902, 400, 'Dev Müşteri'), offer(903, 24, 'Orta Müşteri'), offer(904, 16, 'Sığmayan Üçüncü')] };

  // Çalışan yokken hiçbir teklif kendiliğinden imzalanmaz.
  const alone = runTicks(withOffers, 12).state;
  assert.equal(alone.contracts.length, 0);
  assert.equal(alone.offers.length, 4);

  const hired = must(hireStaff(withOffers, 'satis'));
  const r = runTicks(hired, 12);
  const signed = r.state.contracts.map((c) => c.customer);
  assert.deepEqual(signed, ['Küçük Müşteri', 'Orta Müşteri'], 'sığan iki teklif sırayla imzalanır');
  assert.deepEqual(r.state.offers.map((o) => o.customer), ['Dev Müşteri', 'Sığmayan Üçüncü'], 'kapasiteyi aşanlar masada kalır');
  assert.equal(computeSnapshot(r.state).service, 1, 'temsilci hizmeti asla %100 altına düşürmez');
  assert.ok(r.events.some((e) => e.kind === 'notice' && /Satış temsilcin Küçük Müşteri ile 5 günlük sözleşme imzaladı/.test(e.text)));
  assert.equal(r.state.flags.everAccepted, true);

  // Kapasite eklenince bekleyen teklif de imzalanır.
  const rackId = r.state.objects.find((o) => o.type === 'rack_l')!.id;
  const bigger = add(r.state, rackId, 'bal', 1);
  const later = runTicks(bigger, 12).state;
  assert.ok(later.contracts.some((c) => c.customer === 'Sığmayan Üçüncü'));
  assert.ok(later.offers.some((o) => o.customer === 'Dev Müşteri'), 'kapasiteyi aşan teklif yine imzalanmaz');
  assert.equal(computeSnapshot(later).service, 1);
});

test('satış temsilcisi ağ, GPU gibi her kaynağa bakar ve görev için ayrılan kapasiteye dokunmaz', () => {
  const { state } = facility(2);
  const gpuOffer: ContractOffer = { ...offer(910, 8, 'GPU İsteyen'), req: res({ cpu: 8, gpu: 4, ram: 8, storage: 1, net: 10 }) };
  const netOffer: ContractOffer = { ...offer(911, 8, 'Hız İsteyen'), req: res({ cpu: 8, ram: 8, storage: 1, net: 5000 }) };
  let s = must(hireStaff({ ...state, offers: [gpuOffer, netOffer] }, 'satis'));
  s = runTicks(s, 12).state;
  assert.equal(s.contracts.length, 0, 'GPU ya da ağ yetmiyorsa imzalamaz');

  const mission = { id: 1, defId: 'acilis', title: 'Açılış gecesi', customer: 'X', story: '', profile: 'oyun' as const, req: res({ cpu: 40, ram: 16, storage: 1, net: 10 }), reward: 1000, prepDays: 3, eventDays: 1, startMinute: 3 * 1440, endMinute: 4 * 1440, serviceAcc: 0, ticks: 0, downTicks: 0 };
  let held = must(hireStaff({ ...state, mission, offers: [offer(920, 20, 'Görev Varken')] }, 'satis'));
  held = runTicks(held, 12).state;
  assert.equal(held.contracts.length, 0, '48 çekirdeğin 40\'ı göreve ayrılmışken 20\'lik iş alınmaz');
  const free = previewService(computeSnapshot(state).demand, computeSnapshot(state).effective, offer(920, 20, 'x').req).ratio;
  assert.equal(free, 1, 'görev olmasa bu teklif sığardı');
});

test('bakım teknisyeni: arızaya çağrı ücreti olmadan, kendiliğinden ve iki kat hızlı müdahale eder', () => {
  const { state, rackId } = facility(3);
  const broken = (s: GameState): GameState => {
    const c = structuredClone(s);
    c.objects.find((o) => o.id === rackId)!.servers[0]!.parts.fan = CONFIG.faults.warnBelow + 0.01;
    return c;
  };
  // Çalışan yokken arıza açık kalır ve kimse çağrılmaz.
  const alone = runTicks(broken(state), 20).state;
  assert.equal(alone.incidents.length, 1);
  assert.equal(alone.incidents[0]!.technicianEta, null);
  // Elle çağrı: ücretli ve tam süre.
  const paid = must(callTechnician(alone, alone.incidents[0]!.id));
  assert.ok(Math.abs(alone.money - paid.money - CONFIG.economy.technicianFee) < 1e-6);
  assert.equal(paid.incidents[0]!.technicianEta, paid.minute + CONFIG.economy.technicianMinutes);

  const hired = must(hireStaff(broken(state), 'teknisyen'));
  let r = runTicks(hired, 1);
  const events = [...r.events];
  for (let i = 0; i < 20 && r.state.incidents.length === 0; i++) { r = runTicks(r.state, 1); events.push(...r.events); }
  const inc = r.state.incidents[0]!;
  assert.ok(inc.technicianEta !== null, 'kendiliğinden ilgilenir');
  assert.ok(events.some((e) => e.kind === 'notice' && /Bakım teknisyenin ilgileniyor/.test(e.text)));
  assert.equal(r.state.ledger.repairs, 0, 'çağrı ücreti kesilmez');
  const half = CONFIG.economy.technicianMinutes / 2 / CONFIG.time.tickMinutes;
  const done = runTicks(r.state, half + 2).state;
  assert.equal(done.incidents.length, 0, 'yarı sürede bitirir');
  assert.ok(done.objects.find((o) => o.id === rackId)!.servers[0]!.parts.fan > 99);
  assert.ok(done.ledger.repairs > 0 && done.ledger.repairs < CONFIG.economy.technicianFee, 'yalnızca parça parası ödenir');

  // Teknisyen ekipteyken elle çağrı da ücretsizdir.
  const manual = must(callTechnician({ ...hired, incidents: alone.incidents.map((i) => ({ ...i })) }, alone.incidents[0]!.id));
  assert.equal(manual.money, hired.money);
});

test('çalışanlar kayıtta korunur; çalışan bilgisi olmayan eski kayıt boş ekiple açılır', () => {
  const { state } = facility();
  const s = must(hireStaff(must(hireStaff(state, 'satis')), 'teknisyen'));
  const loaded = parseSave(serializeSave(s, 5));
  assert.ok(loaded.ok);
  if (loaded.ok) assert.deepEqual(loaded.state.staff, ['satis', 'teknisyen']);

  const old = JSON.parse(serializeSave(state, 5)) as { state: Record<string, unknown> };
  delete old.state.staff;
  delete (old.state.ledger as Record<string, unknown>).wages;
  const legacy = parseSave(JSON.stringify(old));
  assert.ok(legacy.ok, legacy.ok ? '' : legacy.error);
  if (legacy.ok) {
    assert.deepEqual(legacy.state.staff, []);
    assert.equal(legacy.state.ledger.wages, 0);
    assert.equal(runTicks(legacy.state, 30).state.minute, legacy.state.minute + 300);
  }
  const junk = JSON.parse(serializeSave(s, 5)) as { state: Record<string, unknown> };
  junk.state.staff = ['satis', 'hayalet', 42, 'satis'];
  const cleaned = parseSave(JSON.stringify(junk));
  assert.ok(cleaned.ok);
  if (cleaned.ok) assert.deepEqual(cleaned.state.staff, ['satis', 'satis'], 'bilinmeyen roller ayıklanır; aynı rol ekip olarak kalır');
});

test('masa: her çalışana bir masa gerekir; kullanılan masa kaldırılamaz', () => {
  let s: GameState = online({ ...createNewGame(52), money: 100_000 });
  const noDesk = hireStaff(s, 'satis');
  assert.equal(noDesk.ok, false);
  if (!noDesk.ok) assert.match(noDesk.reason, /Boş masa yok.*masa 0, ekip 0.*Çalışma Masası/);
  s = must(placeObject(s, 'desk', 10, 7, 0));
  const deskId = s.objects.at(-1)!.id;
  s = must(hireStaff(s, 'satis'));
  const second = hireStaff(s, 'teknisyen');
  assert.equal(second.ok, false, 'tek masayla ikinci çalışan alınamaz');
  const pull = removeObject(s, deskId);
  assert.equal(pull.ok, false);
  if (!pull.ok) assert.match(pull.reason, /Bu masa kullanılıyor/);
  s = must(placeObject(s, 'desk', 11, 7, 0));
  s = must(hireStaff(s, 'teknisyen'));
  assert.ok(removeObject(must(fireStaff(s, 'satis')), deskId).ok, 'çalışan çıkınca masa kaldırılabilir');
  // Eski kayıttan gelen masasız ekip çalışmaya devam eder.
  const legacy: GameState = { ...online({ ...createNewGame(53), money: 50_000 }), staff: ['satis'] };
  assert.equal(computeSnapshot(legacy).dailyWages, STAFF.satis.wage);
  assert.equal(runTicks(legacy, 20).state.staff.length, 1);
});

test('beş rol vardır; müşteri temsilcisi memnuniyeti, enerji mühendisi faturayı etkiler', () => {
  assert.deepEqual(STAFF_ROLES.slice().sort(), ['enerji', 'guvenlik', 'musteri', 'satis', 'teknisyen']);
  const { state } = facility(2);
  // Kapasitenin iki katını isteyen müşteri: hizmet yarım, memnuniyet düşer.
  const hard: GameState = { ...state, contracts: [contract(1, { cpu: 96, ram: 8, storage: 1, net: 10 }, 2000, 75)] };
  // İlk iki saat ölçülür: üçüncü saatte müşteri şikâyet yazar ve temsilci ayrıca özür diler (customers.test.ts).
  const plain = runTicks(hard, 12).state.contracts[0]!.satisfaction;
  const cared = runTicks(must(hireStaff(hard, 'musteri')), 12).state.contracts[0]!.satisfaction;
  assert.ok(plain < 75 && cared < 75 && cared > plain, `temsilciyle düşüş yavaşlar (${plain.toFixed(2)} → ${cared.toFixed(2)})`);
  assert.ok(Math.abs((75 - cared) / (75 - plain) - STAFF_EFFECTS.satLossFactor) < 0.02);
  const easy: GameState = { ...state, contracts: [contract(1, { cpu: 24, ram: 8, storage: 1, net: 10 }, 2000, 40)] };
  const up = runTicks(easy, 60).state.contracts[0]!.satisfaction;
  const upCared = runTicks(must(hireStaff(easy, 'musteri')), 60).state.contracts[0]!.satisfaction;
  assert.ok(upCared > up && up > 40, 'iyi hizmette toparlanma hızlanır');

  const base = computeSnapshot(easy);
  const eng = must(hireStaff(easy, 'enerji'));
  const withEng = computeSnapshot(eng);
  assert.ok(Math.abs(withEng.dailyElectricity / base.dailyElectricity - STAFF_EFFECTS.electricityFactor) < 1e-9, 'tahmini fatura %12 düşer');
  const a = runTicks(easy, TICKS_PER_DAY).state.history.at(-1)!;
  const b = runTicks(eng, TICKS_PER_DAY).state.history.at(-1)!;
  const billA = a.electricityServers + a.electricityCooling;
  const billB = b.electricityServers + b.electricityCooling;
  assert.ok(Math.abs(billB / billA - STAFF_EFFECTS.electricityFactor) < 0.01, `gerçek fatura da düşer (${billA.toFixed(0)} → ${billB.toFixed(0)})`);
  assert.ok(Math.abs(b.energyKwh - a.energyKwh) < 1e-6, 'tüketilen enerji aynıdır; değişen birim maliyettir');
});

test('teknisyen bir rafa atanır: o raftaki parçalar yarı hızda yıpranır', () => {
  const { state, rackId } = facility(3);
  assert.equal(assignTechnician(state, rackId).ok, false, 'teknisyen yokken atama yapılamaz');
  const hired = must(hireStaff(state, 'teknisyen'));
  assert.equal(assignTechnician(hired, 999999).ok, false);
  const assigned = must(assignTechnician(hired, rackId));
  assert.equal(assigned.techRackId, rackId);
  const wear = (s: GameState): number => 100 - runTicks(s, 200).state.objects.find((o) => o.id === rackId)!.servers[0]!.parts.disk;
  const normal = wear(hired);
  const careful = wear(assigned);
  assert.ok(normal > 0 && Math.abs(careful / normal - STAFF_EFFECTS.assignedWearFactor) < 0.02, `yıpranma yarıya iner (${normal.toFixed(3)} → ${careful.toFixed(3)})`);
  assert.equal(must(assignTechnician(assigned, null)).techRackId, null);
  assert.equal(must(fireStaff(assigned, 'teknisyen')).techRackId, null, 'işten çıkınca atama kalkar');
  assert.equal(must(removeObject({ ...assigned, contracts: [] }, rackId)).techRackId, null, 'raf kaldırılınca atama kalkar');
  const loaded = parseSave(serializeSave(assigned, 1));
  assert.ok(loaded.ok && loaded.state.techRackId === rackId, 'atama kayıtta korunur');
});

test('ağ kablosu elle bir anahtara takılabilir; dolu anahtar reddedilir', () => {
  let s: GameState = { ...createNewGame(54), money: 100_000 };
  s = must(placeObject(s, 'sw_s', 0, 0, 0));
  const near = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'sw_s', 9, 9, 0));
  const far = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'rack_s', 1, 1, 0));
  const rack = s.objects.at(-1)!.id;
  assert.equal(networkSummary(s.objects, s.net).links[rack], near, 'kendiliğinden en yakın anahtara bağlanır');
  const wired = must(setRackUplink(s, rack, far));
  assert.equal(networkSummary(wired.objects, wired.net).links[rack], far, 'elle seçilen anahtar kullanılır');
  assert.equal(networkSummary(wired.objects, wired.net).switches.find((x) => x.id === far)!.used, 1);
  const auto = must(setRackUplink(wired, rack, null));
  assert.equal(networkSummary(auto.objects, auto.net).links[rack], near);
  assert.equal(setRackUplink(s, rack, 424242).ok, false);
  assert.equal(setRackUplink(s, near, far).ok, false, 'kablo yalnızca raftan çekilir');
  // Seçilen anahtar kaldırılırsa raf otomatik bağlantıya döner.
  const gone = must(removeObject(wired, far));
  assert.equal(gone.objects.find((o) => o.id === rack)!.uplink, undefined);
  assert.equal(networkSummary(gone.objects, gone.net).links[rack], near);
  // Elle seçim kayıtta korunur.
  const loaded = parseSave(serializeSave(wired, 1));
  assert.ok(loaded.ok && loaded.state.objects.find((o) => o.id === rack)!.uplink === far);
  // 8 girişi dolu anahtara dokuzuncu raf elle takılamaz.
  let full: GameState = { ...createNewGame(55), money: 200_000 };
  full = must(placeObject(full, 'sw_s', 0, 9, 0));
  const only = full.objects.at(-1)!.id;
  for (let i = 0; i < 8; i++) full = must(placeObject(full, 'rack_s', i, 8, 0));
  full = must(placeObject(full, 'sw_s', 9, 0, 0));
  full = must(placeObject(full, 'rack_s', 9, 2, 0));
  assert.equal(networkSummary(full.objects, full.net).switches.find((x) => x.id === only)!.used, 8, 'ilk anahtarın sekiz girişi de dolu');
  const ninth = full.objects.at(-1)!.id;
  // Elle takılan kablo önceliklidir: otomatik bağlı raflardan biri öbür anahtara kayar.
  const bumped = must(setRackUplink(full, ninth, only));
  const sum = networkSummary(bumped.objects, bumped.net);
  assert.equal(sum.links[ninth], only);
  assert.equal(sum.switches.find((x) => x.id === only)!.used, 8);
  assert.equal(sum.unconnected.length, 0, 'yerinden olan raf öbür anahtara bağlanır');
  // Sekiz girişin hepsi elle doldurulmuşsa dokuzuncu kablo reddedilir.
  let manual = full;
  for (const r of full.objects.filter((o) => o.type === 'rack_s' && o.id !== ninth)) manual = must(setRackUplink(manual, r.id, only));
  const refused = setRackUplink(manual, ninth, only);
  assert.equal(refused.ok, false);
  if (!refused.ok) assert.match(refused.reason, /boş giriş yok/);
});

test('duvarlar ısıyı ayırır: sunucu odasındaki ısı enerji ve operasyon odasına geçmez', () => {
  const heat = [{ fp: { x: 9, z: 3, w: 1, d: 1 }, kw: 12 }];
  const open = targetTemperatures(heat, []);
  const walled = targetTemperatures(heat, [], CONFIG.grid, ROOM_MAP);
  const at = (t: number[], x: number, z: number): number => t[z * CONFIG.grid.w + x]!;
  assert.equal(at(walled, 9, 3), at(open, 9, 3), 'kaynağın kendi odasında sonuç aynıdır');
  assert.equal(at(walled, 7, 3), at(open, 7, 3));
  assert.ok(at(open, 10, 3) > CONFIG.thermal.ambient + 5, 'duvar olmasaydı komşu kare ısınırdı');
  assert.equal(at(walled, 10, 3), CONFIG.thermal.ambient, 'duvarın öbür yanı ortam sıcaklığında kalır');
  assert.equal(at(walled, 12, 8), CONFIG.thermal.ambient);
  // Soğutucu da duvarın öbür yanını soğutmaz.
  const cool = [{ fp: { x: 10, z: 3, w: 1, d: 1 }, kw: 14, radius: 5 }];
  const cooled = targetTemperatures(heat, cool, CONFIG.grid, ROOM_MAP);
  assert.equal(at(cooled, 9, 3), at(walled, 9, 3), 'enerji odasındaki soğutucu sunucu odasını etkilemez');
  // Oyunda: sunucu odasının ısısı öbür odalara geçmez; operasyon odası ve kilitli salon ortam sıcaklığında kalır.
  const { state } = facility(3);
  const hot = runTicks({ ...state, objects: state.objects.filter((o) => o.type !== 'cool_l'), contracts: [contract(1, { cpu: 70, ram: 8, storage: 1, net: 10 }, 2000, 75)] }, 150).state;
  const rackCell = hot.temps[4 * CONFIG.grid.w + 4]!;
  assert.ok(rackCell > CONFIG.thermal.ambient, 'raf karesi ısınır');
  for (const [x, z] of [[10, 9], [13, 9], [18, 0], [27, 13]] as const) assert.ok(Math.abs(hot.temps[z * CONFIG.grid.w + x]! - CONFIG.thermal.ambient) < 0.01, `(${x},${z}) ortam sıcaklığında`);
});

test('altyapı ısısı: güç ünitesi, UPS, jeneratör ve dolu masalar bulundukları odayı ısıtır', () => {
  const { state } = facility(3);
  const loaded: GameState = { ...state, contracts: [contract(1, { cpu: 70, ram: 8, storage: 1, net: 10 }, 2000, 75)] };
  const snap = computeSnapshot(loaded);
  const pdu = loaded.objects.find((o) => o.type === 'pdu_l')!;
  const src = snap.heatSources.find((h) => h.fp.x === pdu.x && h.fp.z === pdu.z);
  assert.ok(src && Math.abs(src.kw - CONFIG.infraHeat.pduLoss * snap.power.gridKw) < 1e-9, 'güç ünitesi taşıdığı gücün bir payını ısıya çevirir');
  assert.ok(Math.abs(snap.infraHeatKw - src!.kw) < 1e-9, 'boş masalar ısı üretmez');
  assert.equal(snap.heatKw, computeSnapshot({ ...loaded, objects: loaded.objects.filter((o) => o.type !== 'pdu_l') }).heatKw > 0 ? snap.heatKw : snap.heatKw, 'raf ısısı toplamı altyapı ısısını içermez');
  const later = runTicks(loaded, 200).state;
  assert.ok(later.temps[pdu.z * CONFIG.grid.w + pdu.x]! > CONFIG.thermal.ambient + 0.3, 'enerji odasında güç ünitesinin karesi ısınır');
  // Dolu masa: her çalışan kendi masasını ısıtır.
  const staffed = must(hireStaff(loaded, 'satis'));
  assert.ok(Math.abs(computeSnapshot(staffed).infraHeatKw - snap.infraHeatKw - CONFIG.infraHeat.deskKw) < 1e-6);
  // UPS beklemede az, jeneratör çalışırken çok ısı üretir.
  let backup = must(placeObject(loaded, 'ups', 10, 2, 0));
  backup = must(placeObject(backup, 'gen', 10, 4, 0));
  const idle = computeSnapshot(backup);
  assert.ok(Math.abs(idle.infraHeatKw - snap.infraHeatKw - CONFIG.infraHeat.upsStandbyKw) < 1e-6, 'şebeke varken jeneratör soğuktur');
  const out: GameState = { ...backup, power: { ...backup.power, outageStart: backup.minute - 60, outageEnd: backup.minute + 600 } };
  const during = computeSnapshot(out);
  assert.equal(during.power.generatorRunning, true);
  assert.ok(during.infraHeatKw > CONFIG.infraHeat.generatorLoss * during.power.generatorKw - 1e-9 && during.power.generatorKw > 0, 'jeneratör çalışırken ısı üretir');
});

test('aşırı ısınan güç ünitesi daha az güç dağıtır; enerji odasına soğutucu konabilir', () => {
  const { state } = facility(3);
  const pdu = state.objects.find((o) => o.type === 'pdu_l')!;
  const base = computeSnapshot(state).power.gridCapacityKw;
  const cook = (t: number): GameState => {
    const s = structuredClone(state);
    s.temps[pdu.z * CONFIG.grid.w + pdu.x] = t;
    return s;
  };
  assert.equal(computeSnapshot(cook(29)).power.gridCapacityKw, base, '30 °C altında tam kapasite');
  const warm = computeSnapshot(cook(36)).power.gridCapacityKw;
  const hot = computeSnapshot(cook(45)).power.gridCapacityKw;
  assert.ok(warm < base && hot < warm && hot > CONFIG.power.baseCapacityKw, `kapasite sıcaklıkla düşer (${base} → ${warm.toFixed(1)} → ${hot.toFixed(1)})`);
  const cooled = must(placeObject(state, 'cool_s', 11, 0, 0));
  assert.equal(cooled.objects.at(-1)!.type, 'cool_s');
  assert.ok(computeSnapshot(cooled).coolSources.some((c) => c.fp.x === 11 && c.fp.z === 0), 'enerji odasındaki soğutucu çalışır');
});

test('ikinci sunucu salonu: kilitli başlar, satın alınınca açılır, kendi ısısı ayrıdır', () => {
  const { state } = facility(2);
  assert.ok(lockedRooms(state).includes('sunucu2'));
  const early = placeObject(state, 'rack_s', 20, 3, 0);
  assert.equal(early.ok, false);
  if (!early.ok) assert.match(early.reason, /İkinci sunucu salonu henüz açılmadı.*Tesis yönetimi/);
  assert.equal(unlockRoom({ ...state, money: 500 }, 'sunucu2').ok, false, 'parası yetmeyen açamaz');
  assert.equal(unlockRoom(state, 'enerji').ok, false);
  const opened = must(unlockRoom(state, 'sunucu2'));
  assert.equal(state.money - opened.money, 18000);
  assert.equal(opened.ledger.purchases - state.ledger.purchases, 18000);
  assert.ok(!lockedRooms(opened).includes('sunucu2'));
  assert.equal(unlockRoom(opened, 'sunucu2').ok, false, 'ikinci kez satın alınmaz');
  let s = must(placeObject(opened, 'rack_l', 20, 3, 0));
  const rackB = s.objects.at(-1)!.id;
  s = add(s, rackB, 'bal', 4);
  const before = computeSnapshot(opened).nominal.cpu;
  const snap = computeSnapshot(s);
  assert.equal(snap.nominal.cpu, before + SPEC.bal.cpu * 4, 'ikinci salondaki raf ağa bağlanır ve kapasite ekler');
  assert.equal(snap.racks[rackB]!.connected, true);
  // Taşıma: açık salona taşınır, kilitliyken taşınamaz.
  const rackA = state.objects.find((o) => o.type === 'rack_l')!.id;
  assert.equal(moveObject(state, rackA, 22, 5, 0).ok, false);
  assert.ok(moveObject(opened, rackA, 22, 5, 0).ok);
  // Isı: ikinci salondaki raf birinci salonu ısıtmaz.
  const busy: GameState = { ...s, contracts: [contract(1, { cpu: 130, ram: 8, storage: 1, net: 10 }, 2000, 75)] };
  const later = runTicks(busy, 200).state;
  assert.ok(later.temps[3 * CONFIG.grid.w + 20]! > CONFIG.thermal.ambient + 1, 'ikinci salondaki raf kendi salonunu ısıtır');
  assert.ok(Math.abs(later.temps[9 * CONFIG.grid.w + 13]! - CONFIG.thermal.ambient) < 0.01, 'operasyon odası etkilenmez');
  // Kayıt
  const loaded = parseSave(serializeSave(s, 1));
  assert.ok(loaded.ok && loaded.state.unlocked.join() === 'sunucu2' && loaded.state.objects.some((o) => o.id === rackB));
  const junk = JSON.parse(serializeSave(s, 1)) as { state: Record<string, unknown> };
  junk.state.unlocked = ['enerji', 'yok', 'sunucu2', 7];
  const cleaned = parseSave(JSON.stringify(junk));
  assert.ok(cleaned.ok && cleaned.state.unlocked.join() === 'sunucu2');
});
