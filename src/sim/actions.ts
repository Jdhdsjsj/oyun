import { networkSummary } from './network';
/**
 * Oyuncu eylemleri. Her eylem saf bir fonksiyondur:
 * başarılıysa yeni durumu ve kullanıcıya gösterilecek kısa mesajı,
 * başarısızsa nedenini döner. Para yalnızca burada ve engine.stepTick içinde değişir.
 */
import { evaluateBuild, specFromTemplate } from './build';
import { findIsp, findPrebuilt, type BuildParts } from './catalog';
import { CONFIG, CREW, CUSTOMER_RULES, objectDef, STAFF, type StaffRole, ROOMS, type PayLevel, type ShiftId } from './config';
import { crewMember, headCount, newCrewMember, removeOne, staffWage } from './crew';
import { isRack, usedSlots } from './capacity';
import { activate, fillOffers } from './contracts';
import { marketFactor } from './rivals';
import { cloneState, computeSnapshot, dayOf, objectLabel, pushChronicle, pushLog, sanitizeState, hasStaff, signOffer, staffOf, technicianMinutes, technicianOnDuty, lockedRooms } from './engine';
import { PART_LABEL, replaceCost } from './faults';
import { canPlace, describePlacementFailure } from './grid';
import { startMission } from './missions';
import { researchBlocker, researchDef } from './research';
import { blockedNames, loyalNames } from './customers';
import { canAfford, clamp, safe } from './num';
import { createRng } from './rng';
import type {
  ActionResult, Company, GameState, PartKind, PlacedObject, Rot, ServerSpec, ServerUnit, Settings,
} from './types';

function tl(value: number): string {
  return `₺${Math.round(safe(value)).toLocaleString('tr-TR')}`;
}

function fail(reason: string): ActionResult {
  return { ok: false, reason };
}

function done(state: GameState, message: string): ActionResult {
  sanitizeState(state);
  return { ok: true, state, message };
}

function notEnoughMoney(price: number, money: number): string {
  return `Yeterli paran yok: ${tl(price)} gerekli, kasada ${tl(Math.max(0, money))} var.`;
}

function blocked(state: GameState): string | null {
  return state.flags.bankrupt ? 'Tesis iflas etti. Yeni oyun başlat ya da bir kayıt yükle.' : null;
}

/** Serbest modda bütçe sınırsızdır. */
function affordable(state: GameState, price: number): boolean {
  return state.mode === 'serbest' || canAfford(state.money, price);
}

/** Sunucunun geri satış (arızalıysa hurda) değeri. */
export function serverResaleValue(server: ServerUnit): number {
  const health = clamp(server.health, 0, 100);
  if (health <= 0) return Math.round(safe(server.spec.price) * CONFIG.economy.scrapRatio);
  return Math.round(safe(server.spec.price) * CONFIG.economy.resaleRatio * (health / 100));
}

/** Nesnenin (içindeki sunucularla birlikte) geri satış değeri. */
export function objectResaleValue(obj: PlacedObject): number {
  const def = objectDef(obj.type);
  const own = def ? Math.round(def.price * CONFIG.economy.resaleRatio) : 0;
  return own + obj.servers.reduce((sum, s) => sum + serverResaleValue(s), 0);
}

export function repairCost(server: ServerUnit): number {
  const missing = 1 - clamp(server.health, 0, 100) / 100;
  return Math.max(0, Math.round(safe(server.spec.price) * CONFIG.economy.repairRatio * missing));
}

export function freeSlots(rack: PlacedObject): number {
  return Math.max(0, safe(objectDef(rack.type)?.slots) - usedSlots(rack));
}

export function placeObject(prev: GameState, type: string, x: number, z: number, rot: Rot): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const def = objectDef(type);
  if (!def) return fail('Bilinmeyen nesne türü.');
  const check = canPlace(prev.objects, type, x, z, rot, CONFIG.grid, null, lockedRooms(prev));
  if (!check.ok) return fail(describePlacementFailure(check));
  if (!affordable(prev, def.price)) return fail(notEnoughMoney(def.price, prev.money));
  const state = cloneState(prev);
  const obj: PlacedObject = { id: state.nextId++, type: type as PlacedObject['type'], x, z, rot, enabled: true, servers: [] };
  state.objects.push(obj);
  state.money -= def.price;
  state.ledger.purchases += def.price;
  return done(state, `${objectLabel(obj)} yerleştirildi (−${tl(def.price)}).`);
}

/**
 * Nesneyi satıp yeniden almadan başka bir kareye taşır. Ücretsizdir; raftaki sunucular, ayarlar ve arıza kayıtları nesneyle birlikte gider.
 * Hedef kare, nesnenin şu anki yeriyle çakışabilir (bir kare kaydırma ya da yerinde döndürme).
 */
