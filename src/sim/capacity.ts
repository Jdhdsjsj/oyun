/**
 * Kapasite ve hizmet oranı.
 *
 * - Nominal kapasite: açık, sağlam ve ağa bağlı sunucuların etiket değerleri.
 * - Etkin kapasite: işlem ve GPU gücü sıcaklık, sağlık, fan arızası ve güç yetersizliğiyle azalır;
 *   bellek ve depolama yalnızca sunucunun çalışmasına (ve diskin sağlamlığına) bağlıdır; ağ, internet
 *   hattı ile ağ anahtarlarının küçüğüdür.
 * - Paylaşım kuralı: her kaynak tüm sözleşmelerin ortak havuzudur. Bir kaynak yetmezse yalnızca
 *   o kaynağı isteyen sözleşmeler, hepsi aynı oranda, eksik hizmet alır. Hiçbir kapasite iki kez sayılmaz.
 */
import { CONFIG, objectDef } from './config';
import { clamp, ratio, safe } from './num';
import { tempPerformance } from './thermal';
import type { ActiveContract, PlacedObject, Resources, ServerUnit } from './types';

export const RESOURCE_KEYS = ['cpu', 'gpu', 'ram', 'storage', 'net'] as const;
export type ResourceKey = (typeof RESOURCE_KEYS)[number];

export const RESOURCE_LABEL: Record<ResourceKey, string> = { cpu: 'İşlem', gpu: 'GPU', ram: 'Bellek', storage: 'Depolama', net: 'Ağ' };
export const RESOURCE_UNIT: Record<ResourceKey, string> = { cpu: 'çekirdek', gpu: 'birim', ram: 'GB', storage: 'TB', net: 'Mbps' };

export function zeroResources(): Resources {
  return { cpu: 0, gpu: 0, ram: 0, storage: 0, net: 0 };
}

export function addResources(a: Resources, b: Resources): Resources {
  return { cpu: a.cpu + b.cpu, gpu: a.gpu + b.gpu, ram: a.ram + b.ram, storage: a.storage + b.storage, net: a.net + b.net };
}

/** Güç kaynağı arızalıysa sunucu durur; yedekli güç kaynağı varsa çalışmayı sürdürür. */
export function psuOk(server: ServerUnit): boolean {
  return safe(server.parts?.psu, 100) > 0 || server.spec.redundantPsu;
}

export function isRunning(server: ServerUnit): boolean {
  return server.enabled && safe(server.health) > 0 && psuOk(server);
}

/** Yıpranmış sunucu yavaşlar; 0 sağlık = arızalı. */
export function healthPerformance(health: number): number {
  const h = clamp(health, 0, 100);
  if (h <= 0) return 0;
  const limit = CONFIG.health.degradeBelow;
  if (h >= limit) return 1;
  return CONFIG.health.minPerf + (1 - CONFIG.health.minPerf) * (h / limit);
}

/** Fanı arızalı sunucu kendini korumak için yavaşlar. */
export function fanPerformance(server: ServerUnit): number {
  return safe(server.parts?.fan, 100) > 0 ? 1 : 0.7;
}

/** Diski arızalı sunucu depolama veremez. */
export function serverStorage(server: ServerUnit): number {
  return safe(server.parts?.disk, 100) > 0 ? safe(server.spec.storage) : 0;
}

export function usedSlots(rack: PlacedObject): number {
  return rack.servers.reduce((sum, s) => sum + Math.max(1, safe(s.spec.slots, 1)), 0);
}

export function isRack(obj: PlacedObject): boolean {
  return objectDef(obj.type)?.kind === 'rack';
}

type Connected = (rack: PlacedObject) => boolean;
const ALWAYS: Connected = () => true;

/** Takılı tüm sunucular (kapalı, arızalı ve bağlantısızlar dahil). */
export function installedCapacity(objects: readonly PlacedObject[]): Resources {
  const total = zeroResources();
  for (const obj of objects) {
    for (const s of obj.servers) {
      total.cpu += safe(s.spec.cpu);
      total.gpu += safe(s.spec.gpu);
      total.ram += safe(s.spec.ram);
      total.storage += safe(s.spec.storage);
    }
  }
  return total;
}

/** Şu an çalışan ve ağa bağlı sunucuların etiket kapasitesi (ağ hariç). */
export function nominalCapacity(objects: readonly PlacedObject[], connected: Connected = ALWAYS): Resources {
  const total = zeroResources();
  for (const obj of objects) {
    if (obj.servers.length === 0 || !connected(obj)) continue;
    for (const s of obj.servers) {
      if (!isRunning(s)) continue;
      total.cpu += safe(s.spec.cpu);
      total.gpu += safe(s.spec.gpu);
      total.ram += safe(s.spec.ram);
      total.storage += serverStorage(s);
    }
  }
  return total;
}

