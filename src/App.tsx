import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import { CONFIG, DIFFICULTIES, DIFFICULTY_IDS, FLOOR_NAMES, floorOf, OBJECTS, roomFloor, ROOMS, roomsFor, type Difficulty, type ObjectTypeId } from './sim/config';
import {
  acceptMission, acceptOffer, assignTechnician, callTechnician, fireStaff, giveStaffBonus, hireStaff, markInboxRead, respondComplaint, setRackUplink, setStaffPay, setStaffShift, startResearch, unlockRoom, declineMission, deleteTemplate, diagnose, fillRack, installBuild, installTemplate,
  keepMemento, moveObject, objectResaleValue, placeObject, refreshOffers, removeMemento, removeObject, removeServer, repairServer, replacePart,
  saveTemplate, setAllCoolers, setCompany, setIspPlan, setRackPower, setSettings, toggleObject, toggleServer,
} from './sim/actions';
import { companyHex } from './sim/company';
import type { GameMode } from './sim/types';
import type { BuildParts } from './sim/catalog';
import { Ambience } from './audio/ambience';
import { cueForAction, cuesForEvents, cuesForInbox, sirenFor, type SoundCue } from './audio/cues';
import { desktopUpdate, type AutoUpdateState } from './game/desktop';
import { BuilderModal } from './ui/Servers';
import { CompanyModal, FacilityModal, FaultsModal, NetworkModal } from './ui/Systems';
import { HazardBanner, InboxModal, ProgressModal, ResearchModal } from './ui/Extras';
import { CAREER_STAGES, stageBrief } from './sim/progress';
import { createNewGame, dayOf, objectLabel } from './sim/engine';
import { createScenarioGame } from './sim/scenario-setup';
import { findScenario, SCENARIOS } from './sim/scenarios';
import { kw, money, percent, signedMoney, temp } from './sim/format';
import { canAfford } from './sim/num';
import { parseSave, serializeSave } from './sim/save';
import { HEAT_STOPS, TEMP_BAND_LABEL } from './sim/thermal';
import type { ActionResult, DayReport, GameState, PlacedObject, Rot, Severity } from './sim/types';
import { GameStore, type Speed } from './game/store';
import { ALL_SLOTS, chooseSaveSlot, deleteSlot, isManualSlot, readPrefs, readSlot, recordScenario, SLOT_LABEL, writePrefs, writeSlot, type Slot, type ThemeId } from './game/storage';
import type { Quality, SceneView } from './three/SceneView';
import { BottomBar } from './ui/BottomBar';
import { BuildPanel, objectFacts } from './ui/BuildPanel';
import { Confirm, Key, Modal, Toasts, type Toast } from './ui/common';
import { ContractsModal } from './ui/ContractsModal';
import { DetailPanel } from './ui/DetailPanel';
import { FinanceModal } from './ui/FinanceModal';
import { IconCheck, IconClose, IconRotate, IconWarn } from './ui/icons';
import { LogModal, MenuModal, SlotList, type SlotInfo } from './ui/MenuModal';
import { TopBar } from './ui/TopBar';
import { GuideModal, Tutorial } from './ui/Tutorial';
import { guideSteps, type GuideAction } from './game/guide';
import type { ModalKind, Placement, UiActions } from './ui/types';
import { Viewport } from './ui/Viewport';

type Dialog =
  | { kind: 'start' }
  | { kind: 'remove'; id: number }
  | { kind: 'newGame' }
  | { kind: 'scenario'; title: string; result: 'kazanildi' | 'kaybedildi'; day: number }
  | { kind: 'overwrite'; slot: Slot }
  | { kind: 'deleteSave'; slot: Slot }
  | { kind: 'won' }
  | { kind: 'bankrupt' }
  | null;

interface HotApi {
  snapshot?: (fn: () => unknown) => void;
  data?: unknown;
}

function hotApi(): HotApi | undefined {
  return (window as unknown as { claude?: { hot?: HotApi } }).claude?.hot;
}

