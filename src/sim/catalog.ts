/**
 * Donanım parça kataloğu — tamamen veri. Arayüz ve simülasyon bu dosyayı okur; içinde kod kuralı yoktur.
 *
 * ÖNEMLİ: Buradaki fiyat, güç, kapasite ve ısı değerleri oyun dengesi için uydurulmuş ÖRNEK değerlerdir;
 * hiçbiri gerçek bir ürünün doğrulanmış özelliği değildir. `real` adları çoğu parçada yalnızca tanıdık ürün
 * ailelerini çağrıştırır; belirli bir modeli temsil etmez. Ekran kartları ayrıdır: oyuncunun isteğiyle gerçek
 * model adlarını taşırlar; adlarındaki bellek ve `powerKw` değerleri üreticilerin yayımladığı bellek ve en yüksek
 * güç değerlerinden alınmıştır (Aralık 2026'da bakıldı), fiyatları ve "GPU birimi" değerleri ise oyun dengesi içindir.
 * Markalar sahiplerine aittir ve bu oyunla hiçbir ilişkileri, sponsorlukları ya da onayları yoktur.
 * Oyunda logo ya da ürün görseli kullanılmaz.
 * Ticari yayın düşünülürse marka adlarının kullanımı ayrıca hukuken değerlendirilmelidir;
 * o durumda `fict` (kurgusal) ad seti varsayılan yapılabilir (ayarlar → katalog adları).
 */

export interface PartName {
  /** Gerçek ürün ailesini çağrıştıran ad. */
  real: string;
  /** Kurgusal ad. */
  fict: string;
}

export type Socket = 'AM' | 'IN';
export type RamType = 'DDR4' | 'DDR5';

export interface ChassisPart { id: string; name: PartName; price: number; slots: number; driveBays: number; gpuBays: number; note: string }
export interface BoardPart {
  id: string; name: PartName; price: number; socket: Socket; ramType: RamType; ramSlots: number; note: string;
  /** İşlemci yuvası sayısı (1, 2 ya da 4). */
  cpuSockets: number;
  /** Ekran kartı yuvası sayısı. Takılabilen kart sayısı bununla ve kasanın yeriyle sınırlıdır. */
  gpuSlots: number;
  /** Sığdığı en ince kasa (raf yuvası sayısı); verilmezse her kasaya sığar. */
  minSlots?: number;
  /** Çok yuvalı anakartın ek sabit tüketimi (kW). */
  powerKw?: number;
}
export interface CpuPart { id: string; name: PartName; price: number; socket: Socket; cores: number; powerKw: number; note: string }
export interface RamPart { id: string; name: PartName; price: number; type: RamType; gb: number; powerKw: number }
export interface DrivePart { id: string; name: PartName; price: number; kind: 'ssd' | 'hdd'; tb: number; powerKw: number; note: string }
export type GpuBrand = 'NVIDIA' | 'AMD' | 'Intel';
export interface GpuPart { id: string; name: PartName; brand: GpuBrand; price: number; units: number; powerKw: number; note: string }
export interface PsuPart { id: string; name: PartName; price: number; capacityKw: number; efficiency: number; redundant: boolean; note: string }
export interface CoolingPart { id: string; name: PartName; price: number; heatFactor: number; powerKw: number; note: string }

export const SOCKET_LABEL: Record<Socket, PartName> = {
  AM: { real: 'AMD platformu', fict: 'Atlas platformu' },
  IN: { real: 'Intel platformu', fict: 'Boreal platformu' },
};

/** Anakart, fanlar ve denetleyicilerin sabit tüketimi (kW). */
export const PLATFORM_POWER_KW = 0.08;

export const CHASSIS: readonly ChassisPart[] = [
  { id: 'c1u', name: { real: '1U kasa', fict: '1U kasa' }, price: 150, slots: 1, driveBays: 4, gpuBays: 0, note: 'İnce; rafa çok sığar, GPU almaz.' },
  { id: 'c2u', name: { real: '2U kasa', fict: '2U kasa' }, price: 320, slots: 2, driveBays: 12, gpuBays: 2, note: 'Çok disk ve iki ekran kartı alır.' },
  { id: 'c4u', name: { real: '4U GPU kasası', fict: '4U GPU kasası' }, price: 650, slots: 4, driveBays: 8, gpuBays: 4, note: 'Dört ekran kartına kadar; rafta 4 yuva kaplar.' },
  { id: 'c4g', name: { real: '4U 8 GPU kasası', fict: '4U 8 GPU kasası' }, price: 1450, slots: 4, driveBays: 8, gpuBays: 8, note: 'Sekiz ekran kartına kadar; GPU anakartı ister.' },
  { id: 'c5g', name: { real: '5U 10 GPU kasası', fict: '5U 10 GPU kasası' }, price: 2300, slots: 5, driveBays: 12, gpuBays: 10, note: 'On ekran kartına kadar; yalnızca tam boy rafa sığar.' },
];

