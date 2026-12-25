/**
 * Nesnelerin prosedürel modelleri: her nesne birkaç basit geometriden (kutu, silindir, halka) oluşur.
 * Buradaki ölçüler nesnenin yerel eksenlerindedir: X genişlik, Y yükseklik, Z derinlik; +Z ön yüzdür.
 * Three.js'e bağlı değildir; sahne bu listeleri okuyup örneklenmiş (instanced) ağlara çevirir.
 */
import { OBJECTS, type ObjectTypeId } from '../sim/config';
import type { PlacedObject, ServerSpec } from '../sim/types';

export type GeoKey = 'box' | 'cyl' | 'ring';
export type MatKey =
  | 'frame' | 'frameDark' | 'panel' | 'interior' | 'grille' | 'bezel' | 'coolerBody' | 'pduBody'
  | 'glow' | 'cable';

export interface PartSpec {
  geo: GeoKey;
  mat: MatKey;
  size: readonly [number, number, number];
  pos: readonly [number, number, number];
  /** Euler dönüşü (radyan). */
  rot?: readonly [number, number, number];
  /** Örnek rengi (malzeme beyazsa doğrudan görünen renk). */
  color?: number;
}

export interface LedSpec {
  pos: readonly [number, number, number];
  size: readonly [number, number, number];
}

export interface FanSpec {
  pos: readonly [number, number, number];
  diameter: number;
  /** Dönme ekseni: 'z' öne bakan fan, 'y' yukarı bakan fan. */
  axis: 'y' | 'z';
}

/** Nesnelerin karenin kenarından içeri çekilme payı. */
const INSET = 0.07;

export const COLORS = {
  turquoise: 0x3fe0d0,
  blue: 0x4da3ff,
  green: 0x5be38c,
  amber: 0xffb547,
  red: 0xff5d5d,
  off: 0x1b2535,
  silver: 0xb8c4d6,
} as const;

/** Sunucunun ön yüz rengi ve vurgu şeridi, donanımına göre seçilir. */
export function serverLook(spec: ServerSpec): { bezel: number; accent: number } {
  if (spec.gpu > 0) return { bezel: 0x232c3d, accent: COLORS.turquoise };
  if (spec.storage >= 16 && spec.cpu <= 16) return { bezel: 0xa9b3c4, accent: COLORS.silver };
  if (spec.cpu >= 48) return { bezel: 0x2f3a50, accent: COLORS.amber };
  if (spec.cpu >= 20) return { bezel: 0x4f78b8, accent: COLORS.blue };
  return { bezel: 0x8894a8, accent: COLORS.green };
}

function dims(type: ObjectTypeId): { w: number; d: number; h: number } {
  const def = OBJECTS[type];
  return { w: def.w - INSET * 2, d: def.d - INSET * 2, h: def.height };
}

function rackParts(type: ObjectTypeId): PartSpec[] {
  const { w, d, h } = dims(type);
  const bodyH = h - 0.09;
  const y = 0.05 + bodyH / 2;
  return [
    { geo: 'box', mat: 'frameDark', size: [w, 0.05, d], pos: [0, 0.025, 0] },
    { geo: 'box', mat: 'frame', size: [w, 0.04, d], pos: [0, h - 0.02, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, bodyH, d], pos: [-w / 2 + 0.015, y, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, bodyH, d], pos: [w / 2 - 0.015, y, 0] },
    { geo: 'box', mat: 'grille', size: [w - 0.06, bodyH, 0.03], pos: [0, y, -d / 2 + 0.015] },
    { geo: 'box', mat: 'interior', size: [w - 0.06, bodyH, d - 0.2], pos: [0, y, -0.05] },
    { geo: 'box', mat: 'frame', size: [0.035, bodyH, 0.035], pos: [-w / 2 + 0.0175, y, d / 2 - 0.0175] },
    { geo: 'box', mat: 'frame', size: [0.035, bodyH, 0.035], pos: [w / 2 - 0.0175, y, d / 2 - 0.0175] },
    { geo: 'box', mat: 'glow', size: [w - 0.1, 0.014, 0.014], pos: [0, h - 0.05, d / 2 - 0.012], color: COLORS.turquoise },
  ];
}

function smallCoolerParts(): PartSpec[] {
  const { w, d, h } = dims('cool_s');
  return [
    { geo: 'box', mat: 'frameDark', size: [w, 0.06, d], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'coolerBody', size: [w - 0.04, h - 0.1, d - 0.04], pos: [0, 0.06 + (h - 0.1) / 2, 0] },
    { geo: 'box', mat: 'frame', size: [w, 0.04, d], pos: [0, h - 0.02, 0] },
    { geo: 'box', mat: 'interior', size: [0.62, 0.62, 0.02], pos: [0, 1.0, d / 2 - 0.018] },
    { geo: 'ring', mat: 'frame', size: [0.6, 0.6, 0.6], pos: [0, 1.0, d / 2 - 0.002] },
    { geo: 'box', mat: 'grille', size: [0.62, 0.4, 0.02], pos: [0, 0.36, d / 2 - 0.018] },
    { geo: 'box', mat: 'glow', size: [0.34, 0.02, 0.012], pos: [0.1, 1.44, d / 2 - 0.018], color: COLORS.blue },
  ];
}

function largeCoolerParts(): PartSpec[] {
  const { w, d, h } = dims('cool_l');
  const flat: [number, number, number] = [-Math.PI / 2, 0, 0];
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [w, 0.06, d], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'coolerBody', size: [w - 0.04, h - 0.08, d - 0.04], pos: [0, 0.06 + (h - 0.08) / 2, 0] },
    { geo: 'box', mat: 'grille', size: [w - 0.3, 0.62, 0.02], pos: [0, 0.46, d / 2 - 0.018] },
    { geo: 'box', mat: 'frameDark', size: [0.014, h - 0.95, 0.014], pos: [0, 0.9 + (h - 0.95) / 2, d / 2 - 0.018] },
    { geo: 'box', mat: 'interior', size: [0.3, 0.14, 0.014], pos: [-0.55, 1.5, d / 2 - 0.018] },
    { geo: 'box', mat: 'glow', size: [0.24, 0.022, 0.012], pos: [-0.55, 1.47, d / 2 - 0.008], color: COLORS.turquoise },
    { geo: 'box', mat: 'glow', size: [0.5, 0.018, 0.012], pos: [0.5, 1.6, d / 2 - 0.018], color: COLORS.blue },
  ];
  for (const x of [-0.45, 0.45]) {
    parts.push({ geo: 'cyl', mat: 'interior', size: [0.62, 0.02, 0.62], pos: [x, h - 0.02, 0] });
    parts.push({ geo: 'ring', mat: 'frame', size: [0.66, 0.66, 0.5], pos: [x, h - 0.004, 0], rot: flat });
  }
  return parts;
}

