import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, CUSTOMER_RULES, TICKS_PER_DAY, TICK_HOURS } from '../src/sim/config';
import { acceptOffer, hireStaff, markInboxRead, placeObject, respondComplaint } from '../src/sim/actions';
import { CUSTOMERS, fillOffers } from '../src/sim/contracts';
import { contactOf, isLoyal, lateFee, reputationTier, slaPenalty, unreadCount } from '../src/sim/customers';
import { createNewGame, runTicks } from '../src/sim/engine';
import { createRng } from '../src/sim/rng';
import { parseSave, serializeSave } from '../src/sim/save';
import type { ContractOffer, GameState, InboxMessage } from '../src/sim/types';
import { add, contract, must, online, res } from './helpers';

/** 48 çekirdekli küçük bir tesis: iki dengeli sunucu, soğutma, güç, ağ ve dört masa. */
function shop(servers = 2): { state: GameState; rackId: number } {
  let s: GameState = online({ ...createNewGame(61), money: 200_000 });
  s = must(placeObject(s, 'pdu_l', 12, 0, 0));
  s = must(placeObject(s, 'rack_l', 4, 4, 0));
  const rackId = s.objects.at(-1)!.id;
  if (servers > 0) s = add(s, rackId, 'bal', servers);
  s = must(placeObject(s, 'cool_l', 5, 4, 0));
  for (const x of [10, 11, 12, 13]) s = must(placeObject(s, 'desk', x, 7, 0));
  return { state: { ...s, offers: [] }, rackId };
}

function offer(id: number, cpu: number, customer = CUSTOMERS[0]!.name, extra: Partial<ContractOffer> = {}): ContractOffer {
  return { id, customer, blurb: '', profile: 'web', req: res({ cpu, ram: 8, storage: 1, net: 10 }), dailyIncome: 1000, durationDays: 5, penalty: 2000, expiresDay: 99, sla: 0.99, ...extra };
}

const inbox = (s: GameState, kind: InboxMessage['kind']): InboxMessage[] => s.inbox.filter((m) => m.kind === kind);
const hours = (h: number): number => Math.round(h / TICK_HOURS);

test('her müşterinin adı ve görevi olan bir muhatabı vardır', () => {
  const people = new Set<string>();
  for (const c of CUSTOMERS) {
    const contact = contactOf(c.name);
    assert.ok(contact.person.length > 3 && contact.role.length > 3, `${c.name}: ${contact.person}`);
    people.add(contact.person);
  }
  assert.equal(people.size, CUSTOMERS.length, 'her müşterinin muhatabı farklı biridir');
  assert.deepEqual(contactOf('Bilinmeyen Firma'), { person: 'Yetkili', role: 'Müşteri temsilcisi' });
});

test('itibar puanı beş kademede okunur', () => {
  assert.deepEqual([10, 40, 60, 75, 90].map((r) => reputationTier(r).label), ['Kötü şöhretli', 'Tanınmıyor', 'Güvenilir', 'Saygın', 'Seçkin']);
  assert.deepEqual([10, 40, 60, 75, 90].map((r) => reputationTier(r).stars), [1, 2, 3, 4, 5]);
});

test('sözleşme imzalanınca müşterinin muhatabı yazar; gelen kutusu okunmamışları sayar', () => {
  const { state } = shop();
  assert.deepEqual(state.inbox, []);
  const signed = must(acceptOffer({ ...state, offers: [offer(900, 24)] }, 900));
  assert.equal(signed.inbox.length, 1);
  const m = signed.inbox[0]!;
  assert.equal(m.kind, 'bilgi');
  assert.equal(m.from, CUSTOMERS[0]!.name);
  assert.equal(m.person, contactOf(CUSTOMERS[0]!.name).person);
  assert.equal(m.contractId, 900);
  assert.equal(m.read, false);
  assert.equal(unreadCount(signed), 1);
  const read = must(markInboxRead(signed));
  assert.equal(unreadCount(read), 0);
  assert.equal(signed.contracts[0]!.started, false, 'hizmet henüz başlamadı');
  assert.equal(runTicks(signed, 1).state.contracts[0]!.started, true, 'kapasite yetiyorsa ilk adımda başlar');
  assert.equal(inbox(runTicks(signed, TICKS_PER_DAY).state, 'ceza').length, 0, 'zamanında başlayan hizmete ceza yok');
});

