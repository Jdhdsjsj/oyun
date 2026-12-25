/**
 * Montaj görünümünün (açık sunucu kasası) ölçüleri ve ekran kartı yuvalarının yerleşimi.
 * Three.js'e bağlı değildir; yerleşim denemelerle doğrulanır (kartlar kasadan taşmaz, anakarta ve disklere değmez).
 * Eksenler: X genişlik (sağ +), Z derinlik (ön +); kasanın merkezi (0, 0).
 */
import type { GpuBrand } from '../sim/catalog';

export const CHASSIS_BOX = { w: 4.6, d: 6.8 } as const;

/** Takılı ekran kartının üstündeki şeridin rengi: üreticiye göre. */
export const GPU_BRAND_COLOR: Record<GpuBrand, number> = { NVIDIA: 0x76b900, AMD: 0xed1c24, Intel: 0x0a84ff };

/** Anakartın merkezi ve ölçüsü. */
export const BOARD_CENTER = { x: -0.45, z: -0.35 } as const;
export const BOARD_SIZE = { w: 3.2, d: 2.7 } as const;
/** Anakartın kapladığı alan. */
export const BOARD_AREA = {
  x0: BOARD_CENTER.x - BOARD_SIZE.w / 2, x1: BOARD_CENTER.x + BOARD_SIZE.w / 2,
  z0: BOARD_CENTER.z - BOARD_SIZE.d / 2, z1: BOARD_CENTER.z + BOARD_SIZE.d / 2,
} as const;

/** Disk yuvalarının merkez hattı, derinliği ve arka kenarı: arka kenarın önü disklere aittir. */
export const DRIVE_ROW = { z: CHASSIS_BOX.d / 2 - 0.6, d: 0.9 } as const;
export const DRIVE_ZONE_Z = DRIVE_ROW.z - DRIVE_ROW.d / 2;

export interface BayRect { x: number; z: number; w: number; d: number }

/**
 * Ekran kartı yuvalarının kasadaki yeri (anakartın sağındaki şerit).
 * Dört yuvaya kadar: kartlar boyuna durur, ikişerli iki sıra. Daha çoğunda: kartlar yan durur, arkadan öne tek sıra.
 */
export function gpuBays(count: number): BayRect[] {
  const n = Math.max(0, Math.floor(count));
  if (n <= 4) return Array.from({ length: n }, (_, i) => ({ x: 1.45 + (i % 2) * 0.46, z: -1.9 + Math.floor(i / 2) * 1.75, w: 0.34, d: 1.6 }));
  const pitch = Math.min(0.46, 4.3 / n);
  return Array.from({ length: n }, (_, i) => ({ x: 1.72, z: -3.0 + i * pitch, w: 0.95, d: Math.min(0.34, pitch - 0.09) }));
}
