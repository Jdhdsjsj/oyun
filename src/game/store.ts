/**
 * Oyun deposu: tek oyun durumunu tutar, eylemleri uygular, sabit adımlı saati işletir
 * ve değişiklikleri arayüze bildirir. Çizim döngüsünden bağımsızdır.
 */
import { CONFIG } from '../sim/config';
import { advanceClock } from '../sim/clock';
import { computeSnapshot, createNewGame, stepTick, type Snapshot } from '../sim/engine';
import type { ActionResult, GameEvent, GameState } from '../sim/types';

export type Speed = (typeof CONFIG.time.speeds)[number];

export interface StoreSnapshot {
  state: GameState;
  snap: Snapshot;
  speed: Speed;
}

type Listener = () => void;
type EventListener = (events: GameEvent[]) => void;

export class GameStore {
  private current: StoreSnapshot;
  private carry = 0;
  private readonly listeners = new Set<Listener>();
  private readonly eventListeners = new Set<EventListener>();

  constructor(initial?: GameState) {
    const state = initial ?? createNewGame();
    this.current = { state, snap: computeSnapshot(state), speed: 0 };
  }

  readonly subscribe = (fn: Listener): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };

  readonly getSnapshot = (): StoreSnapshot => this.current;

  onEvents(fn: EventListener): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  get state(): GameState {
    return this.current.state;
  }

  private commit(state: GameState, speed: Speed = this.current.speed): void {
    this.current = { state, snap: computeSnapshot(state), speed };
    for (const fn of this.listeners) fn();
  }

  setSpeed(speed: Speed): void {
    if (this.current.state.flags.bankrupt && speed !== 0) return;
    if (speed === this.current.speed) return;
    if (speed === 0) this.carry = 0;
    this.commit(this.current.state, speed);
  }

  /** Bir oyuncu eylemini uygular; sonucu (mesaj ya da neden) arayüze geri verir. */
  dispatch(action: (state: GameState) => ActionResult): ActionResult {
    const result = action(this.current.state);
    if (result.ok) this.commit(result.state);
    return result;
  }

  /** Yeni oyun ya da yüklenen kayıt: durumu tümüyle değiştirir, zamanı durdurur. */
  replace(state: GameState): void {
    this.carry = 0;
    this.commit(state, 0);
  }

  /** Her çizim karesinde çağrılır; geçen gerçek süreye göre gereken sayıda simülasyon adımı atar. */
  frame(realSeconds: number): void {
    const { speed } = this.current;
    if (speed === 0 || this.current.state.flags.bankrupt) return;
    const step = advanceClock(this.carry, realSeconds, speed);
    this.carry = step.carryMinutes;
    if (step.ticks === 0) return;
    let state = this.current.state;
    const events: GameEvent[] = [];
    for (let i = 0; i < step.ticks; i++) {
      const r = stepTick(state);
      state = r.state;
      for (const e of r.events) events.push(e);
      if (state.flags.bankrupt) break;
    }
    this.commit(state, state.flags.bankrupt ? 0 : speed);
    if (events.length > 0) for (const fn of this.eventListeners) fn(events);
  }
}
