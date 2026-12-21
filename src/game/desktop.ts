/**
 * Masaüstü sürümünün (Electron) oyuna açtığı ek köprü: kurulu sürüm ve oyun içi güncelleme.
 * Tarayıcıda bu köprü yoktur; işlevler null döner.
 */
export interface UpdateCheck {
  ok: boolean;
  current: string;
  latest?: string;
  newer?: boolean;
  /** Kurulum dosyasının boyutu (bayt). */
  size?: number;
  /** Sürümün GitHub sayfası. */
  page?: string;
  error?: string;
}

export interface UpdateBridge {
  check(): Promise<UpdateCheck>;
  install(): Promise<{ ok: boolean; version?: string; error?: string }>;
  onProgress(fn: (progress: { bytes: number; total: number }) => void): () => void;
}

interface Bridge { version?: unknown; update?: Partial<UpdateBridge> }

function bridge(): Bridge | null {
  const b = typeof window !== 'undefined' ? (window as unknown as { servercoreDesktop?: Bridge }).servercoreDesktop : undefined;
  return b ?? null;
}

export function desktopVersion(): string | null {
  const v = bridge()?.version;
  return typeof v === 'string' && v.length > 0 ? v : null;
}

export function desktopUpdate(): UpdateBridge | null {
  const u = bridge()?.update;
  return u && typeof u.check === 'function' && typeof u.install === 'function' && typeof u.onProgress === 'function' ? (u as UpdateBridge) : null;
}
