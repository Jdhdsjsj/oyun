import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFIG, ROOMS, TICKS_PER_DAY, roomFloor } from '../src/sim/config';
import { computeSnapshot, createNewGame, runTicks, stepTick } from '../src/sim/engine';
import {
  ACHIEVEMENTS, CAREER_STAGES, checkAchievements, currentStage, MAIN_GOAL_INDEX, meets, requirementItems, stageBrief, stepStages,
} from '../src/sim/progress';
import { playerRank, RIVALS } from '../src/sim/rivals';
import { parseSave, serializeSave } from '../src/sim/save';
import { createScenarioGame } from '../src/sim/scenario-setup';
import { findScenario, scenarioMods, SCENARIOS, stepScenario } from '../src/sim/scenarios';
import type { GameEvent, GameState } from '../src/sim/types';
import { placeObject } from '../src/sim/actions';
import { runBot, slowBot } from './bots';
import { add, calm, must, online } from './helpers';

const cap = (cpu: number, gpu = 0): { cpu: number; gpu: number } => ({ cpu, gpu });
const UPPER = ROOMS.filter((r) => roomFloor(r) > 0 && r.price !== undefined).map((r) => r.id);
const PRICED = ROOMS.filter((r) => r.price !== undefined).map((r) => r.id);

/** Rakipleri yerinde dondurur: sıra testleri tohumdan bağımsız olsun. */
function weakRivals(state: GameState): GameState {
  const s = structuredClone(state);
  s.rivals.nextEventDay = 99_999;
  return s;
}

// ---------------------------------------------------------------------------------------------
// Ana hedeften sonraki hedefler
// ---------------------------------------------------------------------------------------------

test('ana hedef listenin ortasındadır; ardından en az dört büyüme hedefi gelir ve kapasite isteği hep artar', () => {
  assert.equal(MAIN_GOAL_INDEX, 3);
  const main = CAREER_STAGES[MAIN_GOAL_INDEX]!;
  assert.equal(main.cpu, CONFIG.goals.cpu);
  assert.equal(main.reputation, CONFIG.goals.reputation);
  assert.ok(CAREER_STAGES.length >= MAIN_GOAL_INDEX + 5, `toplam ${CAREER_STAGES.length} hedef`);
  for (let i = 1; i < CAREER_STAGES.length; i++) {
    assert.ok(CAREER_STAGES[i]!.cpu > CAREER_STAGES[i - 1]!.cpu, `${CAREER_STAGES[i]!.title}: kapasite artar`);
    assert.ok(CAREER_STAGES[i]!.reputation >= CAREER_STAGES[i - 1]!.reputation);
  }
  assert.equal(new Set(CAREER_STAGES.map((s) => s.title)).size, CAREER_STAGES.length, 'adlar benzersiz');
  const late = CAREER_STAGES.slice(MAIN_GOAL_INDEX + 1);
  assert.ok(late.some((s) => s.upper !== undefined), 'üst kat isteyen hedef var');
  assert.ok(late.some((s) => s.gpu !== undefined), 'GPU isteyen hedef var');
  assert.ok(late.some((s) => s.rank === 1), 'bölge liderliği isteyen hedef var');
  assert.equal(CAREER_STAGES.at(-1)!.rank, 1, 'son hedef bölge liderliğidir');
});

test('ana hedef tamamlanınca oyun kazanılır ama hedefler bitmez; sonraki hedef üst kat ister', () => {
  const s = weakRivals(createNewGame(2));
  s.stage = MAIN_GOAL_INDEX;
  s.reputation = 99;
  const notes = stepStages(s, cap(CONFIG.goals.cpu));
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.final, true);
  assert.equal(s.flags.won, true);
  assert.equal(s.stage, MAIN_GOAL_INDEX + 1);
  const next = currentStage(s)!;
  assert.ok(next, 'sırada yeni hedef var');
  assert.equal(next.upper, 1);
  // Kapasite yetse de üst katta oda yoksa hedef tamamlanmaz.
  assert.deepEqual(stepStages(s, cap(100_000, 1000)), []);
  assert.equal(s.stage, MAIN_GOAL_INDEX + 1);
  s.unlocked = [UPPER[0]!];
  const done = stepStages(s, cap(next.cpu));
  assert.equal(done.length, 1);
  assert.equal(done[0]!.final, false, 'ana hedeften sonrakiler oyunu yeniden kazandırmaz');
  assert.equal(done[0]!.title, next.title);
  assert.equal(s.chronicle.at(-1)!.title, next.title);
});

