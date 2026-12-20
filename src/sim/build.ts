/**
 * Sunucu toplama: parça listesinden özellik çıkarma ve uyumluluk denetimi.
 * Kurallar oyunun kendi kataloğuna göredir (gerçek soket/standart uyumluluğu iddiası yoktur):
 *   1) İşlemci ile anakart aynı platformda olmalı.
 *   2) Bellek türü anakartın desteklediği türde olmalı; modül sayısı yuva sayısını aşmamalı.
 *   3) Disk ve hızlandırıcı sayısı kasanın yuvalarına sığmalı.
 *   4) Güç kaynağı, toplam yükün %10 fazlasını karşılamalı.
 */
import {
  findBoard, findChassis, findCooling, findCpu, findDrive, findGpu, findPsu, findRam, partName, PLATFORM_POWER_KW,
  SOCKET_LABEL, type BuildParts, type TemplateDef,
} from './catalog';
import { safe } from './num';
import type { ServerSpec } from './types';

export interface BuildIssue {
  part: 'chassis' | 'board' | 'cpu' | 'ram' | 'drive' | 'gpu' | 'psu' | 'cooling';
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
  if (ram && board && ram.type !== board.ramType) {
    issues.push({ part: 'ram', text: `Bellek türü uymuyor: modül ${ram.type}, anakart yalnızca ${board.ramType} destekliyor.` });
  }
  if (board && ramCount > board.ramSlots) {
    issues.push({ part: 'ram', text: `Anakartta ${board.ramSlots} bellek yuvası var; ${ramCount} modül sığmaz.` });
  }
  if (chassis && driveCount > chassis.driveBays) {
    issues.push({ part: 'drive', text: `Kasada ${chassis.driveBays} disk yuvası var; ${driveCount} disk sığmaz.` });
  }
  if (chassis && gpuCount > chassis.gpuBays) {
    issues.push({
      part: 'gpu',
      text: chassis.gpuBays === 0
        ? 'Bu kasa hızlandırıcı almaz. 2U ya da 4U kasa seç.'
        : `Kasada ${chassis.gpuBays} hızlandırıcı yuvası var; ${gpuCount} tane sığmaz.`,
    });
  }

  const loadKw =
    PLATFORM_POWER_KW + safe(cpu?.powerKw) + safe(ram?.powerKw) * ramCount + safe(drive?.powerKw) * driveCount +
    safe(gpu?.powerKw) * gpuCount + safe(cooling?.powerKw);
  if (psu && loadKw * PSU_HEADROOM > psu.capacityKw + 1e-9) {
    issues.push({
      part: 'psu',
      text: `Güç kaynağı yetersiz: sistem ${Math.round(loadKw * 1000)} W çekiyor, %10 payla ${Math.round(loadKw * PSU_HEADROOM * 1000)} W gerekir; kaynak ${Math.round(psu.capacityKw * 1000)} W.`,
    });
  }

  const price =
    safe(chassis?.price) + safe(board?.price) + safe(cpu?.price) + safe(ram?.price) * ramCount +
    safe(drive?.price) * driveCount + safe(gpu?.price) * gpuCount + safe(psu?.price) + safe(cooling?.price);
  const efficiency = psu && psu.efficiency > 0 ? psu.efficiency : 0.9;
  const spec: ServerSpec = {
    name: name.trim().slice(0, 40) || 'Özel Sunucu',
    cpu: safe(cpu?.cores),
    gpu: safe(gpu?.units) * gpuCount,
    ram: safe(ram?.gb) * ramCount,
    storage: safe(drive?.tb) * driveCount,
    powerKw: Math.round((loadKw / efficiency) * 1000) / 1000,
    heatFactor: Math.round((gpuCount > 0 ? 1.1 : 1) * (cooling ? cooling.heatFactor : 1) * 1000) / 1000,
    slots: chassis?.slots ?? 1,
    price,
    redundantPsu: psu?.redundant ?? false,
    hdd: drive?.kind === 'hdd',
    build: { ...build, ramCount, driveCount, gpuCount, gpu: gpu ? build.gpu : null, cooling: cooling ? build.cooling : null },
  };
  return { ok: issues.length === 0, issues, spec, loadKw };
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
