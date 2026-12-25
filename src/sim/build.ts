/**
 * Sunucu toplama: parça listesinden özellik çıkarma ve uyumluluk denetimi.
 * Kurallar oyunun kendi kataloğuna göredir (gerçek soket/standart uyumluluğu iddiası yoktur):
 *   1) İşlemci ile anakart aynı platformda olmalı; işlemci sayısı anakartın yuva sayısını aşmamalı;
 *      dört işlemcili anakart ince (1U) kasaya sığmaz.
 *   2) Bellek türü anakartın desteklediği türde olmalı; modül sayısı yuva sayısını aşmamalı.
 *   3) Disk sayısı kasanın yuvalarına sığmalı; ekran kartı sayısı hem kasanın yerine hem anakartın yuvalarına sığmalı.
 *   4) Güç kaynağı, toplam yükün %10 fazlasını karşılamalı.
 * Montaj: anakart, işlemci ve güç kaynağı kasaya elle takılır, kablolar tek tek bağlanır (aşağıda).
 */
import {
  BOARDS, findBoard, findChassis, findCooling, findCpu, findDrive, findGpu, findPsu, findRam, partName, PLATFORM_POWER_KW, PSUS,
  SOCKET_LABEL, type BuildParts, type PsuPart, type TemplateDef,
} from './catalog';
import { safe } from './num';
import type { ServerSpec } from './types';

export interface BuildIssue {
  part: 'chassis' | 'board' | 'cpu' | 'ram' | 'drive' | 'gpu' | 'psu' | 'cooling' | 'cable';
  text: string;
}

export interface BuildResult {
  ok: boolean;
  issues: BuildIssue[];
  /** Uyumsuz olsa bile hesaplanabilen özet (yapılandırıcıda anlık gösterim için). */
  spec: ServerSpec;
  /** Parçaların çektiği yük (güç kaynağı verimi hariç), kW. */
  loadKw: number;
}

export const PSU_HEADROOM = 1.1;

/** Kurulumdaki işlemci sayısı: yazılmamışsa ya da geçersizse 1. */
export function buildCpuCount(build: Pick<BuildParts, 'cpuCount'>): number {
  const n = Math.floor(safe(build.cpuCount, 1));
  return n >= 1 ? Math.min(8, n) : 1;
}

/** Bu kasa ve anakartla takılabilen en çok ekran kartı: kasanın yeri ile anakartın yuvalarının küçüğü. */
export function gpuCapacity(build: Pick<BuildParts, 'chassis' | 'board'>): number {
  const chassis = findChassis(build.chassis);
  const board = findBoard(build.board);
  if (!chassis || !board) return 0;
  return Math.max(0, Math.min(chassis.gpuBays, board.gpuSlots));
}

/** Yapılandırıcıda ekran kartı alanının altında gösterilen ipucu: en çok kaç kart takılır, daha çoğu için ne gerekir. */
export function gpuHint(build: Pick<BuildParts, 'chassis' | 'board'>): string {
  const chassis = findChassis(build.chassis);
  const board = findBoard(build.board);
  if (!chassis || !board) return '';
  if (chassis.gpuBays === 0) return 'Bu kasa ekran kartı almaz: 2U ya da daha büyük bir kasa seç.';
  const most = gpuCapacity(build);
  if (board.gpuSlots < chassis.gpuBays) return `En çok ${most} ekran kartı: kasa ${chassis.gpuBays} kart alır ama anakartta ${board.gpuSlots} yuva var. Daha çoğu için GPU anakartı seç.`;
  if (chassis.gpuBays < board.gpuSlots) return `En çok ${most} ekran kartı: anakartta ${board.gpuSlots} yuva var ama kasa ${chassis.gpuBays} kart alır. Daha çoğu için büyük GPU kasası seç.`;
  const top = Math.max(...BOARDS.map((b) => b.gpuSlots));
  return most < top ? `En çok ${most} ekran kartı takılır. Daha çoğu için daha çok yuvalı bir GPU anakartı ve daha büyük bir GPU kasası seç.` : `En çok ${most} ekran kartı takılır.`;
}

