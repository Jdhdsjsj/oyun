# SERVERCORE — Veri Merkezi Simülatörü

Gerçek zamanlı 3D bir veri merkezi kurma ve yönetme oyunu. Raf yerleştirir, parçalardan sunucu toplar, ağı ve gücü kurar, müşteri işlerini alır, arızaları araştırır ve tesisi büyütürsün. Tarayıcıda ya da Windows masaüstü uygulaması olarak çalışır; hesap, sunucu ya da dış servis gerektirmez.

## Windows'a kurma

Son sürüm deponun **Releases** bölümünde durur: <https://github.com/Jdhdsjsj/oyun/releases/latest>

1. Sayfadaki `SERVERCORE-Kurulum-….exe` dosyasını indir ve çift tıkla.
2. Oyun kurulur, **masaüstüne** ve Başlat menüsüne **SERVERCORE** kısayolu gelir, oyun kendiliğinden açılır.

Kurulum yönetici izni istemez (yalnızca senin kullanıcına kurar); terminal ya da geliştirme sunucusu gerekmez. İmzasız olduğu için Windows ilk açılışta "Windows kişisel bilgisayarınızı korudu" uyarısı gösterebilir; "Ek bilgi → Yine de çalıştır" ile açılır. Kaldırmak için Windows'ta Ayarlar → Uygulamalar → SERVERCORE.

**Güncelleme:** Oyun kendini günceller: açılışta Releases bölümüne bakar, yeni sürüm varsa kurulum dosyasını arka planda indirir, boyutunu ve SHA-256 özetini doğrular ve **oyunu kapattığında** sessizce kurar; bir sonraki açılışta yeni sürüm gelir. Beklemek istemezsen **Menü → Sürüm ve güncelleme → Şimdi kur ve yeniden başlat**. Aynı yerden otomatik güncelleme kapatılabilir. Releases'taki kurulum dosyasını elle eskisinin üzerine de kurabilirsin.

**Kayıtlar** `%APPDATA%\SERVERCORE\saves` klasöründe durur (üç elle kayıt yuvası: `servercore.save.manual.json`, `…manualb.json`, `…manualc.json`; otomatik kayıt: `servercore.save.auto.json`). Oyunu güncellemek ya da kaldırmak kayıtlara dokunmaz; eski taşınabilir EXE ile oynanmış kayıtlar da kurulu oyunda açılır. Klasörün yolu oyun içinde Menü'de de yazar.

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

Oyunun içindeki **rehber** bu adımları ve sonrasını (güç, parçalardan toplama, araştırma, ekip, yedek güç, felaket önlemleri, oda açma, üst kat, rakipler) sırayla gösterir: üstteki şerit sıradaki adımı anlatır, `Y` bütün adımları açar.

Diğer kısayollar: `G` ızgara, `H` ısı haritası, `T` tesis yönetimi ve ekip, `A` araştırma, `P` müşteri mesajları, `B` hedefler ve başarımlar, `Y` rehber, `K` kat değiştir, `F` finans, `M` menü, `Esc` vazgeç.

### Öne çıkan sistemler

- **Odalar:** Sunucu odası, enerji odası (güç ünitesi, UPS, jeneratör), operasyon odası (çalışan masaları) ve satın alınınca açılan **ikinci sunucu salonu**. Kapılı cam bölmelerle ayrılır; duvarlar ısıyı da ayırır.
- **Altyapı ısısı:** Güç üniteleri, UPS, çalışan jeneratör ve dolu masalar bulundukları odayı ısıtır; 30 °C üstünde güç üniteleri daha az güç dağıtır. Her odaya soğutucu konabilir.
- **Taşıma:** Seçili nesnede "Taşı" — nesne içindekilerle birlikte, ücretsiz olarak yeni yerine gider.
- **3D sunucu montajı:** "Parçalardan sunucu topla" penceresinde kasa boş açılır. Anakartı, işlemciyi ve güç kaynağını yerlerine tıklayarak takarsın; her kabloyu (anakart, işlemci, disk, varsa ekran kartı) kendi bağlantı noktasına tıklayarak bağlarsın. Bellek, disk ve ekran kartı yuvaları da tıklanır. Montaj bitmeden sunucu rafa takılamaz. Güç kaynağı yetmezse pencere uygun olanı önerir (12 güç kaynağı, 450 W – 4800 W, yedekli seçenekler). İşlemci listesinde 20 model var (iki platformda 8 – 96 çekirdek; ucuz ama çok tüketen ve pahalı ama az tüketen seçenekler).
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
  - Güvenlik Görevlisi — kameralı odada hırsızlığı önler (kamerasız odada yarı yarıya); yangın yarı sürede söner.
  - Çalışanların morali, maaş düzeyi ve vardiyası vardır; sıcak operasyon odası verimi düşürür. Vardiyadaki çalışanlar sahnede masalarında oturur, teknisyen arızalı rafa yürür.
