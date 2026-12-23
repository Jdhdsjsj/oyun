/**
 * Rehber: oyunun sistemlerini sırayla tanıtan adımlar. Her adımın tamamlanıp tamamlanmadığı oyun durumundan anlaşılır;
 * burada arayüz kodu yoktur. Adımın düğmesi bir "eylem tarifi"dir, arayüz onu kendi eylemlerine çevirir.
 */
import { PREBUILT } from '../sim/catalog';
import { CREW, OBJECTS, ROOMS, roomFloor, STAFF_ROLES, type ObjectKind, type ObjectTypeId } from '../sim/config';
import { computeSnapshot } from '../sim/engine';
import { CAREER_STAGES, stageBrief } from '../sim/progress';
import { playerRank } from '../sim/rivals';
import type { GameState } from '../sim/types';
import type { ModalKind } from '../ui/types';

export const GUIDE_CHAPTERS = ['Temel kurulum', 'Büyüme', 'Ekip ve güvenlik', 'İleri düzey'] as const;

export type GuideAction =
  | { kind: 'place'; type: ObjectTypeId; label: string }
  | { kind: 'open'; modal: Exclude<ModalKind, null>; label: string }
  | { kind: 'select'; id: number; label: string }
  | { kind: 'builder'; rackId: number; label: string }
  | { kind: 'floor'; floor: number; label: string }
  | { kind: 'speed'; label: string };

export interface GuideStep {
  id: string;
  /** GUIDE_CHAPTERS içindeki sıra. */
  chapter: number;
  title: string;
  body: string;
  done: boolean;
  action?: GuideAction;
}

export interface GuideContext {
  /** Oyun hızı (0 = duraklatılmış). */
  speed: number;
  selectedRackId: number | null;
  /** Ekranda görünen kat. */
  floor: number;
  /** Ağa bağlı çalışan kapasite (çekirdek); verilmezse durumdan hesaplanır. */
  nominalCpu?: number;
}

const PREBUILT_NAMES = new Set(PREBUILT.map((t) => t.name));

