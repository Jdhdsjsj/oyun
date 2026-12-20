/**
 * Hikâyeli müşteri görevleri: hazırlık süresi verilen, belirli bir süre yüksek talep getiren özel işler.
 * Sonuç, etkinlik boyunca verilen hizmetin oranına ve kesintisizliğine göre belirlenir.
 */
import { CONFIG } from './config';
import { contractIncome, PROFILES, requirementFor } from './contracts';
import { clamp, safe } from './num';
import type { Rng } from './rng';
import type { ActiveMission, JobType, MissionOffer } from './types';

export interface MissionDef {
  id: string;
  title: string;
  customer: string;
  profile: JobType;
  story: string;
  /** Başarı ve başarısızlık hâlinde şirket geçmişine yazılan cümleler. */
  win: string;
  lose: string;
  prepDays: number;
  eventDays: number;
  /** İstek boyutu: tesisin o anki kapasitesinin bu aralıktaki katı. */
  size: readonly [number, number];
  /** Ödül = sözleşme gelir formülü × etkinlik günü × bu çarpan. */
  rewardMult: number;
}

export const MISSION_DEFS: readonly MissionDef[] = [
  {
    id: 'acilis', title: 'Açılış gecesi', customer: 'Kırlangıç Oyun Atölyesi', profile: 'oyun',
    story: 'Stüdyonun yeni oyunu çıkıyor. İlk 24 saatte oyuncu sayısı normalin katlarına fırlayacak; sunucular düşerse ilk incelemeler de düşer. Hazırlık süresinde işlem, bellek ve ağ kapasiteni büyüt.',
    win: 'Açılış gecesi sorunsuz geçti; oyuncular sıra beklemeden girdi.',
    lose: 'Açılış gecesinde sunucular yetmedi; oyuncular bağlanamadı.',
    prepDays: 3, eventDays: 1, size: [0.55, 0.8], rewardMult: 3.2,
  },
  {
    id: 'goc', title: 'Büyük yedekleme göçü', customer: 'Kehribar Yedekleme', profile: 'yedek',
    story: 'Müşteri, eski veri merkezini kapatıyor ve tüm arşivini iki günde sana taşımak istiyor. Depolama ve ağ kapasiten yetmezse aktarım yarıda kalır.',
    win: 'Arşivin tamamı zamanında ve eksiksiz taşındı.',
    lose: 'Aktarım yetişmedi; müşteri arşivin bir kısmını başka yere taşıdı.',
    prepDays: 3, eventDays: 2, size: [0.5, 0.75], rewardMult: 2.6,
  },
  {
    id: 'yz', title: 'Yapay zekâ hizmeti kurulumu', customer: 'Poyraz Dil Modelleri', profile: 'ai',
    story: 'Şirket, sohbet modelini büyük bir bankanın çağrı merkezinde deneyecek. İki günlük deneme boyunca GPU gücü ve bellek kesintisiz hazır olmalı; GPU sunucuları çok ısınır, soğutmayı ve gücü de düşün.',
    win: 'Deneme boyunca model hiç yavaşlamadı; banka sözleşmeyi imzaladı.',
    lose: 'Deneme sırasında model yanıt veremedi; banka başka sağlayıcıya yöneldi.',
    prepDays: 4, eventDays: 2, size: [0.6, 0.9], rewardMult: 3,
  },
  {
    id: 'yayin', title: 'Festival canlı yayını', customer: 'Turna Canlı Yayın', profile: 'video',
    story: 'Üç sahneli bir müzik festivali aynı anda canlı yayınlanacak. Görüntülerin anlık dönüştürülmesi için işlemci, GPU ve geniş ağ gerekiyor; bir günlük yayın boyunca kesinti olmamalı.',
    win: 'Üç sahne de takılmadan yayınlandı.',
    lose: 'Yayın sık sık dondu; izleyiciler yayını terk etti.',
    prepDays: 3, eventDays: 1, size: [0.5, 0.8], rewardMult: 3.4,
  },
];

export function missionDef(id: string): MissionDef | undefined {
  return MISSION_DEFS.find((d) => d.id === id);
}

export interface MissionContext {
  id: number;
  day: number;
  nominalCpu: number;
  nominalGpu: number;
  reputation: number;
  /** Aynı görevin art arda gelmemesi için son görevin kimliği. */
  lastDefId: string | null;
}

export function generateMission(rng: Rng, ctx: MissionContext): MissionOffer {
  const pool = MISSION_DEFS.filter((d) => d.id !== ctx.lastDefId);
  const def = rng.pick(pool.length > 0 ? pool : MISSION_DEFS);
  const profile = PROFILES[def.profile];
  const req = requirementFor(rng, profile, Math.max(24, ctx.nominalCpu), ctx.nominalGpu, def.size[0], def.size[1], 600);
  const repBonus = 0.92 + clamp(ctx.reputation, 0, 100) * 0.0015;
  const reward = Math.round((contractIncome(req, profile.margin * repBonus) * def.eventDays * def.rewardMult) / 50) * 50;
  return {
    id: ctx.id,
    defId: def.id,
    title: def.title,
    customer: def.customer,
    story: def.story,
    profile: def.profile,
    req,
    reward,
    prepDays: def.prepDays,
    eventDays: def.eventDays,
    expiresDay: ctx.day + CONFIG.missions.offerDays,
  };
}

export function startMission(offer: MissionOffer, minute: number): ActiveMission {
  const start = minute + offer.prepDays * 1440;
  return {
    id: offer.id, defId: offer.defId, title: offer.title, customer: offer.customer, story: offer.story,
    profile: offer.profile, req: { ...offer.req }, reward: offer.reward, prepDays: offer.prepDays, eventDays: offer.eventDays,
    startMinute: start, endMinute: start + offer.eventDays * 1440, serviceAcc: 0, ticks: 0, downTicks: 0,
  };
}

export type MissionGrade = 'kusursuz' | 'kabul' | 'basarisiz';

export interface MissionOutcome {
  grade: MissionGrade;
  /** 0–1: ortalama hizmet, kesinti payıyla düşürülmüş. */
  score: number;
  avgService: number;
  downShare: number;
  payout: number;
  reputation: number;
}

/** Etkinlik bittiğinde sonucu hesaplar: kapasite (ortalama hizmet) ve güvenilirlik (kesintisizlik). */
export function missionOutcome(mission: ActiveMission): MissionOutcome {
  const ticks = Math.max(1, safe(mission.ticks));
  const avgService = clamp(safe(mission.serviceAcc) / ticks, 0, 1);
  const downShare = clamp(safe(mission.downTicks) / ticks, 0, 1);
  const score = clamp(avgService * (1 - 0.5 * downShare), 0, 1);
  if (score >= 0.97) return { grade: 'kusursuz', score, avgService, downShare, payout: mission.reward, reputation: 6 };
  if (score >= 0.85) return { grade: 'kabul', score, avgService, downShare, payout: Math.round(mission.reward * 0.6), reputation: 2 };
  return { grade: 'basarisiz', score, avgService, downShare, payout: 0, reputation: -5 };
}

export const GRADE_LABEL: Record<MissionGrade, string> = {
  kusursuz: 'Kusursuz',
  kabul: 'Kabul edilebilir',
  basarisiz: 'Başarısız',
};