export const BOARDS: readonly BoardPart[] = [
  { id: 'b_am4', name: { real: 'AMD EPYC anakartı (DDR4)', fict: 'Atlas A4 anakart' }, price: 180, socket: 'AM', ramType: 'DDR4', ramSlots: 8, cpuSockets: 1, gpuSlots: 4, note: 'Uygun fiyatlı; DDR4 bellek alır.' },
  { id: 'b_am5', name: { real: 'AMD EPYC anakartı (DDR5)', fict: 'Atlas A5 anakart' }, price: 380, socket: 'AM', ramType: 'DDR5', ramSlots: 16, cpuSockets: 1, gpuSlots: 4, note: '16 bellek yuvası; DDR5.' },
  { id: 'b_in4', name: { real: 'Intel Xeon anakartı (DDR4)', fict: 'Boreal B4 anakart' }, price: 170, socket: 'IN', ramType: 'DDR4', ramSlots: 8, cpuSockets: 1, gpuSlots: 4, note: 'Uygun fiyatlı; DDR4 bellek alır.' },
  { id: 'b_in5', name: { real: 'Intel Xeon anakartı (DDR5)', fict: 'Boreal B5 anakart' }, price: 400, socket: 'IN', ramType: 'DDR5', ramSlots: 16, cpuSockets: 1, gpuSlots: 4, note: '16 bellek yuvası; DDR5.' },
  // ---- Çok işlemcili anakartlar: aynı kasaya iki ya da dört işlemci sığdırır.
  { id: 'b_am4d', name: { real: 'AMD EPYC çift işlemcili anakart (DDR4)', fict: 'Atlas A4 Çift anakart' }, price: 390, socket: 'AM', ramType: 'DDR4', ramSlots: 16, cpuSockets: 2, gpuSlots: 4, powerKw: 0.03, note: 'İki işlemci yuvası; uygun fiyatlı yoğunluk.' },
  { id: 'b_am5d', name: { real: 'AMD EPYC çift işlemcili anakart (DDR5)', fict: 'Atlas A5 Çift anakart' }, price: 790, socket: 'AM', ramType: 'DDR5', ramSlots: 24, cpuSockets: 2, gpuSlots: 4, powerKw: 0.03, note: 'İki işlemci yuvası, 24 bellek yuvası.' },
  { id: 'b_in4d', name: { real: 'Intel Xeon çift işlemcili anakart (DDR4)', fict: 'Boreal B4 Çift anakart' }, price: 370, socket: 'IN', ramType: 'DDR4', ramSlots: 16, cpuSockets: 2, gpuSlots: 4, powerKw: 0.03, note: 'İki işlemci yuvası; uygun fiyatlı yoğunluk.' },
  { id: 'b_in5d', name: { real: 'Intel Xeon çift işlemcili anakart (DDR5)', fict: 'Boreal B5 Çift anakart' }, price: 830, socket: 'IN', ramType: 'DDR5', ramSlots: 24, cpuSockets: 2, gpuSlots: 4, powerKw: 0.03, note: 'İki işlemci yuvası, 24 bellek yuvası.' },
  { id: 'b_in5q', name: { real: 'Intel Xeon dört işlemcili anakart (DDR5)', fict: 'Boreal B5 Dörtlü anakart' }, price: 1900, socket: 'IN', ramType: 'DDR5', ramSlots: 32, cpuSockets: 4, gpuSlots: 4, minSlots: 2, powerKw: 0.09, note: 'Dört işlemci yuvası; en az 2U kasa ister, çok güç çeker.' },
  // ---- GPU anakartları: daha çok ekran kartı yuvası. Kartların sığması için büyük GPU kasası da gerekir.
  { id: 'b_am4g', name: { real: 'AMD EPYC GPU anakartı (DDR4)', fict: 'Atlas A4 GPU anakart' }, price: 430, socket: 'AM', ramType: 'DDR4', ramSlots: 8, cpuSockets: 1, gpuSlots: 6, powerKw: 0.02, note: 'Altı ekran kartı yuvası; uygun fiyatlı GPU sunucusu.' },
  { id: 'b_in4g', name: { real: 'Intel Xeon GPU anakartı (DDR4)', fict: 'Boreal B4 GPU anakart' }, price: 410, socket: 'IN', ramType: 'DDR4', ramSlots: 8, cpuSockets: 1, gpuSlots: 6, powerKw: 0.02, note: 'Altı ekran kartı yuvası; uygun fiyatlı GPU sunucusu.' },
  { id: 'b_am5g', name: { real: 'AMD EPYC GPU anakartı (DDR5)', fict: 'Atlas A5 GPU anakart' }, price: 980, socket: 'AM', ramType: 'DDR5', ramSlots: 16, cpuSockets: 1, gpuSlots: 8, powerKw: 0.03, note: 'Sekiz ekran kartı yuvası; tek işlemcili yapay zekâ sunucusu.' },
  { id: 'b_in5g', name: { real: 'Intel Xeon GPU anakartı (DDR5)', fict: 'Boreal B5 GPU anakart' }, price: 1010, socket: 'IN', ramType: 'DDR5', ramSlots: 16, cpuSockets: 1, gpuSlots: 8, powerKw: 0.03, note: 'Sekiz ekran kartı yuvası; tek işlemcili yapay zekâ sunucusu.' },
  { id: 'b_am5dg', name: { real: 'AMD EPYC çift işlemcili GPU anakartı (DDR5)', fict: 'Atlas A5 Çift GPU anakart' }, price: 1700, socket: 'AM', ramType: 'DDR5', ramSlots: 24, cpuSockets: 2, gpuSlots: 8, powerKw: 0.05, note: 'Sekiz ekran kartı yuvası ve iki işlemci yuvası.' },
  { id: 'b_in5dg', name: { real: 'Intel Xeon çift işlemcili GPU anakartı (DDR5)', fict: 'Boreal B5 Çift GPU anakart' }, price: 1760, socket: 'IN', ramType: 'DDR5', ramSlots: 24, cpuSockets: 2, gpuSlots: 8, powerKw: 0.05, note: 'Sekiz ekran kartı yuvası ve iki işlemci yuvası.' },
  { id: 'b_am5x', name: { real: 'AMD EPYC çift işlemcili büyük GPU anakartı (DDR5)', fict: 'Atlas A5 Çift Büyük GPU anakart' }, price: 2650, socket: 'AM', ramType: 'DDR5', ramSlots: 32, cpuSockets: 2, gpuSlots: 10, powerKw: 0.08, note: 'On ekran kartı yuvası; on kart için 5U GPU kasası gerekir.' },
  { id: 'b_in5x', name: { real: 'Intel Xeon çift işlemcili büyük GPU anakartı (DDR5)', fict: 'Boreal B5 Çift Büyük GPU anakart' }, price: 2720, socket: 'IN', ramType: 'DDR5', ramSlots: 32, cpuSockets: 2, gpuSlots: 10, powerKw: 0.08, note: 'On ekran kartı yuvası; on kart için 5U GPU kasası gerekir.' },
];