export function moveObject(prev: GameState, id: number, x: number, z: number, rot: Rot): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const current = prev.objects.find((o) => o.id === id);
  if (!current) return fail('Taşınacak nesne bulunamadı.');
  if (current.x === x && current.z === z && current.rot === rot) return fail('Nesne zaten burada.');
  const check = canPlace(prev.objects, current.type, x, z, rot, CONFIG.grid, id, lockedRooms(prev));
  if (!check.ok) return fail(describePlacementFailure(check));
  const before = objectLabel(current);
  const state = cloneState(prev);
  const obj = state.objects.find((o) => o.id === id);
  if (!obj) return fail('Taşınacak nesne bulunamadı.');
  obj.x = x;
  obj.z = z;
  obj.rot = rot;
  return done(state, `${before} taşındı: yeni yeri ${objectLabel(obj).split(' ').pop() ?? ''}.`);
}

export function removeObject(prev: GameState, id: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const index = state.objects.findIndex((o) => o.id === id);
  const obj = state.objects[index];
  if (!obj) return fail('Bu nesne artık yok.');
  if (obj.type === 'desk' && deskCount(state) - 1 < staffOf(state).length) {
    return fail('Bu masa kullanılıyor: her çalışana bir masa gerekir. Önce bir çalışanı işten çıkar ya da başka bir masa koy.');
  }
  if (state.techRackId === id) state.techRackId = null;
  for (const other of state.objects) if (other.uplink === id) delete other.uplink;
  const value = objectResaleValue(obj);
  state.objects.splice(index, 1);
  state.money += value;
  state.ledger.resale += value;
  state.flags.hotRacks = state.flags.hotRacks.filter((r) => r !== id);
  state.incidents = state.incidents.filter((i) => i.rackId !== id);
  return done(state, `${objectLabel(obj)} kaldırıldı (+${tl(value)} geri satış).`);
}

function findRack(state: GameState, rackId: number): PlacedObject | null {
  const rack = state.objects.find((o) => o.id === rackId);
  return rack && isRack(rack) ? rack : null;
}

/** Sunucu takılamıyorsa nedenini, takılabiliyorsa null döner. Arayüz düğmeyi buna göre kapatır. */
export function installBlocker(state: GameState, rackId: number, spec: ServerSpec, count = 1): string | null {
  const stop = blocked(state);
  if (stop) return stop;
  const rack = findRack(state, rackId);
  if (!rack) return 'Önce bir raf seç.';
  const n = Math.max(1, Math.floor(safe(count, 1)));
  const free = freeSlots(rack);
  const need = spec.slots * n;
  if (free < need) {
    if (free === 0) return 'Rafta boş yuva yok. Bir sunucu sök ya da yeni raf yerleştir.';
    return n === 1
      ? `Rafta yer yok: bu sunucu ${spec.slots} yuva ister, ${free} yuva boş.`
      : `Rafta yer yok: ${n} sunucu ${need} yuva ister, ${free} yuva boş.`;
  }
  const total = spec.price * n;
  if (!affordable(state, total)) return notEnoughMoney(total, state.money);
  return null;
}

/** Rafa `count` adet aynı sunucuyu takar (toplu alım). */
export function installServers(prev: GameState, rackId: number, spec: ServerSpec, count = 1): ActionResult {
  const reason = installBlocker(prev, rackId, spec, count);
  if (reason) return fail(reason);
  const n = Math.max(1, Math.floor(safe(count, 1)));
  const state = cloneState(prev);
  const rack = findRack(state, rackId);
  if (!rack) return fail('Önce bir raf seç.');
  for (let i = 0; i < n; i++) {
    const unit: ServerUnit = { id: state.nextId++, spec: structuredClone(spec), enabled: true, health: 100, parts: { disk: 100, fan: 100, psu: 100 }, gen: 0 };
    if (!state.flags.firstServerDone) {
      unit.first = true;
      state.flags.firstServerDone = true;
    }
    rack.servers.push(unit);
  }
  const total = spec.price * n;
  state.money -= total;
  state.ledger.purchases += total;
  return done(state, n === 1 ? `${spec.name} takıldı (−${tl(total)}).` : `${n} × ${spec.name} takıldı (−${tl(total)}).`);
}

/** Bir şablonun (hazır ya da oyuncunun kaydettiği) sunucu özelliklerini verir. */
export function templateSpec(state: GameState, ref: string): ServerSpec | null {
  const prebuilt = findPrebuilt(ref);
  if (prebuilt) return specFromTemplate(prebuilt);
  const saved = state.templates.find((t) => `t${t.id}` === ref);
  if (!saved) return null;
  const result = evaluateBuild(saved.build, saved.name, state.settings.realNames);
  return result.ok ? result.spec : null;
}

export function installTemplate(prev: GameState, rackId: number, ref: string, count = 1): ActionResult {
  const spec = templateSpec(prev, ref);
  if (!spec) return fail('Bu şablon kullanılamıyor: parçaları uyumsuz ya da şablon silinmiş.');
  return installServers(prev, rackId, spec, count);
}

