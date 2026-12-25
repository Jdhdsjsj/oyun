import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ISP_PLANS } from '../src/sim/catalog';
import { CONFIG, HAZARDS, OBJECTS, STAFF, STAFF_ROLES, TICKS_PER_DAY, type ObjectDef } from '../src/sim/config';
import { hireStaff, placeObject, setIspPlan, setSettings, setStaffShift } from '../src/sim/actions';
import { computeSnapshot, createNewGame, runTicks } from '../src/sim/engine';
import { beginHazard, ddosResidualMbps, HAZARD_LABEL, type HazardNotice, type HazardTarget } from '../src/sim/hazards';
import { createRng } from '../src/sim/rng';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState, HazardKind } from '../src/sim/types';
import { add, calm, contract, must, SPEC } from './helpers';

interface Site { state: GameState; rackA: number; rackB: number; rackFar: number; pdu: number; sw: number }

/** Sunucu odasında üç raf (ikisi yan yana, biri uzakta), bir soğutucu ve bir anahtar; enerji odasında güç ünitesi ve UPS. */
function site(): Site {
  let s: GameState = calm({ ...createNewGame(13), money: 300_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  const pdu = s.objects.at(-1)!.id;
  s = must(placeObject(s, 'ups', 11, 0, 0));
  s = must(placeObject(s, 'sw_s', 9, 0, 0));
  const sw = s.objects.at(-1)!.id;
  s = must(setIspPlan(s, 'isp_m'));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackA = s.objects.at(-1)!.id;
  s = add(s, rackA, 'bal', 2);
  s = must(placeObject(s, 'rack_s', 6, 4, 0));
  const rackB = s.objects.at(-1)!.id;
  s = add(s, rackB, 'eco', 2);
  s = must(placeObject(s, 'rack_s', 0, 9, 0));
  const rackFar = s.objects.at(-1)!.id;
  s = add(s, rackFar, 'eco', 1);
  s = must(placeObject(s, 'cool_l', 4, 2, 0));
  s = must(placeObject(s, 'cool_l', 7, 8, 0));
  for (const x of [10, 11]) s = must(placeObject(s, 'desk', x, 7, 0));
  s = { ...s, offers: [], contracts: [contract(1, { cpu: 16, ram: 16, storage: 1, net: 800 }, 1000, 60)] };
  // Zamanlanmış felaketler testin dışına itilir; her test kendi felaketini başlatır.
  s = { ...s, settings: { ...s.settings, disasters: true }, hazards: { ...s.hazards, nextAt: 50_000_000 } };
  return { state: s, rackA, rackB, rackFar, pdu, sw };
}

function begin(state: GameState, kind: HazardKind, target?: HazardTarget, seed = 5): { state: GameState; notes: HazardNotice[] } {
  const s = structuredClone(state);
  const notes = beginHazard(s, kind, createRng(seed), target);
  return { state: s, notes };
}

const servers = (s: GameState, rackId: number) => s.objects.find((o) => o.id === rackId)!.servers;
const texts = (events: { kind: string; text?: string }[]): string => events.filter((e) => e.kind === 'notice').map((e) => e.text).join('\n');
const ticksOf = (minutes: number): number => Math.ceil(minutes / CONFIG.time.tickMinutes);

test('güvenlik donanımı: söndürme, kamera ve pompa her odaya, güvenlik duvarı yalnızca sunucu odasına kurulur', () => {
  const { state } = site();
  for (const type of ['fire_sup', 'camera', 'pump'] as const) {
    assert.ok(OBJECTS[type].price > 0);
    assert.equal(placeObject(state, type, 0, 0, 0).ok, true, `${type} sunucu odasına`);
    assert.equal(placeObject(state, type, 13, 5, 0).ok, true, `${type} enerji odasına`);
    assert.equal(placeObject(state, type, 13, 9, 0).ok, true, `${type} operasyon odasına`);
  }
  assert.equal(placeObject(state, 'firewall', 0, 0, 0).ok, true);
  assert.equal(placeObject(state, 'firewall', 13, 5, 0).ok, false, 'güvenlik duvarı enerji odasına konmaz');
  assert.ok(STAFF_ROLES.includes('guvenlik'), 'güvenlik görevlisi işe alınabilir');
  assert.deepEqual(Object.keys(HAZARD_LABEL).sort(), ['ddos', 'hirsiz', 'su', 'yangin']);
});

test('yangın: söndürme sistemi yoksa kaynak raf yanar, yakındaki raf zarar görür, uzaktaki kurtulur', () => {
  const { state, rackA, rackB, rackFar } = site();
  const started = begin(state, 'yangin', { objectId: rackA });
  const h = started.state.hazards.active!;
  assert.deepEqual({ kind: h.kind, roomId: h.roomId, objectId: h.objectId, mitigated: h.mitigated }, { kind: 'yangin', roomId: 'sunucu', objectId: rackA, mitigated: false });
  assert.equal(h.endMinute - h.startMinute, HAZARDS.fire.minutes);
  assert.ok(started.notes.some((n) => n.severity === 'danger' && /Yangın/.test(n.text) && n.objectId === rackA));
  const snap = computeSnapshot(started.state);
  assert.equal(snap.hazard?.kind, 'yangin');
  assert.ok(snap.alertCount >= 1);
  assert.ok(snap.heatSources.some((src) => Math.abs(src.kw - HAZARDS.fire.heatKw) < 1e-9), 'yangın odayı ısıtır');

  const after = runTicks(started.state, ticksOf(HAZARDS.fire.minutes));
  assert.equal(after.state.hazards.active, null, 'yangın süresi dolunca biter');
  assert.ok(servers(after.state, rackA).every((s) => s.health === 0), 'kaynak raftaki sunucular yanar');
  const near = servers(after.state, rackB)[0]!.health;
  assert.ok(near < 70 && near > 0, `iki kare ötedeki raf zarar görür (${near.toFixed(0)})`);
  assert.ok(servers(after.state, rackFar)[0]!.health > 85, 'uzaktaki raf alevden etkilenmez');
  assert.match(texts(after.events), /Yangın kontrol altına alındı/);
  assert.ok(after.state.chronicle.some((c) => c.kind === 'kriz' && /Yangın/.test(c.title)));
  assert.equal(after.state.hazards.count, 1);
  assert.ok(after.state.hazards.nextAt > after.state.minute, 'bir sonraki felaket ileri bir tarihe planlanır');
});

test('yangın söndürme sistemi: aynı odadaysa yangını ilk dakikada söndürür; başka odadaki işe yaramaz', () => {
  const { state, rackA } = site();
  const protectedSite = must(placeObject(state, 'fire_sup', 0, 0, 0));
  const started = begin(protectedSite, 'yangin', { objectId: rackA });
  assert.equal(started.state.hazards.active!.mitigated, true);
  assert.ok(started.notes.some((n) => /söndürme sistemi/i.test(n.text)));
  const after = runTicks(started.state, 1).state;
  assert.equal(after.hazards.active, null);
  assert.ok(servers(after, rackA).every((s) => Math.abs(s.health - (100 - HAZARDS.fire.smokeDamage)) < 0.5), 'yalnızca duman hasarı kalır');
  assert.ok(Math.abs(after.ledger.repairs - protectedSite.ledger.repairs - HAZARDS.fire.refillFee) < 1e-6, 'söndürücü dolum ücreti kesilir');

  const wrongRoom = must(placeObject(state, 'fire_sup', 13, 5, 0));
  assert.equal(begin(wrongRoom, 'yangin', { objectId: rackA }).state.hazards.active!.mitigated, false);
});

test('güvenlik görevlisi yangına ilk müdahaleyi yapar: yangın daha kısa sürer', () => {
  const { state, rackA } = site();
  const guarded = must(hireStaff(state, 'guvenlik'));
  assert.equal(STAFF.guvenlik.name, 'Güvenlik Görevlisi');
  const h = begin(guarded, 'yangin', { objectId: rackA }).state.hazards.active!;
  assert.equal(h.endMinute - h.startMinute, HAZARDS.fire.guardMinutes);
  assert.ok(HAZARDS.fire.guardMinutes < HAZARDS.fire.minutes);
});

test('yangın güç ünitesinde çıkarsa ünite yangın boyunca devre dışı kalır, sonra onarılır', () => {
  const { state, pdu } = site();
  const base = computeSnapshot(state).power.gridCapacityKw;
  const started = begin(state, 'yangin', { objectId: pdu });
  assert.equal(started.state.hazards.active!.roomId, 'enerji');
  const during = computeSnapshot(started.state);
  assert.ok(during.offlineIds.includes(pdu));
  assert.equal(during.power.gridCapacityKw, CONFIG.power.baseCapacityKw, 'yanan ünite güç dağıtmaz');
  const after = runTicks(started.state, ticksOf(HAZARDS.fire.minutes)).state;
  assert.deepEqual(computeSnapshot(after).offlineIds, [], 'yangından sonra ünite yeniden devrededir');
  // Oda yangından sonra bir süre sıcak kalır (sıcak ünite az güç dağıtır); soğuyunca kapasite eski değerine döner.
  assert.equal(computeSnapshot(runTicks(after, 90).state).power.gridCapacityKw, base, 'oda soğuyunca kapasite tamdır');
  const repair = OBJECTS.pdu_l.price * HAZARDS.fire.repairRatio;
  assert.ok(after.ledger.repairs - state.ledger.repairs >= repair - 1e-6, `onarım bedeli kesilir (${repair})`);
});

test('su baskını: pompasız odada yerdeki elektrik cihazları devre dışı kalır, rafların alt sunucusu zarar görür', () => {
  const { state, pdu, rackA, sw } = site();
  const energy = begin(state, 'su', { roomId: 'enerji' });
  assert.equal(energy.state.hazards.active!.kind, 'su');
  assert.ok(energy.notes.some((n) => /Su baskını/.test(n.text)));
  const during = computeSnapshot(energy.state);
  assert.ok(during.offlineIds.includes(pdu), 'güç ünitesi sular altında');
  assert.equal(during.power.gridCapacityKw, CONFIG.power.baseCapacityKw);
  assert.ok(during.power.factor < 1, 'güç yetmez');
  const ended = runTicks(energy.state, ticksOf(HAZARDS.flood.minutes));
  assert.equal(ended.state.hazards.active, null);
  assert.deepEqual(computeSnapshot(ended.state).offlineIds, []);
  assert.match(texts(ended.events), /Su çekildi/);
  assert.ok(ended.state.ledger.repairs - state.ledger.repairs >= HAZARDS.flood.cleanupFee * 2 - 1e-6, 'temizlik ve kurutma bedeli kesilir');

  const hall = begin(state, 'su', { roomId: 'sunucu' });
  const hallSnap = computeSnapshot(hall.state);
  assert.ok(hallSnap.offlineIds.includes(sw), 'ağ anahtarı sular altında');
  assert.equal(hallSnap.racks[rackA]!.connected, false, 'raflar ağdan düşer');
  const wet = runTicks(hall.state, ticksOf(HAZARDS.flood.minutes)).state;
  const [bottom, top] = servers(wet, rackA);
  assert.ok(bottom!.health < 60, `en alttaki sunucu su alır (${bottom!.health.toFixed(0)})`);
  assert.ok(top!.health > 95, 'üstteki sunucu kuru kalır');
});

test('su sensörü ve tahliye pompası baskını hemen boşaltır', () => {
  const { state, pdu } = site();
  const pumped = must(placeObject(state, 'pump', 13, 5, 0));
  const started = begin(pumped, 'su', { roomId: 'enerji' });
  assert.equal(started.state.hazards.active!.mitigated, true);
  assert.ok(started.notes.some((n) => /pompa/i.test(n.text)));
  assert.equal(computeSnapshot(started.state).offlineIds.includes(pdu), false, 'cihazlar çalışmaya devam eder');
  const after = runTicks(started.state, 1).state;
  assert.equal(after.hazards.active, null);
  assert.ok(Math.abs(after.ledger.repairs - pumped.ledger.repairs - HAZARDS.flood.pumpFee) < 1e-6);
});

test('DDoS saldırısı: güvenlik duvarı yoksa ağ kapasitesi düşer ve müşteri eksik hizmet alır', () => {
  const { state } = site();
  const normal = computeSnapshot(state);
  assert.equal(normal.net.capacityMbps, 1000);
  assert.equal(normal.service, 1);
  const started = begin(state, 'ddos');
  const h = started.state.hazards.active!;
  assert.equal(h.kind, 'ddos');
  assert.ok(h.mbps >= 900 && h.mbps <= 1600, `saldırı hattın boyutuyla orantılı (${h.mbps} Mbps)`);
  assert.ok(h.endMinute - h.startMinute >= HAZARDS.ddos.minMinutes && h.endMinute - h.startMinute <= HAZARDS.ddos.maxMinutes);
  assert.ok(started.notes.some((n) => /DDoS/.test(n.text)));
  const during = computeSnapshot(started.state);
  assert.ok(during.ddosMbps > 0);
  assert.ok(during.net.capacityMbps < 200, `hat saldırı trafiğiyle dolar (${during.net.capacityMbps} Mbps kaldı)`);
  assert.ok(during.net.capacityMbps >= 1000 * HAZARDS.ddos.floor - 1e-9, 'hat tümüyle kesilmez');
  assert.ok(during.service < 0.3, 'ağ isteyen müşteri eksik hizmet alır');
  const after = runTicks(started.state, ticksOf(h.endMinute - h.startMinute));
  assert.equal(after.state.hazards.active, null);
  assert.equal(computeSnapshot(after.state).net.capacityMbps, 1000);
  assert.match(texts(after.events), /Saldırı sona erdi/);
});

test('güvenlik duvarı saldırı trafiğini süzer: hizmet etkilenmez', () => {
  const { state } = site();
  const shielded = must(placeObject(state, 'firewall', 8, 0, 0));
  const started = begin(shielded, 'ddos');
  assert.equal(started.state.hazards.active!.mitigated, true);
  assert.ok(started.notes.some((n) => /süz/.test(n.text)));
  const during = computeSnapshot(started.state);
  assert.equal(during.ddosMbps, 0);
  assert.equal(during.net.capacityMbps, 1000);
  assert.equal(during.service, 1);
  // Saldırı sırasında kurulan güvenlik duvarı da hemen işe yarar.
  const late = must(placeObject(begin(state, 'ddos').state, 'firewall', 8, 0, 0));
  assert.equal(computeSnapshot(late).net.capacityMbps, 1000);
});

test('hırsızlık: kamera ve görevli birlikte önler; yalnız kamera sigortayı işletir; korumasız tesis sunucusunu kaybeder', () => {
  const { state, rackA } = site();
  const value = SPEC.bal.price;

  const robbed = begin(state, 'hirsiz');
  assert.equal(servers(robbed.state, rackA).length, 1, 'en değerli sunucu çalınır');
  assert.equal(robbed.state.money, state.money, 'sigorta ödemez');
  assert.ok(robbed.notes.some((n) => n.severity === 'danger' && /çalındı/.test(n.text)));
  assert.equal(robbed.state.hazards.active, null, 'hırsızlık anlık bir olaydır');
  assert.equal(robbed.state.hazards.count, 1);
  assert.ok(robbed.notes.some((n) => n.chronicle && /Hırsızlık/.test(n.chronicle.title)), 'şirket geçmişine yazılacak kayıt üretilir');

  const watched = must(placeObject(state, 'camera', 0, 0, 0));
  const recorded = begin(watched, 'hirsiz');
  assert.equal(servers(recorded.state, rackA).length, 1);
  const paid = Math.round(value * HAZARDS.theft.insuranceRatio);
  assert.equal(recorded.state.money - watched.money, paid, 'kamera kaydıyla sigorta öder');
  assert.equal(recorded.state.ledger.bonuses - watched.ledger.bonuses, paid);

  const guarded = must(hireStaff(watched, 'guvenlik'));
  const saved = begin(guarded, 'hirsiz');
  assert.equal(servers(saved.state, rackA).length, 2, 'kamera ve görevli varken hırsızlık önlenir');
  assert.ok(saved.notes.some((n) => n.severity === 'success' && /yakaladı/.test(n.text)));

  // Gündüz vardiyasındaki görevli gece 02:00'de yoktur.
  const dayGuard = { ...must(setStaffShift(guarded, 'guvenlik', 'gunduz')), minute: 2 * 60 };
  assert.equal(servers(begin(dayGuard, 'hirsiz').state, rackA).length, 1);

  // Görevli var, kamera yok: bazen yakalar, bazen kaçırır.
  const guardOnly = must(hireStaff(state, 'guvenlik'));
  const outcomes = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((seed) => servers(begin(guardOnly, 'hirsiz', undefined, seed).state, rackA).length);
  assert.ok(outcomes.includes(1) && outcomes.includes(2), `kamerasız görevli her zaman yakalayamaz (${outcomes.join('')})`);

  const empty: GameState = { ...state, objects: state.objects.map((o) => ({ ...o, servers: [] })) };
  const nothing = begin(empty, 'hirsiz');
  assert.deepEqual(nothing.notes, []);
  assert.equal(nothing.state.hazards.count, 0, 'çalınacak sunucu yoksa olay olmaz');
});

test('felaket takvimi: ilk felaket birkaç gün sonra gelir, kapatılabilir, ana rastgele akışı bozmaz', () => {
  const fresh = createNewGame(99);
  assert.equal(fresh.settings.disasters, true);
  assert.equal(fresh.hazards.active, null);
  assert.equal(fresh.hazards.count, 0);
  assert.ok(fresh.hazards.nextAt >= HAZARDS.firstAfterDays * 1440, 'ilk günler sakin geçer');
  assert.notEqual(createNewGame(98).hazards.nextAt + createNewGame(98).hazards.seed, fresh.hazards.nextAt + fresh.hazards.seed, 'takvim tohuma bağlıdır');

  const { state } = site();
  const scheduled: GameState = { ...state, hazards: { ...createNewGame(99).hazards } };
  const off = must(setSettings(scheduled, { disasters: false }));
  const days = 30 * TICKS_PER_DAY;
  const ranOn = runTicks(scheduled, days).state;
  const ranOff = runTicks(off, days).state;
  assert.ok(ranOn.hazards.count >= 2, `otuz günde birkaç felaket yaşanır (${ranOn.hazards.count})`);
  assert.equal(ranOff.hazards.count, 0, 'ayar kapalıyken felaket olmaz');
  assert.equal(ranOff.hazards.active, null);

  const quiet = HAZARDS.firstAfterDays * TICKS_PER_DAY - 20;
  assert.equal(runTicks(scheduled, quiet).state.seed, runTicks(off, quiet).state.seed, 'felaket takvimi oyunun ana rastgele akışından sayı tüketmez');
});

test('önlemleri tam olan tesis otuz günü kayıpsız geçirir', () => {
  const { state } = site();
  let s = state;
  const gear = [['fire_sup', 0, 0], ['pump', 1, 0], ['camera', 2, 0], ['firewall', 8, 0], ['fire_sup', 13, 5], ['pump', 13, 4], ['fire_sup', 13, 9], ['pump', 12, 9]] as const;
  for (const [type, x, z] of gear) s = must(placeObject(s, type, x, z, 0));
  s = must(hireStaff(s, 'guvenlik'));
  s = { ...s, hazards: { ...createNewGame(99).hazards } };
  const count = (g: GameState): number => g.objects.reduce((n, o) => n + o.servers.length, 0);
  const r = runTicks(s, 30 * TICKS_PER_DAY);
  assert.ok(r.state.hazards.count >= 2, `felaketler yine de gelir (${r.state.hazards.count})`);
  assert.equal(count(r.state), count(s), 'hiçbir sunucu kaybedilmez');
  assert.ok(r.state.objects.every((o) => o.servers.every((sv) => sv.health > 70)), 'sunucular ayakta');
  assert.doesNotMatch(texts(r.events), /Yangın!|Su baskını!|DDoS saldırısı!|çalındı/, 'hiçbir felaket önlemsiz yakalanmaz');
});

test('saldırı ve su baskını önceden haber verir', () => {
  const { state } = site();
  for (const [kind, pattern, minutes] of [['ddos', /saldırı hazırlığı/, HAZARDS.ddos.warningMinutes], ['su', /Meteoroloji/, HAZARDS.flood.warningMinutes]] as const) {
    const s: GameState = { ...state, hazards: { ...state.hazards, nextAt: 600, nextKind: kind, warned: false } };
    const before = runTicks(s, (600 - minutes) / 10);
    assert.doesNotMatch(texts(before.events), pattern);
    const warned = runTicks(before.state, 1);
    assert.match(texts(warned.events), pattern);
    assert.equal(warned.state.hazards.active, null, 'uyarı anında felaket henüz başlamamıştır');
    const hit = runTicks(warned.state, minutes / 10);
    assert.equal(hit.state.hazards.active?.kind ?? (hit.state.hazards.count > 0 ? kind : null), kind, 'vakti gelince başlar');
  }
});

test('felaket durumu kayıtta korunur; felaket bilgisi olmayan eski kayıt yeni bir takvimle açılır', () => {
  const { state, rackA } = site();
  const burning = runTicks(begin(state, 'yangin', { objectId: rackA }).state, 2).state;
  const loaded = parseSave(serializeSave(burning, 1));
  assert.ok(loaded.ok);
  if (!loaded.ok) return;
  assert.deepEqual(loaded.state.hazards, burning.hazards);

  const old = JSON.parse(serializeSave(burning, 1)) as { version: number; state: Record<string, unknown> };
  delete old.state.hazards;
  old.version = 2;
  const migrated = parseSave(JSON.stringify(old));
  assert.ok(migrated.ok);
  if (!migrated.ok) return;
  assert.equal(migrated.state.hazards.active, null);
  assert.ok(migrated.state.hazards.nextAt >= burning.minute + HAZARDS.minGapDays * 1440, 'eski kayıtta ilk felaket hemen gelmez');
  assert.ok(Object.keys(HAZARD_LABEL).includes(migrated.state.hazards.nextKind));

  const broken = JSON.parse(serializeSave(burning, 1)) as { state: { hazards: Record<string, unknown> } };
  broken.state.hazards = { nextAt: 'yarın', nextKind: 'uzaylı', active: { kind: 'yangin', objectId: 999999, startMinute: 0, endMinute: 5 } };
  const fixed = parseSave(JSON.stringify(broken));
  assert.ok(fixed.ok && fixed.state.hazards.active === null, 'silinmiş nesneye bağlı felaket kapanır');
});

test('kurumsal güvenlik duvarı: 20 Gbps süzer; 100 Gbps hattaki en büyük saldırıyı korumalı tarifeyle birlikte karşılar', () => {
  const small: ObjectDef = OBJECTS.firewall;
  const big: ObjectDef = OBJECTS.firewall_l;
  assert.equal(big.kind, 'firewall');
  assert.equal(big.scrubMbps, 20_000);
  assert.ok(big.price > small.price * 5 && big.price / big.scrubMbps! < small.price / small.scrubMbps!, 'pahalıdır ama süzdüğü Mbps başına ucuzdur');
  assert.match(big.desc, /20 Gbps/);
  const worst = 100_000 * HAZARDS.ddos.maxScale;
  const attack = (plan: string, walls: number): number => {
    let s: GameState = must(setIspPlan({ ...createNewGame(8), money: 5_000_000 }, plan));
    for (let i = 0; i < walls; i++) s = must(placeObject(s, 'firewall_l', i, 0, 0));
    s.hazards.active = { kind: 'ddos', roomId: null, objectId: null, startMinute: 0, endMinute: 600, mitigated: false, mbps: worst };
    return ddosResidualMbps(s, s.objects);
  };
  const plain = ISP_PLANS.find((p) => p.mbps === 100_000 && !p.scrubMbps && p.setupFee > 0)!.id;
  const shielded = ISP_PLANS.find((p) => p.mbps === 100_000 && (p.scrubMbps ?? 0) > 0)!.id;
  assert.equal(attack(plain, 0), worst, 'korumasız hatta saldırının tamamı gelir');
  assert.equal(attack(plain, 8), 0, 'sekiz kurumsal güvenlik duvarı en büyük saldırıyı süzer');
  assert.equal(attack(shielded, 3), 0, 'korumalı tarife ve üç kurumsal güvenlik duvarı yeter');
  assert.ok(attack(shielded, 0) > 0 && attack(shielded, 0) < worst);
  // Yalnızca sunucu salonlarına kurulur.
  assert.equal(placeObject({ ...createNewGame(8), money: 500_000 }, 'firewall_l', 12, 2, 0).ok, false);
});
