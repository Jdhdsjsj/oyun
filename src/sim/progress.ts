/**
 * İlerleme: zorluk seviyesi, aşamalı kariyer hedefleri ve başarımlar.
 * Buradaki işlevler durumu yerinde değiştirir ve olanları bildirim olarak döndürür; günlüğe yazmak motorun işidir.
 */
import { CONFIG, DIFFICULTIES, DIFFICULTY_IDS, type Difficulty } from './config';
import { loyalNames } from './customers';
import { safe } from './num';
import { RESEARCH } from './research';
import type { GameState } from './types';

export { DIFFICULTIES, DIFFICULTY_IDS, type Difficulty };

export function isDifficulty(value: unknown): value is Difficulty {
  return typeof value === 'string' && (DIFFICULTY_IDS as readonly string[]).includes(value);
}

/** Felaketler arasındaki sürenin çarpanı: kolayda uzar, zorda kısalır. */
export function hazardGapFactor(state: Pick<GameState, 'difficulty'>): number {
  return (DIFFICULTIES[state.difficulty] ?? DIFFICULTIES.normal).hazardGap;
}

// ---------------------------------------------------------------------------------------------
// Aşamalı hedefler
// ---------------------------------------------------------------------------------------------

export interface CareerStage {
  title: string;
  /** Gereken toplam işlem kapasitesi (çekirdek). */
  cpu: number;
  /** Gereken müşteri memnuniyeti (0-100). */
  reputation: number;
  text: string;
}

export const CAREER_STAGES: readonly CareerStage[] = [
  { title: 'İlk adım', cpu: 50, reputation: 50, text: 'Tesis ilk müşterilerine hizmet verecek kadar büyüdü.' },
  { title: 'Mahalle sunucusu', cpu: 150, reputation: 65, text: 'Çevredeki işletmeler artık bu tesise güveniyor.' },
  { title: 'Şehir ölçeği', cpu: 300, reputation: 75, text: 'Tesis şehrin büyük müşterilerini taşıyabiliyor.' },
  { title: 'Bölgenin güvenilir veri merkezi', cpu: CONFIG.goals.cpu, reputation: CONFIG.goals.reputation, text: 'Tesis bölgenin güvenilir veri merkezi oldu.' },
];

export interface StageNotice {
  index: number;
  title: string;
  final: boolean;
}

/** Sıradaki hedef; hepsi bittiyse null. */
export function currentStage(state: Pick<GameState, 'stage'>): CareerStage | null {
  return CAREER_STAGES[Math.max(0, Math.floor(safe(state.stage)))] ?? null;
}

function chronicle(state: GameState, title: string, text: string): void {
  state.chronicle.push({ minute: state.minute, kind: 'donum', title, text });
  const extra = state.chronicle.length - 60;
  if (extra > 0) state.chronicle.splice(0, extra);
}

/**
 * Koşulu tutan hedef aşamalarını sırayla tamamlar ve tesis günlüğüne işler. Para ödülü yoktur:
 * ekonominin dengesi hedeflerden bağımsız kalır. Son aşama oyunun ana hedefidir (`flags.won`).
 */
export function stepStages(state: GameState, capacity: { cpu: number }): StageNotice[] {
  const notes: StageNotice[] = [];
  if (state.flags.bankrupt) return notes;
  for (;;) {
    const index = Math.max(0, Math.floor(safe(state.stage)));
    const stage = CAREER_STAGES[index];
    if (!stage || safe(capacity.cpu) < stage.cpu || safe(state.reputation) < stage.reputation) break;
    const final = index === CAREER_STAGES.length - 1;
    state.stage = index + 1;
    if (final) state.flags.won = true;
    chronicle(state, stage.title, `Tesis ${stage.cpu} çekirdek kapasiteye ve %${stage.reputation} memnuniyete ulaştı. ${stage.text}`);
    notes.push({ index, title: stage.title, final });
  }
  return notes;
}

// ---------------------------------------------------------------------------------------------
// Başarımlar
// ---------------------------------------------------------------------------------------------

