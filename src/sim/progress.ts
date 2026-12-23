/**
 * İlerleme: zorluk seviyesi, aşamalı kariyer hedefleri ve başarımlar.
 * Buradaki işlevler durumu yerinde değiştirir ve olanları bildirim olarak döndürür; günlüğe yazmak motorun işidir.
 */
import { CONFIG, CREW, DIFFICULTIES, DIFFICULTY_IDS, ROOMS, roomFloor, STAFF_ROLES, type Difficulty } from './config';
import { loyalNames } from './customers';
import { clamp, safe } from './num';
import { RESEARCH } from './research';
import { playerRank } from './rivals';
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

/** Bir hedefin koşulları. Verilmeyen alan aranmaz. Aşamalı hedefler ve senaryolar aynı koşulları kullanır. */
export interface Requirement {
  /** Toplam işlem kapasitesi (çekirdek). */
  cpu?: number;
  /** Toplam GPU kapasitesi (birim). */
  gpu?: number;
  /** Müşteri memnuniyeti (0-100). */
  reputation?: number;
  /** Kasadaki para (₺). */
  money?: number;
  /** Satın alınarak açılmış oda sayısı. */
  rooms?: number;
  /** Üst katlarda açılmış oda sayısı. */
  upper?: number;
  /** Bölge sıralamasında en kötü bu sıra (1 = lider). */
  rank?: number;
}

export interface Capacity { cpu: number; gpu?: number }

type RequirementView = Pick<GameState, 'reputation' | 'money' | 'unlocked' | 'rivals' | 'company'>;

export interface RequirementItem {
  key: keyof Requirement;
  label: string;
  /** Şimdiki değer ve istenen değer, okunur biçimde. */
  have: string;
  need: string;
  ok: boolean;
  /** İlerleme (0–1). */
  ratio: number;
}

const fmt = (value: number): string => Math.round(safe(value)).toLocaleString('tr-TR');

function unlockedRooms(state: Pick<GameState, 'unlocked'>, upperOnly: boolean): number {
  const open = Array.isArray(state.unlocked) ? state.unlocked : [];
  return ROOMS.filter((r) => r.price !== undefined && open.includes(r.id) && (!upperOnly || roomFloor(r) > 0)).length;
}

/** Koşulları sabit sırada, arayüzün gösterebileceği satırlar olarak verir. */
export function requirementItems(req: Requirement, state: RequirementView, capacity: Capacity): RequirementItem[] {
  const items: RequirementItem[] = [];
  const add = (key: keyof Requirement, label: string, have: number, need: number, show: (v: number) => string): void => {
    items.push({ key, label, have: show(have), need: show(need), ok: have >= need, ratio: need > 0 ? clamp(have / need, 0, 1) : 1 });
  };
  if (req.cpu !== undefined) add('cpu', 'Kapasite', safe(capacity.cpu), req.cpu, (v) => `${fmt(v)} çekirdek`);
  if (req.gpu !== undefined) add('gpu', 'GPU', safe(capacity.gpu), req.gpu, (v) => `${fmt(v)} birim`);
  if (req.reputation !== undefined) add('reputation', 'Memnuniyet', safe(state.reputation), req.reputation, (v) => `%${Math.floor(v)}`);
  if (req.money !== undefined) add('money', 'Kasa', safe(state.money), req.money, (v) => `₺${fmt(v)}`);
  if (req.rooms !== undefined) add('rooms', 'Açılan oda', unlockedRooms(state, false), req.rooms, (v) => `${fmt(v)} oda`);
  if (req.upper !== undefined) add('upper', 'Üst kat odası', unlockedRooms(state, true), req.upper, (v) => `${fmt(v)} oda`);
  if (req.rank !== undefined) {
    const total = state.rivals.companies.length + 1;
    const rank = playerRank(state, capacity);
    items.push({
      key: 'rank', label: 'Bölge sırası', have: `${rank}. sıra`, need: req.rank === 1 ? '1. sıra' : `ilk ${req.rank}`, ok: rank <= req.rank,
      ratio: rank <= req.rank ? 1 : clamp((total - rank) / Math.max(1, total - req.rank), 0, 1),
    });
  }
  return items;
}

