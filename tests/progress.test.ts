import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fillRack, placeObject } from '../src/sim/actions';
import { CONFIG } from '../src/sim/config';
import { createNewGame, FREE_MODE_MONEY, stepTick } from '../src/sim/engine';
import { scheduleHazard } from '../src/sim/hazards';
import {
  ACHIEVEMENTS, CAREER_STAGES, checkAchievements, currentStage, DIFFICULTIES, DIFFICULTY_IDS, hasAchievement, MAIN_GOAL_INDEX, stepStages,
} from '../src/sim/progress';
import { createRng } from '../src/sim/rng';
import { parseSave, serializeSave } from '../src/sim/save';
import type { GameState } from '../src/sim/types';
import { must, online } from './helpers';

const cap = (cpu: number, gpu = 0): { cpu: number; gpu: number } => ({ cpu, gpu });

test('zorluk: kolayda daha çok para ve seyrek felaket, zorda tersi; serbest modda para değişmez', () => {
  assert.deepEqual([...DIFFICULTY_IDS], ['kolay', 'normal', 'zor']);
  const kolay = createNewGame(7, { difficulty: 'kolay' });
  const normal = createNewGame(7);
  const zor = createNewGame(7, { difficulty: 'zor' });
  assert.equal(normal.difficulty, 'normal', 'seçilmezse normal');
  assert.equal(normal.money, CONFIG.economy.startMoney, 'normal: eski başlangıç parası');
  assert.ok(kolay.money > normal.money && normal.money > zor.money, `${kolay.money} > ${normal.money} > ${zor.money}`);
  assert.equal(kolay.money, DIFFICULTIES.kolay.startMoney);
  assert.ok(kolay.hazards.nextAt > normal.hazards.nextAt && normal.hazards.nextAt > zor.hazards.nextAt, 'ilk felaket: kolayda geç, zorda erken');
  // Sonraki felaketlerin aralığı da aynı oranda uzar / kısalır.
  const gap = (factor: number): number => scheduleHazard(createRng(5), 0, false, factor).at;
  assert.ok(gap(DIFFICULTIES.kolay.hazardGap) > gap(1) && gap(1) > gap(DIFFICULTIES.zor.hazardGap));
  assert.equal(gap(DIFFICULTIES.normal.hazardGap), gap(1));
  assert.equal(createNewGame(7, { mode: 'serbest', difficulty: 'zor' }).money, FREE_MODE_MONEY);
  for (const id of DIFFICULTY_IDS) assert.ok(DIFFICULTIES[id].label.length > 2 && DIFFICULTIES[id].hint.length > 10);
});

test('aşamalı hedefler: sırayla artar, dördüncüsü oyunun ana hedefidir', () => {
  assert.ok(CAREER_STAGES.length >= 4);
  for (let i = 1; i < CAREER_STAGES.length; i++) {
    assert.ok(CAREER_STAGES[i]!.cpu > CAREER_STAGES[i - 1]!.cpu, 'kapasite artar');
    assert.ok(CAREER_STAGES[i]!.reputation >= CAREER_STAGES[i - 1]!.reputation, 'memnuniyet düşmez');
  }
  const last = CAREER_STAGES[MAIN_GOAL_INDEX]!;
  assert.equal(last.cpu, CONFIG.goals.cpu);
  assert.equal(last.reputation, CONFIG.goals.reputation);
  const s = createNewGame(3);
  assert.equal(s.stage, 0);
  assert.equal(currentStage(s), CAREER_STAGES[0]);
  assert.equal(currentStage({ ...s, stage: CAREER_STAGES.length }), null, 'hepsi bitince hedef kalmaz');
});

test('aşama tamamlanınca sıradaki hedefe geçilir, kasaya dokunulmaz; koşul tutmuyorsa hiçbir şey olmaz', () => {
  const first = CAREER_STAGES[0]!;
  const s: GameState = { ...createNewGame(3), reputation: first.reputation };
  assert.deepEqual(stepStages(s, cap(first.cpu - 1)), [], 'kapasite yetmiyor');
  assert.equal(s.stage, 0);
  const low: GameState = { ...createNewGame(3), reputation: first.reputation - 1 };
  assert.deepEqual(stepStages(low, cap(first.cpu)), [], 'memnuniyet yetmiyor');
  const before = s.money;
  const notes = stepStages(s, cap(first.cpu));
  assert.equal(notes.length, 1);
  assert.equal(notes[0]!.index, 0);
  assert.equal(notes[0]!.final, false);
  assert.equal(s.stage, 1);
  assert.equal(s.money, before, 'hedefler para vermez: ekonominin dengesi değişmez');
  assert.equal(s.ledger.bonuses, 0);
  assert.equal(s.flags.won, false);
  assert.ok(s.chronicle.some((e) => e.title === first.title), 'tesis günlüğüne işlenir');
  assert.deepEqual(stepStages(s, cap(first.cpu)), [], 'aynı aşama iki kez sayılmaz');
});

test('büyük sıçrama: birden çok aşama aynı anda tamamlanır; ana hedef oyunu kazandırır', () => {
  const s: GameState = { ...createNewGame(3), reputation: 95 };
  const notes = stepStages(s, cap(CONFIG.goals.cpu));
  assert.equal(notes.length, MAIN_GOAL_INDEX + 1);
  assert.equal(notes.at(-1)!.final, true);
  assert.equal(s.stage, MAIN_GOAL_INDEX + 1);
  assert.equal(s.flags.won, true);
  assert.deepEqual(stepStages(s, cap(9999)), [], 'bittikten sonra tekrar tetiklenmez');
  // Serbest modda da aşamalar ilerler.
  const free: GameState = { ...createNewGame(3, { mode: 'serbest' }), reputation: 95 };
  assert.equal(stepStages(free, cap(CONFIG.goals.cpu)).length, MAIN_GOAL_INDEX + 1);
  assert.equal(free.money, FREE_MODE_MONEY);
  // İflas etmiş tesis aşama atlamaz.
  const broke: GameState = { ...createNewGame(3), reputation: 95 };
  broke.flags.bankrupt = true;
  assert.deepEqual(stepStages(broke, cap(CONFIG.goals.cpu)), []);
});

