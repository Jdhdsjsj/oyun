/**
 * SERVERCORE — tüm oyun değerleri tek yerde.
 * Dengeyi değiştirmek için yalnızca bu dosyayı düzenlemek yeterli;
 * simülasyon kodu buradaki sayıları okur, kendi içinde sabit taşımaz.
 */

export type ObjectKind = 'rack' | 'cooler' | 'pdu' | 'decor' | 'switch' | 'ups' | 'generator' | 'desk' | 'suppression' | 'camera' | 'pump' | 'firewall';

export interface ObjectDef {
  kind: ObjectKind;
  name: string;
  desc: string;
  price: number;
  /** Izgara ayak izi (döndürülmemiş): w = X yönü, d = Z yönü, kare sayısı. */
  w: number;
  d: number;
  /** Görsel yükseklik (metre). */
  height: number;
  /** Günlük bakım gideri (₺). */
  maintenance: number;
  slots?: number;
  coolingKw?: number;
  radius?: number;
  powerKw?: number;
  capacityKw?: number;
  /** Ağ anahtarı: bağlanabilecek raf sayısı ve toplam bant genişliği (Mbps). */
  ports?: number;
  mbps?: number;
  /** UPS: taşıyabileceği yük (kW) ve tam şarjla dayanma süresi (oyun dakikası). */
  backupKw?: number;
  backupMinutes?: number;
  /** Jeneratör: devreye girme gecikmesi (dakika) ve çalışırken saatlik yakıt gideri. */
  startDelayMinutes?: number;
  fuelPerHour?: number;
  /** Güvenlik duvarı: süzebildiği saldırı trafiği (Mbps). */
  scrubMbps?: number;
}