test('gecikme cezası: hizmet devreye alma süresinde başlamazsa geciken her saat için ceza işler', () => {
  const { state, rackId } = shop(0); // sunucu yok: hizmet verilemez
  const signed = must(acceptOffer({ ...state, offers: [offer(901, 24)] }, 901));
  const grace = hours(CUSTOMER_RULES.startGraceHours);
  const waiting = runTicks(signed, grace + hours(5)).state;
  const c = waiting.contracts[0]!;
  assert.equal(c.started, false);
  assert.equal(c.lateTicks, hours(5), 'devreye alma süresinden sonraki her adım gecikme sayılır');
  assert.equal(waiting.ledger.penalties, 0, 'ceza hizmet başladığında kesilir');

  // Beş saat geç de olsa sunucular takılır: hizmet başlar, ceza kesilir.
  const fixed = runTicks(add(waiting, rackId, 'bal', 2), 2);
  const fee = lateFee(1000, hours(5));
  assert.equal(fee, 1000 * CUSTOMER_RULES.lateFeePerHour * 5);
  assert.equal(fixed.state.contracts[0]!.started, true);
  assert.ok(Math.abs(fixed.state.ledger.penalties - fee) < 1e-6, `gecikme cezası ${fee} (${fixed.state.ledger.penalties})`);
  assert.ok(inbox(fixed.state, 'ceza').some((m) => /5 saat/.test(m.body) && m.contractId === 901), 'ceza mesajla bildirilir');
  assert.ok(fixed.events.some((e) => e.kind === 'notice' && /gecikme cezası/i.test(e.text)));

  // Hizmet hiç tam başlamazsa (kapasite biraz eksik) ceza üst sınırda bir kez kesilir, sözleşme normal işleyişe geçer.
  const slow = must(acceptOffer({ ...shop(2).state, offers: [offer(902, 53)] }, 902));
  const never = runTicks(slow, grace + hours(CUSTOMER_RULES.lateFeeCapHours) + 5).state;
  const total = never.ledger.penalties + never.history.reduce((sum, d) => sum + d.penalties, 0);
  assert.ok(Math.abs(total - lateFee(1000, hours(CUSTOMER_RULES.lateFeeCapHours))) < 1e-6, `üst sınır cezası (${total})`);
  assert.equal(never.contracts[0]!.started, true);
  assert.equal(lateFee(1000, hours(100)), lateFee(1000, hours(CUSTOMER_RULES.lateFeeCapHours)), 'ceza üst sınırı aşmaz');
});

test('SLA cezası: günün ortalama hizmeti sözün altında kalırsa gün sonunda ceza kesilir', () => {
  assert.equal(slaPenalty(1000, 0.99, 1), 0);
  assert.equal(slaPenalty(1000, 0.99, 0.99), 0);
  assert.equal(slaPenalty(1000, 0.99, 0.94), Math.round(1000 * (CUSTOMER_RULES.slaPenaltyBase + 0.05 * CUSTOMER_RULES.slaPenaltyPerPoint)));
  assert.equal(slaPenalty(1000, 0.99, 0.2), 1000 * CUSTOMER_RULES.slaPenaltyMax, 'ceza günlük gelirin yarısını aşmaz');

  const { state } = shop(2); // 48 çekirdek
  const half: GameState = { ...state, contracts: [{ ...contract(1, { cpu: 96, ram: 8, storage: 1, net: 10 }, 1000, 30), customer: CUSTOMERS[1]!.name }] };
  const day = runTicks(half, TICKS_PER_DAY);
  const report = day.state.history.at(-1)!;
  assert.ok(Math.abs(report.penalties - 1000 * CUSTOMER_RULES.slaPenaltyMax) < 1e-6, `yarım hizmette en yüksek ceza (${report.penalties})`);
  assert.ok(inbox(day.state, 'ceza').some((m) => /SLA/.test(m.subject) && m.from === CUSTOMERS[1]!.name));
  assert.ok(day.events.some((e) => e.kind === 'notice' && /SLA cezası/.test(e.text)));

  const fine: GameState = { ...state, contracts: [contract(1, { cpu: 24, ram: 8, storage: 1, net: 10 }, 1000, 30)] };
  assert.equal(runTicks(fine, TICKS_PER_DAY).state.history.at(-1)!.penalties, 0, 'tam hizmette ceza yok');
});

