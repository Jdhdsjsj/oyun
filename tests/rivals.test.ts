import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillOffers } from '../src/sim/contracts';
import { TICKS_PER_DAY } from '../src/sim/config';
import { createNewGame, runTicks } from '../src/sim/engine';
import {
  advanceRivals, findRival, marketFactor, newRivalState, playerRank, RIVAL_RULES, RIVALS, rivalScore, standings, stepRivalsDay,
} from '../src/sim/rivals';
import { createRng } from '../src/sim/rng';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';

const cap = (cpu: number, gpu = 0): { cpu: number; gpu: number } => ({ cpu, gpu });

test('rakipler: beş kurgusal şirket küçükten büyüğe dizilir, hepsinin büyüme sınırı başlangıcından büyüktür', () => {
  assert.equal(RIVALS.length, 5);
  for (let i = 1; i < RIVALS.length; i++) {
    assert.ok(RIVALS[i]!.cpu > RIVALS[i - 1]!.cpu, 'başlangıç kapasitesi artar');
    assert.ok(RIVALS[i]!.reputation > RIVALS[i - 1]!.reputation, 'büyük rakip daha itibarlıdır');
  }
  for (const r of RIVALS) {
    assert.ok(r.cap > r.cpu * 2, `${r.name}: büyüyecek yeri var`);
    assert.ok(r.name.length > 4 && r.motto.length > 10);
    assert.equal(findRival(r.id), r);
  }
  assert.equal(new Set(RIVALS.map((r) => r.id)).size, RIVALS.length);
  assert.equal(findRival('yok'), undefined);
});

test('yeni oyunda rakipler başlangıç değerleriyle gelir; aynı tohum aynı takvimi, farklı tohum farklı takvimi verir', () => {
  const a = newRivalState(7);
  const b = newRivalState(7);
  assert.deepEqual(a, b);
  assert.deepEqual(a.companies.map((c) => c.id), RIVALS.map((r) => r.id));
  assert.deepEqual(a.companies.map((c) => c.cpu), RIVALS.map((r) => r.cpu));
  assert.equal(a.market, null);
  assert.equal(a.lastRank, RIVALS.length + 1, 'oyuncu en sonda başlar');
  assert.ok(a.nextEventDay >= RIVAL_RULES.firstEventDay && a.nextEventDay <= RIVAL_RULES.firstEventDay + RIVAL_RULES.firstEventSpread);
  const days = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((seed) => newRivalState(seed).nextEventDay));
  assert.ok(days.size > 1, 'ilk olay günü tohuma göre değişir');
  // Rakiplerin rastgele akışı oyunun ana akışından ayrıdır.
  const game = createNewGame(7);
  assert.deepEqual(game.rivals, a);
  assert.notEqual(game.rivals.seed, game.seed);
});

test('puan = kapasite × memnuniyet; sıralama oyuncuyu da içerir ve puana göre dizilir', () => {
  assert.equal(rivalScore(500, 80), 400);
  assert.equal(rivalScore(0, 100), 0);
  assert.equal(rivalScore(Number.NaN, 50), 0);
  const s = createNewGame(3);
  const start = standings(s, cap(0));
  assert.equal(start.length, RIVALS.length + 1);
  assert.equal(start.at(-1)!.player, true, 'kapasitesi olmayan oyuncu sonda');
  assert.equal(start.at(-1)!.rank, RIVALS.length + 1);
  assert.deepEqual(start.map((e) => e.rank), [1, 2, 3, 4, 5, 6]);
  for (let i = 1; i < start.length; i++) assert.ok(start[i - 1]!.score >= start[i]!.score);
  assert.equal(start[0]!.name, RIVALS.at(-1)!.name, 'en büyük rakip başta');
  assert.equal(playerRank(s, cap(0)), RIVALS.length + 1);
  // Oyuncu büyüdükçe sıra yükselir.
  const strong: GameState = { ...s, reputation: 95 };
  assert.equal(playerRank(strong, cap(100_000)), 1);
  const mid = playerRank({ ...s, reputation: 80 }, cap(400));
  assert.ok(mid > 1 && mid < RIVALS.length + 1, `orta sıra: ${mid}`);
  // Eşitlikte oyuncu öne geçer.
  const first = RIVALS[0]!;
  const tie = Math.ceil((rivalScore(first.cpu, first.reputation) * 100) / 50);
  assert.ok(playerRank({ ...s, reputation: 50 }, cap(tie)) <= RIVALS.length);
});

