/**
 * Hangi olayda hangi sesin çalacağı. Burada yalnızca karar vardır; sesi üretmek `Ambience`in işidir.
 */
import type { ActiveHazard, GameEvent, InboxMessage } from '../sim/types';

export const SOUND_CUES = ['alarm', 'restore', 'success', 'danger', 'message', 'chime'] as const;
export type SoundCue = (typeof SOUND_CUES)[number];

function cueFor(event: GameEvent): SoundCue | null {
  switch (event.kind) {
    case 'outage': return event.phase === 'start' ? 'alarm' : event.phase === 'end' ? 'restore' : null;
    case 'stage':
    case 'achievement':
    case 'won': return 'success';
    case 'bankrupt': return 'danger';
    case 'notice': return event.severity === 'danger' ? 'danger' : null;
    default: return null;
  }
}

/** Bir adımda gelen olayların sesleri: her ses en çok bir kez, ilk geldiği sırayla. */
export function cuesForEvents(events: readonly GameEvent[]): SoundCue[] {
  const cues: SoundCue[] = [];
  for (const event of events) {
    const cue = cueFor(event);
    if (cue && !cues.includes(cue)) cues.push(cue);
  }
  return cues;
}

/** Son görülen mesajdan sonra gelenler: şikâyet ya da ceza varsa bildirim sesi, yalnızca iyi haberse yumuşak bir çan. */
export function cuesForInbox(lastSeenId: number, inbox: readonly InboxMessage[]): SoundCue[] {
  const fresh = inbox.filter((m) => m.id > lastSeenId);
  if (fresh.length === 0) return [];
  return [fresh.some((m) => m.kind === 'sikayet' || m.kind === 'ceza') ? 'message' : 'chime'];
}

/** Yangın sireni: yangın sürerken ve söndürme sistemi onu bastırmamışken çalar. */
export function sirenFor(hazard: ActiveHazard | null | undefined): boolean {
  return !!hazard && hazard.kind === 'yangin' && !hazard.mitigated;
}