export const OBJECTS = {
  rack_s: {
    kind: 'rack', name: 'Kompakt Raf', desc: '4 yuvalı kısa raf. Ucuz başlangıç.',
    price: 1500, w: 1, d: 1, height: 1.25, maintenance: 12, slots: 4,
  },
  rack_l: {
    kind: 'rack', name: 'Tam Boy Raf', desc: '12 yuvalı yüksek raf. Yoğun kurulum, yoğun ısı.',
    price: 4200, w: 1, d: 2, height: 2.1, maintenance: 28, slots: 12,
  },
  cool_s: {
    kind: 'cooler', name: 'Sıra Arası Soğutucu', desc: 'Yakınındaki rafları serinletir. Kısa menzil.',
    price: 2000, w: 1, d: 1, height: 1.6, maintenance: 25, coolingKw: 5, radius: 3, powerKw: 0.6,
  },
  cool_l: {
    kind: 'cooler', name: 'Hassas Klima', desc: 'Geniş alanı soğutur, çok elektrik çeker.',
    price: 5200, w: 2, d: 1, height: 1.9, maintenance: 55, coolingKw: 14, radius: 5, powerKw: 1.8,
  },
  pdu_s: {
    kind: 'pdu', name: 'Güç Ünitesi 8 kW', desc: 'Tesisin güç kapasitesine 8 kW ekler.',
    price: 1800, w: 1, d: 1, height: 1.1, maintenance: 15, capacityKw: 8,
  },
  pdu_l: {
    kind: 'pdu', name: 'Güç Ünitesi 24 kW', desc: 'Tesisin güç kapasitesine 24 kW ekler.',
    price: 4500, w: 1, d: 1, height: 1.75, maintenance: 35, capacityKw: 24,
  },
  cable: {
    kind: 'decor', name: 'Kablo Kanalı', desc: 'Dekoratif zemin kablo kanalı. Oynanışı etkilemez.',
    price: 150, w: 1, d: 1, height: 0.16, maintenance: 0,
  },
  // ---- Ağ cihazları (hepsi 'switch' türündedir): modemden omurga anahtarına. Büyüdükçe Mbps başına ucuzlar,
  //      raf girişi başına pahalanır. Sunulan hız, internet tarifesi ile kullanılan cihazların toplam hızının küçüğüdür.
  modem: {
    kind: 'switch', name: 'Fiber Modem 300 Mbps', desc: '4 rafı ağa bağlar. En ucuz başlangıç; hızı 300 Mbps ile sınırlıdır.',
    price: 450, w: 1, d: 1, height: 0.7, maintenance: 4, ports: 4, mbps: 300, powerKw: 0.03,
  },
  sw_s: {
    kind: 'switch', name: 'Ağ Anahtarı 1 Gbps', desc: '8 rafı ağa bağlar. Raflar en yakın boş anahtara kendiliğinden bağlanır.',
    price: 1200, w: 1, d: 1, height: 1.0, maintenance: 10, ports: 8, mbps: 1000, powerKw: 0.15,
  },
  sw_m: {
    kind: 'switch', name: 'Ağ Anahtarı 2,5 Gbps', desc: '16 rafı ağa bağlar; orta boy salon için.',
    price: 2700, w: 1, d: 1, height: 1.3, maintenance: 19, ports: 16, mbps: 2500, powerKw: 0.25,
  },
  sw_l: {
    kind: 'switch', name: 'Çekirdek Anahtar 10 Gbps', desc: '24 rafı ağa bağlar; büyük tesisler için.',
    price: 4800, w: 1, d: 1, height: 1.6, maintenance: 30, ports: 24, mbps: 10000, powerKw: 0.4,
  },
  sw_xl: {
    kind: 'switch', name: 'Çekirdek Anahtar 25 Gbps', desc: '32 rafı ağa bağlar; 25 Gbps hatlar için.',
    price: 9800, w: 1, d: 1, height: 1.8, maintenance: 58, ports: 32, mbps: 25000, powerKw: 0.7,
  },
  sw_40: {
    kind: 'switch', name: 'Omurga Anahtarı 40 Gbps', desc: '48 rafı ağa bağlar; çok salonlu tesisler için.',
    price: 15500, w: 1, d: 1, height: 1.9, maintenance: 90, ports: 48, mbps: 40000, powerKw: 1.1,
  },
  sw_100: {
    kind: 'switch', name: 'Omurga Anahtarı 100 Gbps', desc: '64 rafı ağa bağlar; en hızlı cihaz, 100 Gbps hatlar için.',
    price: 29000, w: 1, d: 1, height: 2.0, maintenance: 160, ports: 64, mbps: 100000, powerKw: 1.8,
  },
  ups: {
    kind: 'ups', name: 'UPS', desc: 'Kesintide 12 kW yükü 45 dakika taşır; jeneratör devreye girene kadar köprü olur.',
    price: 3500, w: 1, d: 1, height: 1.3, maintenance: 20, backupKw: 12, backupMinutes: 45,
  },
  gen: {
    kind: 'generator', name: 'Jeneratör', desc: 'Kesintide 20 dakika içinde devreye girer, 30 kW sağlar. Çalışırken yakıt harcar.',
    price: 9000, w: 2, d: 1, height: 1.5, maintenance: 40, backupKw: 30, startDelayMinutes: 20, fuelPerHour: 45,
  },
  desk: {
    kind: 'desk', name: 'Çalışma Masası', desc: 'Operasyon odasına konur. Her çalışana bir masa gerekir.',
    price: 450, w: 1, d: 1, height: 1.2, maintenance: 5,
  },
  fire_sup: {
    kind: 'suppression', name: 'Yangın Söndürme Sistemi', desc: 'Bulunduğu odada çıkan yangını ilk dakikada söndürür. Her odaya ayrı kurulur.',
    price: 3200, w: 1, d: 1, height: 1.7, maintenance: 18,
  },
  camera: {
    kind: 'camera', name: 'Güvenlik Kamerası', desc: 'Bulunduğu odayı izler: hırsızlık kaydedilir ve sigorta öder; güvenlik görevlisi de varsa hırsızlık önlenir.',
    price: 600, w: 1, d: 1, height: 2.3, maintenance: 6, powerKw: 0.02,
  },
  pump: {
    kind: 'pump', name: 'Su Sensörü ve Tahliye Pompası', desc: 'Bulunduğu odadaki su baskınını hemen boşaltır; cihazlar ıslanmaz.',
    price: 1400, w: 1, d: 1, height: 0.7, maintenance: 10,
  },
  firewall: {
    kind: 'firewall', name: 'Güvenlik Duvarı', desc: 'DDoS saldırılarını süzer: 2 Gbps saldırı trafiğini emer. Sunucu odasına kurulur.',
    price: 2600, w: 1, d: 1, height: 1.0, maintenance: 22, powerKw: 0.2, scrubMbps: 2000,
  },
  firewall_l: {
    kind: 'firewall', name: 'Kurumsal Güvenlik Duvarı', desc: 'Büyük hatlar için: 20 Gbps saldırı trafiğini emer. Sunucu odasına kurulur.',
    price: 17500, w: 1, d: 1, height: 1.8, maintenance: 130, powerKw: 1.2, scrubMbps: 20000,
  },
} as const satisfies Record<string, ObjectDef>;