test('rakipler her gün büyür ama sınırlarını aşmaz; büyüme tohumla belirlenir', () => {
  const start = newRivalState(11);
  const later = advanceRivals(start, 60);
  const again = advanceRivals(newRivalState(11), 60);
  assert.deepEqual(later, again, 'aynı tohum aynı sonucu verir');
  assert.deepEqual(start, newRivalState(11), 'girdi değişmez');
  for (const c of later.companies) {
    const def = findRival(c.id)!;
    assert.ok(c.cpu > def.cpu, `${def.name} büyüdü: ${def.cpu} → ${c.cpu}`);
    assert.ok(c.cpu <= def.cap * RIVAL_RULES.capOvershoot, 'sınır aşılmaz');
    assert.equal(c.cpu, Math.round(c.cpu), 'tam sayı');
  }
  const far = advanceRivals(start, 2000);
  for (const c of far.companies) assert.ok(c.cpu <= findRival(c.id)!.cap * RIVAL_RULES.capOvershoot);
  // Büyüme yavaşlar: ilk 60 günde kazanılan, sınırın yakınındaki 60 günde kazanılandan çoktur.
  const leader = (state: typeof start): number => state.companies.at(-1)!.cpu;
  const earlyGain = leader(later) - leader(start);
  const lateGain = leader(advanceRivals(far, 60)) - leader(far);
  assert.ok(earlyGain > lateGain, `${earlyGain} > ${lateGain}`);
  assert.deepEqual(advanceRivals(start, 0), start);
  assert.deepEqual(advanceRivals(start, -5), start);
});

test('rakip olayları: yatırım kapasiteyi artırır, arıza itibarı düşürüp teklifleri değerlendirir, kampanya teklifleri ucuzlatır', () => {
  const kinds = new Set<string>();
  let sawMarketUp = false;
  let sawMarketDown = false;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    let s = createNewGame(seed);
    for (let day = 2; day <= 140; day++) {
      const before = structuredClone(s.rivals);
      const out = stepRivalsDay(s, day, cap(0));
      for (const n of out.notices) {
        if (n.event) kinds.add(n.event);
        assert.ok(n.text.length > 20);
      }
      const ev = out.notices.find((n) => n.event);
      if (ev) {
        const rival = RIVALS.find((r) => ev.text.includes(r.name));
        assert.ok(rival, `olay bir rakibin adını taşır: ${ev.text}`);
        const was = before.companies.find((c) => c.id === rival.id)!;
        const now = s.rivals.companies.find((c) => c.id === rival.id)!;
        if (ev.event === 'yatirim' && was.cpu * 1.3 < rival.cap) assert.ok(now.cpu > was.cpu * 1.08, 'yatırım kapasiteyi belirgin artırır');
        if (ev.event === 'ariza') {
          assert.ok(now.reputation < was.reputation - 5, 'arıza itibarı düşürür');
          assert.equal(s.rivals.market?.factor, RIVAL_RULES.outageFactor);
          assert.equal(s.rivals.market?.untilDay, day + RIVAL_RULES.outageDays);
          sawMarketUp = true;
        }
        if (ev.event === 'kampanya') {
          assert.equal(s.rivals.market?.factor, RIVAL_RULES.campaignFactor);
          assert.equal(s.rivals.market?.untilDay, day + RIVAL_RULES.campaignDays);
          sawMarketDown = true;
        }
        assert.ok(s.rivals.nextEventDay >= day + RIVAL_RULES.minGapDays && s.rivals.nextEventDay <= day + RIVAL_RULES.maxGapDays);
      }
      // Süresi dolan piyasa etkisi kalkar.
      if (s.rivals.market) assert.ok(s.rivals.market.untilDay > day, 'süresi dolan etki kalmaz');
      for (const c of s.rivals.companies) assert.ok(c.reputation >= 0 && c.reputation <= 100);
      s = { ...s };
    }
  }
  assert.deepEqual([...kinds].sort(), ['ariza', 'kampanya', 'yatirim']);
  assert.ok(sawMarketUp && sawMarketDown);
});

test('ilk ay piyasa sakindir: rakipler yalnızca yatırım yapar, teklif fiyatlarına dokunmaz', () => {
  assert.ok(RIVAL_RULES.marketFromDay >= 20);
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const s = createNewGame(seed);
    let events = 0;
    for (let day = 2; day < RIVAL_RULES.marketFromDay; day++) {
      for (const n of stepRivalsDay(s, day, cap(0)).notices) {
        if (!n.event) continue;
        events++;
        assert.equal(n.event, 'yatirim', `gün ${day}: ${n.text}`);
      }
      assert.equal(s.rivals.market, null);
      assert.equal(marketFactor(s, cap(0)), 1);
    }
    assert.ok(events >= 2, `ilk ayda yatırım haberleri gelir (${events})`);
  }
});