function pduParts(type: 'pdu_s' | 'pdu_l'): PartSpec[] {
  const { w, d, h } = dims(type);
  const bw = w - 0.12;
  const bd = d - 0.26;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [bw + 0.04, 0.06, bd + 0.04], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'pduBody', size: [bw, h - 0.06, bd], pos: [0, 0.06 + (h - 0.06) / 2, 0] },
    { geo: 'box', mat: 'interior', size: [bw - 0.16, 0.26, 0.016], pos: [0, h - 0.26, bd / 2 + 0.004] },
    { geo: 'box', mat: 'glow', size: [bw - 0.1, 0.03, 0.012], pos: [0, h - 0.5, bd / 2 + 0.004], color: COLORS.green },
    { geo: 'box', mat: 'grille', size: [bw - 0.16, 0.24, 0.016], pos: [0, 0.3, bd / 2 + 0.004] },
    // Tavana çıkan besleme borusu
    { geo: 'cyl', mat: 'frame', size: [0.09, 0.5, 0.09], pos: [0.14, h + 0.25, -0.08] },
    { geo: 'cyl', mat: 'frame', size: [0.09, 0.5, 0.09], pos: [-0.14, h + 0.25, -0.08] },
  ];
  if (type === 'pdu_l') {
    parts.push({ geo: 'box', mat: 'interior', size: [bw - 0.16, 0.26, 0.016], pos: [0, h - 0.9, bd / 2 + 0.004] });
    parts.push({ geo: 'box', mat: 'glow', size: [bw - 0.1, 0.03, 0.012], pos: [0, h - 1.14, bd / 2 + 0.004], color: COLORS.green });
  }
  return parts;
}

function cableParts(): PartSpec[] {
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [1, 0.03, 0.5], pos: [0, 0.015, 0] },
    { geo: 'box', mat: 'frame', size: [1, 0.11, 0.025], pos: [0, 0.07, -0.25] },
    { geo: 'box', mat: 'frame', size: [1, 0.11, 0.025], pos: [0, 0.07, 0.25] },
  ];
  for (const x of [-0.36, -0.12, 0.12, 0.36]) {
    parts.push({ geo: 'box', mat: 'frame', size: [0.03, 0.02, 0.5], pos: [x, 0.04, 0] });
  }
  const cables: [number, number][] = [[-0.15, COLORS.blue], [-0.05, 0xf2c94c], [0.05, COLORS.turquoise], [0.15, 0x8d99ae]];
  for (const [z, color] of cables) {
    parts.push({ geo: 'box', mat: 'cable', size: [1, 0.04, 0.055], pos: [0, 0.075, z], color });
  }
  return parts;
}

/**
 * Ağ cihazlarının görünümü. `rows`: ön yüzdeki yama paneli (ya da hat kartı) sırası; ışıklar da bu sıralara dizilir.
 * `style`: 'modem' küçük bir ayak üstünde antenli kutu, 'cabinet' yama panelli kabin, 'chassis' dikey hat kartlı omurga kasası.
 */
type NetStyle = 'modem' | 'cabinet' | 'chassis';
const NET_LOOK: Partial<Record<ObjectTypeId, { rows: number; style: NetStyle }>> = {
  modem: { rows: 1, style: 'modem' },
  sw_s: { rows: 2, style: 'cabinet' },
  sw_m: { rows: 3, style: 'cabinet' },
  sw_l: { rows: 5, style: 'cabinet' },
  sw_xl: { rows: 6, style: 'cabinet' },
  sw_40: { rows: 7, style: 'cabinet' },
  sw_100: { rows: 1, style: 'chassis' },
};
const netLook = (type: ObjectTypeId): { rows: number; style: NetStyle } => NET_LOOK[type] ?? { rows: 2, style: 'cabinet' };

const CABLE_COLORS = [COLORS.blue, 0xf2c94c, COLORS.turquoise] as const;

/** Modemin ölçüleri: ayak, raf ve kutu. Işıklar da bunlara göre yerleşir. */
const MODEM = { shelfY: 0.43, bodyW: 0.5, bodyH: 0.11, bodyD: 0.32 } as const;

function modemParts(): PartSpec[] {
  const { h } = dims('modem');
  const top = MODEM.shelfY + MODEM.bodyH;
  return [
    { geo: 'box', mat: 'frameDark', size: [0.5, 0.04, 0.4], pos: [0, 0.02, 0] },
    { geo: 'box', mat: 'frame', size: [0.08, MODEM.shelfY - 0.07, 0.08], pos: [0, 0.04 + (MODEM.shelfY - 0.07) / 2, -0.06] },
    { geo: 'box', mat: 'frame', size: [0.58, 0.03, 0.4], pos: [0, MODEM.shelfY - 0.015, 0] },
    // Modem kutusu ve ön yüzündeki ışık şeridi
    { geo: 'box', mat: 'coolerBody', size: [MODEM.bodyW, MODEM.bodyH, MODEM.bodyD], pos: [0, MODEM.shelfY + MODEM.bodyH / 2, 0] },
    { geo: 'box', mat: 'glow', size: [MODEM.bodyW - 0.1, 0.012, 0.012], pos: [0, MODEM.shelfY + 0.028, MODEM.bodyD / 2 + 0.004], color: COLORS.blue },
    // Antenler ve tavana çıkan fiber kablo
    { geo: 'cyl', mat: 'frameDark', size: [0.024, 0.26, 0.024], pos: [-0.2, top + 0.13, -MODEM.bodyD / 2 + 0.04] },
    { geo: 'cyl', mat: 'frameDark', size: [0.024, 0.26, 0.024], pos: [0.2, top + 0.13, -MODEM.bodyD / 2 + 0.04] },
    { geo: 'cyl', mat: 'cable', size: [0.03, h + 0.6 - top, 0.03], pos: [0, top + (h + 0.6 - top) / 2, -MODEM.bodyD / 2 + 0.02], color: 0xf2c94c },
  ];
}

