import { useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { clock, money } from '../sim/format';
import { dayOf, minuteOfDay } from '../sim/engine';
import type { GameState } from '../sim/types';
import { isManualSlot, SLOT_LABEL, THEMES, type Slot, type SlotRead, type ThemeId, storageLocation } from '../game/storage';
import type { Quality } from '../three/SceneView';
import { desktopUpdate, desktopVersion, type AutoUpdateState, type UpdateCheck } from '../game/desktop';
import { Key, Meter, Modal, SeverityIcon, SEVERITY_LABEL } from './common';
import { IconHelp, IconLoad, IconPlus, IconSave, IconTrash, IconWarn } from './icons';

export interface SlotInfo {
  slot: Slot;
  read: SlotRead;
}

function when(ms: number): string {
  if (!ms) return '';
  try {
    return new Date(ms).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/** Kayıt yuvaları. `onSaveTo` verilirse her elle kayıt yuvasında "Buraya kaydet" düğmesi görünür. */
export function SlotList({ slots, onLoad, onDelete, onSaveTo, canSave = true }: { slots: SlotInfo[]; onLoad: (slot: Slot) => void; onDelete: (slot: Slot) => void; onSaveTo?: (slot: Slot) => void; canSave?: boolean }): ReactElement {
  return (
    <ul className="slots">
      {slots.map(({ slot, read }) => (
        <li key={slot} className={`slot${read.status === 'corrupt' ? ' is-bad' : ''}`} data-slot={slot}>
          <div className="slot-main">
            <strong>{SLOT_LABEL[slot]}</strong>
            {read.status === 'empty' && <span className="slot-sub">Boş</span>}
            {read.status === 'ok' && (
              <span className="slot-sub">
                {read.state.company.name} · Gün {dayOf(read.state.minute)} · {clock(minuteOfDay(read.state.minute))} · {money(read.state.money)}
                {read.savedAt ? ` · ${when(read.savedAt)}` : ''}
              </span>
            )}
            {read.status === 'corrupt' && (
              <span className="slot-sub slot-error"><IconWarn /> {read.error}</span>
            )}
          </div>
          <div className="slot-actions">
            {onSaveTo && isManualSlot(slot) && (
              <button type="button" className="btn btn-xs" onClick={() => onSaveTo(slot)} disabled={!canSave} data-save-slot={slot}><IconSave /> Buraya kaydet</button>
            )}
            {read.status === 'ok' && (
              <button type="button" className="btn btn-xs" onClick={() => onLoad(slot)} data-load={slot}><IconLoad /> Yükle</button>
            )}
            {read.status === 'ok' && isManualSlot(slot) && (
              <button type="button" className="btn btn-xs btn-danger-ghost" onClick={() => onDelete(slot)} data-delete-slot={slot} aria-label={`${SLOT_LABEL[slot]} kaydını sil`}><IconTrash /> Sil</button>
            )}
            {read.status === 'corrupt' && (
              <button type="button" className="btn btn-xs btn-danger-ghost" onClick={() => onDelete(slot)}><IconTrash /> Bozuk kaydı sil</button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

interface Props {
  slots: SlotInfo[];
  quality: Quality;
  canSave: boolean;
  onSave: () => void;
  /** Güncelleme kurulmadan hemen önce çağrılır (oyun otomatik kaydedilir). */
  onBeforeUpdate: () => void;
  /** Otomatik güncelleme tercihi ve arka plandaki indirmenin durumu. */
  autoUpdate: boolean;
  onAutoUpdate: (v: boolean) => void;
  updateState: AutoUpdateState | null;
  /** Belirli bir yuvaya kaydet. */
  onSaveTo: (slot: Slot) => void;
  onLoad: (slot: Slot) => void;
  onDelete: (slot: Slot) => void;
  onNewGame: () => void;
  sound: boolean;
  onSound: (v: boolean) => void;
  music: boolean;
  onMusic: (v: boolean) => void;
  /** Ses ve müzik düzeyleri (0–1). */
  soundVolume: number;
  onSoundVolume: (v: number) => void;
  musicVolume: number;
  onMusicVolume: (v: number) => void;
  onOpen: (kind: 'company' | 'facility' | 'faults' | 'network') => void;
  /** Sahnenin son ölçülen ortalama kare süresi (ms). */
  getFrameMs: () => number | null;
  onShowTutorial: () => void;
  onQuality: (q: Quality) => void;
  onClose: () => void;
  theme: ThemeId;
  onTheme: (theme: ThemeId) => void;
}

const QUALITY: { id: Quality; label: string; hint: string }[] = [
  { id: 'auto', label: 'Otomatik', hint: 'Akıcılık düşerse çözünürlüğü ve gölgeleri kendisi kısar.' },
  { id: 'high', label: 'Yüksek', hint: 'Tam çözünürlük ve gölgeler.' },
  { id: 'low', label: 'Düşük', hint: 'Düşük çözünürlük, gölge yok. Eski bilgisayarlar için.' },
];

/** Sahnenin şu anki akıcılığı: her saniye yenilenir. */
function FrameRate({ getFrameMs }: { getFrameMs: () => number | null }): ReactElement {
  const [ms, setMs] = useState<number | null>(() => getFrameMs());
  useEffect(() => {
    const t = window.setInterval(() => setMs(getFrameMs()), 1000);
    return () => window.clearInterval(t);
  }, [getFrameMs]);
  const fps = ms && ms > 0 ? 1000 / ms : null;
  return (
    <p className="note" data-fps={fps ? Math.round(fps) : ''}>
      Şu anki akıcılık: {fps ? `${Math.round(fps)} kare/sn (kare başına ${ms?.toFixed(1).replace('.', ',')} ms)` : 'ölçülüyor…'}
      {fps && fps < 30 ? ' — düşükse "Düşük" kaliteyi dene.' : ''}
    </p>
  );
}

type UpdatePhase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'error';

/** Masaüstü sürümünde: kurulu sürümü gösterir, yeni sürümü denetler, indirip kurar. Tarayıcıda görünmez. */
function UpdateSection({ onBeforeInstall, auto, onAuto, state }: { onBeforeInstall: () => void; auto: boolean; onAuto: (v: boolean) => void; state: AutoUpdateState | null }): ReactElement | null {
  const bridge = desktopUpdate();
  const [phase, setPhase] = useState<UpdatePhase>('idle');
  const [info, setInfo] = useState<UpdateCheck | null>(null);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => bridge?.onProgress((p) => setProgress(p.total > 0 ? Math.min(1, p.bytes / p.total) : 0)), [bridge]);
  if (!bridge) return null;
  const check = async (): Promise<void> => {
    setPhase('checking');
    try {
      const r = await bridge.check();
      setInfo(r);
      if (!r.ok) { setError(r.error ?? 'Sürüm bilgisi alınamadı.'); setPhase('error'); } else setPhase(r.newer ? 'available' : 'current');
    } catch {
      setError('Sürüm bilgisi alınamadı.');
      setPhase('error');
    }
  };
  const install = async (): Promise<void> => {
    onBeforeInstall();
    setProgress(0);
    setPhase('downloading');
    try {
      const r = await bridge.install();
      if (r.ok) setPhase('installing');
      else { setError(r.error ?? 'Kurulum başlatılamadı.'); setPhase('error'); }
    } catch {
      setError('Kurulum başlatılamadı.');
      setPhase('error');
    }
  };
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'installing';
  const megabytes = info?.size ? Math.round(info.size / 1048576) : 0;
  const ready = state?.phase === 'ready' && phase !== 'downloading' && phase !== 'installing';
  return (
    <section aria-label="Sürüm ve güncelleme" data-update={phase}>
      <h3>Sürüm ve güncelleme</h3>
      <p className="note">Kurulu sürüm: {desktopVersion() ?? info?.current ?? 'bilinmiyor'}. Yeni sürüm GitHub'daki Releases bölümünden indirilir; kayıtların yerinde kalır.</p>
      <label className="check"><input type="checkbox" checked={auto} onChange={(e) => onAuto(e.target.checked)} data-pref="autoUpdate" /> Yeni sürümü kendiliğinden indir, oyunu kapatınca kur</label>
      {ready && (
        <p className="callout tone-good" data-update-ready={state?.version}><span>Sürüm {state?.version} indirildi ve doğrulandı. Oyunu kapatınca kendiliğinden kurulur.</span></p>
      )}
      {state?.phase === 'downloading' && <p className="note">Sürüm {state.version} arka planda indiriliyor…</p>}
      <div className="menu-actions">
        {ready && <button type="button" className="btn btn-primary" onClick={() => { void install(); }} data-update-now>Şimdi kur ve yeniden başlat</button>}
        <button type="button" className="btn" onClick={() => { void check(); }} disabled={busy} data-update-check>Güncellemeyi denetle</button>
        {phase === 'available' && info?.latest && !ready && (
          <button type="button" className="btn btn-primary" onClick={() => { void install(); }} data-update-install>Sürüm {info.latest}: indir ve kur{megabytes > 0 ? ` (${megabytes} MB)` : ''}</button>
        )}
      </div>
      <div role="status" aria-live="polite">
        {phase === 'checking' && <p className="note">Denetleniyor…</p>}
        {phase === 'current' && <p className="callout tone-good"><span>Oyun güncel (sürüm {info?.latest || info?.current}).</span></p>}
        {phase === 'available' && <p className="callout tone-accent"><span>Yeni sürüm var: {info?.latest}. Kurulum sırasında oyun kapanıp yeni sürümle yeniden açılır; önce otomatik kaydedilir.</span></p>}
        {phase === 'downloading' && <Meter value={progress} tone="accent" label="Güncelleme indiriliyor" text={`İndiriliyor: %${Math.round(progress * 100)}`} />}
        {phase === 'installing' && <p className="callout tone-good"><span>Kurulum başladı; oyun birazdan kapanıp yeni sürümle açılacak.</span></p>}
        {phase === 'error' && <p className="callout tone-warn"><IconWarn /><span>Güncelleme yapılamadı. {error} Yeni sürümü elle indirmek için: {info?.page ?? 'github.com/Jdhdsjsj/oyun/releases'}</span></p>}
      </div>
    </section>
  );
}

export function MenuModal({ slots, quality, canSave, onSave, onBeforeUpdate, autoUpdate, onAutoUpdate, updateState, onSaveTo, onLoad, onDelete, onNewGame, sound, onSound, music, onMusic, soundVolume, onSoundVolume, musicVolume, onMusicVolume, onOpen, getFrameMs, onShowTutorial, onQuality, onClose, theme, onTheme }: Props): ReactElement {
  return (
    <Modal title="Menü" onClose={onClose} size="md">
      <section aria-label="Oyun">
        <h3>Oyun</h3>
        <div className="menu-actions">
          <button type="button" className="btn btn-primary" onClick={onSave} disabled={!canSave} data-save><IconSave /> Kaydet</button>
          <button type="button" className="btn" onClick={onNewGame} data-new-game><IconPlus /> Yeni oyun</button>
          <button type="button" className="btn" onClick={onShowTutorial} data-show-guide><IconHelp /> Rehberi göster</button>
        </div>
        <p className="note">Oyun her gün sonunda otomatik kaydedilir. {storageLocation()}</p>
      </section>

      <UpdateSection onBeforeInstall={onBeforeUpdate} auto={autoUpdate} onAuto={onAutoUpdate} state={updateState} />

      <section aria-label="Kayıtlar">
        <h3>Kayıtlar</h3>
        <SlotList slots={slots} onLoad={onLoad} onDelete={onDelete} onSaveTo={onSaveTo} canSave={canSave} />
        <p className="note">"Kaydet" düğmesi bu oyunun kendi yuvasına, o yoksa ilk boş yuvaya yazar. Başka bir yuvaya yazmak için o yuvadaki "Buraya kaydet"i kullan.</p>
      </section>

      <section aria-label="Yönetim">
        <h3>Yönetim</h3>
        <div className="menu-row">
          <button type="button" className="btn" onClick={() => onOpen('facility')} data-open="facility">Tesis yönetimi</button>
          <button type="button" className="btn" onClick={() => onOpen('network')} data-open="network">Ağ</button>
          <button type="button" className="btn" onClick={() => onOpen('faults')} data-open="faults">Arıza araştırma</button>
          <button type="button" className="btn" onClick={() => onOpen('company')} data-open="company">Şirket</button>
        </div>
      </section>

      <section aria-label="Tercihler">
        <h3>Tercihler</h3>
        <p className="note">Değerler oyun dengesi için seçilmiş örneklerdir; gerçek ürün özellikleri değildir. Markalarla bir bağ ya da sponsorluk yoktur.</p>
        <label className="check"><input type="checkbox" checked={sound} onChange={(e) => onSound(e.target.checked)} data-pref="sound" /> Sesler (sunucu uğultusu, yangın sireni, kesinti alarmı, bildirimler, eylem sesleri)</label>
        <label className="volume">
          <span>Ses düzeyi</span>
          <input type="range" min={0} max={100} step={5} value={Math.round(soundVolume * 100)} disabled={!sound} onChange={(e) => onSoundVolume(Number(e.target.value) / 100)} data-pref="soundVolume" aria-label="Ses düzeyi" />
          <span className="volume-num">%{Math.round(soundVolume * 100)}</span>
        </label>
        <label className="check"><input type="checkbox" checked={music} onChange={(e) => onMusic(e.target.checked)} data-pref="music" /> Müzik (oyunun durumuna göre değişir: sakin, yoğun, gergin, gece)</label>
        <label className="volume">
          <span>Müzik düzeyi</span>
          <input type="range" min={0} max={100} step={5} value={Math.round(musicVolume * 100)} disabled={!music} onChange={(e) => onMusicVolume(Number(e.target.value) / 100)} data-pref="musicVolume" aria-label="Müzik düzeyi" />
          <span className="volume-num">%{Math.round(musicVolume * 100)}</span>
        </label>
      </section>

      <section aria-label="Arayüz teması">
        <h3>Arayüz teması</h3>
        <div className="theme-picks" role="radiogroup" aria-label="Arayüz teması">
          {THEMES.map((t) => (
            <button key={t.id} type="button" role="radio" aria-checked={theme === t.id} className={`theme-pick${theme === t.id ? ' is-on' : ''}`} data-theme-pick={t.id} title={t.hint} onClick={() => onTheme(t.id)}>
              <span className="theme-swatch" style={{ background: t.swatch[0], borderColor: t.swatch[1] }}><i style={{ background: t.swatch[1] }} /></span>
              {t.label}
            </button>
          ))}
        </div>
        <p className="note">{THEMES.find((t) => t.id === theme)?.hint} Tema yalnızca pencereleri ve panelleri değiştirir; 3D sahne aynı kalır.</p>
      </section>

      <section aria-label="Grafik kalitesi">
        <h3>Grafik kalitesi</h3>
        <div className="segmented" role="radiogroup" aria-label="Grafik kalitesi">
          {QUALITY.map((q) => (
            <button key={q.id} type="button" role="radio" aria-checked={quality === q.id} className={quality === q.id ? 'is-active' : ''} onClick={() => onQuality(q.id)}>
              {q.label}
            </button>
          ))}
        </div>
        <p className="note">{QUALITY.find((q) => q.id === quality)?.hint}</p>
        <FrameRate getFrameMs={getFrameMs} />
      </section>

      <section aria-label="Klavye kısayolları">
        <h3>Kısayollar</h3>
        <dl className="keys">
          <div><dt><Key>Boşluk</Key></dt><dd>Duraklat / devam et</dd></div>
          <div><dt><Key>1</Key> <Key>2</Key> <Key>3</Key></dt><dd>Hız: 1×, 2×, 4×</dd></div>
          <div><dt><Key>R</Key></dt><dd>Yerleştirirken döndür</dd></div>
          <div><dt><Key>Esc</Key></dt><dd>Yerleştirmeden çık / seçimi kaldır</dd></div>
          <div><dt><Key>Delete</Key></dt><dd>Seçili nesneyi kaldır</dd></div>
          <div><dt><Key>G</Key> <Key>H</Key></dt><dd>Izgara / ısı haritası</dd></div>
          <div><dt><Key>C</Key> <Key>F</Key> <Key>M</Key></dt><dd>Sözleşmeler / finans / menü</dd></div>
          <div><dt><Key>T</Key> <Key>N</Key> <Key>A</Key> <Key>P</Key></dt><dd>Tesis ve ekip / ağ / araştırma / müşteri mesajları</dd></div>
          <div><dt><Key>B</Key> <Key>Y</Key></dt><dd>Hedefler ve başarımlar / rehber</dd></div>
          <div><dt><Key>K</Key></dt><dd>Kat değiştir (zemin kat / 1. kat)</dd></div>
          <div><dt><Key>←↑↓→</Key> <Key>Enter</Key></dt><dd>3D görünüm odaktayken kare seç, yerleştir</dd></div>
          <div><dt><Key>W A S D</Key> <Key>Q E</Key> <Key>+ −</Key></dt><dd>Kamerayı kaydır, döndür, yakınlaştır</dd></div>
        </dl>
      </section>
    </Modal>
  );
}

export function LogModal({ state, onClose }: { state: GameState; onClose: () => void }): ReactElement {
  const entries = state.log.slice().reverse();
  return (
    <Modal title="Bildirim geçmişi" onClose={onClose} size="md">
      {entries.length === 0 ? (
        <p className="empty">Henüz bildirim yok. Uyarılar, sözleşme sonuçları ve gün dönümleri burada listelenir.</p>
      ) : (
        <ul className="log">
          {entries.map((e, i) => (
            <li key={`${e.minute}-${i}`} className={`sev-${e.severity}`}>
              <span className="log-icon"><SeverityIcon severity={e.severity} /></span>
              <span className="log-time">Gün {dayOf(e.minute)} · {clock(minuteOfDay(e.minute))}</span>
              <span className="log-text"><span className="sr-only">{SEVERITY_LABEL[e.severity]}: </span>{e.text}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