test('koşullar: GPU kapasitesi, açılan oda sayısı ve bölge sırası ayrı ayrı aranır', () => {
  const s = weakRivals(createNewGame(4));
  s.reputation = 95;
  assert.equal(meets({ cpu: 100, reputation: 90 }, s, cap(100)), true);
  assert.equal(meets({ cpu: 100, reputation: 96 }, s, cap(100)), false);
  assert.equal(meets({ gpu: 40 }, s, cap(0, 39)), false);
  assert.equal(meets({ gpu: 40 }, s, cap(0, 40)), true);
  assert.equal(meets({ rooms: 2 }, s, cap(0)), false);
  s.unlocked = PRICED.slice(0, 2);
  assert.equal(meets({ rooms: 2 }, s, cap(0)), true);
  assert.equal(meets({ upper: 1 }, { ...s, unlocked: ['sunucu2'] }, cap(0)), false, 'zemin kattaki oda üst kat sayılmaz');
  assert.equal(meets({ upper: 1 }, { ...s, unlocked: [UPPER[1]!] }, cap(0)), true);
  assert.equal(meets({ money: 50_000 }, { ...s, money: 49_999 }, cap(0)), false);
  assert.equal(meets({ money: 50_000 }, { ...s, money: 50_000 }, cap(0)), true);
  assert.equal(meets({ rank: 1 }, s, cap(10)), false, 'küçük tesis lider olamaz');
  assert.equal(meets({ rank: RIVALS.length + 1 }, s, cap(0)), true);
  assert.equal(meets({ rank: 1 }, s, cap(1_000_000)), true);
  assert.equal(meets({}, s, cap(0)), true, 'boş koşul hep tutar');
});

test('koşul satırları: sabit sırada, okunur etiketle ve ilerleme oranıyla gelir', () => {
  const s = weakRivals(createNewGame(4));
  s.reputation = 70;
  s.unlocked = [UPPER[0]!];
  const items = requirementItems({ cpu: 200, gpu: 20, reputation: 80, money: 1000, rooms: 2, upper: 1, rank: 3 }, s, cap(100, 30));
  assert.deepEqual(items.map((i) => i.key), ['cpu', 'gpu', 'reputation', 'money', 'rooms', 'upper', 'rank']);
  const by = Object.fromEntries(items.map((i) => [i.key, i]));
  assert.equal(by.cpu!.ok, false);
  assert.equal(by.cpu!.ratio, 0.5);
  assert.equal(by.gpu!.ok, true);
  assert.equal(by.gpu!.ratio, 1, 'oran 1\'i geçmez');
  assert.equal(by.reputation!.ok, false);
  assert.equal(by.money!.ok, true);
  assert.equal(by.rooms!.ok, false);
  assert.equal(by.upper!.ok, true);
  assert.equal(by.rank!.ok, false);
  assert.ok(by.rank!.ratio > 0 && by.rank!.ratio < 1);
  for (const item of items) {
    assert.ok(item.label.length > 2 && item.have.length > 0 && item.need.length > 0, `${item.key}: ${item.label} ${item.have} / ${item.need}`);
  }
  assert.match(by.rank!.need, /3/);
  assert.equal(by.rank!.have, `${playerRank(s, cap(100, 30))}. sıra`, 'şimdiki sıra yazılır');
  assert.ok(playerRank(s, cap(100, 30)) > 3 && playerRank(s, cap(100, 30)) <= RIVALS.length);
  assert.deepEqual(requirementItems({}, s, cap(0)), []);
});