function randomSeed(): number {
  return ((Date.now() % 0x7fffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0;
}

function readSlots(): SlotInfo[] {
  return ALL_SLOTS.map((slot) => ({ slot, read: readSlot(slot) }));
}

interface Boot {
  store: GameStore;
  dialog: Dialog;
}

/** Açılış: sayfa yenilenmeden gelen durum varsa onu, yoksa yeni oyunu kurar; kayıt varsa sorar. */
function boot(): Boot {
  const hot = hotApi()?.data as { save?: string } | undefined;
  if (hot && typeof hot.save === 'string') {
    const restored = parseSave(hot.save);
    if (restored.ok) return { store: new GameStore(restored.state), dialog: null };
  }
  const store = new GameStore(createNewGame(randomSeed()));
  const hasSaves = readSlots().some((s) => s.read.status !== 'empty');
  return { store, dialog: hasSaves ? { kind: 'start' } : null };
}

let toastId = 1;

export function App(): ReactElement {
  const [{ store, dialog: bootDialog }] = useState(boot);
  const { state, snap, speed } = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const [prefs] = useState(readPrefs);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** Sahnede gösterilen kat. */
  const [floor, setFloor] = useState(0);
  const [hoverId, setHoverId] = useState<number | null>(null);
  const [grid, setGrid] = useState(prefs.grid);
  const [heat, setHeat] = useState(prefs.heat);
  const [quality, setQuality] = useState<Quality>(prefs.quality);
  const [tutorialHidden, setTutorialHidden] = useState(prefs.tutorialHidden);
  const [guideSkipped, setGuideSkipped] = useState<string[]>(prefs.guideSkipped);
  const [scenarioBest, setScenarioBest] = useState<Record<string, number>>(prefs.scenarioBest);
  const [music, setMusic] = useState(prefs.music);
  const [musicVolume, setMusicVolume] = useState(prefs.musicVolume);
  const [soundVolume, setSoundVolume] = useState(prefs.soundVolume);
  const [theme, setTheme] = useState<ThemeId>(prefs.theme);
  const [modal, setModal] = useState<ModalKind>(null);
  const [financeDay, setFinanceDay] = useState<number | null>(null);
  const [dialog, setDialog] = useState<Dialog>(bootDialog);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [dayCard, setDayCard] = useState<DayReport | null>(null);
  const [slots, setSlots] = useState<SlotInfo[]>(readSlots);
  const [sheet, setSheet] = useState<'build' | 'detail' | null>(null);
  const [builderInit, setBuilderInit] = useState<{ build: BuildParts; name: string } | null>(null);
  const [sound, setSound] = useState(prefs.sound);
  const [autoUpdate, setAutoUpdate] = useState(prefs.autoUpdate);
  const [updateState, setUpdateState] = useState<AutoUpdateState | null>(null);
  /** Ses motoru her başladığında artar: ortam sesi düzeyleri yeniden uygulanır. */
  const [audioStarts, setAudioStarts] = useState(0);
  const [newName, setNewName] = useState('Servercore Veri Merkezi');
  const [newMode, setNewMode] = useState<GameMode>('kariyer');
  const [newDifficulty, setNewDifficulty] = useState<Difficulty>('normal');
  const [newScenario, setNewScenario] = useState<string>('');
  const ambience = useRef<Ambience | null>(null);

  const sceneRef = useRef<SceneView | null>(null);
  const blocking = modal !== null || dialog !== null;
  const blockingRef = useRef(blocking);
  blockingRef.current = blocking;
  const placementRef = useRef(placement);
  placementRef.current = placement;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;
  const autosaveWarned = useRef(false);
  const overlays = useMemo(() => ({ grid, heat }), [grid, heat]);

  // ------------------------------------------------------------ bildirimler

  const dismissToast = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const pushToast = useCallback((severity: Severity, text: string) => {
    const id = toastId++;
    setToasts((list) => [...list.filter((t) => t.text !== text).slice(-2), { id, severity, text }]);
    window.setTimeout(() => dismissToast(id), severity === 'danger' ? 9000 : severity === 'warn' ? 7000 : 4200);
  }, [dismissToast]);

  /** Eylemi uygular; sonucu kısa bir bildirimle gösterir. */
  const run = useCallback((action: (s: GameState) => ActionResult, quiet = false, cue: SoundCue | null = 'click'): boolean => {
    const result = store.dispatch(action);
    if (!result.ok) pushToast('warn', result.reason);
    else if (!quiet) pushToast('success', result.message);
    // Eylemin sesi: başarılıysa kendi sesi, başarısızsa hata sesi.
    const sfx = cueForAction(result.ok, cue);
    if (sfx) ambience.current?.play(sfx);
    return result.ok;
  }, [store, pushToast]);

  // ------------------------------------------------------------ oyun döngüsü

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const loop = (now: number): void => {
      const dt = Math.max(0, (now - last) / 1000);
      last = now;
      // Pencere açıkken zaman durur: oyuncu okurken para ve sıcaklık ilerlemez.
      if (!blockingRef.current) store.frame(dt);
      sceneRef.current?.render(dt);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [store]);

  useEffect(() => store.onEvents((events) => {
    for (const cue of cuesForEvents(events)) ambience.current?.play(cue);
    for (const e of events) {
      if (e.kind === 'notice') pushToast(e.severity, e.text);
      else if (e.kind === 'won') setDialog({ kind: 'won' });
      else if (e.kind === 'stage') {
        const next = CAREER_STAGES[e.index + 1];
        if (!e.final) pushToast('success', `Hedef tamamlandı: ${e.title}.${next ? ` Sıradaki hedef: ${next.title} (${stageBrief(next)}).` : ' Bütün hedefler tamam.'}`);
      } else if (e.kind === 'achievement') pushToast('success', `Başarım kazanıldı: ${e.title}.`);
      else if (e.kind === 'scenario') {
        setDialog({ kind: 'scenario', title: e.title, result: e.result, day: e.day });
        if (e.result === 'kazanildi') setScenarioBest((best: Record<string, number>) => recordScenario(best, e.id, e.day));
      }
      else if (e.kind === 'bankrupt') setDialog({ kind: 'bankrupt' });
      else if (e.kind === 'dayEnd') {
        setDayCard(e.report);
        const saved = writeSlot('auto', store.state);
        if (!saved.ok && !autosaveWarned.current) {
          autosaveWarned.current = true;
          pushToast('warn', `Otomatik kayıt yapılamadı. ${saved.error}`);
        }
        setSlots(readSlots());
      }
    }
  }), [store, pushToast]);

  useEffect(() => {
    if (!dayCard) return undefined;
    const t = window.setTimeout(() => setDayCard(null), 10000);
    return () => window.clearTimeout(t);
  }, [dayCard]);

  useEffect(() => {
    writePrefs({ grid, heat, quality, tutorialHidden, theme, sound, autoUpdate, music, musicVolume, soundVolume, guideSkipped, scenarioBest });
  }, [grid, heat, quality, tutorialHidden, theme, sound, autoUpdate, music, musicVolume, soundVolume, guideSkipped, scenarioBest]);

  // Arayüz teması kök öğeye yazılır; stil dosyası renkleri buna göre seçer.
  useEffect(() => {
    if (theme === 'gece') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
    // 3D sahnenin zemini de temaya uyar: siyah temada tam siyah.
    sceneRef.current?.setBackdrop(theme === 'siyah' ? 0x000000 : 0x060b16);
  }, [theme]);

  // Sayfa yeni sürümle yeniden yüklenirse (yayınlanmış sürümde) oyun kaldığı yerden sürer.
  useEffect(() => { hotApi()?.snapshot?.(() => ({ save: serializeSave(store.state) })); }, [store]);

  // Hata ayıklama ve otomatik testler için: tarayıcı konsolundan `__servercore` ile erişilir.
  useEffect(() => {
    (window as unknown as Record<string, unknown>).__servercore = { store, scene: () => sceneRef.current, ambience: () => ambience.current };
  }, [store]);

  // Şirket rengi rafların ışık şeridine yansır.
  useEffect(() => { sceneRef.current?.setAccent(parseInt(companyHex(state.company.color).slice(1), 16)); }, [state.company.color]);

  // Ortam sesi: çalışan cihaz sayısını, güç durumunu ve jeneratörü izler.
  useEffect(() => {
    if (!sound) return;
    ambience.current?.update({
      running: snap.runningServers, coolers: state.objects.filter((o) => OBJECTS[o.type].kind === 'cooler' && o.enabled).length,
      powerFactor: snap.power.factor, generator: snap.power.generatorRunning, paused: speed === 0,
    });
  }, [sound, audioStarts, snap.runningServers, snap.power.factor, snap.power.generatorRunning, speed, state.objects]);
  useEffect(() => () => ambience.current?.stop(), []);
  // Katlar: sahne tek katı gösterir. Başka kattaki bir nesne seçilince (arıza listesi, uyarı) o kata geçilir.
  useEffect(() => { sceneRef.current?.setFloor(floor); }, [floor]);
  useEffect(() => {
    if (selectedId === null) return;
    const target = store.state.objects.find((o) => o.id === selectedId);
    if (target) setFloor(floorOf(target.x));
  }, [selectedId, store]);
  const changeFloor = useCallback((next: number) => {
    setFloor((current: number) => {
      const to = Math.max(0, Math.min(CONFIG.floors - 1, next));
      if (to !== current) {
        setSelectedId(null);
        ambience.current?.play('floor');
      }
      return to;
    });
  }, []);
  const cycleFloor = useCallback(() => {
    setFloor((current: number) => (current + 1) % CONFIG.floors);
    setSelectedId(null);
    ambience.current?.play('floor');
  }, []);
  // Masaüstü sürümü: yeni sürüm kendiliğinden indirilir, oyun kapanınca kurulur. Kapalıysa yalnızca haber verilir.
  const updateTold = useRef('');
  useEffect(() => {
    const bridge = desktopUpdate();
    if (!bridge) return undefined;
    let alive = true;
    const seen = (st: AutoUpdateState): void => {
      if (!alive) return;
      setUpdateState(st);
      if (st.phase === 'ready' && updateTold.current !== st.version) {
        updateTold.current = st.version;
        pushToast('success', `Sürüm ${st.version} indirildi. Oyunu kapatınca kendiliğinden kurulur; hemen kurmak için Menü'deki "Sürüm ve güncelleme" bölümünü kullan.`);
      }
    };
    const off = bridge.onState?.(seen);
    if (autoUpdate && bridge.auto) void bridge.auto().then(seen).catch(() => undefined);
    else {
      void bridge.check()
        .then((r) => { if (alive && r.ok && r.newer) pushToast('info', `Yeni sürüm var: ${r.latest}. Menüdeki "Sürüm ve güncelleme" bölümünden kurabilirsin.`); })
        .catch(() => undefined);
    }
    return () => { alive = false; off?.(); };
  }, [pushToast, autoUpdate]);
  // Ses açık geldiyse ilk tıklamada ya da tuşta başlar: tarayıcılar sesi ancak kullanıcı etkileşiminden sonra çalar.
  useEffect(() => {
    if (!(sound || music) || ambience.current?.active) return undefined;
    const start = (): void => {
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('keydown', start);
      ambience.current ??= new Ambience();
      if (ambience.current.start()) setAudioStarts((n: number) => n + 1);
    };
    window.addEventListener('pointerdown', start);
    window.addEventListener('keydown', start);
    return () => {
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('keydown', start);
    };
  }, [sound, music]);
  // Ses ve müzik düzeyleri ayrı ayarlanır; ikisi de kapalıysa ses motoru durur.
  useEffect(() => {
    if (!sound && !music) { ambience.current?.stop(); return; }
    ambience.current?.setVolumes(sound ? soundVolume : 0, music ? musicVolume : 0);
  }, [sound, music, soundVolume, musicVolume, audioStarts]);
  // Müziğin ruh hâli oyunun durumunu izler: tehlikede gerilir, gece sakinleşir, yoğun işte hareketlenir.
  const musicHour = Math.floor(snap.minuteOfDay / 60);
  const musicBusy = snap.load >= 0.75;
  useEffect(() => {
    ambience.current?.setMusic({
      outage: snap.power.outage, hazard: snap.hazard !== null, alerts: snap.alertCount, hour: musicHour, load: musicBusy ? 1 : 0,
      contracts: state.contracts.length, seed: state.runId, paused: speed === 0,
    });
  }, [audioStarts, snap.power.outage, snap.hazard, snap.alertCount, musicHour, musicBusy, state.contracts.length, state.runId, speed]);
  /** Ayarlardan ses ya da müzik açılınca ses motorunu başlatır (tıklama bir kullanıcı etkileşimidir). */
  const startAudio = (): void => {
    ambience.current ??= new Ambience();
    if (ambience.current.active) return;
    if (ambience.current.start()) setAudioStarts((n: number) => n + 1);
    else pushToast('warn', 'Bu tarayıcı ses üretimini desteklemiyor.');
  };
  // Yangın sireni: yangın sürerken çalar; oyun duraklatılınca susar.
  useEffect(() => {
    ambience.current ??= new Ambience();
    ambience.current.setSiren(sound && speed !== 0 && sirenFor(snap.hazard));
  }, [sound, speed, snap.hazard]);
  // Müşteri mesajı bildirimi: yalnızca oyun sürerken gelen yeni mesajlar ses çıkarır (kayıt yüklemek çıkarmaz).
  const inboxSeen = useRef({ runId: state.runId, id: state.inbox.reduce((max: number, m) => Math.max(max, m.id), 0) });
  useEffect(() => {
    const top = state.inbox.reduce((max: number, m) => Math.max(max, m.id), 0);
    if (inboxSeen.current.runId === state.runId) for (const cue of cuesForInbox(inboxSeen.current.id, state.inbox)) ambience.current?.play(cue);
    inboxSeen.current = { runId: state.runId, id: top };
  }, [state.inbox, state.runId]);

  // Seçili nesne silindiyse seçimi bırak.
  useEffect(() => {
    if (selectedId !== null && !state.objects.some((o) => o.id === selectedId)) setSelectedId(null);
  }, [state.objects, selectedId]);

  // ------------------------------------------------------------ eylemler

  const actions = useMemo<UiActions>(() => ({
    startPlacement(type: ObjectTypeId) {
      const def = OBJECTS[type];
      if (!canAfford(store.state.money, def.price)) {
        pushToast('warn', `${def.name} için yeterli paran yok: ${money(def.price)} gerekli, kasada ${money(Math.max(0, store.state.money))} var.`);
        return;
      }
      setPlacement({ type, rot: 0 });
      setSelectedId(null);
      setSheet(null);
      sceneRef.current?.focus();
    },
    cancelPlacement() { setPlacement(null); },
    rotatePlacement() { setPlacement((p) => (p ? { ...p, rot: ((p.rot + 1) % 4) as Rot } : p)); },
    select(id) {
      setSelectedId(id);
      if (id !== null) {
        setPlacement(null);
        setSheet('detail');
      }
    },
    installTemplate(rackId, ref) { run((s) => installTemplate(s, rackId, ref), false, 'buy'); },
    fillRack(rackId, ref) { run((s) => fillRack(s, rackId, ref), false, 'buy'); },
    installBuild(rackId, build, name) { if (run((s) => installBuild(s, rackId, build, name), false, 'buy')) setModal(null); },
    saveTemplate(name, build) { run((s) => saveTemplate(s, name, build)); },
    deleteTemplate(id) { run((s) => deleteTemplate(s, id)); },
    keepMemento(rackId, serverId) { run((s) => keepMemento(s, rackId, serverId)); },
    removeMemento(index) { run((s) => removeMemento(s, index)); },
    setRackPower(rackId, enabled) { run((s) => setRackPower(s, rackId, enabled)); },
    replacePart(rackId, serverId, part) { run((s) => replacePart(s, rackId, serverId, part)); },
    diagnose(incidentId, serverId, part) { run((s) => diagnose(s, incidentId, serverId, part)); },
    callTechnician(incidentId) { run((s) => callTechnician(s, incidentId)); },
    setAllCoolers(enabled) { run((s) => setAllCoolers(s, enabled)); },
    setIspPlan(planId) { run((s) => setIspPlan(s, planId), false, 'buy'); },
    acceptMission() { run((s) => acceptMission(s), false, 'sign'); },
    declineMission() { run((s) => declineMission(s)); },
    setCompany(patch) { run((s) => setCompany(s, patch)); },
    hireStaff(role) { run((s) => hireStaff(s, role), false, 'sign'); },
    unlockRoom(roomId) { run((s) => unlockRoom(s, roomId), false, 'buy'); },
    assignTechnician(rackId) { run((s) => assignTechnician(s, rackId)); },
    setRackUplink(rackId, switchId) { run((s) => setRackUplink(s, rackId, switchId)); },
    inspectServer(rackId, serverId) {
      const server = store.state.objects.find((o) => o.id === rackId)?.servers.find((x) => x.id === serverId);
      if (!server?.spec.build) {
        pushToast('info', 'Bu sunucu eski bir kayıttan geliyor; parça listesi tutulmadığı için kasası incelenemiyor.');
        return;
      }
      setBuilderInit({ build: server.spec.build, name: server.spec.name });
      setModal('builder');
    },
    fireStaff(role) { run((s) => fireStaff(s, role)); },
    setStaffPay(role, level) { run((s) => setStaffPay(s, role, level)); },
    setStaffShift(role, shift) { run((s) => setStaffShift(s, role, shift)); },
    giveStaffBonus(role) { run((s) => giveStaffBonus(s, role)); },
    startResearch(id) { run((s) => startResearch(s, id), false, 'research'); },
    respondComplaint(messageId, reply) { run((s) => respondComplaint(s, messageId, reply)); },
    markInboxRead() { if (store.state.inbox.some((m) => !m.read)) store.dispatch((s) => markInboxRead(s)); },
    setSettings(patch) { run((s) => setSettings(s, patch), true); },
    removeServer(rackId, serverId) { run((s) => removeServer(s, rackId, serverId)); },
    toggleServer(rackId, serverId) { run((s) => toggleServer(s, rackId, serverId)); },
    repairServer(rackId, serverId) { run((s) => repairServer(s, rackId, serverId)); },
    toggleObject(id) { run((s) => toggleObject(s, id)); },
    requestRemove(id) { setDialog({ kind: 'remove', id }); },
    startMove(id) {
      const obj = store.state.objects.find((o) => o.id === id);
      if (!obj) return;
      setPlacement({ type: obj.type, rot: obj.rot, moveId: id });
      setSheet(null);
      sceneRef.current?.focus();
    },
    acceptOffer(offerId) { run((s) => acceptOffer(s, offerId), false, 'sign'); },
    refreshOffers() { run((s) => refreshOffers(s)); },
    open(kind) {
      setFinanceDay(null);
      setBuilderInit(null);
      setModal(kind);
      if (kind === 'menu') setSlots(readSlots());
    },
    setSpeed(next: Speed) {
      if (store.state.flags.bankrupt && next !== 0) {
        pushToast('warn', 'Tesis iflas etti; zaman ilerlemez. Menüden yeni oyun başlat ya da kayıt yükle.');
        return;
      }
      store.setSpeed(next);
    },
    toggleGrid() { setGrid((v) => !v); },
    toggleHeat() { setHeat((v) => !v); },
    resetCamera() { sceneRef.current?.resetCamera(); },
  }), [store, run, pushToast]);

  const handlePlace = useCallback((type: ObjectTypeId, x: number, z: number, rot: Rot) => {
    const moving = placementRef.current?.moveId;
    if (moving !== undefined) {
      if (run((s) => moveObject(s, moving, x, z, rot), false, 'place')) {
        setPlacement(null);
        setSelectedId(moving);
        setSheet('detail');
      }
      return;
    }
    const before = store.state.nextId;
    const ok = run((s) => placeObject(s, type, x, z, rot), false, 'place');
    if (!ok) return;
    if (OBJECTS[type].kind === 'decor') return; // Kablo kanalı art arda döşenebilsin.
    setPlacement(null);
    setSelectedId(before);
    setSheet('detail');
  }, [store, run]);

  const handleCancel = useCallback(() => {
    if (placementRef.current) setPlacement(null);
    else setSelectedId(null);
  }, []);

  const startNewGame = useCallback(() => {
    const companyName = newName.trim() || 'Servercore Veri Merkezi';
    // Senaryo seçildiyse mod ve zorluk senaryodan gelir.
    store.replace(findScenario(newScenario)
      ? createScenarioGame(randomSeed(), newScenario, { companyName })
      : createNewGame(randomSeed(), { mode: newMode, difficulty: newDifficulty, companyName }));
    setPlacement(null);
    setSelectedId(null);
    setFloor(0);
    setDayCard(null);
    setToasts([]);
    setModal(null);
    setDialog(null);
    setTutorialHidden(false);
    setGuideSkipped([]);
    sceneRef.current?.resetCamera();
  }, [store, newMode, newDifficulty, newName, newScenario]);

  const doSave = useCallback((slot: Slot) => {
    const saved = writeSlot(slot, store.state);
    setSlots(readSlots());
    if (saved.ok) pushToast('success', `${SLOT_LABEL[slot]} yuvasına kaydedildi: Gün ${dayOf(store.state.minute)}, ${money(store.state.money)}.`);
    else pushToast('danger', saved.error);
    setDialog(null);
  }, [store, pushToast]);

  /** Yuva verilmezse oyunun kendi yuvasına, o yoksa ilk boş yuvaya kaydeder. */
  const requestSave = useCallback((slot?: Slot) => {
    const all = readSlots();
    const target = slot ?? chooseSaveSlot(all, store.state.runId);
    if (target === null) {
      setSlots(all);
      pushToast('warn', 'Bütün kayıt yuvaları başka oyunlarla dolu. Menüdeki listeden üzerine yazılacak yuvayı seç.');
      return;
    }
    const read = all.find((s) => s.slot === target)?.read;
    // Yuvada başka bir oyunun kaydı varsa üzerine yazmadan önce sor.
    if (read?.status === 'ok' && read.state.runId !== store.state.runId) setDialog({ kind: 'overwrite', slot: target });
    else doSave(target);
  }, [store, doSave, pushToast]);

  const loadSlot = useCallback((slot: Slot) => {
    const read = readSlot(slot);
    if (read.status !== 'ok') {
      setSlots(readSlots());
      pushToast('danger', read.status === 'corrupt' ? `${SLOT_LABEL[slot]} yüklenemedi. ${read.error}` : `${SLOT_LABEL[slot]} boş.`);
      return;
    }
    store.replace(read.state);
    setPlacement(null);
    setSelectedId(null);
    setFloor(0);
    setDayCard(null);
    setToasts([]);
    setModal(null);
    setDialog(read.state.flags.bankrupt ? { kind: 'bankrupt' } : null);
    pushToast('success', `${SLOT_LABEL[slot]} yüklendi: Gün ${dayOf(read.state.minute)}, ${money(read.state.money)}. Zaman duraklatıldı.`);
  }, [store, pushToast]);

  const doRemoveSlot = useCallback((slot: Slot) => {
    deleteSlot(slot);
    setSlots(readSlots());
    setDialog((d: Dialog) => (d?.kind === 'deleteSave' ? null : d));
    pushToast('info', `${SLOT_LABEL[slot]} silindi.`);
  }, [pushToast]);

  /** Sağlam bir kayıt silinmeden önce sorulur; bozuk kayıt doğrudan silinir. */
  const removeSlot = useCallback((slot: Slot) => {
    if (readSlot(slot).status === 'ok') setDialog({ kind: 'deleteSave', slot });
    else doRemoveSlot(slot);
  }, [doRemoveSlot]);

  // ------------------------------------------------------------ klavye

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (blockingRef.current) return; // Pencereler kendi tuşlarını yönetir.
      const target = e.target;
      const tag = target instanceof HTMLElement ? target.tagName : '';
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (typing) return;
      const onControl = tag === 'BUTTON' || tag === 'A';
      const key = e.key.length === 1 ? e.key.toLocaleLowerCase('tr-TR') : e.key;
      if (key === 'Escape') {
        if (placementRef.current) setPlacement(null);
        else if (selectedRef.current !== null) setSelectedId(null);
        return;
      }
      if (key === ' ' && onControl) return; // Boşluk, odaktaki düğmeyi çalıştırır.
      switch (key) {
        case ' ': actions.setSpeed(store.getSnapshot().speed === 0 ? 1 : 0); break;
        case '1': actions.setSpeed(1); break;
        case '2': actions.setSpeed(2); break;
        case '3': actions.setSpeed(4); break;
        case 'r': if (placementRef.current) actions.rotatePlacement(); else return; break;
        case 'g': actions.toggleGrid(); break;
        case 'h': actions.toggleHeat(); break;
        case 'c': actions.open('contracts'); break;
        case 'f': actions.open('finance'); break;
        case 'm': actions.open('menu'); break;
        case 'n': actions.open('network'); break;
        case 't': actions.open('facility'); break;
        case 'a': actions.open('research'); break;
        case 'p': actions.open('inbox'); break;
        case 'b': actions.open('progress'); break;
        case 'y': actions.open('guide'); break;
        case 'k': cycleFloor(); break;
        case 'Delete':
        case 'Backspace':
          if (selectedRef.current !== null) actions.requestRemove(selectedRef.current); else return;
          break;
        default: return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, store]);

  // ------------------------------------------------------------ türetilmiş

  const selected: PlacedObject | null = state.objects.find((o) => o.id === selectedId) ?? null;
  const selectedRackId = selected && OBJECTS[selected.type].kind === 'rack' ? selected.id : null;
  const hovered = hoverId !== null && hoverId !== selectedId ? state.objects.find((o) => o.id === hoverId) : undefined;
  const steps = guideSteps(state, { speed, selectedRackId, floor, nominalCpu: snap.nominal.cpu });
  const runGuideAction = (action: GuideAction): void => {
    if (action.kind === 'place') {
      // Nesnenin kurulabildiği oda zemin kattadır; rehber oyuncuyu oraya götürür.
      if (floor !== 0) changeFloor(0);
      actions.startPlacement(action.type);
    } else if (action.kind === 'open') actions.open(action.modal);
    else if (action.kind === 'select') actions.select(action.id);
    else if (action.kind === 'builder') { actions.select(action.rackId); setBuilderInit(null); setModal('builder'); }
    else if (action.kind === 'floor') changeFloor(action.floor);
    else actions.setSpeed(1);
  };
  const removing = dialog?.kind === 'remove' ? state.objects.find((o) => o.id === dialog.id) : undefined;
  const placingDef = placement ? OBJECTS[placement.type] : null;
  // Bu oyunun elle kaydı (varsa) ve üzerine yazılması / silinmesi istenen yuva.
  const pickedScenario = findScenario(newScenario);
  const ownSave = slots.find((s) => isManualSlot(s.slot) && s.read.status === 'ok' && s.read.state.runId === state.runId);
  const askedSlot = dialog?.kind === 'overwrite' || dialog?.kind === 'deleteSave' ? slots.find((s) => s.slot === dialog.slot) : undefined;

  const hoverText = (obj: PlacedObject): string => {
    const def = OBJECTS[obj.type];
    if (def.kind === 'rack') {
      const info = snap.racks[obj.id];
      return `${info?.usedSlots ?? 0}/${info?.slots ?? 0} yuva · ${temp(info?.temp ?? CONFIG.thermal.ambient)} · ${TEMP_BAND_LABEL[info?.band ?? 'ideal']}`;
    }
    if (def.kind === 'cooler') return obj.enabled ? `Açık · ${kw((def.coolingKw ?? 0) * snap.power.factor)} soğutma` : 'Kapalı';
    return objectFacts(def);
  };

  return (
    <div className={`app${sheet ? ` sheet-${sheet}` : ''}`} data-day={snap.day}>
      <TopBar state={state} snap={snap} actions={actions} />

      <BuildPanel state={state} placement={placement} selectedRackId={selectedRackId} grid={grid} heat={heat} actions={actions} />

      <Viewport
        state={state} snap={snap} placement={placement} selectedId={selectedId} overlays={overlays} quality={quality}
        sceneRef={sceneRef} onPlace={handlePlace} onSelect={actions.select} onHover={setHoverId} onCancel={handleCancel}
        hasTutorial={!tutorialHidden}
      >
        <div className="overlay overlay-tl">
          {!tutorialHidden && (
            <Tutorial
              state={state} snap={snap} steps={steps} skipped={guideSkipped} onAction={runGuideAction}
              onSkip={(id) => setGuideSkipped((list: string[]) => (list.includes(id) ? list : [...list, id]))}
              onOpenGuide={() => actions.open('guide')} onHide={() => setTutorialHidden(true)}
            />
          )}
        </div>

        {heat && (
          <div className="overlay overlay-tr legend" aria-label="Isı haritası renk skalası">
            <strong>Isı haritası</strong>
            <div className="legend-bar" style={{ background: `linear-gradient(90deg, ${HEAT_STOPS.map((s) => `rgb(${s.rgb.join(',')})`).join(', ')})` }} />
            <div className="legend-ticks">{HEAT_STOPS.map((s) => <span key={s.t}>{s.label}</span>)}</div>
            <p>Mavi serin, yeşil ideal, sarıdan itibaren sunucular yavaşlar, kırmızıda yıpranır.</p>
          </div>
        )}

        <HazardBanner state={state} snap={snap} />

        <div className="overlay overlay-lc floors" role="radiogroup" aria-label="Kat">
          {FLOOR_NAMES.map((name, i) => i).reverse().map((i) => {
            const closed = ROOMS.filter((r) => roomFloor(r) === i).every((r) => r.price !== undefined && !state.unlocked.includes(r.id));
            return (
              <button
                key={i} type="button" role="radio" aria-checked={floor === i} className={`floor-btn${floor === i ? ' is-on' : ''}`} data-floor={i}
                title={closed ? `${FLOOR_NAMES[i]}: odaları henüz satın alınmadı (Tesis penceresi). Kısayol: K` : `${FLOOR_NAMES[i]}. Kısayol: K`}
                onClick={() => changeFloor(i)}
              >
                <strong>{i === 0 ? 'Z' : i}</strong>
                <span>{FLOOR_NAMES[i]}{closed ? ' · kapalı' : ''}</span>
              </button>
            );
          })}
        </div>

        {hovered && !placement && (
          <div className="overlay overlay-bl hover-chip" aria-hidden="true">
            <strong>{objectLabel(hovered)}</strong>
            <span>{hoverText(hovered)}</span>
          </div>
        )}

        {placement && placingDef && (
          <div className="overlay overlay-bc placing" role="status">
            <div className="placing-main">
              <strong>{placement.moveId !== undefined ? `Taşınıyor: ${placingDef.name}` : placingDef.name}</strong>
              <span>{placement.moveId !== undefined ? 'Ücretsiz' : money(placingDef.price)} · {placement.rot % 2 === 1 ? `${placingDef.d}×${placingDef.w}` : `${placingDef.w}×${placingDef.d}`} kare · {objectFacts(placingDef)}</span>
              <span className="placing-help">{placement.moveId !== undefined ? 'Yeni yerini seç: yeşil kareye tıkla.' : 'Yeşil kareye tıkla.'} Kırmızı: alan dolu, duvar ya da yanlış oda.{placingDef.kind !== 'decor' ? ` Yeri: ${roomsFor(placingDef.kind).map((r) => r.name).join(', ')}.` : ''}</span>
            </div>
            <button type="button" className="btn btn-xs" onClick={actions.rotatePlacement}><IconRotate /> Döndür <Key>R</Key></button>
            <button type="button" className="btn btn-xs" onClick={actions.cancelPlacement}><IconClose /> Vazgeç <Key>Esc</Key></button>
          </div>
        )}

        {dayCard && (
          <section className="overlay overlay-br daycard" aria-label={`Gün ${dayCard.day} özeti`} role="status">
            <header>
              <h2>Gün {dayCard.day} bitti</h2>
              <button type="button" className="icon-btn icon-btn-sm" onClick={() => setDayCard(null)} aria-label="Özeti kapat"><IconClose /></button>
            </header>
            <dl>
              <div><dt>Gelir</dt><dd className="pos">{signedMoney(dayCard.income + dayCard.bonuses)}</dd></div>
              <div><dt>Elektrik</dt><dd className="neg">{signedMoney(-(dayCard.electricityServers + dayCard.electricityCooling))}</dd></div>
              <div><dt>Bakım ve sabit gider</dt><dd className="neg">{signedMoney(-(dayCard.maintenance + dayCard.facility))}</dd></div>
              {dayCard.penalties + dayCard.repairs + dayCard.fees > 0 && (
                <div><dt>Ceza, onarım, ücret</dt><dd className="neg">{signedMoney(-(dayCard.penalties + dayCard.repairs + dayCard.fees))}</dd></div>
              )}
              <div className="daycard-total"><dt>İşletme neti</dt><dd className={dayCard.operatingNet < 0 ? 'neg' : 'pos'}>{signedMoney(dayCard.operatingNet)}</dd></div>
              {dayCard.purchases - dayCard.resale !== 0 && (
                <div><dt>Yatırım</dt><dd>{signedMoney(dayCard.resale - dayCard.purchases)}</dd></div>
              )}
              <div><dt>Hizmet ortalaması</dt><dd>{percent(dayCard.avgService)}</dd></div>
            </dl>
            <button type="button" className="btn btn-xs btn-block" onClick={() => { setFinanceDay(dayCard.day); setModal('finance'); setDayCard(null); }}>
              Ayrıntılı rapor
            </button>
          </section>
        )}

        <Toasts items={toasts} onDismiss={dismissToast} />

        <div className="sheet-tabs" role="group" aria-label="Paneller">
          <button type="button" className={`btn btn-xs${sheet === 'build' ? ' is-active' : ''}`} aria-pressed={sheet === 'build'} onClick={() => setSheet(sheet === 'build' ? null : 'build')}>Satın al</button>
          <button type="button" className={`btn btn-xs${sheet === 'detail' ? ' is-active' : ''}`} aria-pressed={sheet === 'detail'} onClick={() => setSheet(sheet === 'detail' ? null : 'detail')}>{selected ? 'Seçili nesne' : 'Özet'}</button>
        </div>
      </Viewport>

      <DetailPanel state={state} snap={snap} selected={selected} actions={actions} />

      <BottomBar state={state} snap={snap} speed={speed} actions={actions} />

      {modal === 'contracts' && <ContractsModal state={state} snap={snap} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'finance' && <FinanceModal state={state} snap={snap} focusDay={financeDay} onClose={() => setModal(null)} />}
      {modal === 'log' && <LogModal state={state} onClose={() => setModal(null)} />}
      {modal === 'menu' && (
        <MenuModal
          slots={slots} quality={quality} canSave={!state.flags.bankrupt}
          onSave={() => requestSave()} onSaveTo={requestSave} onLoad={loadSlot} onDelete={removeSlot}
          onBeforeUpdate={() => { if (!state.flags.bankrupt) writeSlot('auto', store.state); }}
          autoUpdate={autoUpdate} onAutoUpdate={setAutoUpdate} updateState={updateState}
          onNewGame={() => setDialog({ kind: 'newGame' })}
          onShowTutorial={() => { setTutorialHidden(false); setModal(null); }}
          onQuality={setQuality} onClose={() => setModal(null)}
          theme={theme} onTheme={setTheme}
          sound={sound}
          onSound={(v) => { setSound(v); if (v) startAudio(); }}
          music={music} onMusic={(v) => { setMusic(v); if (v) startAudio(); }}
          soundVolume={soundVolume} onSoundVolume={setSoundVolume} musicVolume={musicVolume} onMusicVolume={setMusicVolume}
          onOpen={(kind) => setModal(kind)}
          getFrameMs={() => sceneRef.current?.debug().frameMs ?? null}
        />
      )}
      {modal === 'builder' && <BuilderModal state={state} rackId={selectedRackId} actions={actions} initial={builderInit} onClose={() => setModal(null)} />}
      {modal === 'network' && <NetworkModal state={state} snap={snap} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'faults' && <FaultsModal state={state} snap={snap} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'company' && <CompanyModal state={state} snap={snap} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'facility' && <FacilityModal state={state} snap={snap} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'research' && <ResearchModal state={state} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'inbox' && <InboxModal state={state} actions={actions} onClose={() => setModal(null)} />}
      {modal === 'progress' && <ProgressModal state={state} snap={snap} onClose={() => setModal(null)} />}
      {modal === 'guide' && <GuideModal steps={steps} skipped={guideSkipped} onAction={runGuideAction} onClose={() => setModal(null)} />}

      {dialog?.kind === 'start' && (
        <Modal
          title="SERVERCORE" size="md" onClose={() => setDialog(null)}
          footer={<button type="button" className="btn" onClick={() => setDialog(null)} data-start-new>Yeni oyuna başla</button>}
        >
          <p>Bu tarayıcıda kayıtlı bir oyun var. Kaldığın yerden devam edebilir ya da yeni bir tesis kurabilirsin; yeni oyun kayıtlarını silmez.</p>
          <SlotList slots={slots} onLoad={loadSlot} onDelete={removeSlot} />
        </Modal>
      )}

      {dialog?.kind === 'remove' && removing && (
        <Confirm
          title={`${objectLabel(removing)} kaldırılsın mı?`} confirmLabel={`Kaldır ve sat (+${money(objectResaleValue(removing))})`} tone="danger"
          onCancel={() => setDialog(null)}
          onConfirm={() => { run((s) => removeObject(s, removing.id), false, 'remove'); setDialog(null); }}
        >
          <p>
            Geri satış değeri <strong>{money(objectResaleValue(removing))}</strong> kasana eklenir (alış fiyatının yarısı).
            {removing.servers.length > 0 && ` İçindeki ${removing.servers.length} sunucu da satılır; sağlığı düşük olanlar daha az eder.`}
          </p>
          {removing.servers.length > 0 && state.contracts.length > 0 && (
            <p className="callout tone-warn"><IconWarn /><span>Bu rafın kapasitesi gidince aktif sözleşmelerde hizmet düşebilir.</span></p>
          )}
        </Confirm>
      )}

      {dialog?.kind === 'newGame' && (
        <Confirm title="Yeni oyun başlatılsın mı?" confirmLabel="Yeni oyunu başlat" tone="danger" onCancel={() => setDialog(null)} onConfirm={startNewGame}>
          <p>Şu anki tesis (Gün {snap.day}, {money(state.money)}) ekrandan kalkar.</p>
          <div className="field">
            <label htmlFor="new-name">Şirket adı</label>
            <input id="new-name" value={newName} maxLength={32} onChange={(e) => setNewName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="new-scenario">Senaryo</label>
            <select id="new-scenario" data-scenario-select value={newScenario} onChange={(e) => setNewScenario(e.target.value)}>
              <option value="">Senaryo yok: olağan oyun</option>
              {SCENARIOS.map((sc) => <option key={sc.id} value={sc.id}>{scenarioBest[sc.id] !== undefined ? '✓ ' : ''}{sc.title} ({sc.days} gün)</option>)}
            </select>
          </div>
          {pickedScenario ? (
            <div className="scenario-box" data-scenario-info={pickedScenario.id}>
              <p>{pickedScenario.story}</p>
              <span className="plan-meta">Hedef: {stageBrief(pickedScenario.goals)} · süre {pickedScenario.days} gün · başlangıç {money(pickedScenario.startMoney)}</span>
              <span className="plan-meta">İpucu: {pickedScenario.tip}</span>
              <span className="plan-meta">Senaryoda mod ve zorluk senaryodan gelir.</span>
              {scenarioBest[pickedScenario.id] !== undefined && (
                <span className="plan-meta" data-scenario-best>Daha önce tamamladın: en iyi sonucun {scenarioBest[pickedScenario.id]}. gün.</span>
              )}
            </div>
          ) : (
            <>
            <div className="hint-levels" role="radiogroup" aria-label="Oyun modu">
              <button type="button" role="radio" aria-checked={newMode === 'kariyer'} className={`seg${newMode === 'kariyer' ? ' is-on' : ''}`} data-mode="kariyer" onClick={() => setNewMode('kariyer')}>Kariyer</button>
              <button type="button" role="radio" aria-checked={newMode === 'serbest'} className={`seg${newMode === 'serbest' ? ' is-on' : ''}`} data-mode="serbest" onClick={() => setNewMode('serbest')}>Serbest</button>
            </div>
            <p className="note">{newMode === 'kariyer' ? 'Kariyer: sınırlı bütçe, iflas ve hedef var.' : 'Serbest: para sınırsız, iflas yok. Sistemleri rahatça denemek için.'}</p>
            <div className="hint-levels" role="radiogroup" aria-label="Zorluk">
              {DIFFICULTY_IDS.map((id) => (
                <button key={id} type="button" role="radio" aria-checked={newDifficulty === id} className={`seg${newDifficulty === id ? ' is-on' : ''}`} data-difficulty={id} onClick={() => setNewDifficulty(id)}>{DIFFICULTIES[id].label}</button>
              ))}
            </div>
            <p className="note">Zorluk: {newMode === 'serbest' ? `${DIFFICULTIES[newDifficulty].hint.replace(/^[^.]*\.\s*/, '')} Serbest modda para zaten sınırsız.` : DIFFICULTIES[newDifficulty].hint}</p>
            </>
          )}
          <ul className="plain">
            <li>
              {ownSave?.read.status === 'ok'
                ? `Bu tesisin kaydı (${SLOT_LABEL[ownSave.slot]}, Gün ${dayOf(ownSave.read.state.minute)}) yerinde kalır; yeni oyun boş bir yuvaya kaydedilir.`
                : 'Bu tesisin elle kaydı yok. Saklamak istiyorsan önce Vazgeç deyip "Kaydet"e bas.'}
            </li>
            <li>Otomatik kayıt, yeni oyunun ilk günü bittiğinde yeni oyunla değişir.</li>
          </ul>
        </Confirm>
      )}

      {dialog?.kind === 'overwrite' && (
        <Confirm title="Kaydın üzerine yazılsın mı?" confirmLabel="Üzerine yaz" tone="danger" onCancel={() => setDialog(null)} onConfirm={() => doSave(dialog.slot)}>
          <p>
            {SLOT_LABEL[dialog.slot]} yuvasında başka bir oyun var
            {askedSlot?.read.status === 'ok' ? ` (${askedSlot.read.state.company.name}, Gün ${dayOf(askedSlot.read.state.minute)}, ${money(askedSlot.read.state.money)})` : ''}.
            Üzerine yazarsan o oyun geri getirilemez.
          </p>
        </Confirm>
      )}

      {dialog?.kind === 'deleteSave' && (
        <Confirm title="Kayıt silinsin mi?" confirmLabel="Kaydı sil" tone="danger" onCancel={() => setDialog(null)} onConfirm={() => doRemoveSlot(dialog.slot)}>
          <p>
            {SLOT_LABEL[dialog.slot]}
            {askedSlot?.read.status === 'ok' ? ` (${askedSlot.read.state.company.name}, Gün ${dayOf(askedSlot.read.state.minute)}, ${money(askedSlot.read.state.money)})` : ''} silinecek.
            Silinen kayıt geri getirilemez.
          </p>
        </Confirm>
      )}

      {dialog?.kind === 'scenario' && (
        <Modal
          title={dialog.result === 'kazanildi' ? 'Senaryo tamamlandı' : 'Senaryo başarısız'} size="sm" alert
          footer={
            <>
              <button type="button" className="btn" onClick={() => setDialog({ kind: 'newGame' })}>Yeni oyun</button>
              <button type="button" className="btn btn-primary" onClick={() => setDialog(null)} data-autofocus>Oynamaya devam et</button>
            </>
          }
        >
          <p className={`callout ${dialog.result === 'kazanildi' ? 'tone-good' : 'tone-danger'}`} data-scenario-dialog={dialog.result}>
            {dialog.result === 'kazanildi' ? <IconCheck /> : <IconWarn />}
            <span>{dialog.result === 'kazanildi' ? `"${dialog.title}" senaryosunu ${dialog.day}. günde tamamladın.` : `"${dialog.title}" senaryosunda hedef süresinde tutturulamadı.`}</span>
          </p>
          <p>{dialog.result === 'kazanildi' ? 'Tesisi büyütmeye devam edebilir ya da başka bir senaryo deneyebilirsin.' : 'Tesisi işletmeye devam edebilir ya da senaryoyu yeniden deneyebilirsin.'}</p>
        </Modal>
      )}

      {dialog?.kind === 'won' && (
        <Modal
          title="Hedefe ulaştın" size="sm" alert
          footer={
            <>
              <button type="button" className="btn" onClick={startNewGame}>Yeni oyun</button>
              <button type="button" className="btn btn-primary" onClick={() => setDialog(null)} data-autofocus>Oynamaya devam et</button>
            </>
          }
        >
          <p className="callout tone-good"><IconCheck /><span>Tesisin {CONFIG.goals.cpu} çekirdek kapasiteye ve %{CONFIG.goals.reputation} müşteri memnuniyetine ulaştı.</span></p>
          <p>Gün {snap.day}: {snap.nominal.cpu} çekirdek çalışıyor, memnuniyet {percent(state.reputation / 100)}, kasa {money(state.money)}. Tesisi büyütmeye devam edebilirsin: sırada büyüme hedefleri ve bölge sıralaması var (B tuşu).</p>
        </Modal>
      )}

      {dialog?.kind === 'bankrupt' && (
        <Modal
          title="Tesis iflas etti" size="sm" alert
          footer={
            <>
              <button type="button" className="btn" onClick={() => { setDialog(null); setSlots(readSlots()); setModal('menu'); }}>Kayıt yükle</button>
              <button type="button" className="btn btn-primary" onClick={startNewGame} data-autofocus>Yeniden başla</button>
            </>
          }
        >
          <p className="callout tone-danger"><IconWarn /><span>Gün sonunda kasa ekside kaldı ({money(state.money)}). Zaman durdu; ekipman alınıp satılamaz.</span></p>
          <p>Giderlerin gelirini aştı. Finans ekranındaki son gün raporu nedenini gösterir: genellikle boşta çalışan donanım, yüksek elektrik ya da ayrılan müşterilerin cezası.</p>
        </Modal>
      )}
    </div>
  );
}