/** Tek işlemcili kurulumda `cpuCount` alanı yazılmaz: eski kurulumlarla aynı biçimde kalır. */
function normalizeBuild(build: BuildParts, cpuCount: number): BuildParts {
  const { cpuCount: _drop, ...rest } = build;
  void _drop;
  return cpuCount > 1 ? { ...rest, cpuCount } : rest;
}

/** Kurulumun işlemci sayısını ayarlar: en az 1, en çok anakartın yuva sayısı (anakart bilinmiyorsa 1). Girdiyi değiştirmez. */
export function withCpuCount(build: BuildParts, count: number): BuildParts {
  const sockets = findBoard(build.board)?.cpuSockets ?? 1;
  const wanted = Math.floor(safe(count, 1));
  return normalizeBuild(build, Math.min(sockets, Math.max(1, wanted)));
}

/** Anakartı değiştirir; işlemci sayısı yeni anakartın yuvalarına sığdırılır. Girdiyi değiştirmez. */
export function withBoard(build: BuildParts, boardId: string): BuildParts {
  return withCpuCount({ ...build, board: boardId }, buildCpuCount(build));
}

export function evaluateBuild(build: BuildParts, name: string, realNames = false): BuildResult {
  const issues: BuildIssue[] = [];
  const chassis = findChassis(build.chassis);
  const board = findBoard(build.board);
  const cpu = findCpu(build.cpu);
  const ram = findRam(build.ram);
  const drive = findDrive(build.drive);
  const gpu = findGpu(build.gpu);
  const psu = findPsu(build.psu);
  const cooling = findCooling(build.cooling);
  const cpuCount = buildCpuCount(build);
  const ramCount = Math.max(0, Math.floor(safe(build.ramCount)));
  const driveCount = Math.max(0, Math.floor(safe(build.driveCount)));
  const gpuCount = gpu ? Math.max(0, Math.floor(safe(build.gpuCount))) : 0;

  if (!chassis) issues.push({ part: 'chassis', text: 'Bir kasa seç.' });
  if (!board) issues.push({ part: 'board', text: 'Bir anakart seç.' });
  if (!cpu) issues.push({ part: 'cpu', text: 'Bir işlemci seç.' });
  if (!ram || ramCount < 1) issues.push({ part: 'ram', text: 'En az bir bellek modülü tak.' });
  if (!drive || driveCount < 1) issues.push({ part: 'drive', text: 'En az bir disk tak.' });
  if (!psu) issues.push({ part: 'psu', text: 'Bir güç kaynağı seç.' });

  if (cpu && board && cpu.socket !== board.socket) {
    issues.push({
      part: 'cpu',
      text: `İşlemci bu anakarta takılamaz: işlemci ${partName(SOCKET_LABEL[cpu.socket], realNames)} için, anakart ${partName(SOCKET_LABEL[board.socket], realNames)} için.`,
    });
  }
  if (board && cpuCount > board.cpuSockets) {
    issues.push({
      part: 'cpu',
      text: board.cpuSockets === 1
        ? 'Bu anakartta tek işlemci yuvası var. Birden çok işlemci için çift ya da dört işlemcili bir anakart seç.'
        : `Anakartta ${board.cpuSockets} işlemci yuvası var; ${cpuCount} işlemci sığmaz.`,
    });
  }
  if (board && chassis && chassis.slots < (board.minSlots ?? 1)) {
    issues.push({ part: 'board', text: `Bu anakart ${chassis.slots}U kasaya sığmaz: en az ${board.minSlots}U kasa gerekir.` });
  }
  if (ram && board && ram.type !== board.ramType) {
    issues.push({ part: 'ram', text: `Bellek türü uymuyor: modül ${ram.type}, anakart yalnızca ${board.ramType} destekliyor.` });
  }
  if (board && ramCount > board.ramSlots) {
    issues.push({ part: 'ram', text: `Anakartta ${board.ramSlots} bellek yuvası var; ${ramCount} modül sığmaz.` });
  }
  if (chassis && driveCount > chassis.driveBays) {
    issues.push({ part: 'drive', text: `Kasada ${chassis.driveBays} disk yuvası var; ${driveCount} disk sığmaz.` });
  }
  // Ekran kartı sayısı: önce kasanın yeri, sonra anakartın yuvaları (tek açıklama; önce kasa).
  if (chassis && gpuCount > chassis.gpuBays) {
    issues.push({
      part: 'gpu',
      text: chassis.gpuBays === 0
        ? 'Bu kasa ekran kartı almaz. 2U ya da daha büyük bir kasa seç.'
        : `Kasada ${chassis.gpuBays} ekran kartı yeri var; ${gpuCount} tane sığmaz.`,
    });
  } else if (board && gpuCount > board.gpuSlots) {
    issues.push({ part: 'gpu', text: `Anakartta ${board.gpuSlots} ekran kartı yuvası var; ${gpuCount} tane sığmaz. Daha çok yuvalı bir GPU anakartı seç.` });
  }

  const loadKw =
    PLATFORM_POWER_KW + safe(board?.powerKw) + safe(cpu?.powerKw) * cpuCount + safe(ram?.powerKw) * ramCount + safe(drive?.powerKw) * driveCount +
    safe(gpu?.powerKw) * gpuCount + safe(cooling?.powerKw);
  if (psu && loadKw * PSU_HEADROOM > psu.capacityKw + 1e-9) {
    issues.push({
      part: 'psu',
      text: `Güç kaynağı yetersiz: sistem ${Math.round(loadKw * 1000)} W çekiyor, %10 payla ${Math.round(loadKw * PSU_HEADROOM * 1000)} W gerekir; kaynak ${Math.round(psu.capacityKw * 1000)} W.`,
    });
  }

  const price =
    safe(chassis?.price) + safe(board?.price) + safe(cpu?.price) * cpuCount + safe(ram?.price) * ramCount +
    safe(drive?.price) * driveCount + safe(gpu?.price) * gpuCount + safe(psu?.price) + safe(cooling?.price);
  const efficiency = psu && psu.efficiency > 0 ? psu.efficiency : 0.9;
  const spec: ServerSpec = {
    name: name.trim().slice(0, 40) || 'Özel Sunucu',
    cpu: safe(cpu?.cores) * cpuCount,
    gpu: safe(gpu?.units) * gpuCount,
    ram: safe(ram?.gb) * ramCount,
    storage: safe(drive?.tb) * driveCount,
    powerKw: Math.round((loadKw / efficiency) * 1000) / 1000,
    heatFactor: Math.round((gpuCount > 0 ? 1.1 : 1) * (cooling ? cooling.heatFactor : 1) * 1000) / 1000,
    slots: chassis?.slots ?? 1,
    price,
    redundantPsu: psu?.redundant ?? false,
    hdd: drive?.kind === 'hdd',
    build: normalizeBuild({ ...build, ramCount, driveCount, gpuCount, gpu: gpu ? build.gpu : null, cooling: cooling ? build.cooling : null }, cpuCount),
  };
  return { ok: issues.length === 0, issues, spec, loadKw };
}