export function demandOf(contracts: readonly Pick<ActiveContract, 'req'>[], extra?: Resources | null): Resources {
  const total = zeroResources();
  for (const c of contracts) {
    for (const key of RESOURCE_KEYS) total[key] += Math.max(0, safe(c.req[key]));
  }
  if (extra) for (const key of RESOURCE_KEYS) total[key] += Math.max(0, safe(extra[key]));
  return total;
}

/** Çalışan sunucuların ortalama yükü (0–1): işlem ve GPU talebinin büyüğüne göre. */
export function utilization(demand: Resources, nominal: Resources): number {
  const cpu = nominal.cpu > 0 ? ratio(demand.cpu, nominal.cpu) : 0;
  const gpu = nominal.gpu > 0 ? ratio(demand.gpu, nominal.gpu) : 0;
  return clamp(Math.max(cpu, gpu), 0, 1);
}

export function effectiveCapacity(
  objects: readonly PlacedObject[],
  rackTemp: (rack: PlacedObject) => number,
  powerFactor: number,
  connected: Connected = ALWAYS,
  netCapacity = 0,
): Resources {
  const total = zeroResources();
  const pf = clamp(powerFactor, 0, 1);
  for (const obj of objects) {
    if (obj.servers.length === 0 || !connected(obj)) continue;
    const thermal = tempPerformance(rackTemp(obj));
    for (const s of obj.servers) {
      if (!isRunning(s)) continue;
      const perf = thermal * healthPerformance(s.health) * fanPerformance(s) * pf;
      total.cpu += safe(s.spec.cpu) * perf;
      total.gpu += safe(s.spec.gpu) * perf;
      if (pf > 0) {
        total.ram += safe(s.spec.ram);
        total.storage += serverStorage(s);
      }
    }
  }
  total.net = pf > 0 ? Math.max(0, safe(netCapacity)) : 0;
  return total;
}

export type ResourceRatios = Record<ResourceKey, number>;

/** Her kaynak için talebin karşılanma oranı (0–1). Talep yoksa 1. */
export function resourceRatios(demand: Resources, effective: Resources): ResourceRatios {
  const out = { cpu: 1, gpu: 1, ram: 1, storage: 1, net: 1 };
  for (const key of RESOURCE_KEYS) {
    const need = Math.max(0, safe(demand[key]));
    if (need > 0) out[key] = clamp(ratio(Math.max(0, safe(effective[key])), need), 0, 1);
  }
  return out;
}

/** Bir sözleşmenin aldığı hizmet: istediği kaynaklar arasında en kötü karşılanan. */
export function contractService(req: Resources, ratios: ResourceRatios): number {
  let worst = 1;
  for (const key of RESOURCE_KEYS) {
    if (safe(req[key]) > 0 && ratios[key] < worst) worst = ratios[key];
  }
  return worst;
}

export interface ServiceInfo {
  /** 0–1: en dar kaynağın karşılanma oranı. Talep yoksa 1. */
  ratio: number;
  /** Talep / etkin kapasite (1'in üstü = aşırı yük). Talep yoksa 0. */
  pressure: number;
  bottleneck: ResourceKey | null;
  ratios: ResourceRatios;
}

export function serviceInfo(demand: Resources, effective: Resources): ServiceInfo {
  const ratios = resourceRatios(demand, effective);
  let worst = 1;
  let pressure = 0;
  let bottleneck: ResourceKey | null = null;
  for (const key of RESOURCE_KEYS) {
    const need = Math.max(0, safe(demand[key]));
    if (need <= 0) continue;
    const have = Math.max(0, safe(effective[key]));
    const p = have > 0 ? need / have : 99;
    if (p > pressure) {
      pressure = p;
      bottleneck = key;
    }
    if (ratios[key] < worst) worst = ratios[key];
  }
  return { ratio: worst, pressure: Math.min(pressure, 99), bottleneck: pressure > 0 ? bottleneck : null, ratios };
}

/** Bir teklif kabul edilirse o teklifin alacağı hizmet oranını kestirir. */
export function previewService(demand: Resources, effective: Resources, extra: Resources): ServiceInfo {
  const info = serviceInfo(addResources(demand, extra), effective);
  return { ...info, ratio: contractService(extra, info.ratios) };
}