test('hedefler ekranda görünen kapasiteyle ölçülür: ağa bağlı olmayan raf hedefi tamamlamaz', () => {
  let s: GameState = { ...createNewGame(12), money: 500_000 };
  s = calm(s);
  s = must(placeObject(s, 'rack_s', 3, 3, 0));
  s = add(s, s.objects.at(-1)!.id, 'bal', 3);
  assert.equal(computeSnapshot(s).nominal.cpu, 0, 'ağ yokken çalışan kapasite sıfırdır');
  const offline = stepTick(s).state;
  assert.equal(offline.stage, 0, 'ekranda 0 çekirdek görünürken hedef tamamlanmaz');
  assert.equal(offline.achievements.some((a) => a.id === 'cekirdek_100'), false);
  const connected = stepTick(online(offline)).state;
  assert.equal(computeSnapshot(connected).nominal.cpu, 72);
  assert.equal(connected.stage, 1, 'ağa bağlanınca ilk hedef tamamlanır');
});

test('hedef özeti: koşullar tek satırda okunur', () => {
  assert.equal(stageBrief({ cpu: 50, reputation: 50 }), '50 çekirdek, %50 memnuniyet');
  assert.equal(stageBrief({ cpu: 750, reputation: 85, upper: 1 }), '750 çekirdek, %85 memnuniyet, üst katta 1 oda');
  assert.equal(stageBrief({ cpu: 1000, reputation: 86, gpu: 80 }), '1.000 çekirdek, 80 GPU birimi, %86 memnuniyet');
  assert.equal(stageBrief({ rank: 1 }), 'bölge liderliği');
  assert.equal(stageBrief({ rank: 3, rooms: 5, money: 40000 }), '₺40.000 kasa, 5 açık oda, bölgede ilk 3');
  assert.equal(stageBrief({}), '');
});

test('kayıt: ana hedeften sonraki ilerleme saklanır; kazanılmamış oyunda ana hedef aşılmış görünemez', () => {
  const s = createNewGame(6);
  s.stage = MAIN_GOAL_INDEX + 2;
  s.flags.won = true;
  const loaded = parseSave(serializeSave(s));
  assert.ok(loaded.ok);
  assert.equal(loaded.state.stage, MAIN_GOAL_INDEX + 2);
  const cheat = structuredClone(s);
  cheat.flags.won = false;
  const fixed = parseSave(serializeSave(cheat));
  assert.ok(fixed.ok);
  assert.equal(fixed.state.stage, MAIN_GOAL_INDEX);
  // Eski sürümde kazanılmış oyun (aşama alanı dört): sıradaki hedef ilk büyüme hedefidir.
  const old = structuredClone(s);
  old.stage = MAIN_GOAL_INDEX + 1;
  const reopened = parseSave(serializeSave(old));
  assert.ok(reopened.ok);
  assert.equal(currentStage(reopened.state), CAREER_STAGES[MAIN_GOAL_INDEX + 1]);
  const beyond = structuredClone(s);
  beyond.stage = 999;
  const capped = parseSave(serializeSave(beyond));
  assert.ok(capped.ok);
  assert.equal(capped.state.stage, CAREER_STAGES.length);
});

test('yeni başarımlar: üst kat, üç kişilik ekip, bölgede ilk üç ve bölge liderliği', () => {
  const ids = ACHIEVEMENTS.map((a) => a.id);
  for (const id of ['iki_kat', 'uclu_ekip', 'ilk_uc', 'bolge_lideri', 'cekirdek_2000', 'gun_100', 'butun_odalar']) assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length);
  const s = weakRivals(createNewGame(9));
  assert.deepEqual(checkAchievements(s, cap(0)), []);
  s.unlocked = [UPPER[0]!];
  s.staff = ['teknisyen', 'teknisyen', 'teknisyen'];
  s.reputation = 95;
  s.flags.everAccepted = true;
  const earned = checkAchievements(s, cap(600));
  assert.ok(earned.includes('iki_kat'));
  assert.ok(earned.includes('uclu_ekip'));
  assert.ok(earned.includes('ilk_uc'), 'altı şirket arasında üçüncülük');
  assert.ok(!earned.includes('bolge_lideri'));
  assert.ok(checkAchievements(s, cap(1_000_000)).includes('bolge_lideri'));
  s.unlocked = PRICED.slice();
  assert.ok(checkAchievements(s, cap(600)).includes('butun_odalar'));
});

// ---------------------------------------------------------------------------------------------
// Senaryolar
// ---------------------------------------------------------------------------------------------