/**
 * Sistemi (%10 payla) taşıyan en ucuz güç kaynağı; hiçbiri yetmiyorsa null.
 * `redundant`: yalnızca yedekli kaynaklar arasından seç.
 */
export function suggestPsu(build: BuildParts, redundant = false): PsuPart | null {
  const need = evaluateBuild(build, '').loadKw * PSU_HEADROOM;
  const enough = PSUS.filter((psu) => psu.capacityKw + 1e-9 >= need && (!redundant || psu.redundant));
  enough.sort((a, b) => a.price - b.price || a.capacityKw - b.capacityKw);
  return enough[0] ?? null;
}

export function specFromTemplate(def: TemplateDef): ServerSpec {
  return evaluateBuild(def.build, def.name).spec;
}

/** v1 kayıtlarındaki dört hazır sunucunun özellikleri. Taşınan kayıtlar birebir aynı değerlerle sürer. */
export const LEGACY_SPECS: Record<string, ServerSpec> = {
  eco: { name: 'Ekonomik Sunucu', cpu: 8, gpu: 0, ram: 32, storage: 2, powerKw: 0.25, heatFactor: 1, slots: 1, price: 900, redundantPsu: false, hdd: false, build: null },
  bal: { name: 'Dengeli Sunucu', cpu: 24, gpu: 0, ram: 128, storage: 6, powerKw: 0.6, heatFactor: 1, slots: 1, price: 2600, redundantPsu: false, hdd: false, build: null },
  perf: { name: 'Yüksek Performanslı Sunucu', cpu: 64, gpu: 0, ram: 384, storage: 12, powerKw: 1.5, heatFactor: 1.2, slots: 2, price: 7500, redundantPsu: false, hdd: false, build: null },
  sto: { name: 'Depolama Sunucusu', cpu: 8, gpu: 0, ram: 32, storage: 24, powerKw: 0.45, heatFactor: 0.9, slots: 1, price: 2000, redundantPsu: false, hdd: true, build: null },
};