test('arızadan sonra rakibin itibarı her gün biraz toparlanır ama başlangıç değerini geçmez', () => {
  const s = createNewGame(5);
  s.rivals.nextEventDay = 9999;
  const target = s.rivals.companies[2]!;
  const base = findRival(target.id)!.reputation;
  target.reputation = base - 12;
  stepRivalsDay(s, 2, cap(0));
  assert.ok(target.reputation > base - 12 && target.reputation < base, `toparlanıyor: ${target.reputation}`);
  for (let day = 3; day < 60; day++) stepRivalsDay(s, day, cap(0));
  assert.equal(target.reputation, base);
});

test('piyasa çarpanı: kampanya düşürür, rakip arızası ve bölge liderliği yükseltir; yoksa 1', () => {
  const s = createNewGame(4);
  assert.equal(marketFactor(s, cap(0)), 1);
  s.rivals.market = { factor: RIVAL_RULES.campaignFactor, untilDay: 9, rivalId: 'anka', kind: 'kampanya' };
  assert.equal(marketFactor(s, cap(0)), RIVAL_RULES.campaignFactor);
  s.rivals.market = { factor: RIVAL_RULES.outageFactor, untilDay: 9, rivalId: 'anka', kind: 'ariza' };
  assert.equal(marketFactor(s, cap(0)), RIVAL_RULES.outageFactor);
  s.rivals.market = null;
  s.reputation = 95;
  assert.equal(marketFactor(s, cap(100_000)), RIVAL_RULES.leaderBonus, 'bölge lideri daha iyi teklif alır');
  s.rivals.market = { factor: RIVAL_RULES.campaignFactor, untilDay: 9, rivalId: 'anka', kind: 'kampanya' };
  assert.ok(Math.abs(marketFactor(s, cap(100_000)) - RIVAL_RULES.leaderBonus * RIVAL_RULES.campaignFactor) < 1e-9, 'etkiler çarpılır');
  assert.ok(RIVAL_RULES.campaignFactor < 1 && RIVAL_RULES.outageFactor > 1 && RIVAL_RULES.leaderBonus > 1);
});

test('teklif geliri piyasa çarpanıyla ölçeklenir; müşteri, istek ve süre aynı kalır', () => {
  const ctx = { day: 5, nominalCpu: 200, nominalGpu: 0, reputation: 70 };
  const plain = fillOffers(createRng(9), [], [], 1, ctx).offers;
  const cheap = fillOffers(createRng(9), [], [], 1, { ...ctx, incomeFactor: 0.9 }).offers;
  const rich = fillOffers(createRng(9), [], [], 1, { ...ctx, incomeFactor: 1.1 }).offers;
  assert.equal(plain.length, cheap.length);
  plain.forEach((offer, i) => {
    assert.equal(cheap[i]!.customer, offer.customer);
    assert.deepEqual(cheap[i]!.req, offer.req);
    assert.equal(cheap[i]!.durationDays, offer.durationDays);
    assert.ok(cheap[i]!.dailyIncome < offer.dailyIncome, `${cheap[i]!.dailyIncome} < ${offer.dailyIncome}`);
    assert.ok(rich[i]!.dailyIncome > offer.dailyIncome);
    assert.ok(Math.abs(cheap[i]!.dailyIncome / offer.dailyIncome - 0.9) < 0.03, 'yaklaşık %10 az');
    assert.equal(cheap[i]!.penalty, cheap[i]!.dailyIncome * 2, 'ceza yeni gelire göre');
  });
  assert.deepEqual(fillOffers(createRng(9), [], [], 1, { ...ctx, incomeFactor: 1 }).offers, plain);
  assert.deepEqual(fillOffers(createRng(9), [], [], 1, { ...ctx, incomeFactor: Number.NaN }).offers, plain, 'geçersiz çarpan yok sayılır');
});

test('sıra değişince haber verilir: geçilen rakibin adı yazar, sıra kaydedilir; değişmeyince haber yoktur', () => {
  const s = createNewGame(8);
  s.rivals.nextEventDay = 9999;
  s.reputation = 90;
  const quiet = stepRivalsDay(s, 2, cap(0));
  assert.equal(quiet.rank, null);
  assert.equal(s.rivals.lastRank, RIVALS.length + 1);
  const up = stepRivalsDay(s, 3, cap(300));
  assert.ok(up.rank, 'sıra değişti');
  assert.equal(up.rank.previous, RIVALS.length + 1);
  assert.ok(up.rank.rank < up.rank.previous);
  assert.equal(s.rivals.lastRank, up.rank.rank);
  const note = up.notices.find((n) => n.text.includes('sıra'));
  assert.ok(note && note.severity === 'success', 'yükseliş iyi haberdir');
  assert.ok(RIVALS.some((r) => note.text.includes(r.name)), `geçilen rakip yazılır: ${note.text}`);
  assert.equal(stepRivalsDay(s, 4, cap(300)).rank, null, 'aynı sırada haber yok');
  const down = stepRivalsDay(s, 5, cap(0));
  assert.ok(down.rank && down.rank.rank > down.rank.previous);
  assert.equal(down.notices.find((n) => n.text.includes('sıra'))?.severity, 'warn');
});