export type ObjectTypeId = keyof typeof OBJECTS;

export const CONFIG = {
  /** Kayıt dosyası şema sürümü. Durum yapısı değişirse artır ve save.ts içinde geçiş yaz. */
  saveVersion: 6,

  /**
   * Bina katlıdır. Her kat `floorW` kare genişliğindedir; katlar ızgarada yan yana tutulur
   * (kat k'nin kareleri x = k·floorW … (k+1)·floorW − 1). Sahne her seferinde tek katı gösterir.
   */
  grid: { w: 56, d: 14 },
  floorW: 28,
  floors: 2,
  /** v4'te odalar büyüdü: eski ızgaranın derinliği, ikinci salonun eski başlangıcı ve sağa kaydığı kare sayısı. */
  oldLayout: { d: 10, w: 24, hallX: 14, hallShift: 4 },
  /** İkinci salon eklenmeden önceki ızgara genişliği; eski kayıtların sıcaklık haritası buna göre taşınır. */
  legacyGridW: 14,
  /** Altyapı cihazlarının ürettiği ısı: taşıdıkları gücün küçük bir payı kayıp olarak odaya yayılır. */
  infraHeat: { pduLoss: 0.06, upsStandbyKw: 0.25, upsLoss: 0.08, generatorLoss: 0.1, deskKw: 0.15 },

  time: {
    /** Bir simülasyon adımı kaç oyun dakikası. */
    tickMinutes: 10,
    /** 1× hızda bir oyun günü kaç gerçek saniye sürer. */
    realSecondsPerDay: 72,
    /** Tek karede hesaba katılan en uzun gerçek süre (sekme arka plandayken sıçramayı önler). */
    maxFrameSeconds: 0.25,
    maxTicksPerFrame: 12,
    speeds: [0, 1, 2, 4] as const,
  },

  economy: {
    startMoney: 14000,
    /** ₺ / kWh */
    electricityPrice: 6,
    /** Kira, güvenlik, internet: her gün sabit. */
    facilityFeePerDay: 90,
    /** Sunucuların günlük bakım gideri: fiyatın bu oranı. */
    serverMaintenanceRatio: 0.009,
    /** Geri satışta ödenen oran (sunucularda sağlıkla çarpılır). */
    resaleRatio: 0.5,
    /** Tam onarım bedeli: fiyatın bu oranı × eksik sağlık. */
    repairRatio: 0.5,
    /** Arızalı sunucunun hurda değeri. */
    scrapRatio: 0.1,
    refreshOffersCost: 200,
    startReputation: 60,
    /** Sağlam bir parçayı değiştirmenin bedeli: sunucu fiyatının bu oranı. */
    partReplaceRatio: { disk: 0.12, fan: 0.05, psu: 0.09 },
    /** Teknisyen çağırma ücreti ve işin süresi (oyun dakikası). */
    technicianFee: 260,
    technicianMinutes: 240,
  },

  network: {
    /** Eski (v1) kayıtlardan gelen tesislere tanınan yerleşik bağlantının hızı (Mbps). */
    legacyMbps: 300,
  },

  outage: {
    /** İlk kesintiden önceki sakin süre ve kesintiler arası ortalama (gün). */
    firstAfterDays: 6,
    minGapDays: 8,
    maxGapDays: 16,
    minMinutes: 60,
    maxMinutes: 210,
    /** Kesinti bu kadar dakika önceden duyurulur. */
    warningMinutes: 180,
  },

  faults: {
    /** Parçaların günlük temel yıpranması (puan). Yük ve sıcaklık bunu artırır. */
    wearPerDay: { disk: 1.1, fan: 0.9, psu: 0.7 },
    hddWearMultiplier: 1.6,
    /** Bu sağlığın altında belirtiler başlar. */
    warnBelow: 25,
    /** Arızalı fan sunucunun ısı üretimini bu kadar artırır. */
    fanFailHeat: 1.6,
  },

  missions: {
    firstDay: 3,
    gapDays: 4,
    offerDays: 2,
  },

  power: {
    /** Güç ünitesi olmadan binanın sağladığı kapasite (kW). */
    baseCapacityKw: 3,
    /** Boşta bekleyen sunucunun tam yük tüketimine oranı. */
    idleDrawRatio: 0.4,
  },

  thermal: {
    /** Hiç ısı yokken oda sıcaklığı (°C). */
    ambient: 21,
    /** Odanın kendiliğinden attığı ısı (kW). */
    passiveKw: 1.5,
    /** Karşılanmayan her kW'ın tüm odayı ısıtma miktarı (°C). */
    roomRisePerKw: 1.8,
    /** Bir rafın kendi karesini kW başına ısıtması (°C). */
    localRisePerKw: 2.4,
    /** Bir soğutucunun dibindeki kareyi kW başına soğutması (°C). */
    localCoolPerKw: 1.7,
    /** Raf ısısının yayıldığı mesafe (kare). */
    heatReach: 3,
    /** Soğutucunun oda sıcaklığının altına en fazla inebileceği miktar (°C). */
    maxLocalCooling: 3,
    minTemp: 16,
    maxTemp: 70,
    /** Sıcaklığın hedefe yaklaşma zaman sabiti (oyun dakikası). */
    tauMinutes: 60,
    /** Bu değerin üstü "ılık" uyarısı. */
    warmAt: 27,
    /** Performans düşüşü bu sıcaklıkta başlar… */
    throttleStart: 30,
    /** …bu sıcaklıkta en düşük değerine iner. */
    throttleEnd: 40,
    throttleMin: 0.6,
    /** throttleEnd üstünde acil kısma. */
    criticalPerf: 0.5,
    /** Bu sıcaklığın üstünde sunucu sağlığı azalır. */
    damageStart: 36,
    /** damageStart üstündeki her derece için saatlik sağlık kaybı (puan). */
    damagePerDegHour: 0.25,
    /** Saatlik sağlık kaybının üst sınırı: en kötü durumda bile oyuncunun tepki verecek zamanı olur. */
    maxDamagePerHour: 2,
  },

  health: {
    /** Bu sağlığın altında sunucu yavaşlar. */
    degradeBelow: 60,
    /** Sağlık 0'a yaklaşırken performans çarpanının indiği değer. */
    minPerf: 0.6,
  },

  contracts: {
    /** Günlük gelir = (cpu×cpuRate + gpu×gpuRate + ram×ramRate + storage×storageRate + net×netRate) × marj */
    cpuRate: 18,
    gpuRate: 70,
    ramRate: 1.8,
    storageRate: 11,
    netRate: 0.5,
    offerCount: 4,
    startSatisfaction: 75,
    /** Hizmet tamken günlük memnuniyet artışı. */
    satGainPerDay: 8,
    /** Hizmet eksikken günlük memnuniyet kaybı = eksik oran × bu değer + taban. */
    satLossPerDay: 120,
    satLossBasePerDay: 4,
    /** Bu oranın üstü "tam hizmet" sayılır. */
    fullServiceAt: 0.995,
    /** Müşteri ayrılırsa ceza = günlük gelir × bu değer. */
    penaltyDays: 2,
    cancelReputationLoss: 6,
    /** Memnuniyet bu değerin üstündeyse sözleşme sonunda yarım günlük prim. */
    bonusSatisfaction: 90,
    /** İtibarın aktif sözleşmelerin memnuniyetine yaklaşma süresi (gün). */
    reputationTauDays: 6,
  },

  goals: {
    cpu: 500,
    reputation: 85,
  },

  limits: {
    historyDays: 30,
    logEntries: 40,
  },
} as const;

