# SERVERCORE — Veri Merkezi Simülatörü

Gerçek zamanlı 3D bir veri merkezi kurma ve yönetme oyunu. Raf yerleştirir, parçalardan sunucu toplar, ağı ve gücü kurar, müşteri işlerini alır, arızaları araştırır ve tesisi büyütürsün. Tarayıcıda ya da Windows masaüstü uygulaması olarak çalışır; hesap, sunucu ya da dış servis gerektirmez.

## Windows'a kurma

Son sürüm deponun **Releases** bölümünde durur: <https://github.com/Jdhdsjsj/oyun/releases/latest>

1. Sayfadaki `SERVERCORE-Kurulum-….exe` dosyasını indir ve çift tıkla.
2. Oyun kurulur, **masaüstüne** ve Başlat menüsüne **SERVERCORE** kısayolu gelir, oyun kendiliğinden açılır.

Kurulum yönetici izni istemez (yalnızca senin kullanıcına kurar); terminal ya da geliştirme sunucusu gerekmez. İmzasız olduğu için Windows ilk açılışta "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir; "Ek bilgi → Yine de çalıştır" ile açılır. Kaldırmak için Windows'ta Ayarlar → Uygulamalar → SERVERCORE.

**Güncelleme:** Releases'taki yeni kurulum dosyasını eskisinin üzerine kur. Masaüstü kısayolu silinmişse geri gelir.

**Kayıtlar** `%APPDATA%\SERVERCORE\saves` klasöründe durur (`servercore.save.manual.json`, `servercore.save.auto.json`). Oyunu güncellemek ya da kaldırmak kayıtlara dokunmaz; eski taşınabilir EXE ile oynanmış kayıtlar da kurulu oyunda açılır. Klasörün yolu oyun içinde Menü'de de yazar.

Kurulum dosyası bu depodaki **GitHub Actions** iş akışıyla (Actions → **Windows EXE**) Windows üzerinde derlenir; `main` dalındaki her başarılı derleme Releases bölümünde son sürüm olarak yayımlanır.

## Yerelde çalıştırma

Node.js 22 gerekir.

```bash
npm install
npm run dev          # tarayıcıda geliştirme sürümü (http://localhost:5173)
npm test             # birim testleri
npm run typecheck    # tip denetimi
npm run build        # üretim derlemesi → dist/
npm run desktop      # derle ve masaüstü penceresinde aç
npm run dist:win     # Windows'ta: release/ klasörüne kurulum dosyası (SERVERCORE-Kurulum-….exe) üretir
```

## Nasıl oynanır

1. **Raf yerleştir.** Soldan bir raf seç, sunucu odasında yeşil kareye tıkla (`R` döndürür).
2. **Sunucu tak.** Rafa tıkla; hazır bir sunucu tak ya da "Parçalardan sunucu topla" ile kendin kur. Uyumsuz parçalar nedeniyle birlikte gösterilir.
3. **Ağı kur.** Bir ağ anahtarı yerleştir, Ağ penceresinden (`N`) internet tarifesi seç. Ağa bağlı olmayan raf iş alamaz.
4. **Soğut ve besle.** Soğutucuyu sıcak rafın yanına, güç ünitelerini / UPS'i / jeneratörü enerji odasına koy.
5. **İş al.** Sözleşmeler (`C`) ekranında her iş türü farklı kaynak ister; tablo neyin eksik olduğunu gösterir.
6. **Zamanı başlat.** `Boşluk` duraklatır/başlatır, `1` `2` `3` hızı değiştirir.

Diğer kısayollar: `G` ızgara, `H` ısı haritası, `V` tesiste yürü / yönetim kamerası, `T` tesis yönetimi ve ekip, `F` finans, `M` menü, `Esc` vazgeç.
Yürüyüşte `W A S D` ile yürünür, `Q E` ya da sol sürükleme ile bakılır, `Shift` hızlandırır.

### Öne çıkan sistemler

- **Odalar:** Sunucu odası, enerji odası (güç ünitesi, UPS, jeneratör), operasyon odası (çalışan masaları) ve satın alınınca açılan **ikinci sunucu salonu**. Kapılı cam bölmelerle ayrılır; duvarlar ısıyı da ayırır.
- **Altyapı ısısı:** Güç üniteleri, UPS, çalışan jeneratör ve dolu masalar bulundukları odayı ısıtır; 30 °C üstünde güç üniteleri daha az güç dağıtır. Her odaya soğutucu konabilir.
- **Taşıma:** Seçili nesnede "Taşı" — nesne içindekilerle birlikte, ücretsiz olarak yeni yerine gider.
- **3D sunucu montajı:** "Parçalardan sunucu topla" penceresinde açık kasa 3D görünür; boş bellek / disk / ekran kartı yuvasına tıklayınca parça takılır, dolu yuvaya tıklayınca sökülür. Takılı bir sunucunun kasası "Kasayı incele" ile açılır. Raf seçilince cam kapağı açılır.
- **Şablonlar ve toplu kurulum:** kaydedilen şablonla "Rafı doldur".
- **Beş iş türü:** web, yapay zekâ, oyun sunucusu, video, bulut yedekleme; her birinin güvenilirlik düzeyi var.
- **Ağ:** internet tarifeleri, anahtar girişleri; raf kendiliğinden en yakın anahtara bağlanır ya da kablosunu elle istediğin anahtara takarsın.
- **Güç ve soğutma:** şebeke kesintileri, UPS ve jeneratör; ısı haritası.
- **Arıza araştırma:** disk / fan / güç kaynağı önce belirti verir; üç yardım seviyesi; parçayı kendin değiştir ya da teknisyen çağır.
- **Hikâyeli görevler:** hazırlık süresi olan özel etkinlikler; sonuç kapasiteye ve kesintisizliğe bağlı.
- **Ekip (isteğe bağlı, her çalışana bir masa gerekir):**
  - Satış Temsilcisi — kapasiteye sığan teklifleri kendiliğinden imzalar, sığmayanı imzalamaz.
  - Bakım Teknisyeni — arızalara çağrı ücreti olmadan müdahale eder; bir rafa atanırsa o raf yarı hızda yıpranır.
  - Müşteri Temsilcisi — memnuniyet daha yavaş düşer, daha hızlı toparlanır.
  - Enerji Mühendisi — elektrik faturası %12 düşer.