/** Yapılandırıcıdan gelen parça listesini doğrular ve rafa takar. Uyumsuzsa ilk nedeni söyler. */
export function installBuild(prev: GameState, rackId: number, build: BuildParts, name: string, count = 1): ActionResult {
  const result = evaluateBuild(build, name, prev.settings.realNames);
  if (!result.ok) return fail(`Bu sistem toplanamaz: ${result.issues[0]?.text ?? 'parçalar uyumsuz.'}`);
  return installServers(prev, rackId, result.spec, count);
}

/** Rafın boş yuvalarını (ve bütçeyi) dolduracak kadar sunucu takar. */
export function fillRack(prev: GameState, rackId: number, ref: string): ActionResult {
  const spec = templateSpec(prev, ref);
  if (!spec) return fail('Bu şablon kullanılamıyor.');
  const rack = findRack(prev, rackId);
  if (!rack) return fail('Önce bir raf seç.');
  const bySpace = Math.floor(freeSlots(rack) / spec.slots);
  const byMoney = prev.mode === 'serbest' ? bySpace : Math.floor((prev.money + 1e-6) / spec.price);
  const n = Math.min(bySpace, byMoney);
  if (n < 1) return fail(installBlocker(prev, rackId, spec, 1) ?? 'Bu rafa sunucu sığmıyor.');
  return installServers(prev, rackId, spec, n);
}

export function saveTemplate(prev: GameState, name: string, build: BuildParts): ActionResult {
  const result = evaluateBuild(build, name, prev.settings.realNames);
  if (!result.ok) return fail(`Uyumsuz sistem şablon olarak kaydedilemez: ${result.issues[0]?.text ?? ''}`);
  if (prev.templates.length >= 12) return fail('En fazla 12 şablon saklanabilir. Önce birini sil.');
  const state = cloneState(prev);
  const clean = result.spec.build ?? build;
  state.templates.push({ id: state.nextId++, name: result.spec.name, build: clean });
  return done(state, `"${result.spec.name}" şablon olarak kaydedildi. Artık tek tıkla takabilirsin.`);
}

export function deleteTemplate(prev: GameState, id: number): ActionResult {
  const state = cloneState(prev);
  const index = state.templates.findIndex((t) => t.id === id);
  const t = state.templates[index];
  if (!t) return fail('Bu şablon artık yok.');
  state.templates.splice(index, 1);
  return done(state, `"${t.name}" şablonu silindi. Takılı sunucular etkilenmez.`);
}

function findServer(state: GameState, rackId: number, serverId: number): { rack: PlacedObject; server: ServerUnit; index: number } | null {
  const rack = findRack(state, rackId);
  if (!rack) return null;
  const index = rack.servers.findIndex((s) => s.id === serverId);
  const server = rack.servers[index];
  return server ? { rack, server, index } : null;
}

export function removeServer(prev: GameState, rackId: number, serverId: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const found = findServer(state, rackId, serverId);
  if (!found) return fail('Bu sunucu artık yok.');
  const value = serverResaleValue(found.server);
  found.rack.servers.splice(found.index, 1);
  state.incidents = state.incidents.filter((i) => i.serverId !== serverId);
  state.money += value;
  state.ledger.resale += value;
  return done(state, `${found.server.spec.name} söküldü (+${tl(value)} ${found.server.health > 0 ? 'geri satış' : 'hurda'}).`);
}

/** Sunucuyu satmak yerine hatıra olarak saklar: raftan çıkar, şirket geçmişinde kalır. */
export function keepMemento(prev: GameState, rackId: number, serverId: number): ActionResult {
  const state = cloneState(prev);
  const found = findServer(state, rackId, serverId);
  if (!found) return fail('Bu sunucu artık yok.');
  if (state.mementos.length >= 12) return fail('Hatıra rafı dolu (12). Önce şirket ekranından birini çıkar.');
  found.rack.servers.splice(found.index, 1);
  state.incidents = state.incidents.filter((i) => i.serverId !== serverId);
  const day = dayOf(state.minute);
  state.mementos.push({
    name: found.server.spec.name,
    day,
    note: found.server.first ? 'Tesisin ilk sunucusu.' : found.server.health <= 0 ? 'Arızalanana kadar çalıştı.' : `Gün ${day} itibarıyla emekli edildi.`,
  });
  return done(state, `${found.server.spec.name} hatıra rafına kaldırıldı. Şirket ekranında görebilirsin.`);
}

export function removeMemento(prev: GameState, index: number): ActionResult {
  const state = cloneState(prev);
  const item = state.mementos[index];
  if (!item) return fail('Bu hatıra artık yok.');
  state.mementos.splice(index, 1);
  return done(state, `${item.name} hatıra rafından çıkarıldı.`);
}