test('şikâyet: hizmet üç saat aksarsa müşteri yazar; özür ya da indirimle yanıtlanır, yanıtsız kalırsa kırılır', () => {
  const { state } = shop(2);
  const short: GameState = { ...state, contracts: [{ ...contract(7, { cpu: 60, ram: 8, storage: 1, net: 10 }, 1000, 30), customer: CUSTOMERS[2]!.name }] };
  const before = runTicks(short, hours(CUSTOMER_RULES.complaintAfterHours) - 1).state;
  assert.equal(inbox(before, 'sikayet').length, 0);
  const r = runTicks(before, 1);
  const complaint = inbox(r.state, 'sikayet')[0]!;
  assert.ok(complaint, 'üçüncü saatin sonunda şikâyet gelir');
  assert.equal(complaint.reply, 'bekliyor');
  assert.equal(complaint.contractId, 7);
  assert.equal(complaint.person, contactOf(CUSTOMERS[2]!.name).person);
  assert.ok(r.events.some((e) => e.kind === 'notice' && /şikâyet/i.test(e.text)));
  assert.equal(inbox(runTicks(r.state, 30).state, 'sikayet').length, 1, 'aynı gün ikinci şikâyet gelmez');

  const sat = r.state.contracts[0]!.satisfaction;
  const sorry = must(respondComplaint(r.state, complaint.id, 'ozur'));
  assert.ok(Math.abs(sorry.contracts[0]!.satisfaction - sat - CUSTOMER_RULES.apologyBoost) < 1e-9);
  assert.equal(sorry.money, r.state.money, 'özür bedavadır');
  assert.equal(sorry.inbox.find((m) => m.id === complaint.id)!.reply, 'ozur');
  assert.equal(respondComplaint(sorry, complaint.id, 'indirim').ok, false, 'aynı şikâyet iki kez yanıtlanmaz');

  const deal = must(respondComplaint(r.state, complaint.id, 'indirim'));
  const cost = 1000 * CUSTOMER_RULES.discountRatio;
  assert.ok(Math.abs(r.state.money - deal.money - cost) < 1e-9, 'indirim günlük gelirin bir kısmına mal olur');
  assert.ok(Math.abs(deal.ledger.penalties - r.state.ledger.penalties - cost) < 1e-9);
  assert.ok(Math.abs(deal.contracts[0]!.satisfaction - sat - CUSTOMER_RULES.discountBoost) < 1e-9);
  assert.equal(respondComplaint(r.state, 123456, 'ozur').ok, false);
  assert.equal(respondComplaint(r.state, complaint.id, 'hediye').ok, false);

  // Yanıtsız bırakılan şikâyet gün sonunda kapanır ve memnuniyeti düşürür.
  const ignored = runTicks(r.state, TICKS_PER_DAY - hours(CUSTOMER_RULES.complaintAfterHours)).state;
  assert.equal(ignored.inbox.find((m) => m.id === complaint.id)!.reply, 'yanitsiz');
  const answered = runTicks(sorry, TICKS_PER_DAY - hours(CUSTOMER_RULES.complaintAfterHours)).state;
  assert.ok(
    Math.abs(answered.contracts[0]!.satisfaction - ignored.contracts[0]!.satisfaction - CUSTOMER_RULES.apologyBoost - CUSTOMER_RULES.ignoredPenalty) < 1e-6,
    'yanıtlayan ile yanıtlamayan arasındaki fark: özrün kazancı + yanıtsızlığın cezası',
  );
});

test('müşteri temsilcisi şikâyetleri kendiliğinden yanıtlar', () => {
  const { state } = shop(2);
  const short: GameState = { ...must(hireStaff(state, 'musteri')), contracts: [contract(7, { cpu: 60, ram: 8, storage: 1, net: 10 }, 1000, 30)] };
  const r = runTicks(short, hours(CUSTOMER_RULES.complaintAfterHours)).state;
  const complaint = inbox(r, 'sikayet')[0]!;
  assert.equal(complaint.reply, 'temsilci');
  assert.equal(respondComplaint(r, complaint.id, 'ozur').ok, false, 'temsilcinin yanıtladığı şikâyet kapanmıştır');
});