function spineParts(type: ObjectTypeId): PartSpec[] {
  const { w, d, h } = dims(type);
  const bw = w - 0.2;
  const bd = d - 0.24;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [bw + 0.04, 0.05, bd + 0.04], pos: [0, 0.025, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, h - 0.09, bd], pos: [-bw / 2 + 0.015, 0.05 + (h - 0.09) / 2, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, h - 0.09, bd], pos: [bw / 2 - 0.015, 0.05 + (h - 0.09) / 2, 0] },
    { geo: 'box', mat: 'interior', size: [bw - 0.06, h - 0.09, bd - 0.1], pos: [0, 0.05 + (h - 0.09) / 2, -0.03] },
    { geo: 'box', mat: 'frame', size: [bw, 0.04, bd], pos: [0, h - 0.02, 0] },
    { geo: 'box', mat: 'glow', size: [bw - 0.1, 0.014, 0.014], pos: [0, h - 0.05, bd / 2 - 0.012], color: COLORS.turquoise },
    // Üstte fan çekmecesi, altta güç kaynağı rafı
    { geo: 'box', mat: 'grille', size: [bw - 0.1, 0.2, 0.05], pos: [0, h - 0.2, bd / 2 - 0.045] },
    { geo: 'box', mat: 'bezel', size: [bw - 0.1, 0.22, 0.06], pos: [0, 0.2, bd / 2 - 0.05], color: 0x2a3446 },
  ];
  // Dikey hat kartları: her birinde renkli bir fiber demeti
  const cards = 8;
  const cardH = h - 0.76;
  const span = bw - 0.16;
  for (let i = 0; i < cards; i++) {
    const x = -span / 2 + (i * span) / (cards - 1);
    parts.push({ geo: 'box', mat: 'bezel', size: [0.062, cardH, 0.06], pos: [x, 0.36 + cardH / 2, bd / 2 - 0.05], color: i % 2 === 0 ? 0x2a3446 : 0x344056 });
    parts.push({ geo: 'box', mat: 'cable', size: [0.022, cardH - 0.3, 0.03], pos: [x, 0.36 + cardH / 2, bd / 2 - 0.012], color: CABLE_COLORS[i % 3]! });
  }
  // Tavandaki kablo tavasına çıkan iki omurga
  parts.push({ geo: 'cyl', mat: 'cable', size: [0.08, 0.6, 0.08], pos: [-0.12, h + 0.3, -bd / 2 + 0.1], color: COLORS.blue });
  parts.push({ geo: 'cyl', mat: 'cable', size: [0.08, 0.6, 0.08], pos: [0.12, h + 0.3, -bd / 2 + 0.1], color: COLORS.turquoise });
  return parts;
}

function switchParts(type: ObjectTypeId): PartSpec[] {
  const look = netLook(type);
  if (look.style === 'modem') return modemParts();
  if (look.style === 'chassis') return spineParts(type);
  const { w, d, h } = dims(type);
  const bw = w - 0.2;
  const bd = d - 0.24;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [bw + 0.04, 0.05, bd + 0.04], pos: [0, 0.025, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, h - 0.09, bd], pos: [-bw / 2 + 0.015, 0.05 + (h - 0.09) / 2, 0] },
    { geo: 'box', mat: 'panel', size: [0.03, h - 0.09, bd], pos: [bw / 2 - 0.015, 0.05 + (h - 0.09) / 2, 0] },
    { geo: 'box', mat: 'interior', size: [bw - 0.06, h - 0.09, bd - 0.1], pos: [0, 0.05 + (h - 0.09) / 2, -0.03] },
    { geo: 'box', mat: 'frame', size: [bw, 0.04, bd], pos: [0, h - 0.02, 0] },
    { geo: 'box', mat: 'glow', size: [bw - 0.1, 0.014, 0.014], pos: [0, h - 0.05, bd / 2 - 0.012], color: COLORS.blue },
  ];
  // Yama panelleri ve renkli kablo demetleri
  for (let i = 0; i < look.rows; i++) {
    const y = h - 0.2 - i * 0.24;
    parts.push({ geo: 'box', mat: 'bezel', size: [bw - 0.1, 0.09, 0.06], pos: [0, y, bd / 2 - 0.05], color: 0x2a3446 });
    parts.push({ geo: 'box', mat: 'cable', size: [bw - 0.24, 0.05, 0.03], pos: [0, y - 0.1, bd / 2 - 0.06], color: CABLE_COLORS[i % 3]! });
  }
  // Tavandaki kablo tavasına çıkan omurga
  parts.push({ geo: 'cyl', mat: 'cable', size: [0.07, 0.6, 0.07], pos: [0, h + 0.3, -bd / 2 + 0.1], color: COLORS.blue });
  return parts;
}

function upsParts(): PartSpec[] {
  const { w, d, h } = dims('ups');
  const bw = w - 0.16;
  const bd = d - 0.2;
  return [
    { geo: 'box', mat: 'frameDark', size: [bw + 0.04, 0.06, bd + 0.04], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'pduBody', size: [bw, h - 0.06, bd], pos: [0, 0.06 + (h - 0.06) / 2, 0] },
    { geo: 'box', mat: 'interior', size: [bw - 0.2, 0.2, 0.016], pos: [0, h - 0.22, bd / 2 + 0.004] },
    // Akü modülleri
    { geo: 'box', mat: 'bezel', size: [bw - 0.12, 0.16, 0.02], pos: [0, 0.72, bd / 2 + 0.004], color: 0x1f2838 },
    { geo: 'box', mat: 'bezel', size: [bw - 0.12, 0.16, 0.02], pos: [0, 0.5, bd / 2 + 0.004], color: 0x1f2838 },
    { geo: 'box', mat: 'bezel', size: [bw - 0.12, 0.16, 0.02], pos: [0, 0.28, bd / 2 + 0.004], color: 0x1f2838 },
    { geo: 'box', mat: 'frame', size: [bw, 0.03, bd], pos: [0, h - 0.015, 0] },
  ];
}

function generatorParts(): PartSpec[] {
  const { w, d, h } = dims('gen');
  const bd = d - 0.16;
  const side: [number, number, number] = [0, 0, Math.PI / 2];
  return [
    { geo: 'box', mat: 'frameDark', size: [w, 0.12, bd], pos: [0, 0.06, 0] },
    { geo: 'box', mat: 'coolerBody', size: [w - 0.1, h - 0.3, bd - 0.06], pos: [0, 0.12 + (h - 0.3) / 2, 0], color: 0xc9a227 },
    { geo: 'box', mat: 'frame', size: [w - 0.06, 0.05, bd - 0.02], pos: [0, h - 0.155, 0] },
    { geo: 'box', mat: 'grille', size: [0.62, h - 0.62, 0.02], pos: [-0.5, 0.74, bd / 2 - 0.02] },
    { geo: 'box', mat: 'interior', size: [0.42, 0.3, 0.016], pos: [0.5, 1.0, bd / 2 - 0.02] },
    { geo: 'box', mat: 'frameDark', size: [0.5, 0.36, 0.02], pos: [0.5, 0.5, bd / 2 - 0.02] },
    // Egzoz
    { geo: 'cyl', mat: 'frame', size: [0.12, 0.7, 0.12], pos: [-0.62, h + 0.2, -0.12] },
    { geo: 'cyl', mat: 'frameDark', size: [0.16, 0.5, 0.16], pos: [-0.3, h - 0.06, -0.12], rot: side },
  ];
}