export function toggleServer(prev: GameState, rackId: number, serverId: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const found = findServer(state, rackId, serverId);
  if (!found) return fail('Bu sunucu artık yok.');
  const { server } = found;
  if (server.health <= 0) return fail('Arızalı sunucu açılamaz. Önce onar.');
  server.enabled = !server.enabled;
  return done(state, server.enabled ? `${server.spec.name} açıldı.` : `${server.spec.name} kapatıldı: elektrik çekmez, kapasite vermez.`);
}

/** Bir raftaki tüm sunucuları açar ya da kapatır (toplu işlem). */
export function setRackPower(prev: GameState, rackId: number, enabled: boolean): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const rack = findRack(state, rackId);
  if (!rack) return fail('Raf bulunamadı.');
  let changed = 0;
  for (const s of rack.servers) {
    if (s.health > 0 && s.enabled !== enabled) {
      s.enabled = enabled;
      changed++;
    }
  }
  if (changed === 0) return fail(enabled ? 'Bu rafta açılacak sunucu yok.' : 'Bu rafta kapatılacak sunucu yok.');
  return done(state, `${objectLabel(rack)}: ${changed} sunucu ${enabled ? 'açıldı' : 'kapatıldı'}.`);
}

export function repairServer(prev: GameState, rackId: number, serverId: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const found = findServer(state, rackId, serverId);
  if (!found) return fail('Bu sunucu artık yok.');
  const { server } = found;
  if (server.health >= 100) return fail('Bu sunucunun onarıma ihtiyacı yok.');
  const cost = repairCost(server);
  if (!affordable(state, cost)) return fail(notEnoughMoney(cost, state.money));
  const wasDead = server.health <= 0;
  server.health = 100;
  if (wasDead) server.enabled = true;
  state.money -= cost;
  state.ledger.repairs += cost;
  return done(state, `${server.spec.name} onarıldı (−${tl(cost)}).`);
}

/**
 * Bir parçayı yenisiyle değiştirir. Parça gerçekten sorunluysa ilgili arıza kapanır;
 * sağlamsa para boşa gider. Arıza araştırmanın bedeli budur.
 */
export function replacePart(prev: GameState, rackId: number, serverId: number, part: PartKind): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const found = findServer(state, rackId, serverId);
  if (!found) return fail('Bu sunucu artık yok.');
  const { server, rack } = found;
  const cost = replaceCost(server, part);
  if (!affordable(state, cost)) return fail(notEnoughMoney(cost, state.money));
  const before = safe(server.parts[part], 100);
  const hadIncident = state.incidents.some((i) => i.serverId === serverId && i.part === part);
  server.parts[part] = 100;
  server.gen = safe(server.gen) + 1;
  state.incidents = state.incidents.filter((i) => !(i.serverId === serverId && i.part === part));
  state.money -= cost;
  state.ledger.repairs += cost;
  const label = PART_LABEL[part].toLocaleLowerCase('tr-TR');
  const verdict = hadIncident || before < CONFIG.faults.warnBelow
    ? `Sorunlu ${label} değiştirildi; arıza giderildi`
    : `Bu ${label} sağlamdı (%${Math.round(before)}); sorun başka yerde olabilir`;
  return done(state, `${objectLabel(rack)} › ${server.spec.name}: ${verdict} (−${tl(cost)}).`);
}

/** Oyuncunun teşhisi: doğruysa arıza kaydı "bulundu" olarak işaretlenir. */
export function diagnose(prev: GameState, incidentId: number, serverId: number, part: PartKind): ActionResult {
  const state = cloneState(prev);
  const incident = state.incidents.find((i) => i.id === incidentId);
  if (!incident) return fail('Bu arıza kaydı kapanmış.');
  if (incident.serverId !== serverId || incident.part !== part) {
    return fail('Teşhis tutmadı: bu sunucunun o parçasında belirti yok. Ölçümlere tekrar bak: çıkış sıcaklığı fana, hata oranı diske, dalgalanma güç kaynağına işaret eder.');
  }
  incident.diagnosed = true;
  return done(state, `Doğru teşhis: sorun ${PART_LABEL[part].toLocaleLowerCase('tr-TR')}. Parçayı değiştirebilir ya da teknisyen çağırabilirsin.`);
}

export function callTechnician(prev: GameState, incidentId: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const incident = state.incidents.find((i) => i.id === incidentId);
  if (!incident) return fail('Bu arıza kaydı kapanmış.');
  if (incident.technicianEta !== null) return fail('Bu arıza için teknisyen zaten yolda.');
  // Kadrolu teknisyen vardiyasındaysa çağrı ücretsizdir; değilse dışarıdan teknisyen gelir.
  const own = technicianOnDuty(state);
  const fee = own ? 0 : CONFIG.economy.technicianFee;
  if (!affordable(state, fee)) return fail(notEnoughMoney(fee, state.money));
  const minutes = technicianMinutes(state);
  incident.technicianEta = state.minute + minutes;
  state.money -= fee;
  state.ledger.repairs += fee;
  return done(state, `${own ? 'Bakım teknisyenin işe koyuldu (çağrı ücreti yok)' : `Teknisyen çağrıldı (−${tl(fee)})`}. Yaklaşık ${Math.round(minutes / 60)} oyun saatinde sorunu bulup parçayı değiştirecek.`);
}