export function guideSteps(state: GameState, ctx: GuideContext): GuideStep[] {
  const has = (...kinds: ObjectKind[]): boolean => state.objects.some((o) => kinds.includes(OBJECTS[o.type].kind));
  const racks = state.objects.filter((o) => OBJECTS[o.type].kind === 'rack');
  const servers = racks.flatMap((r) => r.servers);
  const hasRack = racks.length > 0;
  const hasServer = servers.length > 0;
  const hasSwitch = has('switch');
  const hasNet = hasSwitch && (state.net.plan !== null || state.net.legacyUplink);
  const hasContract = state.flags.everAccepted;
  const firstRack = racks[0];
  const hasDesk = has('desk');
  const upperOpen = ROOMS.some((r) => r.price !== undefined && roomFloor(r) > 0 && state.unlocked.includes(r.id));
  const custom = state.templates.length > 0 || servers.some((s) => s.spec.build !== null && !PREBUILT_NAMES.has(s.spec.name));
  const team = STAFF_ROLES.some((role) => state.staff.filter((r) => r === role).length >= 2);
  const cpu = ctx.nominalCpu ?? computeSnapshot(state).nominal.cpu;
  const total = state.rivals.companies.length + 1;
  const firstGoal = CAREER_STAGES[0];
  const steps: (Omit<GuideStep, 'action'> & { action?: GuideAction | undefined })[] = [
    // ---- Temel kurulum
    {
      id: 'raf', chapter: 0, title: 'Bir raf yerleştir', done: hasRack,
      body: 'Soldan "Kompakt Raf"ı seç, zeminde yeşil görünen bir kareye tıkla. R tuşu döndürür.',
      action: { kind: 'place', type: 'rack_s', label: 'Raf seç' },
    },
    {
      id: 'sunucu', chapter: 0, title: 'Rafa sunucu ekle', done: hasServer,
      body: 'Rafa tıkla; sağdaki panelden hazır bir sunucu tak ya da "Parçalardan sunucu topla" ile kendin kur.',
      action: firstRack && ctx.selectedRackId === null ? { kind: 'select', id: firstRack.id, label: 'Rafı seç' } : undefined,
    },
    {
      id: 'ag', chapter: 0, title: 'Ağı kur', done: hasNet,
      body: hasSwitch
        ? 'Anahtar hazır. Şimdi Ağ penceresinden bir internet tarifesi seç; tarife olmadan müşteriye hız sunamazsın.'
        : 'Raflar ağa bağlanmadan iş alamaz. Bir "Ağ Anahtarı" yerleştir, sonra internet tarifesi seç.',
      action: hasSwitch ? { kind: 'open', modal: 'network', label: 'Ağ penceresi' } : { kind: 'place', type: 'sw_s', label: 'Anahtar seç' },
    },
    {
      id: 'sogutma', chapter: 0, title: 'Soğutma kur', done: has('cooler'),
      body: 'Sunucular ısı üretir. Rafın yanına bir "Sıra Arası Soğutucu" koy; mavi halka etki alanını gösterir.',
      action: { kind: 'place', type: 'cool_s', label: 'Soğutucu seç' },
    },
    {
      id: 'sozlesme', chapter: 0, title: 'İlk sözleşmeni kabul et', done: hasContract,
      body: 'Sözleşmeler ekranında kapasitene sığan bir iş seç. Her iş türü farklı kaynak ister; tablo neyin eksik olduğunu gösterir.',
      action: { kind: 'open', modal: 'contracts', label: 'Teklifleri aç' },
    },
    {
      id: 'baslat', chapter: 0, title: 'Simülasyonu başlat', done: (state.flags.started && ctx.speed > 0) || (state.flags.started && hasContract && hasServer),
      body: 'Alttaki 1× düğmesine bas ya da Boşluk tuşunu kullan. Zaman akınca gelir ve giderler işler.',
      action: { kind: 'speed', label: 'Başlat' },
    },
    // ---- Büyüme
    {
      id: 'guc', chapter: 1, title: 'Güç kapasitesini artır', done: has('pdu'),
      body: 'Binanın kendi hattı yalnızca 3 kW taşır. Enerji odasına bir güç ünitesi koy; güç yetmezse sunucular ve soğutucular yavaşlar.',
      action: { kind: 'place', type: 'pdu_s', label: 'Güç ünitesi seç' },
    },
    {
      id: 'topla', chapter: 1, title: 'Kendi sunucunu topla', done: custom,
      body: 'Bir rafı seç ve "Parçalardan sunucu topla"ya bas: kasayı, işlemciyi, belleği ve güç kaynağını kendin seç, 3D kasada parçaları tak, kabloları bağla. Beğendiğin kurulumu şablon olarak sakla.',
      action: firstRack ? { kind: 'builder', rackId: firstRack.id, label: 'Toplama ekranını aç' } : { kind: 'place', type: 'rack_s', label: 'Önce raf seç' },
    },
    {
      id: 'arastirma', chapter: 1, title: 'Bir araştırma başlat', done: state.research.active !== null || state.research.done.length > 0,
      body: 'Araştırma (A) kalıcı iyileştirme getirir: güçlü soğutma, ucuz elektrik, uzun ömürlü parçalar. Bedeli peşin ödenir, bir-üç günde biter; aynı anda tek konu çalışılır.',
      action: { kind: 'open', modal: 'research', label: 'Araştırmayı aç' },
    },
    {
      id: 'hedef', chapter: 1, title: 'İlk hedefi tamamla', done: state.stage >= 1,
      body: `İlk hedef: ${firstGoal ? stageBrief(firstGoal) : ''}. Hedefler penceresi (B) sıradaki hedefi, başarımları ve bölge sıralamasını gösterir.`,
      action: { kind: 'open', modal: 'progress', label: 'Hedefleri aç' },
    },
    // ---- Ekip ve güvenlik
    {
      id: 'masa', chapter: 2, title: 'Operasyon odasına masa koy', done: hasDesk,
      body: 'Her çalışana bir masa gerekir. Masalar operasyon odasına (mavi zeminli oda) konur.',
      action: { kind: 'place', type: 'desk', label: 'Masa seç' },
    },
    {
      id: 'ekip', chapter: 2, title: 'Bir çalışan işe al', done: state.staff.length > 0,
      body: 'Tesis penceresinden (T) işe al: satış temsilcisi teklifleri imzalar, teknisyen arızaları giderir, enerji mühendisi faturayı düşürür. Maaş, vardiya ve odanın sıcaklığı morali belirler.',
      action: hasDesk ? { kind: 'open', modal: 'facility', label: 'Ekip penceresi' } : { kind: 'place', type: 'desk', label: 'Önce masa seç' },
    },
    {
      id: 'yedek_guc', chapter: 2, title: 'Yedek güç kur', done: has('ups', 'generator'),
      body: 'Şebeke ara sıra kesilir ve önceden duyurulur. UPS kısa kesintiyi taşır, jeneratör uzun kesintide devreye girer; ikisi de enerji odasına kurulur.',
      action: { kind: 'place', type: 'ups', label: 'UPS seç' },
    },
    {
      id: 'guvenlik', chapter: 2, title: 'Felaketlere hazırlan', done: has('suppression', 'camera', 'pump', 'firewall'),
      body: 'Yangın, su baskını, DDoS saldırısı ve hırsızlığın her birinin önlemi vardır: söndürme sistemi, tahliye pompası, güvenlik duvarı, kamera. Tesis penceresi hangi odanın korumasız olduğunu gösterir.',
      action: { kind: 'place', type: 'fire_sup', label: 'Söndürme sistemi seç' },
    },
    // ---- İleri düzey
    {
      id: 'oda', chapter: 3, title: 'Yeni bir oda aç', done: state.unlocked.length > 0,
      body: 'Salon dolduğunda Tesis penceresinden (T) ikinci sunucu salonunu satın al. Güç ve ağ bütün binada ortaktır; her oda kendi soğutmasını ister.',
      action: { kind: 'open', modal: 'facility', label: 'Tesis penceresi' },
    },
    {
      id: 'ust_kat', chapter: 3, title: 'Üst kata çık', done: upperOpen,
      body: 'Bina iki katlıdır. Soldaki kat seçiciyle ya da K tuşuyla 1. kata geç; oradaki dört oda Tesis penceresinden ayrı ayrı satın alınır.',
      action: ctx.floor > 0 ? { kind: 'open', modal: 'facility', label: 'Tesis penceresi' } : { kind: 'floor', floor: 1, label: '1. kata çık' },
    },
    {
      id: 'ikili_ekip', chapter: 3, title: 'Aynı işe ikinci kişiyi al', done: team,
      body: `Aynı işte en çok ${CREW.maxPerRole} kişi çalışabilir. İki kişi 1,5 kat, üç kişi 1,8 kat etki eder; her kişi ayrı maaş alır ve ayrı masa ister.`,
      action: hasDesk ? { kind: 'open', modal: 'facility', label: 'Ekip penceresi' } : { kind: 'place', type: 'desk', label: 'Önce masa seç' },
    },
    {
      id: 'sira', chapter: 3, title: 'Bir rakibi geç', done: playerRank(state, { cpu }) < total,
      body: 'Bölgede beş rakip şirket var ve her gün büyüyorlar. Sıralama puanı kapasite × müşteri memnuniyetidir; sıralama Hedefler penceresindedir (B).',
      action: { kind: 'open', modal: 'progress', label: 'Sıralamayı aç' },
    },
  ];
  return steps.map(({ action, ...rest }) => (action ? { ...rest, action } : rest));
}

