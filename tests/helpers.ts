import { specFromTemplate } from '../src/sim/build';
import { PREBUILT } from '../src/sim/catalog';
import { installTemplate } from '../src/sim/actions';
import type { ActionResult, ActiveContract, GameState, Resources, ServerSpec } from '../src/sim/types';

export function must(result: ActionResult): GameState {
  if (!result.ok) throw new Error(result.reason);
  return result.state;
}

/** Hazır sunucuların özellikleri (katalogdan hesaplanır). */
export const SPEC = Object.fromEntries(PREBUILT.map((t) => [t.id, specFromTemplate(t)])) as Record<'eco' | 'bal' | 'perf' | 'sto' | 'gpu', ServerSpec>;

export function add(state: GameState, rackId: number, template: string, count = 1): GameState {
  return must(installTemplate(state, rackId, template, count));
}

/** Rastgele olayları testin dışında tutar: şebeke kesintisini testin süresinin dışına iter, felaketleri kapatır. */
export function calm(state: GameState): GameState {
  return { ...state, power: { ...state.power, nextOutage: 10_000_000 }, settings: { ...state.settings, disasters: false } };
}

/** Parasız bir ağ kurar: köşeye bir anahtar koyar ve 1 Gbps tarife seçer; kesintileri de kapatır. */
export function online(state: GameState, plan = 'isp_m'): GameState {
  const s = structuredClone(calm(state));
  s.objects.push({ id: s.nextId++, type: 'sw_s', x: 13, z: 9, rot: 0, enabled: true, servers: [] });
  s.net.plan = plan;
  return s;
}

export function res(partial: Partial<Resources>): Resources {
  return { cpu: 0, gpu: 0, ram: 0, storage: 0, net: 0, ...partial };
}

export function contract(id: number, req: Partial<Resources>, income: number, days = 30, extra: Partial<ActiveContract> = {}): ActiveContract {
  return {
    id, customer: `Test ${id}`, blurb: '', profile: 'web', req: res(req), dailyIncome: income, durationDays: days,
    penalty: income * 2, sla: 0.99, startMinute: 0, endMinute: days * 1440, satisfaction: 75, earned: 0,
    started: true, lateTicks: 0, dayAcc: 0, dayTicks: 0, shortTicks: 0, complainedDay: 0, ...extra,
  };
}

export function rackIds(state: GameState): number[] {
  return state.objects.filter((o) => o.type === 'rack_s' || o.type === 'rack_l').map((o) => o.id);
}