export const CPUS: readonly CpuPart[] = [
  { id: 'cpu_am8', name: { real: 'AMD EPYC sınıfı · 8 çekirdek', fict: 'Atlas E8' }, price: 260, socket: 'AM', cores: 8, powerKw: 0.12, note: 'Az tüketir.' },
  { id: 'cpu_am12', name: { real: 'AMD EPYC sınıfı · 12 çekirdek', fict: 'Atlas E12' }, price: 410, socket: 'AM', cores: 12, powerKw: 0.18, note: 'Ucuz ve serin; küçük sunucular için.' },
  { id: 'cpu_am16', name: { real: 'AMD EPYC sınıfı · 16 çekirdek', fict: 'Atlas E16' }, price: 560, socket: 'AM', cores: 16, powerKw: 0.24, note: 'Küçük işler için dengeli.' },
  { id: 'cpu_am24', name: { real: 'AMD EPYC sınıfı · 24 çekirdek', fict: 'Atlas E24' }, price: 900, socket: 'AM', cores: 24, powerKw: 0.36, note: 'Çekirdek başına verimli.' },
  { id: 'cpu_am32', name: { real: 'AMD EPYC sınıfı · 32 çekirdek', fict: 'Atlas E32' }, price: 1300, socket: 'AM', cores: 32, powerKw: 0.5, note: 'Orta-üst sınıf; fiyatı dengeli.' },
  { id: 'cpu_am32e', name: { real: 'AMD EPYC sınıfı · 32 çekirdek · düşük güç', fict: 'Atlas E32 Eko' }, price: 1750, socket: 'AM', cores: 32, powerKw: 0.37, note: 'Pahalı ama az tüketir, az ısınır.' },
  { id: 'cpu_am48', name: { real: 'AMD EPYC sınıfı · 48 çekirdek', fict: 'Atlas E48' }, price: 2200, socket: 'AM', cores: 48, powerKw: 0.78, note: 'Yuva başına yüksek kapasite.' },
  { id: 'cpu_am64', name: { real: 'AMD EPYC sınıfı · 64 çekirdek', fict: 'Atlas E64' }, price: 3200, socket: 'AM', cores: 64, powerKw: 1.08, note: 'Yoğun ve sıcak.' },
  { id: 'cpu_am64e', name: { real: 'AMD EPYC sınıfı · 64 çekirdek · düşük güç', fict: 'Atlas E64 Eko' }, price: 4100, socket: 'AM', cores: 64, powerKw: 0.86, note: 'Pahalı ama 64 çekirdeği daha az elektrikle verir.' },
  { id: 'cpu_am96', name: { real: 'AMD EPYC sınıfı · 96 çekirdek', fict: 'Atlas E96' }, price: 5600, socket: 'AM', cores: 96, powerKw: 1.55, note: 'En yoğun model; büyük güç kaynağı ve iyi soğutma ister.' },
  { id: 'cpu_in8', name: { real: 'Intel Xeon sınıfı · 8 çekirdek', fict: 'Boreal X8' }, price: 240, socket: 'IN', cores: 8, powerKw: 0.13, note: 'En ucuz başlangıç.' },
  { id: 'cpu_in12', name: { real: 'Intel Xeon sınıfı · 12 çekirdek', fict: 'Boreal X12' }, price: 400, socket: 'IN', cores: 12, powerKw: 0.2, note: 'Başlangıcın bir üstü.' },
  { id: 'cpu_in16', name: { real: 'Intel Xeon sınıfı · 16 çekirdek', fict: 'Boreal X16' }, price: 560, socket: 'IN', cores: 16, powerKw: 0.27, note: 'Güncel nesil; dengeli tüketim.' },
  { id: 'cpu_in16o', name: { real: 'Intel Xeon sınıfı · 16 çekirdek · eski nesil', fict: 'Boreal X16 Klasik' }, price: 330, socket: 'IN', cores: 16, powerKw: 0.4, note: 'Çok ucuz ama çok tüketir ve ısınır.' },
  { id: 'cpu_in20', name: { real: 'Intel Xeon sınıfı · 20 çekirdek', fict: 'Boreal X20' }, price: 720, socket: 'IN', cores: 20, powerKw: 0.33, note: 'Orta sınıf.' },
  { id: 'cpu_in24', name: { real: 'Intel Xeon sınıfı · 24 çekirdek', fict: 'Boreal X24' }, price: 900, socket: 'IN', cores: 24, powerKw: 0.41, note: 'Orta sınıfın güçlüsü.' },
  { id: 'cpu_in32', name: { real: 'Intel Xeon sınıfı · 32 çekirdek', fict: 'Boreal X32' }, price: 1250, socket: 'IN', cores: 32, powerKw: 0.55, note: 'Orta-üst sınıf.' },
  { id: 'cpu_in44', name: { real: 'Intel Xeon sınıfı · 44 çekirdek', fict: 'Boreal X44' }, price: 1900, socket: 'IN', cores: 44, powerKw: 0.78, note: 'Yüksek kapasite, makul fiyat.' },
  { id: 'cpu_in56', name: { real: 'Intel Xeon sınıfı · 56 çekirdek', fict: 'Boreal X56' }, price: 2700, socket: 'IN', cores: 56, powerKw: 1.02, note: 'Ucuz ama çekirdek başına daha çok güç çeker.' },
  { id: 'cpu_in56e', name: { real: 'Intel Xeon sınıfı · 56 çekirdek · düşük güç', fict: 'Boreal X56 Eko' }, price: 3500, socket: 'IN', cores: 56, powerKw: 0.84, note: 'Pahalı ama daha az tüketir ve ısınır.' },
];