function deskParts(): PartSpec[] {
  return [
    { geo: 'box', mat: 'frame', size: [0.84, 0.04, 0.5], pos: [0, 0.74, -0.1] },
    { geo: 'box', mat: 'frameDark', size: [0.04, 0.72, 0.46], pos: [-0.38, 0.36, -0.1] },
    { geo: 'box', mat: 'frameDark', size: [0.04, 0.72, 0.46], pos: [0.38, 0.36, -0.1] },
    // Ekran
    { geo: 'box', mat: 'frameDark', size: [0.06, 0.12, 0.06], pos: [0, 0.82, -0.22] },
    { geo: 'box', mat: 'interior', size: [0.52, 0.32, 0.03], pos: [0, 1.02, -0.22] },
    { geo: 'box', mat: 'glow', size: [0.46, 0.26, 0.012], pos: [0, 1.02, -0.2], color: 0x1d5f8f },
    // Sandalye
    { geo: 'cyl', mat: 'frame', size: [0.06, 0.42, 0.06], pos: [0, 0.22, 0.26] },
    { geo: 'box', mat: 'bezel', size: [0.4, 0.06, 0.4], pos: [0, 0.46, 0.26], color: 0x2a3446 },
    { geo: 'box', mat: 'bezel', size: [0.4, 0.42, 0.05], pos: [0, 0.72, 0.44], color: 0x2a3446 },
  ];
}

/** Yangın söndürme sistemi: iki gaz tüpü, toplayıcı boru ve kumanda kutusu. */
function suppressionParts(): PartSpec[] {
  const red = 0xc8362e;
  return [
    { geo: 'box', mat: 'frameDark', size: [0.8, 0.05, 0.56], pos: [0, 0.025, 0] },
    { geo: 'cyl', mat: 'coolerBody', size: [0.26, 1.24, 0.26], pos: [-0.2, 0.67, -0.04], color: red },
    { geo: 'cyl', mat: 'coolerBody', size: [0.26, 1.24, 0.26], pos: [0.2, 0.67, -0.04], color: red },
    { geo: 'cyl', mat: 'frame', size: [0.1, 0.14, 0.1], pos: [-0.2, 1.36, -0.04] },
    { geo: 'cyl', mat: 'frame', size: [0.1, 0.14, 0.1], pos: [0.2, 1.36, -0.04] },
    { geo: 'cyl', mat: 'frame', size: [0.06, 0.62, 0.06], pos: [0, 1.46, -0.04], rot: [0, 0, Math.PI / 2] },
    { geo: 'cyl', mat: 'frame', size: [0.06, 0.26, 0.06], pos: [0, 1.58, -0.04] },
    { geo: 'box', mat: 'frameDark', size: [0.3, 0.22, 0.08], pos: [0, 0.62, 0.2] },
    { geo: 'box', mat: 'glow', size: [0.2, 0.05, 0.012], pos: [0, 0.66, 0.245], color: COLORS.amber },
    { geo: 'box', mat: 'frame', size: [0.7, 0.03, 0.03], pos: [0, 0.34, 0.12] },
  ];
}

/** Güvenlik kamerası: direk üstünde, aşağı bakan gövde. */
function cameraParts(): PartSpec[] {
  return [
    { geo: 'cyl', mat: 'frameDark', size: [0.3, 0.05, 0.3], pos: [0, 0.025, 0] },
    { geo: 'cyl', mat: 'frame', size: [0.07, 2.05, 0.07], pos: [0, 1.05, 0] },
    { geo: 'box', mat: 'frame', size: [0.06, 0.06, 0.3], pos: [0, 2.08, 0.12] },
    { geo: 'box', mat: 'bezel', size: [0.2, 0.16, 0.36], pos: [0, 2.02, 0.3], rot: [0.42, 0, 0], color: 0xdfe6f0 },
    { geo: 'cyl', mat: 'interior', size: [0.12, 0.05, 0.12], pos: [0, 1.94, 0.47], rot: [Math.PI / 2 + 0.42, 0, 0] },
    { geo: 'box', mat: 'glow', size: [0.04, 0.04, 0.012], pos: [0.07, 2.06, 0.44], rot: [0.42, 0, 0], color: COLORS.red },
  ];
}

/** Su sensörü ve tahliye pompası: alçak gövde, motor ve tahliye borusu. */
function pumpParts(): PartSpec[] {
  const side: [number, number, number] = [0, 0, Math.PI / 2];
  return [
    { geo: 'box', mat: 'frameDark', size: [0.7, 0.06, 0.6], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'coolerBody', size: [0.5, 0.34, 0.4], pos: [-0.06, 0.23, 0], color: 0x2f6f9f },
    { geo: 'cyl', mat: 'frame', size: [0.26, 0.3, 0.26], pos: [-0.06, 0.52, 0] },
    { geo: 'cyl', mat: 'frameDark', size: [0.12, 0.34, 0.12], pos: [0.27, 0.24, 0], rot: side },
    { geo: 'cyl', mat: 'frameDark', size: [0.12, 0.5, 0.12], pos: [0.34, 0.44, 0] },
    { geo: 'cyl', mat: 'glow', size: [0.16, 0.03, 0.16], pos: [-0.24, 0.075, 0.2], color: COLORS.blue },
    { geo: 'box', mat: 'glow', size: [0.14, 0.04, 0.012], pos: [-0.06, 0.3, 0.206], color: COLORS.turquoise },
  ];
}

/** Güvenlik duvarı: koyu kabin, kırmızı ön panel ve durum ışıkları. */
/** Güvenlik duvarının ön yüzündeki kat sayısı: büyük modelde üç kat. */
const firewallRows = (type: ObjectTypeId): number => (type === 'firewall_l' ? 3 : 1);
const FIREWALL_PITCH = 0.52;

function firewallParts(type: ObjectTypeId): PartSpec[] {
  const { w, d, h } = dims(type);
  const bw = w - 0.2;
  const bd = d - 0.24;
  const rows = firewallRows(type);
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [bw + 0.04, 0.06, bd + 0.04], pos: [0, 0.03, 0] },
    { geo: 'box', mat: 'pduBody', size: [bw, h - 0.06, bd], pos: [0, 0.06 + (h - 0.06) / 2, 0] },
  ];
  for (let r = 0; r < rows; r++) {
    const top = h - r * FIREWALL_PITCH;
    parts.push({ geo: 'box', mat: 'bezel', size: [bw - 0.08, 0.2, 0.02], pos: [0, top - 0.2, bd / 2 + 0.004], color: 0x8f2f2a });
    // Koyu panel alttaki ızgaranın üstünde kalıyorsa çizilir.
    if (top - 0.56 > 0.42) parts.push({ geo: 'box', mat: 'bezel', size: [bw - 0.08, 0.2, 0.02], pos: [0, top - 0.46, bd / 2 + 0.004], color: 0x1f2838 });
  }
  parts.push({ geo: 'box', mat: 'grille', size: [bw - 0.08, 0.26, 0.02], pos: [0, 0.26, bd / 2 + 0.004] });
  for (let r = 0; r < rows; r++) {
    parts.push({ geo: 'box', mat: 'glow', size: [bw - 0.12, 0.022, 0.012], pos: [0, h - r * FIREWALL_PITCH - 0.33, bd / 2 + 0.012], color: COLORS.amber });
  }
  parts.push({ geo: 'box', mat: 'frame', size: [bw, 0.03, bd], pos: [0, h - 0.015, 0] });
  return parts;
}

