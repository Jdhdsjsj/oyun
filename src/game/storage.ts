/**
 * Tarayıcı deposu (localStorage) sarmalayıcısı.
 * Depo kapalı ya da dolu olabilir; her çağrı hatayı yakalar ve oyunu çalışır hâlde bırakır.
 */
import { parseSave, serializeSave } from '../sim/save';
import { dayOf } from '../sim/engine';
import type { GameState } from '../sim/types';

/** Elle kayıt yuvaları. İlki, tek yuvalı eski sürümlerin kaydıyla aynı anahtarı kullanır. */
export const MANUAL_SLOTS = ['manual', 'manualb', 'manualc'] as const;
export type ManualSlot = (typeof MANUAL_SLOTS)[number];
export type Slot = ManualSlot | 'auto';
export const ALL_SLOTS: readonly Slot[] = [...MANUAL_SLOTS, 'auto'];

// Anahtarlar yalnızca küçük harf ve nokta içerir: masaüstü sürümü başka biçimdeki anahtarları dosyaya yazmaz.
const KEYS: Record<Slot, string> = {
  manual: 'servercore.save.manual',
  manualb: 'servercore.save.manualb',
  manualc: 'servercore.save.manualc',
  auto: 'servercore.save.auto',
};
const PREFS_KEY = 'servercore.prefs';

export const SLOT_LABEL: Record<Slot, string> = { manual: 'Kayıt 1', manualb: 'Kayıt 2', manualc: 'Kayıt 3', auto: 'Otomatik kayıt' };

export function slotKey(slot: Slot): string {
  return KEYS[slot];
}

export function isManualSlot(slot: Slot): slot is ManualSlot {
  return (MANUAL_SLOTS as readonly string[]).includes(slot);
}

export type SlotRead =
  | { status: 'empty' }
  | { status: 'ok'; state: GameState; savedAt: number }
  | { status: 'corrupt'; error: string };

export interface SlotSummary {
  slot: Slot;
  day: number;
  money: number;
  savedAt: number;
  runId: number;
}

/** Masaüstü sürümünde (Electron) kayıtlar kullanıcı veri klasöründeki dosyalarda tutulur; ön yükleme betiği bu köprüyü sağlar. */
interface DesktopBridge {
  read(key: string): string | null;
  write(key: string, text: string): boolean;
  remove(key: string): void;
  /** Kayıt klasörünün yolu (menüde gösterilir). */
  dir: string;
}

function desktop(): DesktopBridge | null {
  const bridge = typeof window !== 'undefined' ? (window as unknown as { servercoreDesktop?: DesktopBridge }).servercoreDesktop : undefined;
  return bridge && typeof bridge.read === 'function' ? bridge : null;
}

