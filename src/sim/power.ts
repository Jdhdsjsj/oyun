/**
 * Elektrik modeli.
 *
 * - Çalışan her sunucu boşta `idleDrawRatio` kadar, tam yükte etiket değeri kadar çeker.
 * - Açık soğutucular ve ağ anahtarları sabit güç çeker.
 * - Kapasite = bina hattı + güç üniteleri.
 * - Talep kapasiteyi aşarsa voltaj düşer: `factor = kapasite / talep`.
 *   Bu çarpan sunucuların işlem gücünü ve soğutucuların soğutma gücünü aynı oranda düşürür.
 * - Şebeke kesintisinde kapasite yalnızca yedek güçten gelir: UPS (şarjı bitene kadar) ve
 *   jeneratör (devreye girme gecikmesinden sonra). Yedek yoksa tesis karanlıkta kalır.
 */
import { CONFIG, objectDef } from './config';
import { isRunning } from './capacity';
import { clamp, ratio, safe } from './num';
import type { PlacedObject, PowerState, ServerSpec } from './types';

export interface PowerSummary {
  serversKw: number;
  coolingKw: number;
  networkKw: number;
  demandKw: number;
  /** Şu an kullanılabilen kapasite (kesintide yedek güç). */
  capacityKw: number;
  /** Şebeke varken kapasite (bina hattı + güç üniteleri). */
  gridCapacityKw: number;
  /** 0–1: 1 = yeterli güç. */
  factor: number;
  /** Gerçekte çekilen güç. */
  consumedKw: number;
  /** Şebekeden çekilen (faturaya yansıyan) güç. */
  gridKw: number;
  outage: boolean;
  /** Kesintide yükün UPS'ten ve jeneratörden karşılanan kısmı. */
  upsKw: number;
  generatorKw: number;
  generatorRunning: boolean;
  /** Kurulu yedek güç. */
  upsCapacityKw: number;
  upsEnergyKwh: number;
  generatorCapacityKw: number;
  fuelPerHour: number;
  /** Güneş panellerinden karşılanan güç (kW). */
  solarKw: number;
}

/** Araştırmaların güç modeline etkileri (çarpanlar) ve güneş panellerinin şu anki gücü. */
export interface PowerMods {
  serverDraw: number;
  coolerDraw: number;
  pduCapacity: number;
  upsRuntime: number;
  solarKw: number;
}

export const NO_POWER_MODS: PowerMods = { serverDraw: 1, coolerDraw: 1, pduCapacity: 1, upsRuntime: 1, solarKw: 0 };

export function serverDrawKw(spec: Pick<ServerSpec, 'powerKw'>, load: number): number {
  const idle = CONFIG.power.idleDrawRatio;
  return safe(spec.powerKw) * (idle + (1 - idle) * clamp(load, 0, 1));
}

export function powerCapacityKw(objects: readonly PlacedObject[], derate?: (obj: PlacedObject) => number, pduFactor = 1): number {
  let total = CONFIG.power.baseCapacityKw;
  for (const obj of objects) {
    const kw = safe(objectDef(obj.type)?.capacityKw);
    if (kw > 0) total += kw * safe(pduFactor, 1) * (derate ? clamp(safe(derate(obj), 1), 0, 1) : 1);
  }
  return total;
}

export function isOutage(power: PowerState, minute: number): boolean {
  return power.outageEnd > power.outageStart && minute >= power.outageStart && minute < power.outageEnd;
}

/** `derate`: güç ünitesinin bulunduğu yerin sıcaklığına göre kapasite çarpanı (aşırı ısınan ünite daha az güç dağıtır). */
export function powerSummary(objects: readonly PlacedObject[], load: number, power?: PowerState, minute = 0, derate?: (obj: PlacedObject) => number, mods: PowerMods = NO_POWER_MODS): PowerSummary {
  let serversKw = 0;
  let coolingKw = 0;
  let networkKw = 0;
  let upsCapacityKw = 0;
  let upsEnergyKwh = 0;
  let generatorCapacityKw = 0;
  let fuelPerHour = 0;
  let startDelay = 0;
  for (const obj of objects) {
    const def = objectDef(obj.type);
    if (!def) continue;
    if (def.kind === 'cooler' && obj.enabled) coolingKw += safe(def.powerKw) * mods.coolerDraw;
    else if (def.kind === 'switch' || def.kind === 'firewall' || def.kind === 'camera') networkKw += safe(def.powerKw);
    else if (def.kind === 'ups') {
      upsCapacityKw += safe(def.backupKw);
      upsEnergyKwh += ((safe(def.backupKw) * safe(def.backupMinutes)) / 60) * mods.upsRuntime;
    } else if (def.kind === 'generator') {
      generatorCapacityKw += safe(def.backupKw);
      fuelPerHour += safe(def.fuelPerHour);
      startDelay = Math.max(startDelay, safe(def.startDelayMinutes));
    }
    for (const s of obj.servers) {
      if (isRunning(s)) serversKw += serverDrawKw(s.spec, load) * mods.serverDraw;
    }
  }
  const demandKw = serversKw + coolingKw + networkKw;
  const gridCapacityKw = powerCapacityKw(objects, derate, mods.pduCapacity);
  const solarSupply = Math.max(0, safe(mods.solarKw));
  const outage = power ? isOutage(power, minute) : false;

  let capacityKw = gridCapacityKw;
  let upsKw = 0;
  let generatorKw = 0;
  let generatorRunning = false;
  let solarKw = 0;
  if (outage && power) {
    generatorRunning = generatorCapacityKw > 0 && minute >= power.outageStart + startDelay;
    // Yedek güç de dağıtım kapasitesini aşamaz. Önce güneş (bedava), sonra jeneratör, en son UPS kullanılır.
    const sunSupply = Math.min(solarSupply, gridCapacityKw);
    solarKw = Math.min(demandKw, sunSupply);
    const genSupply = generatorRunning ? Math.min(generatorCapacityKw, gridCapacityKw - sunSupply) : 0;
    generatorKw = Math.min(demandKw - solarKw, genSupply);
    const upsSupply = safe(power.upsCharge) > 0 ? Math.min(upsCapacityKw, gridCapacityKw - sunSupply - genSupply) : 0;
    upsKw = clamp(demandKw - solarKw - generatorKw, 0, Math.max(0, upsSupply));
    capacityKw = sunSupply + genSupply + Math.max(0, upsSupply);
  }
  const factor = demandKw <= capacityKw ? 1 : clamp(ratio(capacityKw, demandKw, 0), 0, 1);
  const consumedKw = Math.min(demandKw, capacityKw);
  if (!outage) solarKw = Math.min(consumedKw, solarSupply);
  return {
    serversKw, coolingKw, networkKw, demandKw, capacityKw, gridCapacityKw, factor, consumedKw,
    gridKw: outage ? 0 : consumedKw - solarKw,
    outage, upsKw, generatorKw, generatorRunning, upsCapacityKw, upsEnergyKwh, generatorCapacityKw,
    fuelPerHour: generatorRunning ? fuelPerHour : 0,
    solarKw,
  };
}