/** Soğutucuyu açar ya da kapatır. */
export function toggleObject(prev: GameState, id: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const obj = state.objects.find((o) => o.id === id);
  if (!obj) return fail('Bu nesne artık yok.');
  if (objectDef(obj.type)?.kind !== 'cooler') return fail('Bu nesne açılıp kapatılamaz.');
  obj.enabled = !obj.enabled;
  return done(state, obj.enabled ? `${objectLabel(obj)} açıldı.` : `${objectLabel(obj)} kapatıldı: elektrik çekmez, soğutmaz.`);
}

/** Salondaki tüm soğutucuları birlikte açar ya da kapatır. */
export function setAllCoolers(prev: GameState, enabled: boolean): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  let changed = 0;
  for (const obj of state.objects) {
    if (objectDef(obj.type)?.kind === 'cooler' && obj.enabled !== enabled) {
      obj.enabled = enabled;
      changed++;
    }
  }
  if (changed === 0) return fail(enabled ? 'Kapalı soğutucu yok.' : 'Açık soğutucu yok.');
  return done(state, `${changed} soğutucu ${enabled ? 'açıldı' : 'kapatıldı'}.`);
}

export function setIspPlan(prev: GameState, planId: string | null): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  if (planId === prev.net.plan) return fail('Bu tarife zaten seçili.');
  const state = cloneState(prev);
  if (planId === null) {
    state.net.plan = null;
    return done(state, 'İnternet tarifesi iptal edildi. Müşterilere ağ kapasitesi verilemez.');
  }
  const plan = findIsp(planId);
  if (!plan) return fail('Bilinmeyen tarife.');
  if (!affordable(state, plan.setupFee)) return fail(notEnoughMoney(plan.setupFee, state.money));
  state.net.plan = plan.id;
  state.money -= plan.setupFee;
  state.ledger.fees += plan.setupFee;
  return done(state, `İnternet tarifesi: ${plan.mbps.toLocaleString('tr-TR')} Mbps, günde ${tl(plan.dailyCost)} (kurulum −${tl(plan.setupFee)}).`);
}

export function acceptOffer(prev: GameState, offerId: number): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const state = cloneState(prev);
  const offer = signOffer(state, offerId);
  if (!offer) return fail('Bu teklif artık geçerli değil.');
  const text = `${offer.customer} ile ${offer.durationDays} günlük sözleşme başladı: günde ${tl(offer.dailyIncome)}.`;
  pushLog(state, 'success', text);
  return done(state, text);
}

/** Teklifler bugün elle yenilenebilir mi? Değilse neden. */
export function refreshOffersBlocker(state: GameState): string | null {
  const stop = blocked(state);
  if (stop) return stop;
  if (state.offersRefreshDay === dayOf(state.minute)) return 'Teklifler bugün zaten yenilendi. Yarın tekrar deneyebilirsin.';
  const cost = CONFIG.economy.refreshOffersCost;
  if (!affordable(state, cost)) return notEnoughMoney(cost, state.money);
  return null;
}

export function refreshOffers(prev: GameState): ActionResult {
  const reason = refreshOffersBlocker(prev);
  if (reason) return fail(reason);
  const state = cloneState(prev);
  const cost = CONFIG.economy.refreshOffersCost;
  const day = dayOf(state.minute);
  const rng = createRng(state.seed);
  const snap = computeSnapshot(state);
  const filled = fillOffers(rng, [], state.contracts, state.nextId, {
    day, nominalCpu: snap.nominal.cpu, nominalGpu: snap.nominal.gpu, reputation: state.reputation,
    loyal: loyalNames(state), blocked: blockedNames(state, day), incomeFactor: marketFactor(state, snap.nominal),
  });
  state.offers = filled.offers;
  state.nextId = filled.nextId;
  state.seed = rng.state();
  state.offersRefreshDay = day;
  state.money -= cost;
  state.ledger.fees += cost;
  return done(state, `Teklifler yenilendi (−${tl(cost)} aracı ücreti).`);
}

export function acceptMission(prev: GameState): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  if (!prev.missionOffer) return fail('Şu an bekleyen görev teklifi yok.');
  if (prev.mission) return fail('Aynı anda tek görev yürütülebilir.');
  const state = cloneState(prev);
  const offer = state.missionOffer;
  if (!offer) return fail('Şu an bekleyen görev teklifi yok.');
  state.mission = startMission(offer, state.minute);
  state.missionOffer = null;
  const text = `"${offer.title}" görevi kabul edildi. Hazırlık için ${offer.prepDays} günün var; etkinlik ${offer.eventDays} gün sürecek.`;
  pushLog(state, 'success', text);
  return done(state, text);
}

