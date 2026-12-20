/**
 * Parça sağlığı, arızalar ve belirtiler.
 *
 * Her sunucuda üç parça yıpranır: disk, fan, güç kaynağı. Yıpranma hızı yüke, sıcaklığa ve
 * parçanın "üretim partisine" (sunucuya özgü, sabit bir çarpan) bağlıdır; bu yüzden arızalar
 * rastgele ceza gibi değil, önceden belirti vererek gelir:
 *   sağlık %25'in altına inince belirti başlar, %0'da parça arızalanır.
 * Etkiler: disk → sunucunun depolaması gider; fan → sunucu ısınır ve yavaşlar;
 * güç kaynağı → sunucu durur (yedekli güç kaynağı varsa çalışmayı sürdürür).
 */
import { CONFIG, TICK_DAYS } from './config';
import { clamp, safe } from './num';
import type { Incident, PartKind, ServerUnit } from './types';

export const PART_KINDS: readonly PartKind[] = ['disk', 'fan', 'psu'];
export const PART_LABEL: Record<PartKind, string> = { disk: 'Disk', fan: 'Fan', psu: 'Güç kaynağı' };

function hash01(n: number): number {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Parçanın kalite çarpanı: çoğu parça uzun yaşar, birkaçı belirgin biçimde erken yıpranır. */
export function partQuality(serverId: number, part: PartKind, gen = 0): number {
  const h = hash01(serverId * 31 + PART_KINDS.indexOf(part) * 7.13 + safe(gen) * 131.7);
  return 0.5 + 5 * h * h * h;
}

/** Parçanın bir günde kaybedeceği sağlık puanı. */
export function wearPerDay(server: ServerUnit, part: PartKind, load: number, temp: number): number {
  const F = CONFIG.faults;
  const heat = 1 + Math.max(0, safe(temp, 21) - 27) / 10;
  const u = clamp(load, 0, 1);
  let rate = F.wearPerDay[part] * partQuality(server.id, part, server.gen ?? 0);
  if (part === 'disk') rate *= (server.spec.hdd ? F.hddWearMultiplier : 1) * (0.6 + 0.8 * u) * heat;
  else if (part === 'fan') rate *= 0.7 + 0.6 * heat;
  else rate *= 0.5 + u;
  return rate;
}

export function wearPerTick(server: ServerUnit, part: PartKind, load: number, temp: number): number {
  return wearPerDay(server, part, load, temp) * TICK_DAYS;
}

/** Ölçülebilir belirtiler: oyuncu arızanın kaynağını bu değerlere bakarak bulur. */
export interface Readings {
  /** Sunucunun arkasından çıkan havanın sıcaklığı (°C). */
  exhaust: number;
  /** Disk okuma hata oranı (%). */
  diskErrors: number;
  /** Güç kaynağı çıkış dalgalanması (mV). */
  ripple: number;
}

export const NORMAL_READINGS = { exhaustOverRack: 16, diskErrors: 0.1, ripple: 60 } as const;

export function serverReadings(server: ServerUnit, rackTemp: number, load: number): Readings {
  const warn = CONFIG.faults.warnBelow;
  const fan = clamp(safe(server.parts.fan, 100), 0, 100);
  const disk = clamp(safe(server.parts.disk, 100), 0, 100);
  const psu = clamp(safe(server.parts.psu, 100), 0, 100);
  const running = server.enabled && server.health > 0;
  const base = safe(rackTemp, 21) + (running ? 8 + 4 * clamp(load, 0, 1) : 0);
  // Belirti, arıza kaydı açıldığı anda ölçümlerde görünür olmalı: eşik aşılınca değerler sıçrar.
  const fanExtra = fan <= 0 ? 22 : fan < warn ? 9 + (warn - fan) * 0.4 : 0;
  return {
    exhaust: base + (running ? fanExtra : 0),
    diskErrors: disk <= 0 ? 100 : 0.02 + (disk < warn ? 0.4 + (warn - disk) * 0.14 : 0),
    ripple: psu <= 0 ? 0 : 22 + (psu < warn ? 50 + (warn - psu) * 5.2 : 0),
  };
}

/** Bir değerin normal aralığın dışında olup olmadığı. */
export function readingFlags(r: Readings, rackTemp: number, part: { disk: number; fan: number; psu: number }): Record<PartKind, boolean> {
  return {
    fan: r.exhaust - safe(rackTemp, 21) > NORMAL_READINGS.exhaustOverRack || part.fan <= 0,
    disk: r.diskErrors > NORMAL_READINGS.diskErrors,
    psu: r.ripple > NORMAL_READINGS.ripple || part.psu <= 0,
  };
}

export const PART_EFFECT: Record<PartKind, string> = {
  disk: 'Arızalanırsa bu sunucunun depolaması devre dışı kalır.',
  fan: 'Arızalanırsa sunucu ısınır, yavaşlar ve rafı ısıtır.',
  psu: 'Arızalanırsa sunucu durur (yedekli güç kaynağı varsa çalışmayı sürdürür).',
};

const SYMPTOM: Record<PartKind, { warn: string; fail: string }> = {
  disk: { warn: 'disk hata oranı yükseliyor', fail: 'bir disk yanıt vermiyor' },
  fan: { warn: 'bir sunucunun çıkış havası beklenenden sıcak', fail: 'bir fan durdu' },
  psu: { warn: 'güç kaynağı çıkışında dalgalanma var', fail: 'bir güç kaynağı devre dışı kaldı' },
};

export interface IncidentContext {
  rackLabel: string;
  serverIndex: number;
  serverName: string;
  health: number;
}

/** Arıza bildirimi metni: yardım seviyesi yükseldikçe daha az şey söyler. */
export function incidentText(incident: Pick<Incident, 'part' | 'failed'>, ctx: IncidentContext, hintLevel: 0 | 1 | 2): string {
  const s = SYMPTOM[incident.part];
  const what = incident.failed ? s.fail : s.warn;
  if (hintLevel === 0) {
    const part = PART_LABEL[incident.part].toLocaleLowerCase('tr-TR');
    return incident.failed
      ? `${ctx.rackLabel} › ${ctx.serverIndex}. sunucu (${ctx.serverName}): ${part} arızalandı. Parçayı değiştir ya da teknisyen çağır.`
      : `${ctx.rackLabel} › ${ctx.serverIndex}. sunucu (${ctx.serverName}): ${part} sağlığı düşük (%${Math.round(ctx.health)}). ${PART_EFFECT[incident.part]}`;
  }
  if (hintLevel === 1) {
    return `${ctx.rackLabel}: ${what}. Hangi sunucu olduğunu rafın tanılama tablosundan bul.`;
  }
  return `Tesiste ${what}. Kaynağını rafların tanılama tablolarını inceleyerek bul.`;
}

export function replaceCost(server: ServerUnit, part: PartKind): number {
  return Math.max(20, Math.round((safe(server.spec.price) * CONFIG.economy.partReplaceRatio[part]) / 5) * 5);
}