export const RAMS: readonly RamPart[] = [
  { id: 'ram4_16', name: { real: 'DDR4 16 GB modül', fict: 'DDR4 16 GB modül' }, price: 60, type: 'DDR4', gb: 16, powerKw: 0.004 },
  { id: 'ram4_32', name: { real: 'DDR4 32 GB modül', fict: 'DDR4 32 GB modül' }, price: 115, type: 'DDR4', gb: 32, powerKw: 0.005 },
  { id: 'ram5_32', name: { real: 'DDR5 32 GB modül', fict: 'DDR5 32 GB modül' }, price: 150, type: 'DDR5', gb: 32, powerKw: 0.005 },
  { id: 'ram5_64', name: { real: 'DDR5 64 GB modül', fict: 'DDR5 64 GB modül' }, price: 290, type: 'DDR5', gb: 64, powerKw: 0.007 },
];

export const DRIVES: readonly DrivePart[] = [
  { id: 'ssd1', name: { real: 'Samsung sınıfı SSD · 1 TB', fict: 'Mercan SSD · 1 TB' }, price: 110, kind: 'ssd', tb: 1, powerKw: 0.006, note: 'Dayanıklı.' },
  { id: 'ssd4', name: { real: 'Samsung sınıfı SSD · 4 TB', fict: 'Mercan SSD · 4 TB' }, price: 390, kind: 'ssd', tb: 4, powerKw: 0.008, note: 'Dayanıklı, hızlı.' },
  { id: 'hdd8', name: { real: 'Western Digital sınıfı HDD · 8 TB', fict: 'Kaya HDD · 8 TB' }, price: 300, kind: 'hdd', tb: 8, powerKw: 0.009, note: 'TB başına ucuz; daha çabuk yıpranır.' },
  { id: 'hdd16', name: { real: 'Seagate sınıfı HDD · 16 TB', fict: 'Kaya HDD · 16 TB' }, price: 520, kind: 'hdd', tb: 16, powerKw: 0.011, note: 'En ucuz depolama; daha çabuk yıpranır.' },
];

/**
 * Ekran kartları: gerçek modeller. Bellek ve güç değerleri üreticilerin yayımladığı değerlerdir; fiyat ve GPU birimi
 * oyun dengesi içindir. Liste küçükten büyüğe dizilidir. `gpu_s`, `gpu_m`, `gpu_l` eski kayıtların kullandığı
 * kimliklerdir: değerleri değişmez.
 * Takas: oyuncu kartları (GeForce, Radeon RX) birim başına ucuzdur ama çok tüketir; veri merkezi kartları
 * (L4, L40S, A100, H100, H200) pahalıdır ama birim başına az tüketir ve tek yuvaya çok iş sığdırır.
 */