/** Boş bir yapılandırma: yapılandırıcının başlangıç durumu. */
export function defaultBuild(): BuildParts {
  return { chassis: 'c1u', board: 'b_in4', cpu: 'cpu_in8', ram: 'ram4_16', ramCount: 2, drive: 'ssd1', driveCount: 1, gpu: null, gpuCount: 0, psu: 'psu045', cooling: null };
}

// ---------------------------------------------------------------------------------------------
// Montaj: parçalar seçildikten sonra kasaya elle takılır, kablolar tek tek bağlanır.
// ---------------------------------------------------------------------------------------------

export const CABLE_IDS = ['mb', 'cpu', 'drive', 'gpu'] as const;
export type CableId = (typeof CABLE_IDS)[number];
export type MountId = 'board' | 'cpu' | 'psu';

export const CABLE_LABEL: Record<CableId, string> = {
  mb: 'Anakart güç kablosu',
  cpu: 'İşlemci güç kablosu',
  drive: 'Disk kablosu',
  gpu: 'Ekran kartı güç kablosu',
};

export const MOUNT_LABEL: Record<MountId, string> = { board: 'Anakart', cpu: 'İşlemci', psu: 'Güç kaynağı' };

/** Montaj adımının adı; birden çok işlemci varsa sayısını da söyler. */
export function mountLabel(build: BuildParts, part: MountId): string {
  const count = buildCpuCount(build);
  return part === 'cpu' && count > 1 ? `İşlemciler (${count})` : MOUNT_LABEL[part];
}

/** Kasadaki montajın durumu: hangi ana parçalar takılı, hangi kablolar bağlı. */
export interface Assembly {
  board: boolean;
  cpu: boolean;
  psu: boolean;
  cables: CableId[];
}

export type AssemblyResult = { ok: true; assembly: Assembly } | { ok: false; reason: string };

/** Bu yapılandırmanın çalışması için bağlanması gereken kablolar. */
export function requiredCables(build: BuildParts): CableId[] {
  const hasGpu = build.gpu !== null && build.gpuCount > 0;
  return CABLE_IDS.filter((id) => id !== 'gpu' || hasGpu);
}

export function emptyAssembly(): Assembly {
  return { board: false, cpu: false, psu: false, cables: [] };
}

export function fullAssembly(build: BuildParts): Assembly {
  return { board: true, cpu: true, psu: true, cables: requiredCables(build) };
}

/** Yapılandırma değişince artık gerekmeyen kabloları düşürür. */
export function syncAssembly(build: BuildParts, assembly: Assembly): Assembly {
  const need = requiredCables(build);
  const cables = assembly.cables.filter((id) => need.includes(id));
  return cables.length === assembly.cables.length ? assembly : { ...assembly, cables };
}