test('senaryolar: en az beş tane, her birinin süresi, hedefi ve öyküsü var', () => {
  assert.ok(SCENARIOS.length >= 5);
  assert.equal(new Set(SCENARIOS.map((s) => s.id)).size, SCENARIOS.length);
  for (const sc of SCENARIOS) {
    assert.ok(sc.title.length > 3 && sc.story.length > 40, sc.id);
    assert.ok(sc.days >= 20 && sc.days <= 150, `${sc.id}: ${sc.days} gün`);
    assert.ok(Object.keys(sc.goals).length > 0, `${sc.id}: hedef`);
    assert.ok(sc.startMoney >= 5000, `${sc.id}: başlangıç parası`);
    assert.equal(findScenario(sc.id), sc);
  }
  assert.equal(findScenario('yok'), undefined);
  assert.equal(findScenario(null), undefined);
});

test('senaryo oyunu: senaryonun parası ve zorluğuyla başlar, durumu geçerlidir ve kayıttan aynen döner', () => {
  for (const sc of SCENARIOS) {
    const s = createScenarioGame(17, sc.id, { companyName: 'Deneme' });
    assert.deepEqual(s.scenario, { id: sc.id, result: 'suruyor', resultDay: 0 }, sc.id);
    assert.equal(s.mode, 'kariyer');
    assert.equal(s.money, sc.startMoney, `${sc.id}: para`);
    assert.equal(s.difficulty, sc.difficulty ?? 'normal');
    assert.equal(s.company.name, 'Deneme');
    assert.equal(s.minute, 0);
    assert.equal(s.ledger.purchases, 0, 'hazır gelen ekipman deftere gider yazmaz');
    const snap = computeSnapshot(s);
    assert.ok(Number.isFinite(snap.dailyNet));
    const loaded = parseSave(serializeSave(s));
    assert.ok(loaded.ok, sc.id);
    assert.deepEqual(loaded.state.scenario, s.scenario);
    assert.deepEqual(loaded.state.objects, s.objects);
    // Hiçbir şey yapmadan geçen ilk gün tesisi batırmaz.
    const day = runTicks(s, TICKS_PER_DAY);
    assert.equal(day.state.flags.bankrupt, false, `${sc.id}: ilk gün iflas yok`);
    assert.equal(day.state.scenario?.result, 'suruyor');
  }
  const plain = createScenarioGame(17, 'yok');
  assert.equal(plain.scenario, null, 'bilinmeyen senaryo olağan oyundur');
  assert.equal(plain.money, CONFIG.economy.startMoney);
  assert.equal(createNewGame(17).scenario, null);
});

test('devralınan tesis: yıpranmış sunucular, küskün müşteriler ve düşük itibarla başlar', () => {
  const s = createScenarioGame(5, 'devralinan');
  const servers = s.objects.flatMap((o) => o.servers);
  assert.ok(servers.length >= 4, `${servers.length} sunucu`);
  assert.ok(servers.every((sv) => sv.health < 80), 'sunucular yıpranmış');
  assert.ok(servers.some((sv) => Math.min(sv.parts.disk, sv.parts.fan, sv.parts.psu) < 45), 'parçalar eskimiş');
  assert.ok(s.contracts.length >= 2);
  assert.ok(s.contracts.every((c) => c.satisfaction < 60), 'müşteriler küskün');
  assert.ok(s.reputation < 50);
  assert.ok(s.net.plan !== null, 'internet bağlı');
  const snap = computeSnapshot(s);
  assert.ok(snap.nominal.cpu > 0 && snap.nominal.cpu < findScenario('devralinan')!.goals.cpu!);
  assert.ok(snap.service > 0.9, `mevcut müşterilere hizmet verilebiliyor: ${snap.service}`);
  assert.equal(s.flags.everAccepted, true);
  assert.ok(s.chronicle.some((e) => e.title.includes('Devral')), 'tesis günlüğü başlangıcı anlatır');
});

