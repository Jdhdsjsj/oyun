/**
 * Parça yığını: aynı geometri + aynı malzemeyi paylaşan tüm parçaları tek bir
 * InstancedMesh içinde çizer. Raf sayısı ne olursa olsun çizim çağrısı sayısı
 * (geometri × malzeme) çeşidi kadar kalır; zayıf ekran kartlarında akıcılığı bu sağlar.
 */
import * as THREE from 'three';

export interface BatchMaterial {
  material: THREE.Material;
  castShadow: boolean;
  receiveShadow: boolean;
}

interface Pending {
  matrices: THREE.Matrix4[];
  colors: (THREE.Color | null)[];
}

const WHITE = new THREE.Color(0xffffff);

export class PartBatch {
  private readonly meshes = new Map<string, THREE.InstancedMesh>();
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly group: THREE.Group,
    private readonly geometries: Readonly<Record<string, THREE.BufferGeometry>>,
    private readonly materials: Readonly<Record<string, BatchMaterial>>,
  ) {}

  begin(): void {
    this.pending.clear();
  }

  add(geo: string, mat: string, matrix: THREE.Matrix4, color?: THREE.Color): void {
    const key = `${geo}|${mat}`;
    let p = this.pending.get(key);
    if (!p) {
      p = { matrices: [], colors: [] };
      this.pending.set(key, p);
    }
    p.matrices.push(matrix);
    p.colors.push(color ?? null);
  }

  end(): void {
    for (const [key, mesh] of this.meshes) {
      if (!this.pending.has(key)) mesh.count = 0;
    }
    for (const [key, p] of this.pending) {
      const [geoKey, matKey] = key.split('|') as [string, string];
      const geometry = this.geometries[geoKey];
      const mat = this.materials[matKey];
      if (!geometry || !mat) continue;
      const needed = p.matrices.length;
      let mesh = this.meshes.get(key);
      if (!mesh || mesh.instanceMatrix.count < needed) {
        if (mesh) {
          this.group.remove(mesh);
          mesh.dispose();
        }
        const capacity = Math.max(32, Math.ceil(needed * 1.5));
        mesh = new THREE.InstancedMesh(geometry, mat.material, capacity);
        mesh.castShadow = mat.castShadow;
        mesh.receiveShadow = mat.receiveShadow;
        // Örnekler odanın her yerine dağılır; kırpma testi yerine hepsini çizmek daha ucuz ve güvenli.
        mesh.frustumCulled = false;
        this.meshes.set(key, mesh);
        this.group.add(mesh);
      }
      const colored = p.colors.some((c) => c !== null);
      for (let i = 0; i < needed; i++) {
        mesh.setMatrixAt(i, p.matrices[i] as THREE.Matrix4);
        if (colored) mesh.setColorAt(i, p.colors[i] ?? WHITE);
      }
      mesh.count = needed;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  /** Çizilen parça (örnek) sayısı: test ve tanılama için. */
  get instances(): number {
    let n = 0;
    for (const mesh of this.meshes.values()) n += mesh.count;
    return n;
  }

  /** Çizim çağrısı sayısı (performans göstergesi için). */
  get drawCalls(): number {
    let n = 0;
    for (const mesh of this.meshes.values()) if (mesh.count > 0) n++;
    return n;
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      this.group.remove(mesh);
      mesh.dispose();
    }
    this.meshes.clear();
  }
}

/** Birkaç geometriyi tek geometride birleştirir (fan pervanesi gibi küçük modeller için). */
export function mergeGeometries(parts: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (const part of parts) {
    const g = part.index ? part.toNonIndexed() : part;
    const pos = g.getAttribute('position');
    const nor = g.getAttribute('normal');
    const uv = g.getAttribute('uv');
    for (let i = 0; i < pos.count; i++) {
      positions.push(pos.getX(i), pos.getY(i), pos.getZ(i));
      if (nor) normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      else normals.push(0, 1, 0);
      if (uv) uvs.push(uv.getX(i), uv.getY(i));
      else uvs.push(0, 0);
    }
    if (g !== part) g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.computeBoundingSphere();
  return out;
}
