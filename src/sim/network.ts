/**
 * Ağ modeli.
 *
 * - Her raf bir ağ cihazına (modem ya da anahtar; hepsi 'switch' türündedir) bağlanmalıdır; bağlantı kendiliğinden kurulur:
 *   raflar (kimlik sırasıyla) boş yuvası olan en yakın anahtara bağlanır.
 * - Bağlı olmayan rafın sunucuları elektrik çeker ama müşteriye hizmet veremez.
 * - Ağ kapasitesi = internet tarifesinin hızı ile kullanılan anahtarların toplam bant genişliğinin küçüğü.
 * - v1 kayıtlarından gelen tesisler "yerleşik hat" ile bağlı sayılır; böylece eski kayıtlar bozulmaz.
 */
import { findIsp } from './catalog';
import { CONFIG, objectDef } from './config';
import { isRack } from './capacity';
import { objectFootprint } from './grid';
import { safe } from './num';
import type { NetState, PlacedObject } from './types';

export interface SwitchUse {
  id: number;
  ports: number;
  used: number;
  mbps: number;
}

export interface NetSummary {
  /** Raf kimliği → bağlı olduğu anahtar kimliği; 0 = yerleşik hat; null = bağlantı yok. */
  links: Record<number, number | null>;
  unconnected: number[];
  switches: SwitchUse[];
  switchMbps: number;
  ispMbps: number;
  /** Müşterilere sunulabilen toplam hız. */
  capacityMbps: number;
  planId: string | null;
  legacy: boolean;
}

function center(obj: PlacedObject): { x: number; z: number } {
  const fp = objectFootprint(obj);
  return { x: fp.x + fp.w / 2, z: fp.z + fp.d / 2 };
}

export function networkSummary(objects: readonly PlacedObject[], net: NetState): NetSummary {
  const switches: (SwitchUse & { cx: number; cz: number })[] = [];
  for (const obj of objects) {
    const def = objectDef(obj.type);
    if (def?.kind !== 'switch') continue;
    const c = center(obj);
    switches.push({ id: obj.id, ports: safe(def.ports), used: 0, mbps: safe(def.mbps), cx: c.x, cz: c.z });
  }
  const links: Record<number, number | null> = {};
  const unconnected: number[] = [];
  const racks = objects.filter(isRack).slice().sort((a, b) => a.id - b.id);
  // Önce oyuncunun elle bağladığı raflar yerleşir; seçilen anahtar yoksa ya da doluysa raf otomatik bağlanır.
  const manual = new Set<number>();
  for (const rack of racks) {
    const sw = rack.uplink !== undefined ? switches.find((x) => x.id === rack.uplink) : undefined;
    if (!sw || sw.used >= sw.ports) continue;
    sw.used++;
    links[rack.id] = sw.id;
    manual.add(rack.id);
  }
  for (const rack of racks) {
    if (manual.has(rack.id)) continue;
    const c = center(rack);
    let best: (typeof switches)[number] | null = null;
    let bestDist = Infinity;
    for (const sw of switches) {
      if (sw.used >= sw.ports) continue;
      const d = Math.hypot(sw.cx - c.x, sw.cz - c.z);
      if (d < bestDist - 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && best !== null && sw.id < best.id)) {
        best = sw;
        bestDist = d;
      }
    }
    if (best) {
      best.used++;
      links[rack.id] = best.id;
    } else if (net.legacyUplink) {
      links[rack.id] = 0;
    } else {
      links[rack.id] = null;
      unconnected.push(rack.id);
    }
  }
  const switchMbps = switches.reduce((sum, sw) => sum + (sw.used > 0 ? sw.mbps : 0), 0);
  const plan = findIsp(net.plan);
  const ispMbps = plan ? plan.mbps : 0;
  const legacyMbps = net.legacyUplink ? CONFIG.network.legacyMbps : 0;
  return {
    links,
    unconnected,
    switches: switches.map(({ id, ports, used, mbps }) => ({ id, ports, used, mbps })),
    switchMbps,
    ispMbps,
    capacityMbps: Math.min(ispMbps, switchMbps) + legacyMbps,
    planId: plan ? plan.id : null,
    legacy: net.legacyUplink,
  };
}

/** Ağın neden hizmet veremediğini oyuncuya anlatan kısa metin (sorun yoksa null). */
export function networkProblem(summary: NetSummary, hasRacks: boolean): string | null {
  if (!hasRacks) return null;
  if (summary.legacy) return null;
  if (summary.switches.length === 0) return 'Ağ anahtarı yok: raflar ağa bağlı değil. Soldan bir modem ya da ağ anahtarı yerleştir.';
  if (summary.unconnected.length > 0) return `${summary.unconnected.length} raf ağa bağlı değil: ağ cihazlarında boş giriş kalmadı. Bir cihaz daha ekle ya da daha çok girişli bir anahtar koy.`;
  if (summary.planId === null) return 'İnternet tarifesi seçilmedi. Ağ panelinden bir tarife seç.';
  return null;
}
