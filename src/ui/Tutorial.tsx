import type { ReactElement } from 'react';
import { OBJECTS } from '../sim/config';
import type { Snapshot } from '../sim/engine';
import { percent, signedMoney } from '../sim/format';
import type { GameState } from '../sim/types';
import type { Speed } from '../game/store';
import { IconCheck } from './icons';
import type { UiActions } from './types';

export interface TutorialStep {
  title: string;
  body: string;
  done: boolean;
  action?: { label: string; run: () => void };
}

export function tutorialSteps(state: GameState, speed: Speed, selectedRackId: number | null, actions: UiActions): TutorialStep[] {
  const racks = state.objects.filter((o) => OBJECTS[o.type].kind === 'rack');
  const hasRack = racks.length > 0;
  const hasServer = racks.some((r) => r.servers.length > 0);
  const hasCooler = state.objects.some((o) => OBJECTS[o.type].kind === 'cooler');
  const hasNet = state.objects.some((o) => OBJECTS[o.type].kind === 'switch') && (state.net.plan !== null || state.net.legacyUplink);
  const hasSwitch = state.objects.some((o) => OBJECTS[o.type].kind === 'switch');
  const hasContract = state.flags.everAccepted;
  const running = state.flags.started && speed > 0;
  const firstRack = racks[0];
  return [
    {
      title: 'Bir raf yerleştir',
      body: 'Soldan "Kompakt Raf"ı seç, zeminde yeşil görünen bir kareye tıkla. R tuşu döndürür.',
      done: hasRack,
      action: { label: 'Raf seç', run: () => actions.startPlacement('rack_s') },
    },
    {
      title: 'Rafa sunucu ekle',
      body: 'Rafa tıkla; sağdaki panelden hazır bir sunucu tak ya da "Parçalardan sunucu topla" ile kendin kur.',
      done: hasServer,
      action: firstRack && selectedRackId === null ? { label: 'Rafı seç', run: () => actions.select(firstRack.id) } : undefined,
    },
    {
      title: 'Ağı kur',
      body: hasSwitch ? 'Anahtar hazır. Şimdi Ağ penceresinden bir internet tarifesi seç; tarife olmadan müşteriye hız sunamazsın.' : 'Raflar ağa bağlanmadan iş alamaz. Bir "Ağ Anahtarı" yerleştir, sonra internet tarifesi seç.',
      done: hasNet,
      action: hasSwitch ? { label: 'Ağ penceresi', run: () => actions.open('network') } : { label: 'Anahtar seç', run: () => actions.startPlacement('sw_s') },
    },
    {
      title: 'Soğutma kur',
      body: 'Sunucular ısı üretir. Rafın yanına bir "Sıra Arası Soğutucu" koy; mavi halka etki alanını gösterir.',
      done: hasCooler,
      action: { label: 'Soğutucu seç', run: () => actions.startPlacement('cool_s') },
    },
    {
      title: 'İlk sözleşmeni kabul et',
      body: 'Sözleşmeler ekranında kapasitene sığan bir iş seç. Her iş türü farklı kaynak ister; tablo neyin eksik olduğunu gösterir.',
      done: hasContract,
      action: { label: 'Teklifleri aç', run: () => actions.open('contracts') },
    },
    {
      title: 'Simülasyonu başlat',
      body: 'Alttaki 1× düğmesine bas ya da Boşluk tuşunu kullan. Zaman akınca gelir ve giderler işler.',
      done: running || (state.flags.started && hasContract && hasServer),
      action: { label: 'Başlat', run: () => actions.setSpeed(1) },
    },
  ];
}

interface Props {
  state: GameState;
  snap: Snapshot;
  steps: TutorialStep[];
  onHide: () => void;
}

export function Tutorial({ state, snap, steps, onHide }: Props): ReactElement {
  const current = steps.findIndex((s) => !s.done);
  const allDone = current === -1;
  const doneCount = steps.filter((s) => s.done).length;

  // Eğitim, odanın üstünü kapatmayan ince bir şerittir: yalnızca sıradaki adımı anlatır.
  if (allDone) {
    return (
      <section className="tutorial is-done" aria-label="Eğitim tamamlandı">
        <span className="tutorial-badge"><IconCheck /></span>
        <div className="tutorial-now">
          <strong>Kurulum tamam, sistem çalışıyor</strong>
          <p>
            {snap.runningServers} sunucu çalışıyor · hizmet {percent(snap.service)} · tahmini günlük net {signedMoney(snap.dailyNet)} ·
            {' '}{state.contracts.length} aktif sözleşme. Bundan sonrası sende: yükü, sıcaklığı ve kasayı izle.
          </p>
        </div>
        <div className="tutorial-actions">
          <button type="button" className="btn btn-xs btn-primary" onClick={onHide}>Eğitimi kapat</button>
        </div>
      </section>
    );
  }

  const step = steps[current] as TutorialStep;
  return (
    <section className="tutorial" aria-label="Başlangıç eğitimi">
      <ol className="tutorial-steps" aria-label={`Adım ${current + 1} / ${steps.length}, ${doneCount} adım tamamlandı`}>
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'is-done' : i === current ? 'is-active' : ''} title={s.title} aria-current={i === current ? 'step' : undefined}>
            <span className="tutorial-dot" aria-hidden="true">{s.done ? <IconCheck /> : i + 1}</span>
            <span className="sr-only">{s.title}{s.done ? ' (tamamlandı)' : ''}</span>
          </li>
        ))}
      </ol>
      <div className="tutorial-now">
        <strong>{current + 1}. {step.title}</strong>
        <p>{step.body}</p>
      </div>
      <div className="tutorial-actions">
        {step.action && (
          <button type="button" className="btn btn-xs btn-primary" onClick={step.action.run} data-tutorial-action>{step.action.label}</button>
        )}
        <button type="button" className="btn btn-xs btn-ghost" onClick={onHide} data-tutorial-skip>Eğitimi atla</button>
      </div>
    </section>
  );
}