test('motor: rakipler yalnızca gün dönümünde ilerler ve oyunun ana rastgele akışını tüketmez', () => {
  const s = createNewGame(21);
  const half = runTicks(s, TICKS_PER_DAY - 1).state;
  assert.deepEqual(half.rivals, s.rivals, 'gün içinde değişmez');
  const day2 = runTicks(half, 1).state;
  assert.notDeepEqual(day2.rivals.companies, s.rivals.companies, 'gün dönümünde büyür');
  // Rakiplerin tohumunu değiştirmek oyunun ana akışını (teklifler, kesintiler) değiştirmez.
  const other = structuredClone(s);
  other.rivals.seed = (other.rivals.seed + 12345) >>> 0;
  const a = runTicks(s, TICKS_PER_DAY * 3).state;
  const b = runTicks(other, TICKS_PER_DAY * 3).state;
  assert.equal(a.seed, b.seed);
  assert.deepEqual(a.offers.map((o) => o.customer), b.offers.map((o) => o.customer));
  assert.equal(a.power.nextOutage, b.power.nextOutage);
});

test('motor: piyasa etkisi sürerken gelen yeni teklifler çarpanı taşır', () => {
  const base = createNewGame(33);
  base.rivals.nextEventDay = 9999;
  const cheap = structuredClone(base);
  cheap.rivals.market = { factor: 0.5, untilDay: 99, rivalId: 'anka', kind: 'kampanya' };
  // Bütün teklifler bir gün sonra yenilensin diye listeyi boşalt.
  base.offers = [];
  cheap.offers = [];
  const a = runTicks(base, TICKS_PER_DAY).state;
  const b = runTicks(cheap, TICKS_PER_DAY).state;
  assert.ok(a.offers.length > 0);
  assert.equal(a.offers.length, b.offers.length);
  a.offers.forEach((offer, i) => {
    assert.equal(b.offers[i]!.customer, offer.customer);
    assert.ok(b.offers[i]!.dailyIncome < offer.dailyIncome * 0.6, `${b.offers[i]!.dailyIncome} ≈ ${offer.dailyIncome} / 2`);
  });
});

test('kayıt: rakipler saklanır; rakipsiz eski kayıtta oyunun gününe kadar büyümüş olarak gelir; bozuk değerler temizlenir', () => {
  const s = runTicks(createNewGame(13), TICKS_PER_DAY * 12).state;
  s.rivals.market = { factor: RIVAL_RULES.campaignFactor, untilDay: 15, rivalId: 'kuzey', kind: 'kampanya' };
  const loaded = parseSave(serializeSave(s));
  assert.ok(loaded.ok);
  assert.deepEqual(loaded.state.rivals, s.rivals);

  const raw = JSON.parse(serializeSave(s)) as { version: number; state: Record<string, unknown> };
  delete raw.state.rivals;
  raw.version = 5;
  raw.state.version = 5;
  const old = parseSave(JSON.stringify(raw));
  assert.ok(old.ok);
  assert.equal(old.migratedFrom, 5);
  assert.equal(old.state.rivals.companies.length, RIVALS.length);
  for (const c of old.state.rivals.companies) assert.ok(c.cpu > findRival(c.id)!.cpu, 'geçen günler kadar büyümüş');
  assert.ok(old.state.rivals.nextEventDay > 12, 'sıradaki olay gelecekte');
  assert.equal(old.state.rivals.market, null);

  const bad = JSON.parse(serializeSave(s)) as { state: { rivals: Record<string, unknown> } };
  bad.state.rivals = {
    seed: 'x', nextEventDay: -4, lastRank: 99, market: { factor: 40, untilDay: 'y', rivalId: 'yok', kind: 'kampanya' },
    companies: [{ id: 'anka', cpu: -5, reputation: 900 }, { id: 'uydurma', cpu: 5, reputation: 5 }, { id: 'anka', cpu: 9, reputation: 9 }],
  };
  const fixed = parseSave(JSON.stringify(bad));
  assert.ok(fixed.ok);
  const rivals = fixed.state.rivals;
  assert.deepEqual(rivals.companies.map((c) => c.id), RIVALS.map((r) => r.id), 'eksik rakipler tamamlanır, bilinmeyen atılır');
  const anka = rivals.companies.find((c) => c.id === 'anka')!;
  assert.ok(anka.cpu >= 1 && anka.reputation <= 100);
  assert.equal(rivals.market, null, 'geçersiz piyasa etkisi atılır');
  assert.ok(rivals.lastRank >= 1 && rivals.lastRank <= RIVALS.length + 1);
  assert.ok(rivals.nextEventDay >= 1);
});
