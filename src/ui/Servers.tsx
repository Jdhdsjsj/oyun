/** Sunucu seçimi (hazır ve kayıtlı şablonlar) ve parça parça sunucu toplama penceresi. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { AssemblyView, CABLE_COLOR, type SlotKind } from '../three/AssemblyView';
import {
  BOARDS, CATALOG_DISCLAIMER, CHASSIS, COOLINGS, CPUS, DRIVES, GPUS, PREBUILT, PSUS, RAMS, SOCKET_LABEL, partName,
  findBoard, findChassis, findPsu, type BuildParts,
} from '../sim/catalog';
import {
  assemblyIssues, buildCpuCount, CABLE_IDS, CABLE_LABEL, clickCpuSocket, defaultBuild, emptyAssembly, evaluateBuild, fullAssembly, gpuCapacity, gpuHint, mountLabel, requiredCables, suggestPsu,
  syncAssembly, toggleCable, toggleMount, withBoard, withCpuCount, type Assembly, type CableId, type MountId,
} from '../sim/build';
import { OBJECTS } from '../sim/config';
import { freeSlots, installBlocker, templateSpec } from '../sim/actions';
import { objectLabel } from '../sim/engine';
import { money, num } from '../sim/format';
import type { GameState, ServerSpec } from '../sim/types';
import { IconPlus, IconServer, IconTrash, IconWrench } from './icons';
import { Modal } from './common';
import type { UiActions } from './types';

export function specLine(spec: ServerSpec): string {
  const parts = [`${spec.cpu} çekirdek`];
  if (spec.gpu > 0) parts.push(`${spec.gpu} GPU`);
  parts.push(`${spec.ram} GB`, `${num(spec.storage)} TB`);
  return parts.join(' · ');
}

interface TemplateRow { ref: string; name: string; desc: string; spec: ServerSpec; userId: number | null }

export function templateRows(state: GameState): TemplateRow[] {
  const rows: TemplateRow[] = [];
  for (const t of PREBUILT) {
    const spec = templateSpec(state, t.id);
    if (spec) rows.push({ ref: t.id, name: t.name, desc: t.desc, spec, userId: null });
  }
  for (const t of state.templates) {
    const ref = `t${t.id}`;
    const spec = templateSpec(state, ref);
    if (spec) rows.push({ ref, name: t.name, desc: 'Senin kaydettiğin şablon.', spec, userId: t.id });
  }
  return rows;
}

interface PickerProps { state: GameState; rackId: number | null; actions: UiActions; compact?: boolean }

/** Şablon listesi: tek tek tak, rafı doldur ya da yapılandırıcıyı aç. */
export function ServerPicker({ state, rackId, actions, compact = false }: PickerProps): ReactElement {
  const rows = templateRows(state);
  return (
    <div className="picker">
      {rows.map((row) => {
        const blocker = rackId === null ? 'Önce bir raf seç.' : installBlocker(state, rackId, row.spec);
        return (
          <div key={row.ref} className="tpl" data-template={row.ref}>
            <button
              type="button" className="buy buy-server" aria-disabled={blocker !== null} title={blocker ?? row.desc}
              data-buy-server={row.ref} onClick={() => actions.installTemplate(rackId ?? -1, row.ref)}
            >
              <span className="buy-icon"><IconServer /></span>
              <span className="buy-main">
                <span className="buy-name">{row.name}</span>
                <span className="buy-facts">{specLine(row.spec)}</span>
                <span className="buy-meta">
                  {num(row.spec.powerKw, 2)} kW · {row.spec.slots} yuva
                  {row.spec.redundantPsu && ' · yedekli güç'}
                  {blocker && rackId !== null && <span className="buy-missing"> · takılamıyor</span>}
                </span>
              </span>
              <span className="buy-price">{money(row.spec.price)}</span>
            </button>
            {!compact && rackId !== null && (
              <div className="tpl-actions">
                <button type="button" className="btn btn-xs" aria-disabled={blocker !== null} data-fill={row.ref} title="Boş yuvaların tamamına bu sunucudan tak (bütçen yettiği kadar)." onClick={() => actions.fillRack(rackId, row.ref)}>
                  <IconPlus /> Rafı doldur
                </button>
                {row.userId !== null && (
                  <button type="button" className="btn btn-xs" onClick={() => actions.deleteTemplate(row.userId as number)}>
                    <IconTrash /> Şablonu sil
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <button type="button" className="btn btn-block" data-open="builder" onClick={() => actions.open('builder')}>
        <IconWrench /> Parçalardan sunucu topla
      </button>
    </div>
  );
}

interface Option { id: string; label: string }

function Field({ label, value, options, onChange, issue, allowNone }: {
  label: string; value: string | null; options: Option[]; onChange: (v: string | null) => void; issue?: string; allowNone?: boolean;
}): ReactElement {
  const id = `f-${label.replace(/\s+/g, '-')}`;
  return (
    <div className={`field${issue ? ' has-issue' : ''}`}>
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : e.target.value)} aria-invalid={!!issue} aria-describedby={issue ? `${id}-i` : undefined}>
        {allowNone && <option value="">Yok</option>}
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </select>
      {issue && <p id={`${id}-i`} className="field-issue">{issue}</p>}
    </div>
  );
}

function Count({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (v: number) => void }): ReactElement {
  return (
    <div className="count">
      <span>{label}</span>
      <button type="button" className="btn btn-xs" onClick={() => onChange(Math.max(0, value - 1))} aria-label={`${label} azalt`} disabled={value <= 0}>−</button>
      <output aria-live="polite">{value}</output>
      <button type="button" className="btn btn-xs" onClick={() => onChange(Math.min(max, value + 1))} aria-label={`${label} artır`} disabled={value >= max}>+</button>
    </div>
  );
}

interface BuilderProps {
  state: GameState; rackId: number | null; actions: UiActions; onClose: () => void;
  /** Var olan bir sunucu inceleniyorsa onun yapılandırması ve adı. */
  initial?: { build: BuildParts; name: string } | null;
}

/** Sunucu yapılandırıcı: uyumsuz parçalar nedeniyle birlikte gösterilir, toplamlar anında güncellenir. */
export function BuilderModal({ state, rackId, actions, onClose, initial = null }: BuilderProps): ReactElement {
  const [build, setBuild] = useState<BuildParts>(() => (initial ? { ...initial.build } : defaultBuild()));
  const [name, setName] = useState(initial ? initial.name : 'Özel Sunucu');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewRef = useRef<AssemblyView | null>(null);
  const [no3d, setNo3d] = useState(false);
  // Montaj: yeni sunucuda kasa boş başlar; var olan sunucu incelenirken her şey takılıdır.
  const [assembly, setAssembly] = useState<Assembly>(() => (initial ? fullAssembly(initial.build) : emptyAssembly()));
  const [tip, setTip] = useState<string | null>(null);
  const live = useRef({ build, assembly });
  live.current = { build, assembly };
  const applyMount = useCallback((id: MountId) => {
    const r = toggleMount(live.current.build, live.current.assembly, id);
    if (r.ok) setAssembly(r.assembly);
    setTip(r.ok ? null : r.reason);
  }, []);
  const applyCable = useCallback((id: CableId) => {
    const r = toggleCable(live.current.build, live.current.assembly, id);
    if (r.ok) setAssembly(r.assembly);
    setTip(r.ok ? null : r.reason);
  }, []);
  // 3D kasada bir yuvaya tıklanınca parça takılır ya da sökülür.
  const onSlot = useCallback((kind: SlotKind, index: number, filled: boolean) => {
    if (kind === 'cpu') {
      // İşlemci yuvası: takılı değilse takar; takılıyken boş yuva işlemci ekler, dolu yuva çıkarır.
      const r = clickCpuSocket(live.current.build, live.current.assembly, index, filled);
      if (r.ok) { setBuild(r.build); setAssembly(r.assembly); }
      setTip(r.ok ? null : r.reason);
      return;
    }
    if (kind === 'board' || kind === 'psu') { applyMount(kind); return; }
    if (kind === 'cable') {
      const id = CABLE_IDS[index];
      if (id) applyCable(id);
      return;
    }
    setBuild((b: BuildParts) => {
      if (kind === 'ram') return { ...b, ramCount: Math.max(1, b.ramCount + (filled ? -1 : 1)) };
      if (kind === 'drive') return { ...b, driveCount: Math.max(1, b.driveCount + (filled ? -1 : 1)) };
      const count = Math.max(0, b.gpuCount + (filled ? -1 : 1));
      return { ...b, gpuCount: count, gpu: count === 0 ? null : b.gpu ?? GPUS[0]?.id ?? null };
    });
  }, [applyMount, applyCable]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    let view: AssemblyView;
    try {
      view = new AssemblyView(canvas, onSlot);
    } catch {
      setNo3d(true);
      return undefined;
    }
    viewRef.current = view;
    (window as unknown as Record<string, unknown>).__assembly = view;
    return () => {
      viewRef.current = null;
      delete (window as unknown as Record<string, unknown>).__assembly;
      view.dispose();
    };
  }, [onSlot]);
  useEffect(() => { setAssembly((a: Assembly) => syncAssembly(build, a)); }, [build]);
  useEffect(() => { viewRef.current?.setBuild(build, assembly); }, [build, assembly, no3d]);
  const real = state.settings.realNames;
  const set = (patch: Partial<BuildParts>): void => setBuild((b: BuildParts) => ({ ...b, ...patch }));
  const label = name.trim() || 'Özel Sunucu';
  const result = useMemo(() => evaluateBuild(build, label, real), [build, label, real]);
  const issue = (part: string): string | undefined => result.issues.find((i) => i.part === part)?.text;
  const chassis = findChassis(build.chassis);
  const board = findBoard(build.board);
  const cpuCount = buildCpuCount(build);
  const gpuMax = gpuCapacity(build);
  const rack = rackId !== null ? state.objects.find((o) => o.id === rackId) : undefined;
  const missing = assemblyIssues(build, assembly);
  const cables = requiredCables(build);
  const stepTotal = 3 + cables.length;
  const blocker = !result.ok ? 'Önce uyumsuzlukları gider.'
    : missing.length > 0 ? `Önce montajı bitir: ${missing[0]!.text}`
      : !rack ? 'Takmak için önce odadan bir raf seç.' : installBlocker(state, rack.id, result.spec);
  // Güç kaynağı yetmiyorsa sistemi taşıyan en ucuz kaynağı öner (yedekli seçiliyse yedekli).
  const psuFix = issue('psu') && result.issues.every((i) => i.part !== 'psu' || /yetersiz/.test(i.text))
    ? suggestPsu(build, findPsu(build.psu)?.redundant ?? false) ?? suggestPsu(build)
    : null;
  const nm = (n: { real: string; fict: string }): string => partName(n, real);
  const usedBays = build.driveCount + build.gpuCount * 0;

  return (
    <Modal
      title={initial ? `Sunucuyu incele: ${initial.name}` : 'Sunucu topla'} onClose={onClose} size="lg"
      footer={(
        <>
          <button type="button" className="btn" data-action="save-template" aria-disabled={!result.ok} title={result.ok ? 'Bu yapılandırmayı sonra tek tıkla takmak için kaydet.' : 'Önce uyumsuzlukları gider.'} onClick={() => { if (result.ok) actions.saveTemplate(label, build); }}>
            Şablon olarak kaydet
          </button>
          <button type="button" className="btn btn-primary" data-action="install-build" aria-disabled={blocker !== null} title={blocker ?? undefined} onClick={() => { if (rack && blocker === null) actions.installBuild(rack.id, build, label); else actions.installBuild(-1, build, label); }}>
            {rack ? `${objectLabel(rack)} rafına tak · ${money(result.spec.price)}` : 'Rafa tak'}
          </button>
        </>
      )}
    >
      <div className="builder">
        <div className="builder-form">
          <div className="field">
            <label htmlFor="b-name">Ad</label>
            <input id="b-name" value={name} maxLength={28} onChange={(e) => setName(e.target.value)} />
          </div>
          <Field label="Kasa" value={build.chassis} options={CHASSIS.map((c) => ({ id: c.id, label: `${nm(c.name)} — ${c.slots} yuva, ${c.driveBays} disk, ${c.gpuBays} ekran kartı yeri · ${money(c.price)}` }))} onChange={(v) => v && set({ chassis: v })} issue={issue('chassis')} />
          <Field label="Anakart" value={build.board} options={BOARDS.map((b) => ({ id: b.id, label: `${nm(b.name)} — ${b.cpuSockets} işlemci yuvası, ${b.ramType}, ${b.ramSlots} bellek yuvası, ${b.gpuSlots} ekran kartı yuvası · ${money(b.price)}` }))} onChange={(v) => v && setBuild((b: BuildParts) => withBoard(b, v))} issue={issue('board')} />
          <div className="field-pair" data-cpu-sockets={board?.cpuSockets ?? 1}>
            <Field label="İşlemci" value={build.cpu} options={CPUS.map((c) => ({ id: c.id, label: `${nm(c.name)} — ${Math.round(c.powerKw * 1000)} W, ${nm(SOCKET_LABEL[c.socket])} · ${money(c.price)}` }))} onChange={(v) => v && set({ cpu: v })} issue={issue('cpu')} />
            <Count label="Adet" value={cpuCount} max={board?.cpuSockets ?? 1} onChange={(v) => setBuild((b: BuildParts) => withCpuCount(b, v))} />
          </div>
          {(board?.cpuSockets ?? 1) === 1 && (
            <p className="plan-meta" data-cpu-hint>Bu anakartta tek işlemci yuvası var. Daha çok çekirdek için çift ya da dört işlemcili bir anakart seç.</p>
          )}
          <div className="field-pair">
            <Field label="Bellek" value={build.ram} options={RAMS.map((r) => ({ id: r.id, label: `${nm(r.name)} — ${r.gb} GB ${r.type} · ${money(r.price)}` }))} onChange={(v) => v && set({ ram: v })} issue={issue('ram')} />
            <Count label="Adet" value={build.ramCount} max={Math.max(16, board?.ramSlots ?? 16)} onChange={(v) => set({ ramCount: Math.max(1, v) })} />
          </div>
          <div className="field-pair">
            <Field label="Depolama" value={build.drive} options={DRIVES.map((d) => ({ id: d.id, label: `${nm(d.name)} — ${d.tb} TB ${d.kind === 'hdd' ? 'mekanik' : 'SSD'} · ${money(d.price)}` }))} onChange={(v) => v && set({ drive: v })} issue={issue('drive')} />
            <Count label="Adet" value={build.driveCount} max={24} onChange={(v) => set({ driveCount: Math.max(1, v) })} />
          </div>
          <div className="field-pair" data-gpu-capacity={gpuMax}>
            <Field label="Ekran kartı (isteğe bağlı)" allowNone value={build.gpu} options={GPUS.map((g) => ({ id: g.id, label: `${nm(g.name)} — ${g.units} GPU birimi, ${Math.round(g.powerKw * 1000)} W · ${money(g.price)}` }))} onChange={(v) => set({ gpu: v, gpuCount: v ? Math.max(1, build.gpuCount) : 0 })} issue={issue('gpu')} />
            <Count label="Adet" value={build.gpuCount} max={Math.max(10, gpuMax)} onChange={(v) => set({ gpuCount: v, gpu: v === 0 ? null : build.gpu ?? GPUS[0]!.id })} />
          </div>
          <p className="plan-meta" data-gpu-hint>{gpuHint(build)}</p>
          <Field label="Güç kaynağı" value={build.psu} options={PSUS.map((p) => ({ id: p.id, label: `${nm(p.name)} — ${num(p.capacityKw, 2)} kW${p.redundant ? ', yedekli' : ''} · ${money(p.price)}` }))} onChange={(v) => v && set({ psu: v })} issue={issue('psu')} />
          <Field label="Ek soğutma (isteğe bağlı)" allowNone value={build.cooling} options={COOLINGS.map((c) => ({ id: c.id, label: `${nm(c.name)} — ısıyı %${Math.round((1 - c.heatFactor) * 100)} azaltır · ${money(c.price)}` }))} onChange={(v) => set({ cooling: v })} />
        </div>

        <div className="builder-side">
          {!no3d && (
            <div className="assembly">
              <canvas ref={canvasRef} className="assembly-canvas" data-assembly aria-label="Açık sunucu kasasının 3D görünümü. Boş yuvaya tıkla: parça takılır. Dolu yuvaya tıkla: sökülür." />
              <p className="assembly-hint">Parlayan yere tıkla: parça takılır. Takılı parçaya tıkla: sökülür. Renkli noktalar kablo bağlantılarıdır. Sürükle: kasayı döndür.</p>
            </div>
          )}
          <div className="steps" role="group" aria-label="Montaj adımları" data-assembly-done={missing.length === 0 ? '1' : '0'}>
            <span className="steps-title">Montaj <b>{stepTotal - missing.length}/{stepTotal}</b></span>
            {(['board', 'cpu', 'psu'] as const).map((id) => (
              <button key={id} type="button" className={`step${assembly[id] ? ' on' : ''}`} aria-pressed={assembly[id]} data-step={`mount-${id}`} title={assembly[id] ? 'Takılı. Sökmek için tıkla.' : 'Takmak için tıkla.'} onClick={() => applyMount(id)}>
                {mountLabel(build, id)}
              </button>
            ))}
            {cables.map((id) => {
              const on = assembly.cables.includes(id);
              return (
                <button key={id} type="button" className={`step${on ? ' on' : ''}`} aria-pressed={on} data-step={`cable-${id}`} title={on ? 'Bağlı. Ayırmak için tıkla.' : 'Bağlamak için tıkla.'} onClick={() => applyCable(id)}>
                  <i className="step-dot" style={{ background: `#${CABLE_COLOR[id].toString(16).padStart(6, '0')}` }} aria-hidden="true" />
                  {CABLE_LABEL[id]}
                </button>
              );
            })}
          </div>
          {tip && <p className="callout tone-warn" role="status" data-assembly-tip><span>{tip}</span></p>}
          {no3d && (
            <>
              <div className="chassis-view" aria-hidden="true" data-slots={chassis?.slots ?? 1}>
            <div className="cv-row cv-drives">{Array.from({ length: chassis?.driveBays ?? 0 }, (_, i) => <i key={i} className={i < build.driveCount ? 'on' : ''} />)}</div>
            <div className="cv-row cv-board">
              <span className="cv-cpu">{cpuCount > 1 ? `${cpuCount}×` : ''}{CPUS.find((c) => c.id === build.cpu)?.cores ?? 0}ç</span>
              <span className="cv-ram">{Array.from({ length: board?.ramSlots ?? 0 }, (_, i) => <i key={i} className={i < build.ramCount ? 'on' : ''} />)}</span>
            </div>
            <div className="cv-row cv-gpus">{Array.from({ length: gpuMax }, (_, i) => <i key={i} className={i < build.gpuCount ? 'on' : ''} />)}</div>
            <div className="cv-row cv-psu"><b className={PSUS.find((p) => p.id === build.psu)?.redundant ? 'dual' : ''} /></div>
          </div>
              <p className="note">3D görünüm bu cihazda açılamadı; parçaları soldaki alanlardan seç.</p>
            </>
          )}
          <dl className="rows totals" data-build-ok={result.ok ? '1' : '0'}>
            <div className="row"><dt>İşlem</dt><dd>{result.spec.cpu} çekirdek</dd></div>
            <div className="row"><dt>GPU</dt><dd>{result.spec.gpu} birim</dd></div>
            <div className="row"><dt>Bellek</dt><dd>{result.spec.ram} GB</dd></div>
            <div className="row"><dt>Depolama</dt><dd>{num(result.spec.storage)} TB</dd></div>
            <div className="row"><dt>Tam yükte güç</dt><dd>{num(result.loadKw, 2)} kW</dd></div>
            <div className="row"><dt>Isı</dt><dd>{num(result.spec.powerKw * result.spec.heatFactor, 2)} kW</dd></div>
            <div className="row"><dt>Raf yeri</dt><dd>{result.spec.slots} yuva{rack ? ` (boş: ${freeSlots(rack)})` : ''}</dd></div>
            <div className="row total"><dt>Toplam fiyat</dt><dd data-build-price>{money(result.spec.price)}</dd></div>
          </dl>
          {result.issues.length > 0 ? (
            <ul className="issues" role="alert">
              {result.issues.map((i, k) => <li key={k}>{i.text}</li>)}
            </ul>
          ) : missing.length > 0 ? (
            <p className="callout tone-neutral"><span>Parçalar uyumlu. Şimdi montajı bitir: {missing.length} adım kaldı ({missing[0]!.text.replace(/\.$/, '')}).</span></p>
          ) : (
            <p className="callout tone-good"><span>Parçalar uyumlu, montaj tamam. {usedBays >= 0 && (rack ? '' : 'Takmak için pencereyi kapatıp bir raf seç ya da şablon olarak kaydet.')}</span></p>
          )}
          {psuFix && (
            <button type="button" className="btn btn-xs" data-action="fix-psu" onClick={() => set({ psu: psuFix.id })}>
              Uygun güç kaynağını seç: {nm(psuFix.name)} ({num(psuFix.capacityKw, 2)} kW{psuFix.redundant ? ', yedekli' : ''}) · {money(psuFix.price)}
            </button>
          )}
          <p className="note">{CATALOG_DISCLAIMER}</p>
          <p className="note">Raf: {rack ? OBJECTS[rack.type].name : 'seçili değil'}.</p>
        </div>
      </div>
    </Modal>
  );
}
