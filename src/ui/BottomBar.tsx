import type { ReactElement } from 'react';
import { CONFIG } from '../sim/config';
import type { Snapshot } from '../sim/engine';
import { clock } from '../sim/format';
import type { GameState } from '../sim/types';
import type { Speed } from '../game/store';
import { Key, SeverityIcon, SEVERITY_LABEL } from './common';
import { IconBell, IconPause, IconPlay } from './icons';
import { companyHex } from '../sim/company';
import { IconFlask, IconMail, IconRack, IconWrench } from './icons';
import { openComplaints, unreadCount } from '../sim/customers';
import { researchProgress } from '../sim/research';
import type { UiActions } from './types';

interface Props {
  state: GameState;
  snap: Snapshot;
  speed: Speed;
  actions: UiActions;
}

const SPEED_LABEL: Record<Speed, string> = { 0: 'Duraklat', 1: 'Normal hız', 2: '2 kat hız', 4: '4 kat hız' };

export function BottomBar({ state, snap, speed, actions }: Props): ReactElement {
  const last = state.log[state.log.length - 1];
  const dayProgress = snap.minuteOfDay / 1440;
  const stopped = state.flags.bankrupt;
  return (
    <footer className="bottombar">
      <div className="speed" role="group" aria-label="Zaman kontrolü">
        {CONFIG.time.speeds.map((s) => (
          <button
            key={s} type="button" className={`speed-btn${speed === s ? ' is-active' : ''}`} aria-pressed={speed === s}
            onClick={(e) => { actions.setSpeed(s); if (e.detail > 0) e.currentTarget.blur(); }} disabled={stopped && s !== 0} title={SPEED_LABEL[s]} data-speed={s}
          >
            {s === 0 ? <IconPause /> : s === 1 ? <IconPlay /> : null}
            <span>{s === 0 ? 'Dur' : `${s}×`}</span>
            <span className="sr-only">{SPEED_LABEL[s]}</span>
          </button>
        ))}
        <span className="speed-hint"><Key>Boşluk</Key></span>
      </div>

      <div className="clock" aria-label={`Gün ${snap.day}, saat ${clock(snap.minuteOfDay)}`}>
        <div className="clock-text">
          <strong>Gün {snap.day}</strong>
          <span>{clock(snap.minuteOfDay)}</span>
          <span className={`clock-state${speed === 0 ? ' is-paused' : ''}`}>{stopped ? 'Durdu' : speed === 0 ? 'Duraklatıldı' : `${speed}× çalışıyor`}</span>
        </div>
        <div className="clock-bar" aria-hidden="true"><span style={{ width: `${dayProgress * 100}%` }} /></div>
      </div>

      <div className="quick" role="group" aria-label="Yönetim kısayolları">
        <button type="button" className={`btn btn-xs quick-alert${state.incidents.length > 0 ? ' has-alert' : ''}`} onClick={() => actions.open('faults')} data-open="faults" title="Arıza araştırma">
          <IconWrench /> <span>Arıza</span> <b data-alert-count>{state.incidents.length}</b>
        </button>
        <button type="button" className="btn btn-xs" onClick={() => actions.open('facility')} data-open="facility" title="Tesis yönetimi, ekip ve güvenlik (T)"><IconRack /> <span>Tesis</span></button>
        <button type="button" className="btn btn-xs" onClick={() => actions.open('research')} data-open="research" title="Araştırma ağacı (A)">
          <IconFlask /> <span>Araştırma</span>{state.research.active ? <b data-research-progress>%{Math.round(researchProgress(state) * 100)}</b> : null}
        </button>
        <button type="button" className={`btn btn-xs quick-alert${openComplaints(state) > 0 ? ' has-alert' : ''}`} onClick={() => actions.open('inbox')} data-open="inbox" title="Müşteri mesajları (P)">
          <IconMail /> <span>Mesajlar</span> <b data-unread>{unreadCount(state)}</b>
        </button>
        <button type="button" className="btn btn-xs quick-company" onClick={() => actions.open('company')} data-open="company" title="Şirket kimliği ve geçmişi">
          <span className="dot" style={{ background: companyHex(state.company.color) }} /> <span>{state.company.name}</span>
        </button>
        {state.mode === 'serbest' && <span className="chip">Serbest mod</span>}
      </div>

      <button type="button" className="ticker" onClick={() => actions.open('log')} aria-label="Bildirim geçmişini aç">
        <IconBell />
        {last ? (
          <span className={`ticker-text sev-${last.severity}`}>
            <span className="ticker-icon"><SeverityIcon severity={last.severity} /></span>
            <span className="sr-only">{SEVERITY_LABEL[last.severity]}: </span>
            <span className="ticker-msg">{last.text}</span>
          </span>
        ) : (
          <span className="ticker-text"><span className="ticker-msg">Henüz bildirim yok. Olaylar burada görünür.</span></span>
        )}
      </button>
    </footer>
  );
}