// ---------------------------------------------------------------------------------------------
// Ayrıntı parçaları: yalın modelin üstüne eklenir (düşük grafik kalitesinde çizilmez).
// ---------------------------------------------------------------------------------------------

const DARK = 0x1f2838;
const WARM_PIPE = 0xd66a5c;

function rackDetail(type: ObjectTypeId): PartSpec[] {
  const { w, d, h } = dims(type);
  const front = d / 2 - 0.012;
  const parts: PartSpec[] = [
    // Kapı çerçevesinin alt ve üst kuşağı, kapı kolu, etiket plakası
    { geo: 'box', mat: 'frame', size: [w - 0.07, 0.03, 0.02], pos: [0, 0.075, front] },
    { geo: 'box', mat: 'frame', size: [w - 0.07, 0.03, 0.02], pos: [0, h - 0.085, front] },
    { geo: 'box', mat: 'bezel', size: [0.022, 0.18, 0.03], pos: [w / 2 - 0.075, h * 0.55, front], color: COLORS.silver },
    { geo: 'box', mat: 'bezel', size: [0.14, 0.05, 0.012], pos: [-w / 2 + 0.13, h - 0.14, front + 0.004], color: 0xdfe6f0 },
    // Arkadaki dikey priz şeridi
    { geo: 'box', mat: 'bezel', size: [0.035, h - 0.34, 0.035], pos: [w / 2 - 0.07, h / 2, -d / 2 + 0.06], color: DARK },
    // Üstte kablo girişi ve tavana çıkan iki kablo demeti
    { geo: 'box', mat: 'frameDark', size: [0.34, 0.05, 0.18], pos: [0, h + 0.025, -d / 2 + 0.15] },
    { geo: 'cyl', mat: 'cable', size: [0.055, 0.56, 0.055], pos: [-0.07, h + 0.33, -d / 2 + 0.15], color: COLORS.blue },
    { geo: 'cyl', mat: 'cable', size: [0.055, 0.56, 0.055], pos: [0.07, h + 0.33, -d / 2 + 0.15], color: 0xf2c94c },
  ];
  // Yan panellerde havalandırma olukları
  for (const side of [-1, 1]) {
    for (const k of [0.3, 0.5, 0.7]) {
      parts.push({ geo: 'box', mat: 'frameDark', size: [0.008, 0.022, d * 0.62], pos: [side * (w / 2 + 0.003), h * k, 0] });
    }
  }
  return parts;
}

function smallCoolerDetail(): PartSpec[] {
  const { w, d, h } = dims('cool_s');
  const parts: PartSpec[] = [
    // Üst üfleme ızgarası, kumanda ekranı, tavana çıkan soğuk ve sıcak su borusu
    { geo: 'box', mat: 'grille', size: [w - 0.22, 0.016, d - 0.22], pos: [0, h + 0.008, 0] },
    { geo: 'box', mat: 'bezel', size: [0.2, 0.08, 0.012], pos: [-0.16, 1.33, d / 2 - 0.012], color: DARK },
    { geo: 'box', mat: 'glow', size: [0.14, 0.014, 0.012], pos: [-0.16, 1.33, d / 2 - 0.006], color: COLORS.turquoise },
    { geo: 'cyl', mat: 'cable', size: [0.06, 0.6, 0.06], pos: [-0.13, h + 0.3, -d / 2 + 0.1], color: COLORS.blue },
    { geo: 'cyl', mat: 'cable', size: [0.06, 0.6, 0.06], pos: [0.13, h + 0.3, -d / 2 + 0.1], color: WARM_PIPE },
    { geo: 'box', mat: 'frameDark', size: [w - 0.1, 0.07, 0.012], pos: [0, 0.11, d / 2 - 0.012] },
  ];
  // Yan panjurlar
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) parts.push({ geo: 'box', mat: 'frameDark', size: [0.01, 0.03, d - 0.3], pos: [side * (w / 2 - 0.014), 0.5 + i * 0.22, 0] });
  }
  return parts;
}

function largeCoolerDetail(): PartSpec[] {
  const { w, d, h } = dims('cool_l');
  const front = d / 2 - 0.008;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frameDark', size: [w - 0.1, 0.08, 0.012], pos: [0, 0.1, front] },
    // Kapı kolları
    { geo: 'box', mat: 'bezel', size: [0.022, 0.22, 0.03], pos: [-0.07, 1.12, front], color: COLORS.silver },
    { geo: 'box', mat: 'bezel', size: [0.022, 0.22, 0.03], pos: [0.07, 1.12, front], color: COLORS.silver },
    // Tavana çıkan soğutma suyu boruları ve aralarındaki bağlantı
    { geo: 'cyl', mat: 'cable', size: [0.08, 0.62, 0.08], pos: [-0.72, h + 0.31, -d / 2 + 0.12], color: COLORS.blue },
    { geo: 'cyl', mat: 'cable', size: [0.08, 0.62, 0.08], pos: [0.72, h + 0.31, -d / 2 + 0.12], color: WARM_PIPE },
    { geo: 'box', mat: 'frame', size: [1.5, 0.03, 0.06], pos: [0, h + 0.03, -d / 2 + 0.12] },
  ];
  // Ön ızgaranın lamelleri
  for (let i = 0; i < 5; i++) parts.push({ geo: 'box', mat: 'frameDark', size: [w - 0.34, 0.012, 0.012], pos: [0, 0.22 + i * 0.12, front + 0.004] });
  return parts;
}

function pduDetail(type: 'pdu_s' | 'pdu_l'): PartSpec[] {
  const { w, d, h } = dims(type);
  const bw = w - 0.12;
  const bd = d - 0.26;
  const face = bd / 2 + 0.006;
  const parts: PartSpec[] = [
    // Uyarı şeridi ve boruları tavanda birleştiren kablo tavası
    { geo: 'box', mat: 'bezel', size: [bw - 0.1, 0.025, 0.012], pos: [0, h - 0.07, face], color: COLORS.amber },
    { geo: 'box', mat: 'frameDark', size: [0.44, 0.04, 0.2], pos: [0, h + 0.5, -0.08] },
    // Kapak menteşesi ve kilit
    { geo: 'box', mat: 'frame', size: [0.02, h - 0.3, 0.014], pos: [-bw / 2 + 0.03, h / 2, face] },
    { geo: 'box', mat: 'bezel', size: [0.04, 0.06, 0.02], pos: [bw / 2 - 0.06, h / 2 + 0.04, face + 0.004], color: COLORS.silver },
  ];
  // Sigorta sıraları
  const rows = type === 'pdu_l' ? [h - 0.66, h - 1.3] : [h - 0.63];
  for (const y of rows) {
    for (let i = 0; i < 6; i++) parts.push({ geo: 'box', mat: 'bezel', size: [0.06, 0.085, 0.018], pos: [-0.225 + i * 0.09, y, face], color: i === 0 ? 0x8f2f2a : DARK });
  }
  return parts;
}

