/**
 * Senaryo oyunlarının başlangıcı: olağan yeni oyunu kurar, ardından senaryonun tesisini ve koşullarını uygular.
 * Tesis, oyuncunun da kullandığı eylemlerle kurulur; böylece başlangıç durumu oyun kurallarına her zaman uyar.
 */
import { installTemplate, placeObject, setIspPlan } from './actions';
import { activate, contractIncome } from './contracts';
import { createNewGame, emptyLedger, FREE_MODE_MONEY, scheduleOutage, type NewGameOptions } from './engine';
import { createRng } from './rng';
import { findScenario } from './scenarios';
import type { ActionResult, ContractOffer, GameState, Resources } from './types';

function must(result: ActionResult): GameState {
  if (!result.ok) throw new Error(`Senaryo kurulamadı: ${result.reason}`);
  return result.state;
}

function lastId(state: GameState): number {
  return state.objects.at(-1)?.id ?? -1;
}

/** Eski sahibinden kalan bakımsız tesis: iki raf, yıpranmış beş sunucu, iki küskün müşteri. */
function setupInherited(start: GameState): GameState {
  let s = start;
  s = must(placeObject(s, 'rack_s', 2, 3, 0));
  const rackA = lastId(s);
  s = must(placeObject(s, 'rack_s', 2, 6, 0));
  const rackB = lastId(s);
  s = must(placeObject(s, 'cool_s', 4, 4, 0));
  s = must(placeObject(s, 'sw_s', 4, 7, 0));
  s = must(placeObject(s, 'pdu_s', 11, 2, 0));
  s = must(setIspPlan(s, 'isp_s'));
  s = must(installTemplate(s, rackA, 'eco', 3));
  s = must(installTemplate(s, rackB, 'bal', 2));
  // Yıpranma: sağlık performansı düşürecek kadar kötü değil, ama parçalar birkaç gün içinde belirti verecek.
  const wear = [
    { health: 72, disk: 34, fan: 52, psu: 61 },
    { health: 66, disk: 58, fan: 31, psu: 47 },
    { health: 74, disk: 45, fan: 60, psu: 33 },
    { health: 64, disk: 39, fan: 44, psu: 55 },
    { health: 69, disk: 62, fan: 36, psu: 42 },
  ];
  let index = 0;
  for (const obj of s.objects) {
    for (const server of obj.servers) {
      const w = wear[index % wear.length]!;
      index++;
      server.health = w.health;
      server.parts = { disk: w.disk, fan: w.fan, psu: w.psu };
      delete server.first;
    }
  }
  const offer = (customer: string, blurb: string, profile: ContractOffer['profile'], req: Resources, days: number): ContractOffer => {
    const dailyIncome = contractIncome(req, 1);
    return { id: s.nextId++, customer, blurb, profile, req, dailyIncome, durationDays: days, penalty: dailyIncome * 2, sla: 0.99, expiresDay: 2 };
  };
  const first = activate(offer('Çınaraltı Muhasebe', 'Bordro ve fatura yazılımı için istikrarlı barındırma.', 'web', { cpu: 24, gpu: 0, ram: 84, storage: 5, net: 95 }, 12), 0);
  const second = activate(offer('Kehribar Yedekleme', 'Küçük işletmelerin gecelik yedekleri.', 'yedek', { cpu: 16, gpu: 0, ram: 48, storage: 12, net: 60 }, 15), 0);
  first.satisfaction = 46;
  second.satisfaction = 52;
  first.started = true;
  second.started = true;
  s.contracts = [first, second];
  s.reputation = 44;
  s.flags.everAccepted = true;
  s.flags.firstServerDone = true;
  s.chronicle.push({
    minute: 0, kind: 'donum', title: 'Devralınan tesis',
    text: 'Tesis eski sahibinden bakımsız devralındı: beş yıpranmış sunucu, iki küskün müşteri. Parçaları yenilemek ve güveni geri kazanmak yeni yönetimin işi.',
  });
  return s;
}

const SETUPS: Record<string, (state: GameState) => GameState> = {
  devralinan: setupInherited,
};

/**
 * Senaryo oyunu başlatır. Tanınmayan senaryo kimliğinde olağan yeni oyun döner.
 * Senaryolar hep kariyer modundadır; başlangıç parası ve zorluk senaryodan gelir.
 */
export function createScenarioGame(seed: number, scenarioId: string | null | undefined, options: NewGameOptions = {}): GameState {
  const def = findScenario(scenarioId);
  if (!def) return createNewGame(seed, options);
  let state = createNewGame(seed, { ...options, mode: 'kariyer', difficulty: def.difficulty ?? 'normal' });
  state.scenario = { id: def.id, result: 'suruyor', resultDay: 0 };
  const setup = SETUPS[def.id];
  if (setup) {
    // Hazır ekipman parasız kurulur: kurulum sırasında kasa sınırsızdır, sonra senaryonun parası yazılır.
    state.money = FREE_MODE_MONEY;
    state = setup(state);
    state.log = [];
  }
  state.money = def.startMoney;
  state.ledger = emptyLedger(1);
  if (def.outageGap !== undefined) {
    const planned = scheduleOutage(createRng((seed ^ 0x5eed) >>> 0), 0, true, def.outageGap);
    state.power.nextOutage = planned.at;
    state.power.nextOutageMinutes = planned.minutes;
  }
  return state;
}