export function declineMission(prev: GameState): ActionResult {
  if (!prev.missionOffer) return fail('Şu an bekleyen görev teklifi yok.');
  const state = cloneState(prev);
  const title = state.missionOffer?.title ?? '';
  state.missionOffer = null;
  state.nextMissionDay = dayOf(state.minute) + CONFIG.missions.gapDays;
  return done(state, `"${title}" görevi geri çevrildi. Birkaç gün içinde başka bir teklif gelir.`);
}

export function setCompany(prev: GameState, patch: Partial<Company>): ActionResult {
  const state = cloneState(prev);
  if (typeof patch.name === 'string') {
    const name = patch.name.trim().slice(0, 28);
    if (name.length < 2) return fail('Şirket adı en az 2 karakter olmalı.');
    state.company.name = name;
  }
  if (typeof patch.color === 'string') state.company.color = patch.color;
  if (typeof patch.logo === 'string') state.company.logo = patch.logo;
  return done(state, 'Şirket kimliği güncellendi.');
}

export function setSettings(prev: GameState, patch: Partial<Settings>): ActionResult {
  const state = cloneState(prev);
  if (patch.hintLevel === 0 || patch.hintLevel === 1 || patch.hintLevel === 2) state.settings.hintLevel = patch.hintLevel;
  if (typeof patch.autoTechnician === 'boolean') state.settings.autoTechnician = patch.autoTechnician;
  if (typeof patch.disasters === 'boolean') state.settings.disasters = patch.disasters;
  return done(state, 'Ayar kaydedildi.');
}

/** Şirket geçmişine oyuncunun kendi notunu ekler (ör. dönüm noktası). */
export function addMilestone(prev: GameState, title: string, text: string): ActionResult {
  const state = cloneState(prev);
  pushChronicle(state, 'donum', title.slice(0, 60), text.slice(0, 200));
  return done(state, 'Şirket geçmişine eklendi.');
}

/** Çalışan işe alır: bir kerelik işe alım ücreti, sonra her gün maaş. */
export function hireStaff(prev: GameState, role: string): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  if (!(role in STAFF)) return fail('Bilinmeyen çalışan rolü.');
  const key = role as StaffRole;
  const def = STAFF[key];
  const team = headCount(prev, key);
  if (team >= CREW.maxPerRole) return fail(`${def.name} ekibi dolu: aynı işte en çok ${CREW.maxPerRole} kişi çalışabilir.`);
  const desks = deskCount(prev);
  if (desks <= staffOf(prev).length) {
    return fail(`Boş masa yok: her çalışana bir masa gerekir (masa ${desks}, ekip ${staffOf(prev).length}). Önce operasyon odasına bir Çalışma Masası koy.`);
  }
  if (!affordable(prev, def.hireFee)) return fail(notEnoughMoney(def.hireFee, prev.money));
  const state = cloneState(prev);
  state.staff = [...staffOf(state), key];
  // Ekibe katılan kişi ekibin maaş düzeyini ve vardiyasını alır.
  state.crew = { ...state.crew, [key]: state.crew[key] ?? newCrewMember() };
  state.money -= def.hireFee;
  state.ledger.fees += def.hireFee;
  const text = team === 0
    ? `${def.name} işe alındı (−${tl(def.hireFee)}). Maaşı günde ${tl(def.wage)}.`
    : `${def.name} ekibi ${team + 1} kişi oldu (−${tl(def.hireFee)}). Kişi başı maaş günde ${tl(staffWage(state, key))}.`;
  pushLog(state, 'success', text);
  return done(state, text);
}

/** Çalışanı işten çıkarır; maaş ödemesi o andan itibaren durur. */
export function fireStaff(prev: GameState, role: string): ActionResult {
  if (!(role in STAFF)) return fail('Bilinmeyen çalışan rolü.');
  const key = role as StaffRole;
  if (!hasStaff(prev, key)) return fail(`${STAFF[key].name} ekibinde değil.`);
  const state = cloneState(prev);
  state.staff = staffOf(state);
  removeOne(state, key);
  const left = headCount(state, key);
  const text = left > 0 ? `${STAFF[key].name} ekibinden bir kişi ayrıldı; ekipte ${left} kişi kaldı.` : `${STAFF[key].name} ile yollar ayrıldı. Bu iş yeniden sana kaldı.`;
  pushLog(state, 'info', text);
  return done(state, text);
}

function staffRole(state: GameState, role: string): StaffRole | null {
  return role in STAFF && hasStaff(state, role as StaffRole) ? (role as StaffRole) : null;
}