export const TICKS_PER_DAY = Math.round(1440 / CONFIG.time.tickMinutes);
export const TICK_DAYS = CONFIG.time.tickMinutes / 1440;
export const TICK_HOURS = CONFIG.time.tickMinutes / 60;

export function objectDef(type: string): ObjectDef | undefined {
  return Object.prototype.hasOwnProperty.call(OBJECTS, type) ? (OBJECTS as Record<string, ObjectDef>)[type] : undefined;
}

export const OBJECT_IDS = Object.keys(OBJECTS) as ObjectTypeId[];

/**
 * Odalar: tesis duvarlarla ayrılmış bölümlerden oluşur. Her oda belirli türde nesneleri kabul eder.
 * Koordinatlar kare cinsindendir ve uçlar dahildir. Yeni oda eklemek için buraya bir satır ve gerekiyorsa bir duvar eklemek yeterlidir.
 */
export interface RoomDef {
  id: string;
  name: string;
  x0: number; x1: number; z0: number; z1: number;
  kinds: readonly ObjectKind[];
  hint: string;
  /** Zemin ve tabela rengi (0xRRGGBB). */
  color: number;
  /** Doluysa oda kilitli başlar ve bu bedelle açılır. */
  price?: number;
}

export const ROOMS: readonly RoomDef[] = [
  {
    id: 'sunucu', name: 'Sunucu odası', x0: 0, x1: 9, z0: 0, z1: 13, kinds: ['rack', 'cooler', 'switch', 'decor', 'suppression', 'camera', 'pump', 'firewall'],
    hint: 'Raflar, soğutucular ve ağ anahtarları buraya kurulur.', color: 0x3fe0d0,
  },
  {
    id: 'enerji', name: 'Enerji odası', x0: 10, x1: 17, z0: 0, z1: 5, kinds: ['pdu', 'ups', 'generator', 'cooler', 'decor', 'suppression', 'camera', 'pump'],
    hint: 'Güç üniteleri, UPS ve jeneratör buraya kurulur. Cihazlar ısı üretir; gerekirse soğutucu koy.', color: 0xffb547,
  },
  {
    id: 'operasyon', name: 'Operasyon odası', x0: 10, x1: 17, z0: 6, z1: 13, kinds: ['desk', 'cooler', 'decor', 'suppression', 'camera', 'pump'],
    hint: 'Çalışanların masaları buraya konur; her çalışana bir masa gerekir.', color: 0x5aaaff,
  },
  {
    id: 'sunucu2', name: 'İkinci sunucu salonu', x0: 18, x1: 27, z0: 0, z1: 13, kinds: ['rack', 'cooler', 'switch', 'decor', 'suppression', 'camera', 'pump', 'firewall'],
    hint: 'Satın alınınca açılan ikinci salon. Kendi soğutmasını ister; güç ve ağ ortaktır.', color: 0x5be38c, price: 18000,
  },
  // ---- 1. kat: zemin katla aynı ölçüde dört oda; her biri ayrı satın alınır.
  {
    id: 'kat1a', name: '1. kat A salonu', x0: 28, x1: 37, z0: 0, z1: 13, kinds: ['rack', 'cooler', 'switch', 'decor', 'suppression', 'camera', 'pump', 'firewall'],
    hint: 'Üst kattaki ilk sunucu salonu. Kendi soğutmasını ister; güç ve ağ bütün binada ortaktır.', color: 0x3fe0d0, price: 26000,
  },
  {
    id: 'kat1enerji', name: '1. kat enerji odası', x0: 38, x1: 45, z0: 0, z1: 5, kinds: ['pdu', 'ups', 'generator', 'cooler', 'decor', 'suppression', 'camera', 'pump'],
    hint: 'Üst kattaki enerji odası: zemin kattaki oda dolduğunda ek güç üniteleri, UPS ve jeneratör için.', color: 0xffb547, price: 12000,
  },
  {
    id: 'kat1ofis', name: '1. kat ofis', x0: 38, x1: 45, z0: 6, z1: 13, kinds: ['desk', 'cooler', 'decor', 'suppression', 'camera', 'pump'],
    hint: 'Üst kattaki ofis: büyüyen ekip için ek masalar.', color: 0x5aaaff, price: 9000,
  },
  {
    id: 'kat1b', name: '1. kat B salonu', x0: 46, x1: 55, z0: 0, z1: 13, kinds: ['rack', 'cooler', 'switch', 'decor', 'suppression', 'camera', 'pump', 'firewall'],
    hint: 'Üst kattaki ikinci sunucu salonu.', color: 0x5be38c, price: 26000,
  },
];