interface Capacity { cpu: number; gpu: number }

export interface AchievementDef {
  id: string;
  title: string;
  desc: string;
  test: (state: GameState, capacity: Capacity) => boolean;
}

const has = (state: GameState, type: string): boolean => state.objects.some((o) => o.type === type);
const day = (state: GameState): number => Math.floor(safe(state.minute) / 1440) + 1;

export const ACHIEVEMENTS: readonly AchievementDef[] = [
  { id: 'ilk_sunucu', title: 'İlk sunucu', desc: 'Bir rafa ilk sunucunu tak.', test: (s) => s.objects.some((o) => o.servers.length > 0) },
  { id: 'ilk_musteri', title: 'İlk müşteri', desc: 'İlk sözleşmeni kabul et.', test: (s) => s.flags.everAccepted },
  { id: 'cekirdek_100', title: 'Yüz çekirdek', desc: 'Toplam 100 çekirdek kapasiteye ulaş.', test: (_s, c) => c.cpu >= 100 },
  { id: 'cekirdek_500', title: 'Beş yüz çekirdek', desc: 'Toplam 500 çekirdek kapasiteye ulaş.', test: (_s, c) => c.cpu >= 500 },
  { id: 'gpu_50', title: 'Hızlandırıcı çiftliği', desc: 'Toplam 50 GPU birimi kapasiteye ulaş.', test: (_s, c) => c.gpu >= 50 },
  { id: 'kasa_100k', title: 'Dolu kasa', desc: 'Kasada ₺100.000 biriktir (kariyer modu).', test: (s) => s.mode !== 'serbest' && s.money >= 100_000 },
  { id: 'itibar_90', title: 'Beş yıldız', desc: 'Müşteri memnuniyetini %90\'a çıkar.', test: (s) => s.reputation >= 90 && s.flags.everAccepted },
  { id: 'sadik_musteri', title: 'Sadık müşteri', desc: 'Bir müşteriyi sadık müşteri yap.', test: (s) => loyalNames(s).length > 0 },
  { id: 'arastirma_3', title: 'Meraklı mühendis', desc: 'Üç araştırma tamamla.', test: (s) => s.research.done.length >= 3 },
  { id: 'arastirma_tam', title: 'Laboratuvar şefi', desc: 'Bütün araştırmaları tamamla.', test: (s) => RESEARCH.every((r) => s.research.done.includes(r.id)) },
  { id: 'ekip_5', title: 'Tam kadro', desc: 'Aynı anda beş çalışan istihdam et.', test: (s) => s.staff.length >= 5 },
  { id: 'guvenli_tesis', title: 'Güvenli tesis', desc: 'Söndürme sistemi, kamera, pompa ve güvenlik duvarını kur.', test: (s) => has(s, 'fire_sup') && has(s, 'camera') && has(s, 'pump') && has(s, 'firewall') },
  { id: 'felaket_1', title: 'Soğukkanlı', desc: 'Bir felaketi atlat.', test: (s) => safe(s.hazards.count) >= 1 && !s.flags.bankrupt },
  { id: 'gun_30', title: 'Bir ay ayakta', desc: 'Tesisi 30 gün boyunca işlet.', test: (s) => day(s) > 30 && !s.flags.bankrupt },
];

export function findAchievement(id: string): AchievementDef | undefined {
  return ACHIEVEMENTS.find((a) => a.id === id);
}

export function hasAchievement(state: Pick<GameState, 'achievements'>, id: string): boolean {
  return state.achievements.some((a) => a.id === id);
}

/** Yeni kazanılan başarımları duruma işler ve kimliklerini döndürür. Kazanılan başarım geri alınmaz. */
export function checkAchievements(state: GameState, capacity: Capacity): string[] {
  const earned: string[] = [];
  for (const def of ACHIEVEMENTS) {
    if (hasAchievement(state, def.id) || !def.test(state, capacity)) continue;
    state.achievements.push({ id: def.id, day: day(state) });
    earned.push(def.id);
  }
  return earned;
}
