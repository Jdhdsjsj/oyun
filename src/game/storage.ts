/**
 * Tarayıcı deposu (localStorage) sarmalayıcısı.
 * Depo kapalı ya da dolu olabilir; her çağrı hatayı yakalar ve oyunu çalışır hâlde bırakır.
 */
import { parseSave, serializeSave } from '../sim/save';
import { dayOf } from '../sim/engine';
import type { GameState } from '../sim/types';

export type Slot = 'manual' | 'auto';

const KEYS: Record<Slot, string> = {
  manual: 'servercore.save.manual',
  auto: 'servercore.save.auto',
};
const PREFS_KEY = 'servercore.prefs';

export const SLOT_LABEL: Record<Slot, string> = { manual: 'Elle kayıt', auto: 'Otomatik kayıt' };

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

export function summarize(slot: Slot, read: SlotRead): SlotSummary | null {
  if (read.status !== 'ok') return null;
  return { slot, day: dayOf(read.state.minute), money: read.state.money, savedAt: read.savedAt, runId: read.state.runId };
}

/** Arayüz temaları: yalnızca renk ve yazı tipi değişir; oyunun kuralları ve 3D sahne aynıdır. */
export const THEMES = [
  { id: 'gece', label: 'Gece Mavisi', hint: 'Lacivert zemin, turkuaz vurgu. Oyunun özgün görünümü.', swatch: ['#0b1322', '#3fe0d0'] },
  { id: 'karbon', label: 'Karbon', hint: 'Kömür grisi zemin, turuncu vurgu. Endüstriyel kontrol odası havası.', swatch: ['#131315', '#ff9838'] },
  { id: 'terminal', label: 'Terminal', hint: 'Siyah zemin, yeşil yazı, eş aralıklı yazı tipi. Eski usul sistem yöneticisi ekranı.', swatch: ['#06100b', '#39ff88'] },
  { id: 'neon', label: 'Neon', hint: 'Koyu mor zemin, pembe ve camgöbeği vurgu. Gece kulübü gibi parlak.', swatch: ['#110b20', '#ff4fd8'] },
  { id: 'buz', label: 'Buz', hint: 'Açık renk paneller, koyu yazı. Gündüz ve aydınlık oda için.', swatch: ['#f4f7fb', '#0a7c73'] },
] as const;
export type ThemeId = (typeof THEMES)[number]['id'];

export interface Prefs {
  grid: boolean;
  heat: boolean;
  quality: 'auto' | 'high' | 'low';
  tutorialHidden: boolean;
  theme: ThemeId;
}

export const DEFAULT_PREFS: Prefs = { grid: true, heat: false, quality: 'auto', tutorialHidden: false, theme: 'gece' };

export function readPrefs(): Prefs {
  try {
    const raw = storage()?.getItem(PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const p = JSON.parse(raw) as Partial<Prefs> | null;
    if (!p || typeof p !== 'object') return { ...DEFAULT_PREFS };
    return {
      grid: typeof p.grid === 'boolean' ? p.grid : DEFAULT_PREFS.grid,
      heat: typeof p.heat === 'boolean' ? p.heat : DEFAULT_PREFS.heat,
      quality: p.quality === 'high' || p.quality === 'low' || p.quality === 'auto' ? p.quality : DEFAULT_PREFS.quality,
      tutorialHidden: p.tutorialHidden === true,
      theme: THEMES.some((t) => t.id === p.theme) ? (p.theme as ThemeId) : DEFAULT_PREFS.theme,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function writePrefs(prefs: Prefs): void {
  try {
    storage()?.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* tercih kaydedilemezse oyun yine çalışır */
  }
}
