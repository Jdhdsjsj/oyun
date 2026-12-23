import type { ReactElement } from 'react';
import type { Snapshot } from '../sim/engine';
import { percent, signedMoney } from '../sim/format';
import type { GameState } from '../sim/types';
import { GUIDE_CHAPTERS, guideProgress, type GuideAction, type GuideStep } from '../game/guide';
import { Modal } from './common';
import { IconCheck } from './icons';

interface Props {
  state: GameState;
  snap: Snapshot;
  steps: GuideStep[];
  /** Oyuncunun "adımı geç" dediği adımlar. */
  skipped: readonly string[];
  onAction: (action: GuideAction) => void;
  onSkip: (id: string) => void;
  onOpenGuide: () => void;
  onHide: () => void;
}

/** Rehber şeridi: odanın üstünü kapatmayan ince bir şerittir, yalnızca sıradaki adımı anlatır. */
export function Tutorial({ state, snap, steps, skipped, onAction, onSkip, onOpenGuide, onHide }: Props): ReactElement {
  const progress = guideProgress(steps, skipped);
  const step = progress.current;

  if (!step) {
    return (
      <section className="tutorial is-done" aria-label="Rehber tamamlandı" data-guide-done>
        <span className="tutorial-badge"><IconCheck /></span>
        <div className="tutorial-now">
          <strong>Rehber tamam: {progress.done}/{progress.total} adım</strong>
          <p>
            {snap.runningServers} sunucu çalışıyor · hizmet {percent(snap.service)} · tahmini günlük net {signedMoney(snap.dailyNet)} ·
            {' '}{state.contracts.length} aktif sözleşme. Bundan sonrası sende: yükü, sıcaklığı ve kasayı izle.
          </p>
        </div>
        <div className="tutorial-actions">
          <button type="button" className="btn btn-xs btn-ghost" onClick={onOpenGuide} data-guide-open>Tüm adımlar</button>
          <button type="button" className="btn btn-xs btn-primary" onClick={onHide}>Rehberi kapat</button>
        </div>
      </section>
    );
  }

  const chapter = GUIDE_CHAPTERS[progress.chapter] ?? '';
  return (
    <section className="tutorial" aria-label="Rehber" data-guide-step={step.id} data-guide-chapter={progress.chapter}>
      <ol className="tutorial-steps" aria-label={`${chapter}: adım ${progress.chapterIndex + 1} / ${progress.chapterSteps.length}; toplam ${progress.done} / ${progress.total} adım tamamlandı`}>
        {progress.chapterSteps.map((s, i) => (
          <li key={s.id} className={s.done ? 'is-done' : s.id === step.id ? 'is-active' : ''} title={s.title} aria-current={s.id === step.id ? 'step' : undefined}>
            <span className="tutorial-dot" aria-hidden="true">{s.done ? <IconCheck /> : i + 1}</span>
            <span className="sr-only">{s.title}{s.done ? ' (tamamlandı)' : ''}</span>
          </li>
        ))}
      </ol>
      <div className="tutorial-now">
        <span className="tutorial-chapter" data-guide-chapter-name>{chapter} · {progress.done}/{progress.total}</span>
        <strong>{progress.chapterIndex + 1}. {step.title}</strong>
        <p>{step.body}</p>
      </div>
      <div className="tutorial-actions">
        {step.action && (
          <button type="button" className="btn btn-xs btn-primary" onClick={() => onAction(step.action as GuideAction)} data-tutorial-action>{step.action.label}</button>
        )}
        <button type="button" className="btn btn-xs btn-ghost" onClick={() => onSkip(step.id)} data-guide-skip title="Bu adımı şimdilik geç; Rehber penceresinden yine görebilirsin">Adımı geç</button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={onOpenGuide} data-guide-open title="Bütün adımları göster (Y)">Tüm adımlar</button>
        <button type="button" className="btn btn-xs btn-ghost" onClick={onHide} data-tutorial-skip>Gizle</button>
      </div>
    </section>
  );
}

interface GuideModalProps {
  steps: GuideStep[];
  skipped: readonly string[];
  onAction: (action: GuideAction) => void;
  onClose: () => void;
}

/** Rehber penceresi: bütün bölümler ve adımlar; her adımın düğmesi ilgili yere götürür. */
export function GuideModal({ steps, skipped, onAction, onClose }: GuideModalProps): ReactElement {
  const progress = guideProgress(steps, skipped);
  return (
    <Modal title="Rehber" onClose={onClose} size="lg">
      <p className="note">
        Oyunun sistemleri sırayla: {progress.done}/{progress.total} adım tamamlandı. Adımlar kendi kendine işaretlenir; istediğini istediğin sırayla yapabilirsin.
        Düğmeler seni ilgili yere götürür.
      </p>
      {GUIDE_CHAPTERS.map((name, chapter) => {
        const list = steps.filter((s) => s.chapter === chapter);
        const done = list.filter((s) => s.done).length;
        return (
          <section key={name} className="guide-chapter" data-guide-chapter-box={chapter}>
            <h3 className="sub">{chapter + 1}. {name} <span className="count">{done}/{list.length}</span></h3>
            <ol className="guide-list">
              {list.map((s) => {
                const status = s.done ? 'done' : s.id === progress.current?.id ? 'now' : 'next';
                return (
                  <li key={s.id} className={`guide-item is-${status}`} data-guide-item={s.id} data-guide-status={status}>
                    <span className="stage-mark" aria-hidden="true">{s.done ? <IconCheck /> : '•'}</span>
                    <div className="guide-body">
                      <strong>{s.title}{s.done ? '' : skipped.includes(s.id) ? ' (geçildi)' : ''}</strong>
                      <span>{s.body}</span>
                    </div>
                    {!s.done && s.action && (
                      <button type="button" className="btn btn-xs" data-guide-go={s.id} onClick={() => { onClose(); onAction(s.action as GuideAction); }}>{s.action.label}</button>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        );
      })}
    </Modal>
  );
}