test('fırtına mevsimi: kesintiler olağan oyundan çok daha sık gelir', () => {
  const mods = scenarioMods(createScenarioGame(3, 'firtina'));
  assert.ok(mods.outageGap < 0.5);
  assert.equal(scenarioMods(createNewGame(3)).outageGap, 1);
  for (const seed of [3, 4, 5]) {
    const storm = createScenarioGame(seed, 'firtina');
    const plain = createNewGame(seed);
    assert.ok(storm.power.nextOutage < plain.power.nextOutage / 2, `${storm.power.nextOutage} < ${plain.power.nextOutage} / 2`);
  }
  // Sonraki kesintiler de sık planlanır.
  let s = createScenarioGame(3, 'firtina');
  let outages = 0;
  for (let i = 0; i < TICKS_PER_DAY * 20; i++) {
    const step = stepTick(s);
    s = step.state;
    outages += step.events.filter((e) => e.kind === 'outage' && e.phase === 'start').length;
  }
  assert.ok(outages >= 4, `20 günde ${outages} kesinti`);
});

test('senaryo hedefi süre dolmadan tutarsa kazanılır; bir kez bildirilir ve oyun sürer', () => {
  const s = weakRivals(createScenarioGame(8, 'hizli'));
  const goal = findScenario('hizli')!;
  s.reputation = 99;
  assert.equal(stepScenario(s, cap(goal.goals.cpu! - 1)), null, 'hedef tutmadan sonuç yok');
  s.minute = 9 * 1440;
  assert.equal(stepScenario(s, cap(goal.goals.cpu!)), 'kazanildi');
  assert.deepEqual(s.scenario, { id: 'hizli', result: 'kazanildi', resultDay: 10 });
  assert.equal(stepScenario(s, cap(goal.goals.cpu!)), null, 'ikinci kez bildirilmez');
  assert.ok(s.chronicle.some((e) => e.title.includes(goal.title)));
});

test('senaryo süresi dolunca kaybedilir ama tesis iflas etmez; iflas da senaryoyu kaybettirir', () => {
  const goal = findScenario('hizli')!;
  const s = weakRivals(createScenarioGame(8, 'hizli'));
  s.minute = goal.days * 1440 - 10;
  assert.equal(stepScenario(s, cap(0)), null, 'son günün içinde hâlâ sürüyor');
  s.minute = goal.days * 1440;
  assert.equal(stepScenario(s, cap(0)), 'kaybedildi');
  assert.equal(s.scenario?.result, 'kaybedildi');
  assert.equal(s.flags.bankrupt, false);
  assert.equal(stepScenario(s, cap(100_000)), null, 'sonuç değişmez');

  const broke = weakRivals(createScenarioGame(8, 'hizli'));
  broke.flags.bankrupt = true;
  assert.equal(stepScenario(broke, cap(0)), 'kaybedildi');
  assert.equal(stepScenario(createNewGame(8), cap(100_000)), null, 'senaryosuz oyunda sonuç yok');
});

test('motor: senaryo sonucu olay olarak bildirilir', () => {
  const goal = findScenario('hizli')!;
  const s = weakRivals(createScenarioGame(8, 'hizli'));
  s.minute = goal.days * 1440 - CONFIG.time.tickMinutes;
  const step = stepTick(s);
  const ev = step.events.find((e): e is Extract<GameEvent, { kind: 'scenario' }> => e.kind === 'scenario');
  assert.ok(ev, 'süre dolunca olay');
  assert.equal(ev.result, 'kaybedildi');
  assert.equal(ev.id, 'hizli');
  assert.equal(ev.title, goal.title);
  assert.equal(ev.day, goal.days + 1);
  assert.ok(step.state.log.some((l) => l.text.includes(goal.title)));
  assert.equal(stepTick(step.state).events.some((e) => e.kind === 'scenario'), false);
});

test('hızlı büyüme senaryosu kazanılabilir: dengeli oynayan bot süre dolmadan hedefe ulaşır', () => {
  const goal = findScenario('hizli')!;
  const r = runBot(slowBot, goal.days, 42, createScenarioGame(42, 'hizli'));
  assert.equal(r.bankruptDay, null);
  assert.equal(r.state.scenario?.result, 'kazanildi', `gün ${goal.days}: ${r.finalCpu} çekirdek, itibar ${Math.round(r.state.reputation)}`);
  assert.ok(r.state.scenario!.resultDay <= goal.days);
});