- **Şirket kimliği:** ad, renk, logo, şirket geçmişi, hatıra rafı. **Kariyer** ve **serbest** mod.

## Kayıt uyumluluğu

Kayıtlar sürüm numarası taşır. Eski (v1) kayıtlar açılırken yeni biçime taşınır: nesneler, sunucular, para, sözleşmeler ve geçmiş korunur; diskteki eski dosya yükleme sırasında değiştirilmez. Oda kuralından önce yanlış odaya konmuş nesneler yerinde kalır ve çalışmaya devam eder. Bozuk kayıt oyunu çökertmez; neden açılamadığı yazılır.

## Proje yapısı

```
src/sim/      Saf simülasyon: kurallar, ekonomi, ısı, ağ, arıza, görev, kayıt (arayüzden bağımsız, test edilir)
src/sim/config.ts   Tüm denge değerleri, odalar, çalışanlar
src/sim/catalog.ts  Parça kataloğu (veri)
src/game/     Oyun durumu, sabit adımlı saat, kayıt deposu
src/three/    3D sahne (Three.js): oda, modeller, kamera, yürüyüş
src/ui/       Arayüz (React)
src/audio/    Ortam sesi (Web Audio ile üretilir, ses dosyası yok)
electron/     Masaüstü kabuğu
tests/        Birim testleri ve üç strateji senaryosu
tools/        Test koşucusu, tarayıcı içi uçtan uca test, denge aracı
```

`tools/e2e.mjs` tarayıcı içi uçtan uca testtir; Playwright ve Chrome ister, `npm install` ile gelmez (isteğe bağlı: `npm i -D playwright`, sonra `PLAYWRIGHT_FROM=./node_modules/ CHROME=<chrome yolu> node tools/e2e.mjs`). `tools/build.mjs` ağ erişimi olmayan ortamlar için esbuild ile yedek derleme betiğidir.

## Otomatik deneme

Windows EXE iş akışı, paketlediği uygulamayı Windows makinesinde gerçekten açar ve şu akışları dener: oyunun yüklenmesi, 3D sahnenin çizilmesi, yeni oyun, kaydetme, yükleme ve pencerenin kapanması. Ardından gerçek `%APPDATA%\SERVERCORE\saves` klasörüyle bir kez daha açıp kaydın oraya yazıldığını doğrular, kurulum dosyasını sessizce kurar, **masaüstüne kısayol geldiğini** denetler ve oyunu o kısayolun gösterdiği yerden açarak kurulumdan önceki kaydın yerinde durduğunu doğrular. Son olarak kısayolu silip kurulumu üzerine kurar: kısayol geri gelmeli, kayıt silinmemeli, oyun yine açılmalıdır. Herhangi biri başarısız olursa iş akışı kırmızıya döner; sonuçlar çalışmanın özet sayfasında listelenir. Bu deneme yalnızca `SERVERCORE_SMOKE=1` ortam değişkeniyle çalışır ve varsayılan olarak geçici bir veri klasörü kullanır; gerçek kayıtlara dokunmaz (`SERVERCORE_SMOKE_REAL_DIR=1` yalnızca derleme makinesi içindir).

## Bilinen sınırlar

- 3D montajda bellek, disk ve ekran kartı yuvalara tıklanarak takılır; kasa, anakart, işlemci, güç kaynağı ve ek soğutma listeden seçilir (3D görünüm seçimi anında gösterir).
- Operasyon odasının sıcaklığı çalışanları etkilemez; ısı haritasında görünür ama bir sonucu yoktur.
- Akıcılık yalnızca ekran kartı olmayan derleme makinesinde ölçüldü; kendi bilgisayarındaki değeri Menü → Grafik kalitesi altında görürsün.
- Ortam sesi isteğe bağlıdır ve varsayılan olarak kapalıdır.

## Donanım adları hakkında

Parça kataloğunda ve ağ anahtarlarında gerçek ürün ailelerinin adları kullanılabilir (Menü'den kurgusal adlara geçilebilir). Fiyat, güç ve kapasite değerleri oyun dengesi için uydurulmuş örneklerdir; gerçek ürün özellikleri değildir. Logo ve ürün görseli kullanılmaz. Marka adları sahiplerine aittir; bu oyunla bir ilişkileri ya da sponsorlukları yoktur. Oyunun ticari olarak yayımlanması düşünülürse marka kullanımı ayrıca hukuki incelemeden geçirilmelidir.

Yazı tipi: Fira Sans (SIL Open Font License; `src/fonts/OFL.txt`).
