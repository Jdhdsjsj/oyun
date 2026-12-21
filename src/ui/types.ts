import type { ObjectTypeId } from '../sim/config';
import type { BuildParts } from '../sim/catalog';
import type { Company, PartKind, Rot, Settings } from '../sim/types';
import type { Speed } from '../game/store';

export interface Placement {
  type: ObjectTypeId;
  rot: Rot;
  /** Doluysa yeni nesne alınmıyor, bu kimlikteki nesne taşınıyor. */
  moveId?: number;
}

export type ModalKind = 'contracts' | 'finance' | 'menu' | 'log' | 'builder' | 'network' | 'faults' | 'company' | 'facility' | 'research' | 'inbox' | 'progress' | null;

/** Panellerin çağırdığı eylemler. Hepsi App içinde tanımlanır; paneller durumu doğrudan değiştirmez. */
export interface UiActions {
  startPlacement(type: ObjectTypeId): void;
  cancelPlacement(): void;
  rotatePlacement(): void;
  select(id: number | null): void;
  /** Hazır ya da kayıtlı şablondan sunucu takar. `ref`: şablon kimliği. */
  installTemplate(rackId: number, ref: string): void;
  fillRack(rackId: number, ref: string): void;
  installBuild(rackId: number, build: BuildParts, name: string): void;
  saveTemplate(name: string, build: BuildParts): void;
  deleteTemplate(id: number): void;
  removeServer(rackId: number, serverId: number): void;
  keepMemento(rackId: number, serverId: number): void;
  removeMemento(index: number): void;
  toggleServer(rackId: number, serverId: number): void;
  setRackPower(rackId: number, enabled: boolean): void;
  repairServer(rackId: number, serverId: number): void;
  replacePart(rackId: number, serverId: number, part: PartKind): void;
  diagnose(incidentId: number, serverId: number, part: PartKind): void;
  callTechnician(incidentId: number): void;
  toggleObject(id: number): void;
  setAllCoolers(enabled: boolean): void;
  setIspPlan(planId: string | null): void;
  requestRemove(id: number): void;
  /** Nesneyi taşıma kipine alır: sonraki tıklama yeni yerini belirler. */
  startMove(id: number): void;
  acceptOffer(offerId: number): void;
  refreshOffers(): void;
  acceptMission(): void;
  declineMission(): void;
  setCompany(patch: Partial<Company>): void;
  hireStaff(role: string): void;
  /** Kilitli bir odayı (ikinci sunucu salonu) satın alır. */
  unlockRoom(roomId: string): void;
  assignTechnician(rackId: number | null): void;
  setRackUplink(rackId: number, switchId: number | null): void;
  /** Takılı bir sunucunun kasasını 3D montaj görünümünde açar. */
  inspectServer(rackId: number, serverId: number): void;
  fireStaff(role: string): void;
  setStaffPay(role: string, level: string): void;
  setStaffShift(role: string, shift: string): void;
  giveStaffBonus(role: string): void;
  startResearch(id: string): void;
  respondComplaint(messageId: number, reply: 'ozur' | 'indirim'): void;
  /** Gelen kutusundaki mesajları okundu işaretler (bildirim göstermez). */
  markInboxRead(): void;
  setSettings(patch: Partial<Settings>): void;
  open(modal: ModalKind): void;
  setSpeed(speed: Speed): void;
  toggleGrid(): void;
  toggleHeat(): void;
  toggleWalk(): void;
  resetCamera(): void;
}