/** Çalışanın maaş düzeyini değiştirir: düşük maaş gideri azaltır ama morali düşürür, yüksek maaş morali yükseltir. */
export function setStaffPay(prev: GameState, role: string, level: string): ActionResult {
  const key = staffRole(prev, role);
  if (!key) return fail('Bu çalışan ekibinde değil.');
  if (!(level in CREW.pay)) return fail('Bilinmeyen maaş düzeyi.');
  const pay = level as PayLevel;
  if (crewMember(prev, key).pay === pay) return fail('Bu maaş düzeyi zaten seçili.');
  const state = cloneState(prev);
  state.crew[key] = { ...crewMember(state, key), pay };
  const wage = STAFF[key].wage * CREW.pay[pay].wage * CREW.shift[crewMember(state, key).shift].wage;
  return done(state, `${STAFF[key].name}: maaş düzeyi ${CREW.pay[pay].label.toLocaleLowerCase('tr-TR')} (günde ${tl(wage)}). Morali zamanla %${CREW.pay[pay].morale} civarına gelir.`);
}

/** Çalışanın vardiyasını değiştirir: gündüz vardiyası ucuzdur ama çalışan gece iş görmez. */
export function setStaffShift(prev: GameState, role: string, shift: string): ActionResult {
  const key = staffRole(prev, role);
  if (!key) return fail('Bu çalışan ekibinde değil.');
  if (!(shift in CREW.shift)) return fail('Bilinmeyen vardiya.');
  const id = shift as ShiftId;
  if (crewMember(prev, key).shift === id) return fail('Bu vardiya zaten seçili.');
  const state = cloneState(prev);
  state.crew[key] = { ...crewMember(state, key), shift: id };
  const wage = STAFF[key].wage * CREW.pay[crewMember(state, key).pay].wage * CREW.shift[id].wage;
  return done(state, `${STAFF[key].name}: vardiya ${CREW.shift[id].label} (günde ${tl(wage)}).${id === 'gunduz' ? ' Gece saatlerinde bu iş yapılmaz.' : ''}`);
}

/** Çalışana prim verir: moral hemen yükselir. Birkaç günde bir verilebilir. */
export function giveStaffBonus(prev: GameState, role: string): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const key = staffRole(prev, role);
  if (!key) return fail('Bu çalışan ekibinde değil.');
  const member = crewMember(prev, key);
  const day = dayOf(prev.minute);
  if (member.bonusDay > 0 && day < member.bonusDay + CREW.bonusCooldownDays) {
    return fail(`${STAFF[key].name} yakın zamanda prim aldı. ${member.bonusDay + CREW.bonusCooldownDays - day} gün sonra yeniden verebilirsin.`);
  }
  // Prim ekipteki herkese verilir.
  const cost = STAFF[key].wage * CREW.bonusDays * Math.max(1, headCount(prev, key));
  if (!affordable(prev, cost)) return fail(notEnoughMoney(cost, prev.money));
  const state = cloneState(prev);
  state.crew[key] = { ...member, morale: clamp(member.morale + CREW.bonusMorale, 0, 100), bonusDay: day, lowTicks: 0 };
  state.money -= cost;
  state.ledger.wages = safe(state.ledger.wages) + cost;
  return done(state, `${STAFF[key].name} prim aldı (−${tl(cost)}): morali yükseldi.`);
}

/** Operasyon odasındaki çalışma masası sayısı. */
export function deskCount(state: Pick<GameState, 'objects'>): number {
  return state.objects.filter((o) => o.type === 'desk').length;
}

/** Bakım teknisyenini önleyici bakım için bir rafa atar (ya da `null` ile atamayı kaldırır). */
export function assignTechnician(prev: GameState, rackId: number | null): ActionResult {
  if (!hasStaff(prev, 'teknisyen')) return fail('Önce bir Bakım Teknisyeni işe al.');
  const state = cloneState(prev);
  if (rackId === null) {
    state.techRackId = null;
    return done(state, 'Teknisyenin raf ataması kaldırıldı.');
  }
  const rack = state.objects.find((o) => o.id === rackId && objectDef(o.type)?.kind === 'rack');
  if (!rack) return fail('Teknisyen yalnızca bir rafa atanabilir.');
  state.techRackId = rackId;
  return done(state, `Bakım teknisyeni ${objectLabel(rack)} rafına atandı: bu raftaki parçalar yarı hızda yıpranır.`);
}