function modemDetail(): PartSpec[] {
  const top = MODEM.shelfY + MODEM.bodyH;
  const back = -MODEM.bodyD / 2;
  const parts: PartSpec[] = [
    // Üçüncü anten, üst havalandırma ve koyu ön çerçeve
    { geo: 'cyl', mat: 'frameDark', size: [0.024, 0.26, 0.024], pos: [0, top + 0.13, back + 0.04] },
    { geo: 'box', mat: 'grille', size: [0.3, 0.008, 0.16], pos: [0, top + 0.004, 0.02] },
    { geo: 'box', mat: 'bezel', size: [MODEM.bodyW, 0.03, 0.012], pos: [0, MODEM.shelfY + 0.085, MODEM.bodyD / 2 + 0.004], color: DARK },
    // Ayaktaki fiber ek kutusu
    { geo: 'box', mat: 'bezel', size: [0.16, 0.1, 0.05], pos: [0, 0.2, 0.005], color: COLORS.silver },
  ];
  // Arkadan rafın altına inen dört ağ kablosu
  for (let i = 0; i < 4; i++) {
    parts.push({ geo: 'box', mat: 'cable', size: [0.026, MODEM.shelfY - 0.1, 0.026], pos: [-0.15 + i * 0.1, 0.07 + (MODEM.shelfY - 0.1) / 2, back - 0.02], color: [COLORS.blue, 0xf2c94c, COLORS.turquoise, COLORS.green][i]! });
  }
  return parts;
}

function switchDetail(type: ObjectTypeId): PartSpec[] {
  const look = netLook(type);
  if (look.style === 'modem') return modemDetail();
  const { w, d, h } = dims(type);
  const bw = w - 0.2;
  const bd = d - 0.24;
  const front = bd / 2 - 0.012;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'frame', size: [bw - 0.06, 0.025, 0.018], pos: [0, 0.07, front] },
    { geo: 'box', mat: 'bezel', size: [0.02, 0.14, 0.028], pos: [bw / 2 - 0.06, h * 0.5, front], color: COLORS.silver },
    // Kabinin iki yanından inen kablo demetleri
    { geo: 'box', mat: 'cable', size: [0.03, h - 0.3, 0.03], pos: [-bw / 2 + 0.065, h / 2, bd / 2 - 0.08], color: 0xf2c94c },
    { geo: 'box', mat: 'cable', size: [0.03, h - 0.3, 0.03], pos: [bw / 2 - 0.065, h / 2, bd / 2 - 0.08], color: COLORS.turquoise },
    // Üst havalandırma ve ikinci omurga kablosu
    { geo: 'box', mat: 'grille', size: [bw - 0.2, 0.014, bd - 0.2], pos: [0, h + 0.007, 0] },
    { geo: 'cyl', mat: 'cable', size: [0.05, 0.6, 0.05], pos: [0.1, h + 0.3, -bd / 2 + 0.1], color: 0xf2c94c },
  ];
  if (look.style === 'chassis') {
    // Omurga kasası: hat kartlarının çıkarma kolları ve fan çekmecesinin tutamakları
    const span = bw - 0.16;
    for (let i = 0; i < 8; i++) parts.push({ geo: 'box', mat: 'bezel', size: [0.04, 0.03, 0.02], pos: [-span / 2 + (i * span) / 7, 0.4, front + 0.004], color: COLORS.silver });
    for (const x of [-0.2, 0.2]) parts.push({ geo: 'box', mat: 'bezel', size: [0.1, 0.02, 0.02], pos: [x, h - 0.2, front + 0.004], color: COLORS.silver });
  } else if (look.rows >= 6) {
    // Büyük kabinler: sıraların arasında yatay kablo düzenleyicileri
    for (let i = 0; i + 1 < look.rows; i += 2) parts.push({ geo: 'box', mat: 'frame', size: [bw - 0.14, 0.02, 0.03], pos: [0, h - 0.2 - i * 0.24 - 0.165, front - 0.01] });
  }
  return parts;
}

function upsDetail(): PartSpec[] {
  const { w, d, h } = dims('ups');
  const bw = w - 0.16;
  const bd = d - 0.2;
  const face = bd / 2 + 0.006;
  const parts: PartSpec[] = [
    { geo: 'box', mat: 'grille', size: [bw - 0.12, 0.08, 0.016], pos: [0, 0.12, face] },
    { geo: 'box', mat: 'bezel', size: [0.1, 0.1, 0.012], pos: [bw / 2 - 0.13, h - 0.42, face], color: COLORS.amber },
    { geo: 'cyl', mat: 'frame', size: [0.07, 0.5, 0.07], pos: [bw / 2 - 0.1, h + 0.25, -bd / 2 + 0.1] },
  ];
  // Akü modüllerinin tutamakları
  for (const y of [0.72, 0.5, 0.28]) parts.push({ geo: 'box', mat: 'bezel', size: [0.14, 0.022, 0.022], pos: [0, y, face + 0.012], color: COLORS.silver });
  return parts;
}

function generatorDetail(): PartSpec[] {
  const { w, d, h } = dims('gen');
  const bd = d - 0.16;
  const face = bd / 2 - 0.012;
  const parts: PartSpec[] = [
    // Kızak rayları, yakıt kapağı, kaldırma halkaları
    { geo: 'box', mat: 'frame', size: [w - 0.04, 0.04, 0.06], pos: [0, 0.02, bd / 2 - 0.03] },
    { geo: 'box', mat: 'frame', size: [w - 0.04, 0.04, 0.06], pos: [0, 0.02, -bd / 2 + 0.03] },
    { geo: 'cyl', mat: 'frameDark', size: [0.12, 0.06, 0.12], pos: [0.45, h - 0.1, 0.1] },
    { geo: 'box', mat: 'frame', size: [0.05, 0.07, 0.05], pos: [-0.75, h - 0.1, 0.2] },
    { geo: 'box', mat: 'frame', size: [0.05, 0.07, 0.05], pos: [0.75, h - 0.1, 0.2] },
    // Kumanda panosu: acil durdurma düğmesi ve gösterge
    { geo: 'cyl', mat: 'bezel', size: [0.07, 0.03, 0.07], pos: [0.66, 0.5, face + 0.014], rot: [Math.PI / 2, 0, 0], color: 0xc8362e },
    { geo: 'box', mat: 'glow', size: [0.2, 0.08, 0.012], pos: [0.4, 0.52, face + 0.006], color: 0x1d5f8f },
    { geo: 'box', mat: 'bezel', size: [0.5, 0.025, 0.012], pos: [0.5, 1.22, face], color: COLORS.amber },
  ];
  // Radyatör lamelleri
  for (let i = 0; i < 6; i++) parts.push({ geo: 'box', mat: 'frameDark', size: [0.58, 0.012, 0.012], pos: [-0.5, 0.42 + i * 0.12, face + 0.004] });
  return parts;
}