export const GPUS: readonly GpuPart[] = [
  { id: 'gpu_t4', name: { real: 'NVIDIA T4 · 16 GB', fict: 'Yıldız G2' }, brand: 'NVIDIA', price: 760, units: 2, powerKw: 0.07, note: 'Küçük ve ucuz; çok az tüketir.' },
  { id: 'gpu_l4', name: { real: 'NVIDIA L4 · 24 GB', fict: 'Yıldız G3' }, brand: 'NVIDIA', price: 1260, units: 3, powerKw: 0.072, note: 'Küçük kartların verimlisi: az elektrik, az ısı.' },
  { id: 'gpu_b60', name: { real: 'Intel Arc Pro B60 · 24 GB', fict: 'Kutup P4' }, brand: 'Intel', price: 1150, units: 4, powerKw: 0.2, note: 'Ucuz ve bol bellekli; gücüne göre çok tüketir.' },
  { id: 'gpu_s', name: { real: 'NVIDIA A10 · 24 GB', fict: 'Yıldız G4' }, brand: 'NVIDIA', price: 1400, units: 4, powerKw: 0.15, note: 'Giriş seviyesi sunucu kartı.' },
  { id: 'gpu_4070', name: { real: 'NVIDIA GeForce RTX 4070 · 12 GB', fict: 'Yıldız R5' }, brand: 'NVIDIA', price: 1500, units: 5, powerKw: 0.2, note: 'Oyuncu kartı: ucuz ama birim başına çok tüketir.' },
  { id: 'gpu_5070', name: { real: 'NVIDIA GeForce RTX 5070 · 12 GB', fict: 'Yıldız R7' }, brand: 'NVIDIA', price: 2050, units: 7, powerKw: 0.25, note: 'Yeni nesil oyuncu kartı; fiyatına göre güçlü.' },
  { id: 'gpu_9070', name: { real: 'AMD Radeon RX 9070 XT · 16 GB', fict: 'Alev X8' }, brand: 'AMD', price: 2300, units: 8, powerKw: 0.304, note: 'Oyuncu kartı; birim başına ucuz, sıcak çalışır.' },
  { id: 'gpu_7900', name: { real: 'AMD Radeon RX 7900 XTX · 24 GB', fict: 'Alev X9' }, brand: 'AMD', price: 2500, units: 9, powerKw: 0.355, note: 'Birim başına en ucuz kartlardan; çok tüketir.' },
  { id: 'gpu_w7900', name: { real: 'AMD Radeon PRO W7900 · 48 GB', fict: 'Alev P9' }, brand: 'AMD', price: 2900, units: 9, powerKw: 0.295, note: 'İş istasyonu kartı; bol bellekli, dengeli tüketim.' },
  { id: 'gpu_5080', name: { real: 'NVIDIA GeForce RTX 5080 · 16 GB', fict: 'Yıldız R10' }, brand: 'NVIDIA', price: 2950, units: 10, powerKw: 0.36, note: 'Güçlü oyuncu kartı; ucuz ama sıcak.' },
  { id: 'gpu_m', name: { real: 'NVIDIA A40 · 48 GB', fict: 'Yıldız G10' }, brand: 'NVIDIA', price: 3400, units: 10, powerKw: 0.3, note: 'Dengeli veri merkezi kartı.' },
  { id: 'gpu_4090', name: { real: 'NVIDIA GeForce RTX 4090 · 24 GB', fict: 'Yıldız R13' }, brand: 'NVIDIA', price: 3900, units: 13, powerKw: 0.45, note: 'Çok güçlü oyuncu kartı; büyük güç kaynağı ister.' },
  { id: 'gpu_l40s', name: { real: 'NVIDIA L40S · 48 GB', fict: 'Yıldız G14' }, brand: 'NVIDIA', price: 4800, units: 14, powerKw: 0.35, note: 'Yapay zekâ ve görüntü işleri için verimli sunucu kartı.' },
  { id: 'gpu_a100', name: { real: 'NVIDIA A100 · 80 GB', fict: 'Yıldız A14' }, brand: 'NVIDIA', price: 5400, units: 14, powerKw: 0.3, note: 'Pahalı ama az tüketir; uzun süre çalışacak sunucular için.' },
  { id: 'gpu_5090', name: { real: 'NVIDIA GeForce RTX 5090 · 32 GB', fict: 'Yıldız R17' }, brand: 'NVIDIA', price: 5100, units: 17, powerKw: 0.575, note: 'En güçlü oyuncu kartı; çok elektrik çeker, çok ısınır.' },
  { id: 'gpu_h100', name: { real: 'NVIDIA H100 · 80 GB', fict: 'Yıldız H20' }, brand: 'NVIDIA', price: 8900, units: 20, powerKw: 0.35, note: 'Birim başına en az elektrik çeken kart; pahalıdır.' },
  { id: 'gpu_l', name: { real: 'NVIDIA RTX PRO 6000 Blackwell Server Edition · 96 GB', fict: 'Yıldız G24' }, brand: 'NVIDIA', price: 8500, units: 24, powerKw: 0.6, note: 'Çok güçlü, çok sıcak; 96 GB bellekli sunucu kartı.' },
  { id: 'gpu_h200', name: { real: 'NVIDIA H200 NVL · 141 GB', fict: 'Yıldız H32' }, brand: 'NVIDIA', price: 13500, units: 32, powerKw: 0.6, note: 'En güçlü kart: tek yuvaya en çok iş; çok pahalıdır.' },
];

export const PSUS: readonly PsuPart[] = [
  { id: 'psu045', name: { real: '450 W güç kaynağı', fict: '450 W güç kaynağı' }, price: 90, capacityKw: 0.45, efficiency: 0.9, redundant: false, note: 'Küçük sistemler için.' },
  { id: 'psu08', name: { real: '800 W güç kaynağı', fict: '800 W güç kaynağı' }, price: 160, capacityKw: 0.8, efficiency: 0.92, redundant: false, note: 'Orta sistemler için.' },
  { id: 'psu12', name: { real: '1200 W güç kaynağı', fict: '1200 W güç kaynağı' }, price: 240, capacityKw: 1.2, efficiency: 0.93, redundant: false, note: 'Tek ekran kartlı sistemler için.' },
  { id: 'psu16', name: { real: '1600 W güç kaynağı', fict: '1600 W güç kaynağı' }, price: 330, capacityKw: 1.6, efficiency: 0.94, redundant: false, note: 'Yoğun sistemler için.' },
  { id: 'psu20t', name: { real: '2000 W titanyum güç kaynağı', fict: '2000 W titanyum güç kaynağı' }, price: 560, capacityKw: 2, efficiency: 0.96, redundant: false, note: 'En verimlisi: prizden daha az çeker, daha az ısınır.' },
  { id: 'psu32', name: { real: '3200 W güç kaynağı', fict: '3200 W güç kaynağı' }, price: 620, capacityKw: 3.2, efficiency: 0.94, redundant: false, note: 'İki-üç büyük ekran kartı için.' },
  { id: 'psu48', name: { real: '4800 W güç kaynağı', fict: '4800 W güç kaynağı' }, price: 980, capacityKw: 4.8, efficiency: 0.95, redundant: false, note: 'Dört büyük ekran kartlı sistemler için.' },
  { id: 'psu64', name: { real: '6400 W güç kaynağı', fict: '6400 W güç kaynağı' }, price: 1340, capacityKw: 6.4, efficiency: 0.95, redundant: false, note: 'Çok işlemcili ve GPU\'lu sunucular için.' },
  { id: 'psu80', name: { real: '8000 W güç kaynağı', fict: '8000 W güç kaynağı' }, price: 1720, capacityKw: 8, efficiency: 0.95, redundant: false, note: 'Dört işlemci ve dört ekran kartını birlikte taşır.' },
  { id: 'psu100', name: { real: '10000 W güç kaynağı', fict: '10000 W güç kaynağı' }, price: 2180, capacityKw: 10, efficiency: 0.95, redundant: false, note: 'Sekiz büyük ekran kartlı sunucular için.' },
  { id: 'psu120', name: { real: '12000 W güç kaynağı', fict: '12000 W güç kaynağı' }, price: 2650, capacityKw: 12, efficiency: 0.95, redundant: false, note: 'On büyük ekran kartı ve iki işlemciyi birlikte taşır.' },
  { id: 'psu08r', name: { real: '800 W yedekli güç kaynağı (1+1)', fict: '800 W yedekli güç kaynağı (1+1)' }, price: 300, capacityKw: 0.8, efficiency: 0.92, redundant: true, note: 'Biri arızalanırsa sunucu çalışmaya devam eder.' },
  { id: 'psu16r', name: { real: '1600 W yedekli güç kaynağı (1+1)', fict: '1600 W yedekli güç kaynağı (1+1)' }, price: 480, capacityKw: 1.6, efficiency: 0.94, redundant: true, note: 'Yoğun sistemler için; arızaya dayanıklı.' },
  { id: 'psu24r', name: { real: '2400 W yedekli güç kaynağı (1+1)', fict: '2400 W yedekli güç kaynağı (1+1)' }, price: 640, capacityKw: 2.4, efficiency: 0.94, redundant: true, note: 'GPU sistemleri için; arızaya dayanıklı.' },
  { id: 'psu32r', name: { real: '3200 W yedekli güç kaynağı (1+1)', fict: '3200 W yedekli güç kaynağı (1+1)' }, price: 920, capacityKw: 3.2, efficiency: 0.94, redundant: true, note: 'Çok ekran kartlı sistemler için; arızaya dayanıklı.' },
  { id: 'psu48r', name: { real: '4800 W yedekli güç kaynağı (2+2)', fict: '4800 W yedekli güç kaynağı (2+2)' }, price: 1450, capacityKw: 4.8, efficiency: 0.95, redundant: true, note: 'Dört büyük ekran kartlı sistemler için; arızaya dayanıklı.' },
  { id: 'psu64r', name: { real: '6400 W yedekli güç kaynağı (2+2)', fict: '6400 W yedekli güç kaynağı (2+2)' }, price: 2050, capacityKw: 6.4, efficiency: 0.95, redundant: true, note: 'Çok işlemcili sistemler için; arızaya dayanıklı.' },
  { id: 'psu80r', name: { real: '8000 W yedekli güç kaynağı (3+3)', fict: '8000 W yedekli güç kaynağı (3+3)' }, price: 2680, capacityKw: 8, efficiency: 0.95, redundant: true, note: 'Dört işlemcili kurulumlar için; arızaya dayanıklı.' },
  { id: 'psu100r', name: { real: '10000 W yedekli güç kaynağı (4+4)', fict: '10000 W yedekli güç kaynağı (4+4)' }, price: 3350, capacityKw: 10, efficiency: 0.95, redundant: true, note: 'Sekiz ekran kartlı sunucular için; arızaya dayanıklı.' },
  { id: 'psu120r', name: { real: '12000 W yedekli güç kaynağı (4+4)', fict: '12000 W yedekli güç kaynağı (4+4)' }, price: 4050, capacityKw: 12, efficiency: 0.95, redundant: true, note: 'En ağır kurulumlar için; arızaya dayanıklı.' },
];