/** Rafın ağ kablosunu elle bir anahtara takar; `null` otomatik bağlantıya döner. */
export function setRackUplink(prev: GameState, rackId: number, switchId: number | null): ActionResult {
  const state = cloneState(prev);
  const rack = state.objects.find((o) => o.id === rackId && objectDef(o.type)?.kind === 'rack');
  if (!rack) return fail('Kablo yalnızca bir raftan çekilebilir.');
  if (switchId === null) {
    delete rack.uplink;
    return done(state, `${objectLabel(rack)} yeniden en yakın boş anahtara kendiliğinden bağlanıyor.`);
  }
  const sw = state.objects.find((o) => o.id === switchId && objectDef(o.type)?.kind === 'switch');
  if (!sw) return fail('Bu anahtar artık yok.');
  rack.uplink = switchId;
  if (networkSummary(state.objects, state.net).links[rackId] !== switchId) {
    return fail(`${objectLabel(sw)} üzerinde boş giriş yok. Önce başka bir rafı bu anahtardan ayır ya da daha büyük bir anahtar koy.`);
  }
  return done(state, `${objectLabel(rack)} kablosu ${objectLabel(sw)} anahtarına takıldı.`);
}

/** Gelen kutusundaki tüm mesajları okundu işaretler. */
export function markInboxRead(prev: GameState): ActionResult {
  if (!prev.inbox.some((m) => !m.read)) return fail('Okunmamış mesaj yok.');
  const state = cloneState(prev);
  for (const m of state.inbox) m.read = true;
  return done(state, 'Mesajlar okundu olarak işaretlendi.');
}

/**
 * Bir şikâyeti yanıtlar. `ozur`: bedava, memnuniyeti biraz toparlar. `indirim`: günlük gelirin bir kısmı iade edilir,
 * memnuniyet belirgin biçimde yükselir.
 */
export function respondComplaint(prev: GameState, messageId: number, reply: string): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  if (reply !== 'ozur' && reply !== 'indirim') return fail('Bilinmeyen yanıt türü.');
  const original = prev.inbox.find((m) => m.id === messageId && m.kind === 'sikayet');
  if (!original) return fail('Bu şikâyet artık yok.');
  if (original.reply !== 'bekliyor') return fail('Bu şikâyet zaten kapanmış.');
  const state = cloneState(prev);
  const message = state.inbox.find((m) => m.id === messageId);
  const contract = state.contracts.find((c) => c.id === original.contractId);
  if (!message) return fail('Bu şikâyet artık yok.');
  if (!contract) {
    message.reply = 'yanitsiz';
    message.read = true;
    return done(state, `${message.from} ile sözleşme sona ermiş; şikâyet kapatıldı.`);
  }
  message.read = true;
  if (reply === 'ozur') {
    message.reply = 'ozur';
    contract.satisfaction = clamp(contract.satisfaction + CUSTOMER_RULES.apologyBoost, 0, 100);
    return done(state, `${message.person} arandı ve özür dilendi: ${contract.customer} biraz yatıştı.`);
  }
  const cost = contract.dailyIncome * CUSTOMER_RULES.discountRatio;
  if (!affordable(state, cost)) return fail(notEnoughMoney(cost, state.money));
  message.reply = 'indirim';
  state.money -= cost;
  state.ledger.penalties += cost;
  contract.satisfaction = clamp(contract.satisfaction + CUSTOMER_RULES.discountBoost, 0, 100);
  return done(state, `${contract.customer} için ${tl(cost)} indirim yapıldı: memnuniyet belirgin biçimde toparlandı.`);
}

/** Bir araştırma konusunu başlatır: bedeli peşin kesilir, süresi dolunca etkisi kalıcı olur. */
export function startResearch(prev: GameState, id: string): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const reason = researchBlocker(prev, id);
  if (reason) return fail(reason);
  const def = researchDef(id);
  if (!def) return fail('Bilinmeyen araştırma konusu.');
  if (!affordable(prev, def.cost)) return fail(notEnoughMoney(def.cost, prev.money));
  const state = cloneState(prev);
  state.research.active = { id: def.id, startMinute: state.minute, endMinute: state.minute + def.days * 1440 };
  state.money -= def.cost;
  state.ledger.purchases += def.cost;
  const text = `Araştırma başladı: ${def.name} (−${tl(def.cost)}). ${def.days} günde tamamlanacak.`;
  pushLog(state, 'info', text);
  return done(state, text);
}

/** Kilitli bir odayı (örneğin ikinci sunucu salonunu) satın alarak açar. */
export function unlockRoom(prev: GameState, roomId: string): ActionResult {
  const stop = blocked(prev);
  if (stop) return fail(stop);
  const room = ROOMS.find((r) => r.id === roomId);
  if (!room || room.price === undefined) return fail('Bu oda satın alınamaz.');
  if (!lockedRooms(prev).includes(roomId)) return fail(`${room.name} zaten açık.`);
  if (!affordable(prev, room.price)) return fail(notEnoughMoney(room.price, prev.money));
  const state = cloneState(prev);
  state.unlocked = [...state.unlocked, roomId];
  state.money -= room.price;
  state.ledger.purchases += room.price;
  const text = `${room.name} açıldı (−${tl(room.price)}). ${room.hint}`;
  pushLog(state, 'success', text);
  return done(state, text);
}