function deskDetail(): PartSpec[] {
  return [
    // Klavye, fare, kupa
    { geo: 'box', mat: 'frameDark', size: [0.3, 0.014, 0.1], pos: [-0.04, 0.767, 0.0] },
    { geo: 'box', mat: 'frameDark', size: [0.04, 0.014, 0.06], pos: [0.2, 0.767, 0.02] },
    { geo: 'cyl', mat: 'bezel', size: [0.055, 0.07, 0.055], pos: [-0.32, 0.795, -0.04], color: COLORS.amber },
    // İkinci ekran (yana dönük) ve ekran ayağının tabanı
    { geo: 'box', mat: 'frameDark', size: [0.2, 0.012, 0.12], pos: [0, 0.766, -0.22] },
    { geo: 'box', mat: 'interior', size: [0.3, 0.2, 0.025], pos: [0.3, 0.96, -0.26], rot: [0, -0.5, 0] },
    // Çekmece birimi ve kulpları
    { geo: 'box', mat: 'frame', size: [0.26, 0.56, 0.4], pos: [0.23, 0.3, -0.1] },
    { geo: 'box', mat: 'bezel', size: [0.12, 0.016, 0.012], pos: [0.23, 0.46, 0.106], color: DARK },
    { geo: 'box', mat: 'bezel', size: [0.12, 0.016, 0.012], pos: [0.23, 0.26, 0.106], color: DARK },
    // Sandalyenin beş ayaklı tabanı ve kolçakları
    { geo: 'cyl', mat: 'frameDark', size: [0.36, 0.03, 0.36], pos: [0, 0.015, 0.26] },
    { geo: 'box', mat: 'bezel', size: [0.04, 0.03, 0.26], pos: [-0.21, 0.6, 0.3], color: DARK },
    { geo: 'box', mat: 'bezel', size: [0.04, 0.03, 0.26], pos: [0.21, 0.6, 0.3], color: DARK },
  ];
}

function suppressionDetail(): PartSpec[] {
  return [
    // Basınç göstergeleri, duvar kelepçesi, uyarı levhası
    { geo: 'cyl', mat: 'bezel', size: [0.07, 0.02, 0.07], pos: [-0.2, 1.2, 0.1], rot: [Math.PI / 2, 0, 0], color: 0xf4f6fa },
    { geo: 'cyl', mat: 'bezel', size: [0.07, 0.02, 0.07], pos: [0.2, 1.2, 0.1], rot: [Math.PI / 2, 0, 0], color: 0xf4f6fa },
    { geo: 'box', mat: 'frame', size: [0.72, 0.04, 0.04], pos: [0, 0.9, -0.19] },
    { geo: 'box', mat: 'bezel', size: [0.2, 0.14, 0.012], pos: [0, 0.86, 0.246], color: 0xf4f6fa },
    { geo: 'box', mat: 'bezel', size: [0.2, 0.03, 0.014], pos: [0, 0.9, 0.248], color: 0xc8362e },
  ];
}

function cameraDetail(): PartSpec[] {
  return [
    // Direk boyunca kablo ve taban cıvataları
    { geo: 'box', mat: 'cable', size: [0.018, 1.9, 0.018], pos: [0.045, 1.0, -0.02], color: DARK },
    { geo: 'cyl', mat: 'frame', size: [0.04, 0.03, 0.04], pos: [0.1, 0.065, 0.06] },
    { geo: 'cyl', mat: 'frame', size: [0.04, 0.03, 0.04], pos: [-0.1, 0.065, -0.06] },
  ];
}

function pumpDetail(): PartSpec[] {
  return [
    // Şamandıra kablosu, motor kapağı ve hortum kelepçesi
    { geo: 'box', mat: 'cable', size: [0.3, 0.02, 0.02], pos: [-0.14, 0.07, 0.2], color: 0xf2c94c },
    { geo: 'cyl', mat: 'frameDark', size: [0.2, 0.04, 0.2], pos: [-0.06, 0.69, 0] },
    { geo: 'box', mat: 'frame', size: [0.16, 0.05, 0.16], pos: [0.34, 0.6, 0] },
  ];
}

function firewallDetail(type: ObjectTypeId): PartSpec[] {
  const { w, d, h } = dims(type);
  const bw = w - 0.2;
  const bd = d - 0.24;
  const face = bd / 2 + 0.006;
  const parts: PartSpec[] = [];
  for (let r = 0; r < firewallRows(type); r++) {
    const y = h - r * FIREWALL_PITCH - 0.33;
    parts.push({ geo: 'box', mat: 'bezel', size: [0.02, 0.14, 0.03], pos: [-bw / 2 + 0.05, y, face + 0.008], color: COLORS.silver });
    parts.push({ geo: 'box', mat: 'bezel', size: [0.02, 0.14, 0.03], pos: [bw / 2 - 0.05, y, face + 0.008], color: COLORS.silver });
  }
  parts.push({ geo: 'cyl', mat: 'cable', size: [0.05, 0.5, 0.05], pos: [0, h + 0.25, -bd / 2 + 0.1], color: 0xc8362e });
  return parts;
}

function cableDetail(): PartSpec[] {
  return [
    // Kanal kapağının tutturma klipsleri
    { geo: 'box', mat: 'frameDark', size: [0.04, 0.02, 0.46], pos: [-0.24, 0.105, 0] },
    { geo: 'box', mat: 'frameDark', size: [0.04, 0.02, 0.46], pos: [0.24, 0.105, 0] },
  ];
}

function detailParts(type: ObjectTypeId): PartSpec[] {
  if (type === 'rack_s' || type === 'rack_l') return rackDetail(type);
  if (type === 'cool_s') return smallCoolerDetail();
  if (type === 'cool_l') return largeCoolerDetail();
  if (type === 'pdu_s' || type === 'pdu_l') return pduDetail(type);
  if (OBJECTS[type].kind === 'switch') return switchDetail(type);
  if (type === 'ups') return upsDetail();
  if (type === 'gen') return generatorDetail();
  if (type === 'desk') return deskDetail();
  if (type === 'fire_sup') return suppressionDetail();
  if (type === 'camera') return cameraDetail();
  if (type === 'pump') return pumpDetail();
  if (OBJECTS[type].kind === 'firewall') return firewallDetail(type);
  return cableDetail();
}

const CACHE = new Map<string, PartSpec[]>();

function baseParts(type: ObjectTypeId): PartSpec[] {
  if (type === 'rack_s' || type === 'rack_l') return rackParts(type);
  if (type === 'cool_s') return smallCoolerParts();
  if (type === 'cool_l') return largeCoolerParts();
  if (type === 'pdu_s' || type === 'pdu_l') return pduParts(type);
  if (OBJECTS[type].kind === 'switch') return switchParts(type);
  if (type === 'ups') return upsParts();
  if (type === 'gen') return generatorParts();
  if (type === 'desk') return deskParts();
  if (type === 'fire_sup') return suppressionParts();
  if (type === 'camera') return cameraParts();
  if (type === 'pump') return pumpParts();
  if (OBJECTS[type].kind === 'firewall') return firewallParts(type);
  return cableParts();
}