export const COOLINGS: readonly CoolingPart[] = [
  { id: 'cool_fan', name: { real: 'Yüksek devirli fan seti', fict: 'Yüksek devirli fan seti' }, price: 120, heatFactor: 0.92, powerKw: 0.01, note: 'Isıyı %8 azaltır.' },
  { id: 'cool_liq', name: { real: 'Kapalı devre sıvı soğutma', fict: 'Kapalı devre sıvı soğutma' }, price: 450, heatFactor: 0.8, powerKw: 0.02, note: 'Isıyı %20 azaltır.' },
];

export interface BuildParts {
  chassis: string;
  board: string;
  cpu: string;
  /** Takılı işlemci sayısı; verilmezse 1. Anakartın işlemci yuvası sayısını aşamaz. */
  cpuCount?: number;
  ram: string;
  ramCount: number;
  drive: string;
  driveCount: number;
  gpu: string | null;
  gpuCount: number;
  psu: string;
  cooling: string | null;
}

export interface TemplateDef {
  id: string;
  name: string;
  desc: string;
  build: BuildParts;
}

/** Hazır sunucular: oyunun kendi şablonları. Oyuncunun kaydettiği şablonlar oyun durumunda tutulur. */
export const PREBUILT: readonly TemplateDef[] = [
  {
    id: 'eco', name: 'Ekonomik Sunucu', desc: 'Ucuz, az tüketir, az iş çıkarır.',
    build: { chassis: 'c1u', board: 'b_in4', cpu: 'cpu_in8', ram: 'ram4_16', ramCount: 2, drive: 'ssd1', driveCount: 2, gpu: null, gpuCount: 0, psu: 'psu045', cooling: null },
  },
  {
    id: 'bal', name: 'Dengeli Sunucu', desc: 'Yuva başına iyi kapasite, orta tüketim.',
    build: { chassis: 'c1u', board: 'b_am5', cpu: 'cpu_am24', ram: 'ram5_32', ramCount: 4, drive: 'ssd4', driveCount: 2, gpu: null, gpuCount: 0, psu: 'psu08', cooling: null },
  },
  {
    id: 'perf', name: 'Yüksek Performanslı Sunucu', desc: 'Çok güçlü ve çok sıcak. 2 yuva kaplar.',
    build: { chassis: 'c2u', board: 'b_am5', cpu: 'cpu_am64', ram: 'ram5_64', ramCount: 6, drive: 'ssd4', driveCount: 3, gpu: null, gpuCount: 0, psu: 'psu16', cooling: null },
  },
  {
    id: 'sto', name: 'Depolama Sunucusu', desc: 'Az işlem gücü, çok disk alanı.',
    build: { chassis: 'c1u', board: 'b_in4', cpu: 'cpu_in8', ram: 'ram4_16', ramCount: 2, drive: 'hdd8', driveCount: 4, gpu: null, gpuCount: 0, psu: 'psu045', cooling: null },
  },
  {
    id: 'gpu', name: 'GPU Sunucusu', desc: 'Yapay zekâ ve video işleri için iki ekran kartı. 2 yuva kaplar.',
    build: { chassis: 'c2u', board: 'b_am5', cpu: 'cpu_am24', ram: 'ram5_64', ramCount: 4, drive: 'ssd4', driveCount: 2, gpu: 'gpu_m', gpuCount: 2, psu: 'psu16', cooling: null },
  },
];