/** Kayıtların nerede durduğunu anlatan kısa metin. */
export function storageLocation(): string {
  const d = desktop();
  return d ? `Kayıt klasörü: ${d.dir}` : 'Kayıtlar yalnızca bu tarayıcıda, bu cihazda durur.';
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function storage(): Store | null {
  const d = desktop();
  if (d) {
    return {
      getItem: (key) => d.read(key),
      setItem: (key, value) => { if (!d.write(key, value)) throw new Error('Kayıt dosyası yazılamadı.'); },
      removeItem: (key) => d.remove(key),
    };
  }
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function readSlot(slot: Slot): SlotRead {
  const s = storage();
  if (!s) return { status: 'empty' };
  let text: string | null;
  try {
    text = s.getItem(KEYS[slot]);
  } catch {
    return { status: 'empty' };
  }
  if (text === null) return { status: 'empty' };
  const parsed = parseSave(text);
  return parsed.ok
    ? { status: 'ok', state: parsed.state, savedAt: parsed.savedAt }
    : { status: 'corrupt', error: parsed.error };
}

export function writeSlot(slot: Slot, state: GameState): { ok: true } | { ok: false; error: string } {
  const s = storage();
  if (!s) return { ok: false, error: 'Bu tarayıcıda yerel depolama kapalı; oyun kaydedilemiyor.' };
  try {
    s.setItem(KEYS[slot], serializeSave(state));
    return { ok: true };
  } catch {
    return { ok: false, error: 'Kayıt yazılamadı: tarayıcı deposu dolu ya da erişime kapalı.' };
  }
}

export function deleteSlot(slot: Slot): void {
  try {
    storage()?.removeItem(KEYS[slot]);
  } catch {
    /* silinemezse yapacak bir şey yok */
  }
}

/**
 * "Kaydet" düğmesinin yazacağı yuva: oyunun kendi kaydı varsa o yuva, yoksa ilk boş yuva.
 * Bütün yuvalar başka oyunlarla (ya da bozuk kayıtlarla) doluysa null döner: hangisinin üzerine yazılacağını oyuncu seçer.
 */
export function chooseSaveSlot(slots: readonly { slot: Slot; read: SlotRead }[], runId: number): ManualSlot | null {
  const manual = MANUAL_SLOTS.map((slot) => ({ slot, read: slots.find((s) => s.slot === slot)?.read ?? ({ status: 'empty' } as SlotRead) }));
  const own = manual.find((s) => s.read.status === 'ok' && s.read.state.runId === runId);
  if (own) return own.slot;
  return manual.find((s) => s.read.status === 'empty')?.slot ?? null;
}

export function summarize(slot: Slot, read: SlotRead): SlotSummary | null {
  if (read.status !== 'ok') return null;
  return { slot, day: dayOf(read.state.minute), money: read.state.money, savedAt: read.savedAt, runId: read.state.runId };
}

/** Arayüz temaları: yalnızca renk ve yazı tipi değişir; oyunun kuralları ve 3D sahne aynıdır. */
export const THEMES = [
  { id: 'siyah', label: 'Siyah', hint: 'Tam siyah zemin, açık yazı. Oyunun varsayılan görünümü.', swatch: ['#000000', '#3fe0d0'] },
  { id: 'buz', label: 'Buz', hint: 'Beyaz paneller, koyu yazı. Aydınlık oda için.', swatch: ['#f4f7fb', '#0a7c73'] },
  { id: 'gece', label: 'Gece Mavisi', hint: 'Lacivert zemin, turkuaz vurgu. Oyunun ilk görünümü.', swatch: ['#0b1322', '#3fe0d0'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

export interface Prefs {
  grid: boolean;
  heat: boolean;
  quality: 'auto' | 'high' | 'low';
  tutorialHidden: boolean;
  theme: ThemeId;
  /** Sesler (ortam uğultusu, alarmlar, bildirimler). */
  sound: boolean;
  /** Masaüstü sürümünde yeni sürümü kendiliğinden indir ve kur. */
  autoUpdate: boolean;
  /** Arka plan müziği ve ses düzeyleri (0–1). */
  music: boolean;
  musicVolume: number;
  soundVolume: number;
  /** Rehberde "adımı geç" denen adımların kimlikleri. */
  guideSkipped: string[];
  /** Tamamlanan senaryolar: kimlik → en erken tamamlanan gün. */
  scenarioBest: Record<string, number>;
}

/** Varsayılan tema değiştiğinde artar: daha eski bir tercih bir kereliğine yeni varsayılana geçer. */
const THEME_REV = 2;

export const DEFAULT_PREFS: Prefs = {
  grid: true, heat: false, quality: 'auto', tutorialHidden: false, theme: 'siyah', sound: true, autoUpdate: true,
  music: true, musicVolume: 0.5, soundVolume: 0.8, guideSkipped: [], scenarioBest: {},
};

function level(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback;
}

function readSkipped(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value as unknown[]) if (typeof item === 'string' && item.length <= 40 && !out.includes(item) && out.length < 60) out.push(item);
  return out;
}

function readBest(value: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (typeof value !== 'object' || value === null) return out;
  for (const [id, day] of Object.entries(value as Record<string, unknown>)) {
    if (typeof day === 'number' && Number.isFinite(day) && day >= 1 && id.length <= 40) out[id] = Math.round(day);
  }
  return out;
}

/** Senaryonun tamamlandığı günü kaydeder; daha erken bir sonuç varsa o kalır. Girdiyi değiştirmez. */
export function recordScenario(best: Readonly<Record<string, number>>, id: string, day: number): Record<string, number> {
  const out = { ...best };
  if (typeof day !== 'number' || !Number.isFinite(day) || day < 1) return out;
  const previous = out[id];
  if (previous === undefined || day < previous) out[id] = Math.round(day);
  return out;
}

export function readPrefs(): Prefs {
  try {
    const raw = storage()?.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS, guideSkipped: [], scenarioBest: {} };
    const p = JSON.parse(raw) as (Partial<Prefs> & { themeRev?: unknown }) | null;
    if (!p || typeof p !== 'object') return { ...DEFAULT_PREFS, guideSkipped: [], scenarioBest: {} };
    return {
      grid: typeof p.grid === 'boolean' ? p.grid : DEFAULT_PREFS.grid,
      heat: typeof p.heat === 'boolean' ? p.heat : DEFAULT_PREFS.heat,
      quality: p.quality === 'high' || p.quality === 'low' || p.quality === 'auto' ? p.quality : DEFAULT_PREFS.quality,
      tutorialHidden: p.tutorialHidden === true,
      theme: p.themeRev === THEME_REV && THEMES.some((t) => t.id === p.theme) ? (p.theme as ThemeId) : DEFAULT_PREFS.theme,
      sound: p.sound !== false,
      autoUpdate: p.autoUpdate !== false,
      music: p.music !== false,
      musicVolume: level(p.musicVolume, DEFAULT_PREFS.musicVolume),
      soundVolume: level(p.soundVolume, DEFAULT_PREFS.soundVolume),
      guideSkipped: readSkipped(p.guideSkipped),
      scenarioBest: readBest(p.scenarioBest),
    };
  } catch {
    return { ...DEFAULT_PREFS, guideSkipped: [], scenarioBest: {} };
  }
}

export function writePrefs(prefs: Prefs): void {
  try {
    storage()?.setItem(PREFS_KEY, JSON.stringify({ ...prefs, themeRev: THEME_REV }));
  } catch {
    /* tercih kaydedilemezse oyun yine çalışır */
  }
}