test('oyun döngüsü: hedef aşamaları olay olarak bildirilir, kazanma bir kez tetiklenir', () => {
  let s: GameState = online({ ...createNewGame(9), money: 5_000_000, reputation: 90 });
  s = must(placeObject(s, 'pdu_l', 13, 0, 0));
  s = must(placeObject(s, 'pdu_l', 13, 1, 0));
  s = must(placeObject(s, 'rack_l', 2, 2, 0));
  s = must(fillRack(s, s.objects.at(-1)!.id, 'bal'));
  s = must(placeObject(s, 'rack_l', 4, 2, 0));
  s = must(fillRack(s, s.objects.at(-1)!.id, 'bal'));
  s = must(placeObject(s, 'cool_l', 2, 5, 0));
  const out = stepTick(s);
  assert.equal(out.events.filter((e) => e.kind === 'stage').length, MAIN_GOAL_INDEX + 1);
  assert.equal(out.events.filter((e) => e.kind === 'won').length, 1);
  assert.equal(out.state.stage, MAIN_GOAL_INDEX + 1);
});

test('başarımlar: koşul tutunca bir kez kazanılır, günüyle kaydedilir', () => {
  assert.ok(ACHIEVEMENTS.length >= 12);
  assert.equal(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length, 'kimlikler benzersiz');
  for (const a of ACHIEVEMENTS) assert.ok(a.title.length > 3 && a.desc.length > 10, a.id);
  const s = createNewGame(4);
  assert.equal(s.achievements.length, 0);
  assert.deepEqual(checkAchievements(s, cap(0)), [], 'yeni oyunda başarım yok');

  s.flags.everAccepted = true;
  s.money = 120_000;
  s.research.done = ['hava', 'sivi', 'dagitim'];
  s.minute = 31 * 1440;
  const earned = checkAchievements(s, cap(120, 0));
  for (const id of ['ilk_musteri', 'kasa_100k', 'arastirma_3', 'gun_30', 'cekirdek_100']) assert.ok(earned.includes(id), `${id} kazanılmalı: ${earned.join(',')}`);
  assert.ok(!earned.includes('cekirdek_500') && !earned.includes('arastirma_tam'));
  assert.ok(hasAchievement(s, 'kasa_100k'));
  assert.equal(s.achievements.find((a) => a.id === 'gun_30')!.day, 32, 'kazanıldığı gün yazılır');
  assert.deepEqual(checkAchievements(s, cap(120, 0)), [], 'ikinci kez verilmez');
  // Para düşse de kazanılmış başarım geri alınmaz.
  s.money = 10;
  checkAchievements(s, cap(0));
  assert.ok(hasAchievement(s, 'kasa_100k'));
});

test('başarımlar: serbest modda para başarımı sayılmaz; felaket ve güvenlik başarımları', () => {
  const free = createNewGame(4, { mode: 'serbest' });
  assert.ok(!checkAchievements(free, cap(0)).includes('kasa_100k'), 'sınırsız bütçe başarım kazandırmaz');
  let s: GameState = { ...createNewGame(4), money: 500_000 };
  s.hazards.count = 1;
  assert.ok(checkAchievements(s, cap(0)).includes('felaket_1'));
  for (const [type, x, z] of [['fire_sup', 2, 2], ['camera', 4, 2], ['pump', 6, 2], ['firewall', 8, 2]] as const) s = must(placeObject(s, type, x, z, 0));
  assert.ok(checkAchievements(s, cap(0)).includes('guvenli_tesis'));
});

test('kayıt: zorluk, hedef aşaması ve başarımlar saklanır; eski kayıtlarda varsayılanlar gelir', () => {
  const s = createNewGame(11, { difficulty: 'zor' });
  s.stage = 2;
  s.achievements = [{ id: 'ilk_musteri', day: 3 }];
  const back = parseSave(serializeSave(s));
  assert.ok(back.ok);
  if (!back.ok) return;
  assert.equal(back.state.difficulty, 'zor');
  assert.equal(back.state.stage, 2);
  assert.deepEqual(back.state.achievements, [{ id: 'ilk_musteri', day: 3 }]);

  const raw = JSON.parse(serializeSave(createNewGame(11))) as { state: Record<string, unknown> };
  delete raw.state.difficulty; delete raw.state.stage; delete raw.state.achievements;
  (raw.state.flags as Record<string, unknown>).won = true;
  const old = parseSave(JSON.stringify(raw));
  assert.ok(old.ok);
  if (!old.ok) return;
  assert.equal(old.state.difficulty, 'normal');
  assert.equal(old.state.stage, MAIN_GOAL_INDEX + 1, 'kazanılmış eski kayıtta ana hedefe kadarki aşamalar tamam sayılır');
  assert.deepEqual(old.state.achievements, []);
  // Bozuk değerler temizlenir.
  raw.state.difficulty = 'imkansiz'; raw.state.stage = -4; raw.state.achievements = [{ id: 'yok_boyle', day: 1 }, { id: 'ilk_musteri', day: 'x' }, 5];
  const bad = parseSave(JSON.stringify(raw));
  assert.ok(bad.ok);
  if (!bad.ok) return;
  assert.equal(bad.state.difficulty, 'normal');
  assert.deepEqual(bad.state.achievements, [{ id: 'ilk_musteri', day: 1 }]);
});