/** Koşulların tek satırlık özeti ("750 çekirdek, %85 memnuniyet, üst katta 1 oda"). */
export function stageBrief(req: Requirement): string {
  const parts: string[] = [];
  if (req.cpu !== undefined) parts.push(`${fmt(req.cpu)} çekirdek`);
  if (req.gpu !== undefined) parts.push(`${fmt(req.gpu)} GPU birimi`);
  if (req.reputation !== undefined) parts.push(`%${Math.floor(req.reputation)} memnuniyet`);
  if (req.money !== undefined) parts.push(`₺${fmt(req.money)} kasa`);
  if (req.rooms !== undefined) parts.push(`${fmt(req.rooms)} açık oda`);
  if (req.upper !== undefined) parts.push(`üst katta ${fmt(req.upper)} oda`);
  if (req.rank !== undefined) parts.push(req.rank === 1 ? 'bölge liderliği' : `bölgede ilk ${req.rank}`);
  return parts.join(', ');
}

/** Bütün koşullar tutuyor mu? */
export function meets(req: Requirement, state: RequirementView, capacity: Capacity): boolean {
  return requirementItems(req, state, capacity).every((item) => item.ok);
}

export interface CareerStage extends Requirement {
  title: string;
  cpu: number;
  reputation: number;
  text: string;
}

/** Oyunun ana hedefinin sırası: bu aşama tamamlanınca oyun kazanılır; sonraki aşamalar büyüme hedefleridir. */
export const MAIN_GOAL_INDEX = 3;

const PRICED_ROOMS = ROOMS.filter((r) => r.price !== undefined).length;