test('teşekkür ve sadakat: memnun ayrılan müşteri yazar; iki iyi işten sonra sadık müşteri olur ve daha çok öder', () => {
  const { state } = shop(2);
  const name = CUSTOMERS[3]!.name;
  const happy = (s: GameState, id: number): GameState => ({ ...s, contracts: [{ ...contract(id, { cpu: 24, ram: 8, storage: 1, net: 10 }, 1000, 1, { satisfaction: 95 }), customer: name }] });
  const once = runTicks(happy(state, 1), TICKS_PER_DAY).state;
  assert.equal(once.contracts.length, 0, 'sözleşme tamamlandı');
  assert.ok(inbox(once, 'tesekkur').some((m) => m.from === name));
  assert.deepEqual(once.clients[name], { deals: 1, good: 1, bad: 0, bannedUntilDay: 0 });
  assert.equal(isLoyal(once, name), false);
  const twice = runTicks(happy(once, 2), TICKS_PER_DAY).state;
  assert.equal(twice.clients[name]!.good, 2);
  assert.equal(isLoyal(twice, name), true);

  // Aynı tohumla üretilen teklifler: sadık müşterinin teklifi işaretlidir ve %8 fazla öder.
  const ctx = { day: 5, nominalCpu: 48, nominalGpu: 0, reputation: 80 };
  const plain = fillOffers(createRng(4), [], [], 1, ctx).offers;
  const target = plain[0]!.customer;
  const loyal = fillOffers(createRng(4), [], [], 1, { ...ctx, loyal: [target] }).offers;
  assert.deepEqual(loyal.map((o) => o.customer), plain.map((o) => o.customer), 'sadakat teklif sırasını değiştirmez');
  assert.equal(loyal[0]!.loyal, true);
  assert.equal(plain[0]!.loyal, undefined);
  assert.ok(Math.abs(loyal[0]!.dailyIncome / plain[0]!.dailyIncome - CUSTOMER_RULES.loyalBonus) < 0.02, `sadık müşteri daha çok öder (${plain[0]!.dailyIncome} → ${loyal[0]!.dailyIncome})`);
  assert.deepEqual(loyal.slice(1), plain.slice(1), 'diğer teklifler aynıdır');
});

test('küsen müşteri: sözleşmeyi fesheden müşteri on gün teklif vermez', () => {
  const { state } = shop(0);
  const name = CUSTOMERS[4]!.name;
  const doomed: GameState = { ...state, contracts: [{ ...contract(3, { cpu: 24, ram: 8, storage: 1, net: 10 }, 1000, 30, { satisfaction: 0.01 }), customer: name }] };
  const gone = runTicks(doomed, 2).state;
  assert.equal(gone.contracts.length, 0, 'müşteri ayrıldı');
  assert.deepEqual(gone.clients[name], { deals: 1, good: 0, bad: 1, bannedUntilDay: 1 + CUSTOMER_RULES.banDays });
  assert.equal(isLoyal(gone, name), false);

  const ctx = { day: 2, nominalCpu: 48, nominalGpu: 0, reputation: 80 };
  for (let seed = 1; seed <= 12; seed++) {
    const offers = fillOffers(createRng(seed), [], [], 1, { ...ctx, blocked: [name] }).offers;
    assert.ok(offers.every((o) => o.customer !== name), `tohum ${seed}: küsen müşteri teklif vermez`);
  }
  // Oyunun kendi akışında da: ertesi günün tekliflerinde bu müşteri yoktur.
  const next = runTicks(gone, TICKS_PER_DAY * 3).state;
  assert.ok(next.offers.every((o) => o.customer !== name));
});

test('gelen kutusu sınırlıdır ve kayıtta korunur; mesaj bilgisi olmayan eski kayıt boş kutuyla açılır', () => {
  const { state } = shop(2);
  let s = must(acceptOffer({ ...state, offers: [offer(900, 24)] }, 900));
  s = runTicks(s, 3).state;
  const loaded = parseSave(serializeSave(s, 1));
  assert.ok(loaded.ok);
  if (!loaded.ok) return;
  assert.deepEqual(loaded.state.inbox, s.inbox);
  assert.deepEqual(loaded.state.clients, s.clients);
  assert.deepEqual(loaded.state.contracts, s.contracts);

  const many: GameState = { ...s, inbox: Array.from({ length: 60 }, (_, i) => ({ ...s.inbox[0]!, id: 5000 + i })) };
  const trimmed = runTicks(must(acceptOffer({ ...many, offers: [offer(950, 4, CUSTOMERS[5]!.name)] }, 950)), 1).state;
  assert.ok(trimmed.inbox.length <= CUSTOMER_RULES.inboxLimit);
  assert.equal(trimmed.inbox.at(-1)!.contractId, 950, 'en yeni mesaj kalır');

  const old = JSON.parse(serializeSave(s, 1)) as { version: number; state: Record<string, any> };
  delete old.state.inbox;
  delete old.state.clients;
  for (const c of old.state.contracts) { delete c.started; delete c.lateTicks; delete c.dayAcc; delete c.dayTicks; delete c.shortTicks; delete c.complainedDay; }
  old.version = 2;
  const migrated = parseSave(JSON.stringify(old));
  assert.ok(migrated.ok);
  if (!migrated.ok) return;
  assert.deepEqual(migrated.state.inbox, []);
  assert.deepEqual(migrated.state.clients, {});
  assert.equal(migrated.state.contracts[0]!.started, true, 'eski kayıttaki sözleşme başlamış sayılır; geriye dönük ceza kesilmez');
  assert.equal(CONFIG.saveVersion, 6);
});