export interface IspPlan {
  id: string;
  /** Sağlayıcının kimliği (ISP_PROVIDERS). */
  provider: string;
  name: PartName;
  mbps: number;
  dailyCost: number;
  setupFee: number;
  /** Hattın kendisinin süzdüğü DDoS trafiği (Mbps); yoksa koruma yok. */
  scrubMbps?: number;
  note: string;
}

/** İnternet sağlayıcıları (kurgusal). Her birinin ayrı bir güçlü yanı var. */
export const ISP_PROVIDERS: readonly { id: string; name: string; note: string }[] = [
  { id: 'marmara', name: 'Marmara Net', note: 'Ucuz tarifeler, düşük kurulum ücreti.' },
  { id: 'anadolu', name: 'Anadolu Fiber', note: 'Dengeli fiyat; küçükten omurgaya geniş seçenek.' },
  { id: 'bogaz', name: 'Boğaz Telekom', note: 'Kurulum ücreti almaz; günlük ücreti daha yüksektir.' },
  { id: 'kalkan', name: 'Kalkan Net', note: 'Pahalıdır ama DDoS saldırılarını kendi hattında süzer.' },
];

/** Tarifeler hıza, aynı hızda günlük ücrete göre sıralıdır. */
export const ISP_PLANS: readonly IspPlan[] = [
  { id: 'isp_mn100', provider: 'marmara', name: { real: 'Marmara 100 Mbps', fict: 'Marmara 100 Mbps' }, mbps: 100, dailyCost: 22, setupFee: 60, note: 'En ucuz hat; tek raf için.' },
  { id: 'isp_s', provider: 'anadolu', name: { real: 'Fiber 200 Mbps', fict: 'Fiber 200 Mbps' }, mbps: 200, dailyCost: 40, setupFee: 100, note: 'Küçük tesis için yeterli.' },
  { id: 'isp_bt200', provider: 'bogaz', name: { real: 'Esnek 200 Mbps', fict: 'Esnek 200 Mbps' }, mbps: 200, dailyCost: 52, setupFee: 0, note: 'Kurulum ücreti yok; günlüğü daha pahalı.' },
  { id: 'isp_mn300', provider: 'marmara', name: { real: 'Marmara 300 Mbps', fict: 'Marmara 300 Mbps' }, mbps: 300, dailyCost: 58, setupFee: 120, note: 'Ucuz ara basamak.' },
  { id: 'isp_an500', provider: 'anadolu', name: { real: 'Fiber 500 Mbps', fict: 'Fiber 500 Mbps' }, mbps: 500, dailyCost: 85, setupFee: 200, note: 'Orta boy tesis için.' },
  { id: 'isp_kn500', provider: 'kalkan', name: { real: 'Korumalı 500 Mbps', fict: 'Korumalı 500 Mbps' }, mbps: 500, dailyCost: 130, setupFee: 300, scrubMbps: 1000, note: '1.000 Mbps saldırı trafiğini hatta süzer.' },
  { id: 'isp_m', provider: 'anadolu', name: { real: 'Kurumsal 1 Gbps', fict: 'Kurumsal 1 Gbps' }, mbps: 1000, dailyCost: 150, setupFee: 300, note: 'Büyüyen tesis için.' },
  { id: 'isp_mn1000', provider: 'marmara', name: { real: 'Marmara 1 Gbps', fict: 'Marmara 1 Gbps' }, mbps: 1000, dailyCost: 165, setupFee: 250, note: 'Kurulumu ucuz, günlüğü biraz pahalı.' },
  { id: 'isp_bt1000', provider: 'bogaz', name: { real: 'Esnek 1 Gbps', fict: 'Esnek 1 Gbps' }, mbps: 1000, dailyCost: 190, setupFee: 0, note: 'Kurulum ücreti yok; sık tarife değiştirenler için.' },
  { id: 'isp_kn2000', provider: 'kalkan', name: { real: 'Korumalı 2 Gbps', fict: 'Korumalı 2 Gbps' }, mbps: 2000, dailyCost: 360, setupFee: 600, scrubMbps: 4000, note: '4.000 Mbps saldırı trafiğini hatta süzer.' },
  { id: 'isp_an2500', provider: 'anadolu', name: { real: 'Kurumsal 2,5 Gbps', fict: 'Kurumsal 2,5 Gbps' }, mbps: 2500, dailyCost: 290, setupFee: 500, note: '1 Gbps yetmeyen tesis için.' },
  { id: 'isp_bt5000', provider: 'bogaz', name: { real: 'Esnek 5 Gbps', fict: 'Esnek 5 Gbps' }, mbps: 5000, dailyCost: 520, setupFee: 0, note: 'Kurulum ücreti yok; çekirdek anahtar gerektirir.' },
  { id: 'isp_l', provider: 'anadolu', name: { real: 'Omurga 10 Gbps', fict: 'Omurga 10 Gbps' }, mbps: 10000, dailyCost: 600, setupFee: 900, note: 'Büyük tesis; çekirdek anahtar gerektirir.' },
  { id: 'isp_kn10000', provider: 'kalkan', name: { real: 'Korumalı 10 Gbps', fict: 'Korumalı 10 Gbps' }, mbps: 10000, dailyCost: 820, setupFee: 1200, scrubMbps: 10000, note: '10.000 Mbps saldırı trafiğini hatta süzer; çekirdek anahtar gerektirir.' },
  // ---- 10 Gbps üstü: daha büyük anahtar ister.
  { id: 'isp_an25', provider: 'anadolu', name: { real: 'Omurga 25 Gbps', fict: 'Omurga 25 Gbps' }, mbps: 25000, dailyCost: 1150, setupFee: 1800, note: '10 Gbps yetmeyen tesis için; 25 Gbps anahtar gerektirir.' },
  { id: 'isp_bt25', provider: 'bogaz', name: { real: 'Esnek 25 Gbps', fict: 'Esnek 25 Gbps' }, mbps: 25000, dailyCost: 1420, setupFee: 0, note: 'Kurulum ücreti yok; 25 Gbps anahtar gerektirir.' },
  { id: 'isp_kn25', provider: 'kalkan', name: { real: 'Korumalı 25 Gbps', fict: 'Korumalı 25 Gbps' }, mbps: 25000, dailyCost: 1650, setupFee: 2400, scrubMbps: 25000, note: '25 Gbps saldırı trafiğini süzer; 25 Gbps anahtar gerektirir.' },
  { id: 'isp_an40', provider: 'anadolu', name: { real: 'Omurga 40 Gbps', fict: 'Omurga 40 Gbps' }, mbps: 40000, dailyCost: 1650, setupFee: 2600, note: 'Çok salonlu tesis için; 40 Gbps omurga anahtarı gerektirir.' },
  { id: 'isp_an100', provider: 'anadolu', name: { real: 'Omurga 100 Gbps', fict: 'Omurga 100 Gbps' }, mbps: 100000, dailyCost: 3300, setupFee: 5000, note: 'En hızlı hat; 100 Gbps omurga anahtarı gerektirir.' },
  { id: 'isp_bt100', provider: 'bogaz', name: { real: 'Esnek 100 Gbps', fict: 'Esnek 100 Gbps' }, mbps: 100000, dailyCost: 4100, setupFee: 0, note: 'Kurulum ücreti yok; 100 Gbps omurga anahtarı gerektirir.' },
  { id: 'isp_kn100', provider: 'kalkan', name: { real: 'Korumalı 100 Gbps', fict: 'Korumalı 100 Gbps' }, mbps: 100000, dailyCost: 4600, setupFee: 6500, scrubMbps: 100000, note: '100 Gbps saldırı trafiğini süzer; 100 Gbps omurga anahtarı gerektirir.' },
];