export const CAREER_STAGES: readonly CareerStage[] = [
  { title: 'İlk adım', cpu: 50, reputation: 50, text: 'Tesis ilk müşterilerine hizmet verecek kadar büyüdü.' },
  { title: 'Mahalle sunucusu', cpu: 150, reputation: 65, text: 'Çevredeki işletmeler artık bu tesise güveniyor.' },
  { title: 'Şehir ölçeği', cpu: 300, reputation: 75, text: 'Tesis şehrin büyük müşterilerini taşıyabiliyor.' },
  { title: 'Bölgenin güvenilir veri merkezi', cpu: CONFIG.goals.cpu, reputation: CONFIG.goals.reputation, text: 'Tesis bölgenin güvenilir veri merkezi oldu.' },
  // ---- Ana hedeften sonraki büyüme hedefleri.
  { title: 'İki katlı tesis', cpu: 750, reputation: 85, upper: 1, text: 'Bina artık iki katta çalışıyor.' },
  { title: 'Yapay zekâ üssü', cpu: 1000, reputation: 86, gpu: 80, text: 'Tesis büyük yapay zekâ modellerini çalıştırabilecek güce ulaştı.' },
  { title: 'Bölgede ilk üç', cpu: 1500, reputation: 88, rank: 3, text: 'Tesis bölgenin en büyük üç sağlayıcısından biri oldu.' },
  { title: 'Dev tesis', cpu: 2500, reputation: 90, rooms: PRICED_ROOMS, text: 'Binanın bütün odaları açıldı ve doldu.' },
  { title: 'Bölge lideri', cpu: 4000, reputation: 90, rank: 1, text: 'Bölgenin en büyük ve en güvenilir veri merkezi artık bu tesis.' },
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
 * ekonominin dengesi hedeflerden bağımsız kalır. Ana hedef (`MAIN_GOAL_INDEX`) oyunu kazandırır (`flags.won`);
 * ondan sonraki aşamalar büyüme hedefleridir.
 */
export function stepStages(state: GameState, capacity: Capacity): StageNotice[] {
  const notes: StageNotice[] = [];
  if (state.flags.bankrupt) return notes;
  for (;;) {
    const index = Math.max(0, Math.floor(safe(state.stage)));
    const stage = CAREER_STAGES[index];
    if (!stage || !meets(stage, state, capacity)) break;
    const final = index === MAIN_GOAL_INDEX;
    state.stage = index + 1;
    if (final) state.flags.won = true;
    const extras = requirementItems(stage, state, capacity).filter((item) => item.key !== 'cpu' && item.key !== 'reputation').map((item) => `${item.label.toLocaleLowerCase('tr-TR')}: ${item.have}`);
    chronicle(state, stage.title, `Tesis ${stage.cpu} çekirdek kapasiteye ve %${stage.reputation} memnuniyete ulaştı${extras.length > 0 ? ` (${extras.join(', ')})` : ''}. ${stage.text}`);
    notes.push({ index, title: stage.title, final });
  }
  return notes;
}

// ---------------------------------------------------------------------------------------------
// Başarımlar
// ---------------------------------------------------------------------------------------------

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
  { id: 'cekirdek_2000', title: 'İki bin çekirdek', desc: 'Toplam 2.000 çekirdek kapasiteye ulaş.', test: (_s, c) => c.cpu >= 2000 },
  { id: 'gpu_50', title: 'Hızlandırıcı çiftliği', desc: 'Toplam 50 GPU birimi kapasiteye ulaş.', test: (_s, c) => safe(c.gpu) >= 50 },
  { id: 'kasa_100k', title: 'Dolu kasa', desc: 'Kasada ₺100.000 biriktir (kariyer modu).', test: (s) => s.mode !== 'serbest' && s.money >= 100_000 },
  { id: 'itibar_90', title: 'Beş yıldız', desc: 'Müşteri memnuniyetini %90\'a çıkar.', test: (s) => s.reputation >= 90 && s.flags.everAccepted },
  { id: 'sadik_musteri', title: 'Sadık müşteri', desc: 'Bir müşteriyi sadık müşteri yap.', test: (s) => loyalNames(s).length > 0 },
  { id: 'arastirma_3', title: 'Meraklı mühendis', desc: 'Üç araştırma tamamla.', test: (s) => s.research.done.length >= 3 },
  { id: 'arastirma_tam', title: 'Laboratuvar şefi', desc: 'Bütün araştırmaları tamamla.', test: (s) => RESEARCH.every((r) => s.research.done.includes(r.id)) },
  { id: 'ekip_5', title: 'Tam kadro', desc: 'Aynı anda beş çalışan istihdam et.', test: (s) => s.staff.length >= 5 },
  { id: 'guvenli_tesis', title: 'Güvenli tesis', desc: 'Söndürme sistemi, kamera, pompa ve güvenlik duvarını kur.', test: (s) => has(s, 'fire_sup') && has(s, 'camera') && has(s, 'pump') && has(s, 'firewall') },
  { id: 'felaket_1', title: 'Soğukkanlı', desc: 'Bir felaketi atlat.', test: (s) => safe(s.hazards.count) >= 1 && !s.flags.bankrupt },
  { id: 'gun_30', title: 'Bir ay ayakta', desc: 'Tesisi 30 gün boyunca işlet.', test: (s) => day(s) > 30 && !s.flags.bankrupt },
  { id: 'gun_100', title: 'Yüz gün', desc: 'Tesisi 100 gün boyunca işlet.', test: (s) => day(s) > 100 && !s.flags.bankrupt },
  { id: 'iki_kat', title: 'Yukarı doğru', desc: 'Üst katta bir oda aç.', test: (s) => unlockedRooms(s, true) >= 1 },
  { id: 'butun_odalar', title: 'Tam bina', desc: 'Binanın bütün odalarını aç.', test: (s) => unlockedRooms(s, false) >= PRICED_ROOMS },
  { id: 'uclu_ekip', title: 'Üçlü ekip', desc: `Aynı işte ${CREW.maxPerRole} kişilik bir ekip kur.`, test: (s) => STAFF_ROLES.some((role) => s.staff.filter((r) => r === role).length >= CREW.maxPerRole) },
  { id: 'ilk_uc', title: 'Kürsüde', desc: 'Bölge sıralamasında ilk üçe gir.', test: (s, c) => s.flags.everAccepted && playerRank(s, c) <= 3 },
  { id: 'bolge_lideri', title: 'Bölge lideri', desc: 'Bölge sıralamasında birinci ol.', test: (s, c) => s.flags.everAccepted && playerRank(s, c) === 1 },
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