export interface GuideProgress {
  /** Sıradaki adım; hepsi tamamsa null. */
  current: GuideStep | null;
  /** Sıradaki adımın bütün adımlar içindeki sırası (hepsi tamamsa adım sayısı). */
  index: number;
  done: number;
  total: number;
  /** Sıradaki adımın bölümü (hepsi tamamsa son bölüm). */
  chapter: number;
  chapterSteps: GuideStep[];
  /** Sıradaki adımın bölümü içindeki sırası. */
  chapterIndex: number;
}

/** `skipped`: oyuncunun "adımı geç" dediği adımların kimlikleri; bunlar sıradaki adım olmaz ama tamamlanmış da sayılmaz. */
export function guideProgress(steps: readonly GuideStep[], skipped: readonly string[] = []): GuideProgress {
  const index = steps.findIndex((s) => !s.done && !skipped.includes(s.id));
  const current = index === -1 ? null : (steps[index] as GuideStep);
  const chapter = current ? current.chapter : GUIDE_CHAPTERS.length - 1;
  const chapterSteps = steps.filter((s) => s.chapter === chapter);
  return {
    current,
    index: index === -1 ? steps.length : index,
    done: steps.filter((s) => s.done).length,
    total: steps.length,
    chapter,
    chapterSteps,
    chapterIndex: current ? chapterSteps.indexOf(current) : chapterSteps.length,
  };
}