/** Montajda eksik kalan adımlar; boşsa sunucu rafa takılmaya hazırdır. */
export function assemblyIssues(build: BuildParts, assembly: Assembly): BuildIssue[] {
  const issues: BuildIssue[] = [];
  if (!assembly.board) issues.push({ part: 'board', text: 'Anakart takılı değil.' });
  if (!assembly.cpu) issues.push({ part: 'cpu', text: buildCpuCount(build) > 1 ? 'İşlemciler takılı değil.' : 'İşlemci takılı değil.' });
  if (!assembly.psu) issues.push({ part: 'psu', text: 'Güç kaynağı takılı değil.' });
  for (const id of requiredCables(build)) {
    if (!assembly.cables.includes(id)) issues.push({ part: 'cable', text: `${CABLE_LABEL[id]} bağlı değil.` });
  }
  return issues;
}

const without = (cables: readonly CableId[], ...drop: CableId[]): CableId[] => cables.filter((id) => !drop.includes(id));

/** Anakartı, işlemciyi ya da güç kaynağını takar; takılıysa söker. Sökülen parçaya bağlı kablolar ayrılır. */
export function toggleMount(_build: BuildParts, assembly: Assembly, part: MountId): AssemblyResult {
  if (part === 'board') {
    if (!assembly.board) return { ok: true, assembly: { ...assembly, board: true } };
    if (assembly.cpu) return { ok: false, reason: 'Önce işlemciyi sök, sonra anakartı çıkar.' };
    return { ok: true, assembly: { ...assembly, board: false, cables: without(assembly.cables, 'mb', 'cpu') } };
  }
  if (part === 'cpu') {
    if (assembly.cpu) return { ok: true, assembly: { ...assembly, cpu: false, cables: without(assembly.cables, 'cpu') } };
    if (!assembly.board) return { ok: false, reason: 'Önce anakartı tak: işlemci anakarta oturur.' };
    return { ok: true, assembly: { ...assembly, cpu: true } };
  }
  if (assembly.psu) return { ok: true, assembly: { ...assembly, psu: false, cables: [] } };
  return { ok: true, assembly: { ...assembly, psu: true } };
}

export type SocketClick = { ok: true; build: BuildParts; assembly: Assembly } | { ok: false; reason: string };

/**
 * 3D kasada bir işlemci yuvasına tıklama. İşlemciler takılı değilse takılır. Takılıyken boş yuva bir işlemci ekler,
 * dolu yuva bir işlemci çıkarır; tek işlemci kalmışsa o da sökülür (güç kablosu ayrılır).
 */
export function clickCpuSocket(build: BuildParts, assembly: Assembly, _index: number, filled: boolean): SocketClick {
  const count = buildCpuCount(build);
  if (!assembly.cpu || (filled && count <= 1)) {
    const r = toggleMount(build, assembly, 'cpu');
    return r.ok ? { ok: true, build, assembly: r.assembly } : r;
  }
  return { ok: true, build: withCpuCount(build, filled ? count - 1 : count + 1), assembly };
}

/** Bir kabloyu bağlar; bağlıysa ayırır. Kablo güç kaynağından çıkar, hedef parça da takılı olmalıdır. */
export function toggleCable(build: BuildParts, assembly: Assembly, id: CableId): AssemblyResult {
  if (assembly.cables.includes(id)) return { ok: true, assembly: { ...assembly, cables: without(assembly.cables, id) } };
  if (!requiredCables(build).includes(id)) return { ok: false, reason: 'Bu sunucuda ekran kartı yok; bu kablo gerekmiyor.' };
  if (!assembly.psu) return { ok: false, reason: 'Önce güç kaynağını tak: kablolar güç kaynağından çıkar.' };
  if (id === 'mb' && !assembly.board) return { ok: false, reason: 'Önce anakartı tak.' };
  if (id === 'cpu' && !assembly.cpu) return { ok: false, reason: 'Önce işlemciyi tak.' };
  const cables = CABLE_IDS.filter((c) => c === id || assembly.cables.includes(c));
  return { ok: true, assembly: { ...assembly, cables } };
}