- **Felaketler ve güvenlik:** yangın, su baskını, DDoS saldırısı, hırsızlık; söndürme sistemi, pompa, güvenlik duvarı, kamera. Menüden kapatılabilir.
- **Araştırma ağacı:** soğutma, enerji (güneş panelleri, batarya) ve donanım dalları. Güneş panelleri araştırılınca binanın dışında görünür; jeneratörün yakıt tankı ve egzoz bacası da dışarıdadır.
- **Müşteriler:** adı olan muhataplar, gelen kutusu, şikâyetler, gecikme ve hizmet cezaları, itibar, sadık müşteriler.
- **Hedefler ve başarımlar (B):** dokuz aşamalı kariyer hedefi ve 21 başarım. Dördüncü aşama oyunun ana hedefidir; sonraki beş aşama büyüme hedefleridir (üst kat, GPU, bölgede ilk üç, bütün odalar, bölge liderliği). **Zorluk:** kolay / normal / zor (başlangıç parası ve felaket sıklığı).
- **Sesler:** sunucu uğultusu, kesinti alarmı, yangın sireni, müşteri mesajı ve başarı sesleri; arka plan müziği (Menü'den ayrı ayrı kapatılır ve düzeyi ayarlanır).
- **Gerçek ekran kartları ve GPU anakartları (4.3.0):** "Parçalardan sunucu topla" ekranında 18 gerçek ekran kartı: NVIDIA (T4, L4, A10, A40, L40S, A100, H100, H200 NVL, RTX PRO 6000 Blackwell Server Edition, GeForce RTX 4070 / 4090 / 5070 / 5080 / 5090), AMD (Radeon RX 9070 XT, RX 7900 XTX, PRO W7900) ve Intel (Arc Pro B60). Oyuncu kartları birim başına ucuzdur ama çok tüketir; veri merkezi kartları pahalıdır ama az tüketir ve tek yuvaya çok iş sığdırır. Anakart sayısı 17'ye çıktı: her anakartın ekran kartı yuvası sayısı vardır (sıradan anakartlarda 4; GPU anakartlarında 6, 8 ya da 10). Takılabilen kart sayısı anakartın yuvaları ile kasanın yerinin küçüğüdür; iki yeni kasa (4U 8 GPU, 5U 10 GPU) ve 10 / 12 kW güç kaynakları (yedeklileriyle) eklendi. 3D kasada kartlar üreticinin rengiyle işaretlenir.
- **Ağ cihazları ve 100 Gbps (4.3.0):** iki anahtar yerine yedi ağ cihazı: Fiber Modem 300 Mbps (4 raf, en ucuz başlangıç), 1 / 2,5 / 10 / 25 Gbps anahtarlar, 40 ve 100 Gbps omurga anahtarları (64 rafa kadar). Büyük cihaz Mbps başına ucuz, raf girişi başına pahalıdır. İnternet tarifeleri 21'e çıktı: 25, 40 ve 100 Gbps hatlar (standart, kurulumsuz ve saldırı korumalı). Saldırılar hattın hızıyla büyüdüğü için 20 Gbps süzen Kurumsal Güvenlik Duvarı eklendi.
- **Çok işlemcili anakartlar (4.2.0):** "Parçalardan sunucu topla" ekranında dört çift işlemcili anakart (iki platformda, DDR4 ve DDR5) ve bir dört işlemcili Intel anakartı. İşlemci sayısı çekirdeği, işlemci fiyatını ve gücünü çarpar; dört işlemcili anakart en az 2U kasa ister. En ağır kurulumlar için 6400 W ve 8000 W güç kaynakları (yedeklileriyle). 3D kasada boş işlemci yuvasına tıklamak işlemci ekler.
- **Rehber (4.1.0):** dört bölümde on sekiz adım (temel kurulum, büyüme, ekip ve güvenlik, ileri düzey). Adımlar oyunun durumundan kendiliğinden işaretlenir; her adımın düğmesi ilgili yere götürür, istenmeyen adım geçilebilir.
- **Bina ve katlar (4.1.0):** 1. kata çıkıldığında yer aşağı iner; zemin katın cephesi, girişi, avlusu ve iki katı aşan merdiven kulesi görünür. Kat değişimi kayarak olur.
- **Çalışanlar (4.1.0):** figürler yol bulur: duvarları yalnızca kapılardan geçer, nesnelerin çevresinden dolaşır. Güvenlik görevlisi açık odaları sırayla dolaşır, enerji mühendisi sabah ve öğleden sonra güç cihazlarını denetler, her arızaya ekipten ayrı bir teknisyen gider.
- **Ayrıntılı modeller (4.1.0):** raflarda kapı kolu, etiket, kablo demeti; soğutucularda panjur ve borular; güç ünitelerinde sigorta sıraları; masada klavye, çekmece ve ikinci ekran. Düşük grafik kalitesinde yalın modeller çizilir.
- **Müzik ve sesler (4.1.0):** kayıt değil, oyunun içinde üretilen müzik; oyunun durumuna göre dört ruh hâli (sakin, yoğun, gergin, gece). Yerleştirme, satın alma, imza, sıra değişimi, kat değişimi gibi on iki yeni işaret sesi. Ses ve müzik düzeyi Menü'den ayrı ayrı ayarlanır.
- **Rakipler ve bölge sıralaması (4.0.0):** beş kurgusal rakip şirket her gün büyür; sıralama puanı kapasite × müşteri memnuniyetidir. Rakipler ara sıra yeni salon açar, kesinti yaşar (iki gün boyunca gelen teklifler %10 daha çok öder) ya da fiyat kırar (üç gün boyunca %7 daha az). Piyasayı etkileyen olaylar 30. günden sonra başlar. Bölge liderine gelen teklifler %6 daha çok öder. Sıralama Hedefler penceresindedir (`B`).
- **Senaryolar (4.0.0):** yeni oyun penceresinden seçilen altı süreli oyun: Devralınan tesis, Yapay zekâ çağı, Fırtına mevsimi, Dar bütçe, Hızlı büyüme, Zirve yarışı. Hedef süre dolmadan tutarsa senaryo kazanılır; süre dolsa da tesis işletilmeye devam edebilir.
- **Katlar (3.3.0):** bina iki katlıdır. Sol kenardaki kat seçiciyle ya da `K` tuşuyla zemin kat ile 1. kat arasında geçilir; sahne her seferinde tek katı gösterir. 1. katta zemin katla aynı ölçüde dört oda vardır (A ve B sunucu salonu ₺26.000, enerji odası ₺12.000, ofis ₺9.000); her biri Tesis penceresinden ayrı satın alınır. Güç ve ağ bütün binada ortaktır, ısı oda oda ayrıdır.
- **Ekipler (3.3.0):** aynı işe en çok üç kişi alınabilir. İki kişi 1,5 kat, üç kişi 1,8 kat etki eder; herkes ayrı maaş alır ve ayrı masa ister. Maaş düzeyi, vardiya ve moral ekip için ortaktır. İki güvenlik görevlisi kamerasız odada da hırsızı kesin yakalar.
- **Büyük odalar (3.2.0):** sunucu odası ve ikinci salon 10×14, enerji odası 8×6, operasyon odası 8×8 kare. Eski kayıtlar açılır: ilk üç odadaki nesneler yerinde kalır, ikinci salondakiler salonla birlikte kayar.
- **İnternet sağlayıcıları:** dört sağlayıcı, 14 tarife (100 Mbps – 10 Gbps): ucuz Marmara Net, dengeli Anadolu Fiber, kurulum ücreti almayan Boğaz Telekom, DDoS saldırısını hatta süzen Kalkan Net.
- **Arayüz temaları:** varsayılan tam siyah; beyaz (Buz) ve Gece Mavisi seçenek. Siyah temada 3D sahnenin zemini de siyahtır.
- **Şirket kimliği:** ad, renk, logo, şirket geçmişi, hatıra rafı. **Kariyer** ve **serbest** mod.

## Kayıt uyumluluğu

Kayıtlar sürüm numarası taşır. Eski (v1) kayıtlar açılırken yeni biçime taşınır: nesneler, sunucular, para, sözleşmeler ve geçmiş korunur; diskteki eski dosya yükleme sırasında değiştirilmez. Oda kuralından önce yanlış odaya konmuş nesneler yerinde kalır ve çalışmaya devam eder. Bozuk kayıt oyunu çökertmez; neden açılamadığı yazılır.

## Proje yapısı

```
src/sim/      Saf simülasyon: kurallar, ekonomi, ısı, ağ, arıza, görev, kayıt (arayüzden bağımsız, test edilir)
src/sim/config.ts   Tüm denge değerleri, odalar, çalışanlar
src/sim/catalog.ts  Parça kataloğu (veri)
src/game/     Oyun durumu, sabit adımlı saat, kayıt deposu
src/three/    3D sahne (Three.js): oda, modeller, kamera, çalışan figürleri, avlu
src/ui/       Arayüz (React)
src/audio/    Ortam sesi (Web Audio ile üretilir, ses dosyası yok)
electron/     Masaüstü kabuğu
tests/        Birim testleri ve üç strateji senaryosu
tools/        Test koşucusu, tarayıcı içi uçtan uca test, denge aracı
```

`tools/e2e.mjs` tarayıcı içi uçtan uca testtir; Playwright ve Chrome ister, `npm install` ile gelmez (isteğe bağlı: `npm i -D playwright`, sonra `PLAYWRIGHT_FROM=./node_modules/ CHROME=<chrome yolu> node tools/e2e.mjs`). `tools/build.mjs` ağ erişimi olmayan ortamlar için esbuild ile yedek derleme betiğidir.

## Otomatik deneme

Windows EXE iş akışı, paketlediği uygulamayı Windows makinesinde gerçekten açar ve şu akışları dener: oyunun yüklenmesi, 3D sahnenin çizilmesi, yeni oyun, kaydetme, yükleme ve pencerenin kapanması. Ardından gerçek `%APPDATA%\SERVERCORE\saves` klasörüyle bir kez daha açıp kaydın oraya yazıldığını doğrular, kurulum dosyasını sessizce kurar, **masaüstüne kısayol geldiğini** denetler ve oyunu o kısayolun gösterdiği yerden açarak kurulumdan önceki kaydın yerinde durduğunu doğrular. Son olarak kısayolu silip kurulumu üzerine kurar: kısayol geri gelmeli, kayıt silinmemeli, oyun yine açılmalıdır. Ayrıca EXE'nin simgesinin oyunun simgesi olduğunu, ikinci kayıt yuvasının ayrı dosyaya yazıldığını ve oyun içi güncellemenin Releases'taki son kurulum dosyasını indirip boyut ve SHA-256 ile doğrulayabildiğini (kurmadan) denetler. Herhangi biri başarısız olursa iş akışı kırmızıya döner; sonuçlar çalışmanın özet sayfasında listelenir. Bu deneme yalnızca `SERVERCORE_SMOKE=1` ortam değişkeniyle çalışır ve varsayılan olarak geçici bir veri klasörü kullanır; gerçek kayıtlara dokunmaz (`SERVERCORE_SMOKE_REAL_DIR=1` yalnızca derleme makinesi içindir).

## Bilinen sınırlar

- 3D montajda hangi parçanın kullanılacağı (kasa, anakart modeli, işlemci, güç kaynağı, ek soğutma) listeden seçilir; takma ve kablo bağlama 3D kasada yapılır. Kablolar köşeli çizilir, sürüklenmez: bağlantı noktasına tıklanır.
- Jeneratörün kendisi enerji odasına kurulur; dışarıda görünen yakıt tankı ve egzoz bacasıdır.
- Çalışan figürleri kat içinde yol bulur ama katlar arasında yürümez: başka kata giden çalışan o katta belirir. Yol, yürürken araya konan yeni nesneye göre yeniden hesaplanmaz.
- Hedef aşamaları para ödülü vermez.
- Ekran kartlarının 3D kasadaki görünümü modele göre değişmez; yalnızca şeridin rengi üreticiyi gösterir. Her kart tek yuva kaplar (gerçekte bazıları iki-üç yuva genişliğindedir). Oyuncu kartlarının sunucuda kullanılması bir sakınca doğurmaz; tek farkları fiyat ve tüketimdir.
- Raflar ağ cihazlarına en yakın boş girişe göre kendiliğinden bağlanır; sunulan hız kullanılan cihazların toplam hızıdır, hangi rafın hangi cihazdan ne kadar hız aldığı ayrıca hesaplanmaz.
- Rakipler ayrı tesisler olarak sahnede görünmez; yalnızca sıralama tablosunda ve bildirimlerde yer alırlar. Tamamlanan senaryoların en iyi günü bu cihazın tercihlerinde tutulur (kayıt dosyasında değil).
- Sahne aynı anda tek katın içini gösterir. Üst kattayken alttaki kat yalnızca dışarıdan (cephe olarak) görünür; zemin kattayken üst kat çizilmez. Merdiven kulesi bir modeldir: içine girilmez.
- Müzik ve sesler ölçülerek denendi (düzey, kırpılma, ruh hâli geçişi); kulakla dinlenmedi.
- Ekipte maaş düzeyi ve vardiya kişi başına değil ekip içindir; çalışanların konforu yalnızca zemin kattaki operasyon odasının sıcaklığına bakar.
- Akıcılık yalnızca ekran kartı olmayan derleme makinesinde ölçüldü; kendi bilgisayarındaki değeri Menü → Grafik kalitesi altında görürsün.
- Sesler tarayıcıda ilk tıklamadan sonra başlar (tarayıcı kuralı).

## Donanım adları hakkında

Parça kataloğunda ve ağ cihazlarında gerçek ürün ailelerinin adları kullanılır. Fiyat, güç ve kapasite değerleri oyun dengesi için uydurulmuş örneklerdir; gerçek ürün özellikleri değildir. Ekran kartları ayrıdır: gerçek modellerin adını taşırlar; adlarındaki bellek ve güç tüketimleri üreticilerin yayımladığı bellek ve en yüksek güç değerleridir (Aralık 2026'da üretici sayfalarından, veri sayfalarından ve donanım sitelerinden bakıldı; RTX PRO 6000 Blackwell Server Edition 400–600 W arasında ayarlanabilir, oyunda 600 W alınmıştır). Fiyatları ve "GPU birimi" değerleri gerçek fiyat ya da başarım ölçümü değildir, oyun dengesi içindir. Logo ve ürün görseli kullanılmaz. Marka adları sahiplerine aittir; bu oyunla bir ilişkileri ya da sponsorlukları yoktur. Oyunun ticari olarak yayımlanması düşünülürse marka kullanımı ayrıca hukuki incelemeden geçirilmelidir.

Yazı tipi: Fira Sans (SIL Open Font License; `src/fonts/OFL.txt`).