/**
 * Odaları ayıran duvarlar. `axis: 'x'` → x = at çizgisi boyunca, z ekseninde from..to arası uzanır;
 * `axis: 'z'` → z = at çizgisi boyunca, x ekseninde from..to arası. Kapılar aynı eksendeki aralıklardır (kare sınırı koordinatları).
 */
export interface WallDef { axis: 'x' | 'z'; at: number; from: number; to: number; doors: readonly (readonly [number, number])[] }
export const WALLS: readonly WallDef[] = [
  { axis: 'x', at: 10, from: 0, to: 14, doors: [[2.1, 3.9], [7.1, 8.9], [11.1, 12.9]] },
  { axis: 'z', at: 6, from: 10, to: 18, doors: [[11.1, 12.9], [15.1, 16.9]] },
  { axis: 'x', at: 18, from: 0, to: 14, doors: [[2.1, 3.9], [7.1, 8.9], [11.1, 12.9]] },
  // 1. kat (x = 28'den başlar)
  { axis: 'x', at: 38, from: 0, to: 14, doors: [[2.1, 3.9], [7.1, 8.9], [11.1, 12.9]] },
  { axis: 'z', at: 6, from: 38, to: 46, doors: [[39.1, 40.9], [43.1, 44.9]] },
  { axis: 'x', at: 46, from: 0, to: 14, doors: [[2.1, 3.9], [7.1, 8.9], [11.1, 12.9]] },
];