function byId<T extends { id: string }>(list: readonly T[], id: string | null | undefined): T | undefined {
  return id ? list.find((p) => p.id === id) : undefined;
}

export const findChassis = (id: string): ChassisPart | undefined => byId(CHASSIS, id);
export const findBoard = (id: string): BoardPart | undefined => byId(BOARDS, id);
export const findCpu = (id: string): CpuPart | undefined => byId(CPUS, id);
export const findRam = (id: string): RamPart | undefined => byId(RAMS, id);
export const findDrive = (id: string): DrivePart | undefined => byId(DRIVES, id);
export const findGpu = (id: string | null): GpuPart | undefined => byId(GPUS, id);
export const findPsu = (id: string): PsuPart | undefined => byId(PSUS, id);
export const findCooling = (id: string | null): CoolingPart | undefined => byId(COOLINGS, id);
export const findIsp = (id: string | null | undefined): IspPlan | undefined => byId(ISP_PLANS, id);
export const findPrebuilt = (id: string): TemplateDef | undefined => byId(PREBUILT, id);

/** Katalog adını seçili ad setine göre verir. */
export function partName(name: PartName, realNames: boolean): string {
  return realNames ? name.real : name.fict;
}

export const CATALOG_DISCLAIMER =
  'Katalogdaki fiyat, güç ve kapasite değerleri oyun dengesi için uydurulmuş örneklerdir; gerçek ürün özellikleri değildir. Ekran kartları gerçek modellerin adını taşır: bellekleri ve güç tüketimleri üreticilerin yayımladığı değerlerdir, fiyatları ve GPU birimleri oyun içindir. Marka adları sahiplerine aittir; bu oyunla bir ilişkileri ya da sponsorlukları yoktur.';

/** Yerleştirilen nesnelerin gerçek / kurgusal adları (şimdilik ağ cihazları). Diğer nesneler config'teki adını kullanır. */
export const OBJECT_NAMES: Record<string, PartName> = {
  modem: { real: 'Zyxel sınıfı Fiber Modem · 300 Mbps', fict: 'Fiber Modem 300 Mbps' },
  sw_s: { real: 'Cisco Catalyst sınıfı Anahtar · 1 Gbps', fict: 'Ağ Anahtarı 1 Gbps' },
  sw_m: { real: 'MikroTik sınıfı Anahtar · 2,5 Gbps', fict: 'Ağ Anahtarı 2,5 Gbps' },
  sw_l: { real: 'Arista 7000 sınıfı Çekirdek Anahtar · 10 Gbps', fict: 'Çekirdek Anahtar 10 Gbps' },
  sw_xl: { real: 'Juniper QFX sınıfı Çekirdek Anahtar · 25 Gbps', fict: 'Çekirdek Anahtar 25 Gbps' },
  sw_40: { real: 'Cisco Nexus sınıfı Omurga Anahtarı · 40 Gbps', fict: 'Omurga Anahtarı 40 Gbps' },
  sw_100: { real: 'Arista 7800 sınıfı Omurga Anahtarı · 100 Gbps', fict: 'Omurga Anahtarı 100 Gbps' },
};

export function objectDisplayName(type: string, fallback: string, realNames: boolean): string {
  const name = OBJECT_NAMES[type];
  return name ? partName(name, realNames) : fallback;
}