/**
 * Nesne türünün sabit (sunucular hariç) parçaları. `detail` kapalıyken yalnızca yalın model döner (düşük grafik kalitesi);
 * açıkken aynı parçaların üstüne ayrıntılar eklenir.
 */
export function objectParts(type: ObjectTypeId, detail = true): readonly PartSpec[] {
  const key = `${type}|${detail ? 1 : 0}`;
  let parts = CACHE.get(key);
  if (!parts) {
    parts = detail ? [...baseParts(type), ...detailParts(type)] : baseParts(type);
    CACHE.set(key, parts);
  }
  return parts;
}

export interface ServerVisual {
  bezel: PartSpec;
  accent: PartSpec;
  statusLed: LedSpec;
  activityLed: LedSpec;
}

/** Raftaki sunucuların yuva sırasına göre yerleşimi (alttan üste). */
export function serverVisuals(rack: PlacedObject): ServerVisual[] {
  const def = OBJECTS[rack.type];
  const slots = 'slots' in def ? def.slots : 0;
  if (slots <= 0) return [];
  const { w, d, h } = dims(rack.type);
  const y0 = 0.07;
  const unit = (h - 0.14) / slots;
  const frontZ = d / 2 - 0.055;
  const out: ServerVisual[] = [];
  let slot = 0;
  for (const s of rack.servers) {
    const n = Math.max(1, s.spec.slots);
    const look = serverLook(s.spec);
    const height = n * unit - 0.022;
    const yc = y0 + (slot + n / 2) * unit;
    slot += n;
    const ledY = yc + Math.min(0.02, height * 0.18);
    out.push({
      bezel: { geo: 'box', mat: 'bezel', size: [w - 0.1, height, 0.09], pos: [0, yc, frontZ - 0.045], color: look.bezel },
      accent: {
        geo: 'box', mat: 'glow', size: [0.045, Math.max(0.03, height * 0.62), 0.012], pos: [w / 2 - 0.12, yc, frontZ + 0.004],
        color: look.accent,
      },
      statusLed: { pos: [-w / 2 + 0.13, ledY, frontZ + 0.004], size: [0.042, 0.028, 0.012] },
      activityLed: { pos: [-w / 2 + 0.2, ledY, frontZ + 0.004], size: [0.042, 0.028, 0.012] },
    });
  }
  return out;
}

export function fanSpecs(type: ObjectTypeId): readonly FanSpec[] {
  if (type === 'cool_s') {
    const { d } = dims('cool_s');
    return [{ pos: [0, 1.0, d / 2 + 0.004], diameter: 0.52, axis: 'z' }];
  }
  if (type === 'cool_l') {
    const { h } = dims('cool_l');
    return [
      { pos: [-0.45, h + 0.012, 0], diameter: 0.56, axis: 'y' },
      { pos: [0.45, h + 0.012, 0], diameter: 0.56, axis: 'y' },
    ];
  }
  return [];
}

/** Soğutucu ve güç ünitelerinin durum ışıkları. */
export function statusLeds(type: ObjectTypeId): readonly LedSpec[] {
  if (type === 'cool_s') {
    const { d } = dims('cool_s');
    return [{ pos: [-0.24, 1.44, d / 2 - 0.012], size: [0.06, 0.03, 0.012] }];
  }
  if (type === 'cool_l') {
    const { d } = dims('cool_l');
    return [{ pos: [-0.55, 1.535, d / 2 - 0.008], size: [0.07, 0.03, 0.012] }];
  }
  if (type === 'pdu_s' || type === 'pdu_l') {
    const { w, d, h } = dims(type);
    const z = (d - 0.26) / 2 + 0.014;
    const span = w - 0.12 - 0.3;
    return [-1, 0, 1].map((i) => ({ pos: [(i * span) / 2.6, h - 0.26, z] as const, size: [0.07, 0.07, 0.012] as const }));
  }
  if (OBJECTS[type].kind === 'switch') {
    const { w, d, h } = dims(type);
    const look = netLook(type);
    if (look.style === 'modem') {
      // Modemin ön yüzünde dört bağlantı ışığı
      return [0, 1, 2, 3].map((i) => ({ pos: [-0.12 + i * 0.08, MODEM.shelfY + 0.06, MODEM.bodyD / 2 + 0.006] as const, size: [0.03, 0.022, 0.012] as const }));
    }
    if (look.style === 'chassis') {
      // Omurga kasası: fan çekmecesinin altında bir sıra, güç rafının üstünde bir sıra
      const out: LedSpec[] = [];
      for (const y of [h - 0.345, 0.335]) {
        for (let i = 0; i < 6; i++) out.push({ pos: [-(w - 0.44) / 2 + (i * (w - 0.44)) / 5, y, (d - 0.24) / 2 - 0.016], size: [0.03, 0.022, 0.012] });
      }
      return out;
    }
    const out: LedSpec[] = [];
    for (let r = 0; r < look.rows; r++) {
      for (let i = 0; i < 6; i++) out.push({ pos: [-(w - 0.44) / 2 + (i * (w - 0.44)) / 5, h - 0.19 - r * 0.24, (d - 0.24) / 2 - 0.016], size: [0.03, 0.022, 0.012] });
    }
    return out;
  }
  if (type === 'ups') {
    const { w, d, h } = dims('ups');
    return [0, 1, 2, 3].map((i) => ({ pos: [-(w - 0.5) / 2 + (i * (w - 0.5)) / 3, h - 0.22, (d - 0.2) / 2 + 0.014] as const, size: [0.06, 0.05, 0.012] as const }));
  }
  if (type === 'gen') {
    const { d } = dims('gen');
    return [{ pos: [0.38, 1.04, (d - 0.16) / 2 - 0.008], size: [0.08, 0.05, 0.012] }, { pos: [0.6, 1.04, (d - 0.16) / 2 - 0.008], size: [0.08, 0.05, 0.012] }];
  }
  if (OBJECTS[type].kind === 'firewall') {
    const { w, d, h } = dims(type);
    return [0, 1, 2, 3, 4].map((i) => ({ pos: [-(w - 0.44) / 2 + (i * (w - 0.44)) / 4, h - 0.2, (d - 0.24) / 2 + 0.018] as const, size: [0.035, 0.03, 0.012] as const }));
  }
  if (type === 'fire_sup') return [{ pos: [0.09, 0.58, 0.245], size: [0.04, 0.04, 0.012] }];
  if (type === 'pump') return [{ pos: [0.08, 0.3, 0.206], size: [0.04, 0.04, 0.012] }];
  return [];
}