/** Katların adları (kat sırasıyla). */
export const FLOOR_NAMES = ['Zemin kat', '1. kat'] as const;

/** Izgaradaki x konumunun katı. */
export function floorOf(x: number): number {
  return Math.max(0, Math.min(CONFIG.floors - 1, Math.floor(x / CONFIG.floorW)));
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Karenin okunur adı: kat içindeki sütun harfi ve satır numarası ("D5", "AB14"); üst katlarda kat adı eklenir. */
export function cellName(x: number, z: number): string {
  const floor = floorOf(x);
  const column = ((Math.floor(x) % CONFIG.floorW) + CONFIG.floorW) % CONFIG.floorW;
  const letters = column < 26 ? LETTERS[column] : `${LETTERS[Math.floor(column / 26) - 1] ?? ''}${LETTERS[column % 26]}`;
  return `${letters}${z + 1}${floor > 0 ? ` (${FLOOR_NAMES[floor] ?? `${floor}. kat`})` : ''}`;
}

/** Odanın katı. */
export function roomFloor(room: { x0: number }): number {
  return floorOf(room.x0);
}

/** Bölme duvarının katı: 'x' ekseninde duvarın konumundan, 'z' ekseninde başlangıcından anlaşılır. */
export function wallFloor(wall: { axis: 'x' | 'z'; at: number; from: number }): number {
  return floorOf(wall.axis === 'x' ? wall.at : wall.from);
}

/** Her karenin oda numarası (ROOMS sırası; oda dışı −1). Isı hesabında duvarlar bu haritayla ayrılır. */
export const ROOM_MAP: readonly number[] = (() => {
  const out: number[] = [];
  for (let z = 0; z < CONFIG.grid.d; z++) {
    for (let x = 0; x < CONFIG.grid.w; x++) out.push(ROOMS.findIndex((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1));
  }
  return out;
})();

export function roomAt(x: number, z: number): RoomDef | null {
  return ROOMS.find((r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) ?? null;
}

export function roomsFor(kind: ObjectKind): RoomDef[] {
  return ROOMS.filter((r) => r.kinds.includes(kind));
}

/**
 * Çalışanlar: isteğe bağlı işe alınır, her gün maaş alır, belirli bir işi oyuncunun yerine yapar.
 * Yeni bir rol eklemek için buraya bir satır ve motor tarafında rolün işini yazmak yeterlidir.
 */
export const STAFF = {
  satis: {
    name: 'Satış Temsilcisi', wage: 160, hireFee: 300,
    desc: 'Her saat teklifleri inceler; kapasitene tam sığanları kendiliğinden imzalar. Kapasite yetmiyorsa imzalamaz.',
  },
  teknisyen: {
    name: 'Bakım Teknisyeni', wage: 220, hireFee: 400,
    desc: 'Arızalara kendiliğinden ve iki kat hızlı müdahale eder; çağrı ücreti ödemezsin, yalnızca parça parası kesilir. Bir rafa atarsan o raftaki parçalar yarı hızda yıpranır.',
  },
  musteri: {
    name: 'Müşteri Temsilcisi', wage: 190, hireFee: 350,
    desc: 'Müşterilerle ilgilenir: hizmet aksadığında memnuniyet %35 daha yavaş düşer, iyi hizmette %25 daha hızlı toparlanır.',
  },
  enerji: {
    name: 'Enerji Mühendisi', wage: 210, hireFee: 400,
    desc: 'Tüketimi dengeler: şebeke elektrik faturası %12 düşer.',
  },
  guvenlik: {
    name: 'Güvenlik Görevlisi', wage: 170, hireFee: 300,
    desc: 'Tesisi korur: kameralı odada hırsızlığı önler, kamerasız odada yarı yarıya önler; yangına ilk müdahaleyi yapar ve yangın yarı sürede söner.',
  },
} as const;

/** Çalışanların etkileri (çarpanlar). */
export const STAFF_EFFECTS = { satLossFactor: 0.65, satGainFactor: 1.25, electricityFactor: 0.88, assignedWearFactor: 0.5 } as const;
export type StaffRole = keyof typeof STAFF;
export const STAFF_ROLES = Object.keys(STAFF) as StaffRole[];

/**
 * Çalışan derinliği: moral, maaş düzeyi, vardiya ve operasyon odasının sıcaklığı.
 * Moral, maaşın belirlediği hedefe doğru yavaşça kayar; sıcak oda hedefi düşürür. Verim = moral çarpanı × oda çarpanı.
 */
export const CREW = {
  /** Aynı işte çalışabilecek en çok kişi ve ekip büyüklüğüne göre etki çarpanı (azalan verim). */
  maxPerRole: 3,
  teamFactor: [0, 1, 1.5, 1.8],
  startMorale: 70,
  /** Maaş düzeyi: maaş çarpanı ve moralin yaklaştığı değer. */
  pay: {
    dusuk: { label: 'Düşük', wage: 0.8, morale: 45 },
    normal: { label: 'Normal', wage: 1, morale: 70 },
    yuksek: { label: 'Yüksek', wage: 1.25, morale: 92 },
  },
  /** Vardiya: çalışılan saat aralığı [from, to) ve maaş çarpanı. */
  shift: {
    tam: { label: '7/24', wage: 1, from: 0, to: 24 },
    gunduz: { label: 'Gündüz (08–20)', wage: 0.65, from: 8, to: 20 },
  },
  /** Moralin hedefe yaklaşma zaman sabiti (gün). */
  moraleTauDays: 1.5,
  /** Operasyon odası bu sıcaklığın üstünde "ılık", hotTemp üstünde "sıcak", veryHotTemp üstünde "bunaltıcı" sayılır (°C). */
  comfortTemp: 26,
  hotTemp: 30,
  veryHotTemp: 34,
  warmMoralePenalty: 15,
  hotMoralePenalty: 35,
  /** Moral eşikleri ve verim çarpanları (büyükten küçüğe). */
  moraleSteps: [[80, 1.1], [50, 1], [25, 0.75], [0, 0.5]],
  /** Prim: kaç günlük maaş tutarında, morale etkisi ve yeniden verilebilmesi için beklenecek gün. */
  bonusDays: 2,
  bonusMorale: 20,
  bonusCooldownDays: 3,
  /** Moral bu değerin altında bu kadar oyun saati kalırsa çalışan istifa eder. */
  quitBelow: 8,
  quitAfterHours: 12,
  /** Sahne: güvenlik görevlisi bu kadar oyun dakikasında bir sonraki odaya geçer. */
  patrolMinutes: 120,
  /** Sahne: enerji mühendisinin güç cihazlarını denetlediği saat aralıkları [başlangıç, bitiş). */
  inspectHours: [[9, 11], [15, 17]],
} as const;
/**
 * Felaketler: yangın, su baskını, DDoS saldırısı ve hırsızlık. Kendi rastgele akışını kullanır (oyunun ana akışından sayı tüketmez).
 * Her felaketin bir önlemi vardır: söndürme sistemi, tahliye pompası, güvenlik duvarı, kamera ve güvenlik görevlisi.
 */
export const HAZARDS = {
  /** İlk felaketten önceki sakin süre ve felaketler arası süre (gün). */
  firstAfterDays: 9,
  firstSpreadDays: 4,
  minGapDays: 6,
  maxGapDays: 11,
  /** Felaket türlerinin görülme ağırlıkları. */
  weights: { yangin: 3, su: 2, ddos: 3, hirsiz: 3 },
  /** Tesiste hiç sunucu yoksa felaket bu kadar gün ertelenir. */
  postponeDays: 2,
  fire: {
    /** Müdahale gelene kadar geçen süre (dakika); güvenlik görevlisi iş başındaysa kısalır. */
    minutes: 90,
    guardMinutes: 50,
    /** Yanan raftaki ve yakınındaki raflardaki sunucuların adım başına sağlık kaybı. */
    originDamagePerTick: 25,
    nearDamagePerTick: 6,
    nearRadius: 2,
    /** Yangının odaya yaydığı ısı (kW). */
    heatKw: 20,
    /** Söndürme sistemi devreye girdiğinde: duman hasarı (puan) ve dolum ücreti. */
    smokeDamage: 10,
    refillFee: 350,
    /** Yanan altyapı cihazının onarım bedeli: fiyatın bu oranı. */
    repairRatio: 0.4,
  },
  flood: {
    minutes: 120,
    /** Rafın en altındaki sunucunun adım başına sağlık kaybı. */
    bottomDamagePerTick: 5,
    pumpFee: 150,
    /** Su alan her cihaz ve raf için temizlik bedeli. */
    cleanupFee: 200,
    warningMinutes: 120,
  },
  ddos: {
    minMinutes: 120,
    maxMinutes: 300,
    /** Saldırı trafiği = internet hattının hızı × bu aralık. */
    minScale: 0.9,
    maxScale: 1.6,
    minMbps: 300,
    warningMinutes: 60,
    /** Hattın saldırı altında bile kullanılabilen en küçük payı. */
    floor: 0.05,
  },
  theft: {
    /** Hırsızlık gece bu saatler arasında olur. */
    hourFrom: 1,
    hourTo: 4,
    /** Kamera kaydı varsa sigortanın ödediği oran. */
    insuranceRatio: 0.7,
    /** Kamerasız odada görevlinin hırsızı yakalama olasılığı. */
    guardAloneChance: 0.5,
  },
} as const;

/**
 * Müşteri ilişkileri: gelen kutusu, devreye alma süresi ve gecikme cezası, günlük SLA cezası, şikâyetler, sadakat.
 */
export const CUSTOMER_RULES = {
  inboxLimit: 40,
  /** İmzadan sonra hizmetin tam başlaması için tanınan süre (saat). */
  startGraceHours: 6,
  /** Geciken her saat için ceza: günlük gelirin bu oranı; en çok lateFeeCapHours saatlik ceza kesilir. */
  lateFeePerHour: 0.01,
  lateFeeCapHours: 24,
  /** Günlük SLA cezası = günlük gelir × (taban + (söz − gerçekleşen) × çarpan), en çok slaPenaltyMax. */
  slaPenaltyBase: 0.01,
  slaPenaltyPerPoint: 0.5,
  slaPenaltyMax: 0.15,
  /** Hizmet bu kadar saat kesintisiz aksarsa müşteri şikâyet yazar (günde en çok bir kez). */
  complaintAfterHours: 3,
  apologyBoost: 4,
  /** İndirim: günlük gelirin bu oranı kadar iade; memnuniyete etkisi. */
  discountRatio: 0.3,
  discountBoost: 15,
  /** Gün sonuna kadar yanıtlanmayan şikâyetin memnuniyete etkisi. */
  ignoredPenalty: 4,
  /** Sözleşme bu memnuniyetin üstünde biterse müşteri teşekkür eder ve "iyi iş" sayılır. */
  thanksAt: 90,
  /** Bu kadar iyi işten sonra müşteri sadık olur ve tekliflerinde bu oranda fazla öder. */
  loyalAfter: 2,
  loyalBonus: 1.08,
  /** Sözleşmeyi fesheden müşteri bu kadar gün teklif vermez. */
  banDays: 10,
} as const;

/** Su baskınında devre dışı kalan, yere kurulu elektrik cihazları. */
export const FLOOD_SENSITIVE: readonly ObjectKind[] = ['pdu', 'ups', 'generator', 'switch', 'firewall'];

export type PayLevel = keyof typeof CREW.pay;
export type ShiftId = keyof typeof CREW.shift;
export const PAY_LEVELS = Object.keys(CREW.pay) as PayLevel[];
export const SHIFT_IDS = Object.keys(CREW.shift) as ShiftId[];

/** Zorluk seviyeleri: başlangıç parası ve felaketlerin sıklığı. Yalnızca kariyer modunda etkilidir. */
export const DIFFICULTY_IDS = ['kolay', 'normal', 'zor'] as const;
export type Difficulty = (typeof DIFFICULTY_IDS)[number];

export const DIFFICULTIES: Record<Difficulty, { label: string; hint: string; startMoney: number; hazardGap: number }> = {
  kolay: { label: 'Kolay', hint: 'Başlangıçta ₺22.000. Felaketler daha seyrek gelir.', startMoney: 22000, hazardGap: 1.6 },
  normal: { label: 'Normal', hint: 'Başlangıçta ₺14.000. Felaketler olağan sıklıkta.', startMoney: CONFIG.economy.startMoney, hazardGap: 1 },
  zor: { label: 'Zor', hint: 'Başlangıçta ₺10.000. Felaketler daha sık gelir.', startMoney: 10000, hazardGap: 0.65 },
};
