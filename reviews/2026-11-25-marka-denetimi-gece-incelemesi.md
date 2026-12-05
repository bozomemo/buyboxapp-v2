# Marka Denetimi — gece incelemesi (25.11.2026)

Bu rapor üç bölümden oluşuyor:

1. Marka denetimi kullanıcısının bütün ekranlarındaki düğmelerin ve akışların uçtan uca testi.
2. Ekranları daha sade, modern ve anlaşılır yapmak için tasarım önerileri.
3. "Markanın ürünlerini satmakla yükümlü bir distribütör" gözünden beyin fırtınası.

Bu incelemede kod değiştirilmedi; yalnız bulgular var.

## Nasıl test edildi

- **Ortam:** Yerel kurulum. Kod v0.2.12 ile aynı (commit 00b80bc). Worker tek süreç modunda çalıştı (`SINGLE_PROCESS=1`, prod'daki gibi).
  - Prod'un adresine erişimim yok. Prod'da gerçek müşteri verisi olduğu için oraya hiç dokunulmadı.
- **Kullanıcı:** `test.fiyat` (Fiyat Yöneticisi).
  - İzleyici ve Yönetici ile giriş yapılamadı: İzleyici şifresi elimde yok, Yönetici hesabı TOTP istiyor.
  - Yetki kontrolü bu yüzden kod taramasıyla yapıldı (bkz. §1.4).
- **Gerçek veri:** Trendyol'da "Felicia" markası eklendi ve gerçek tarama yapıldı.
  - Sonuç: 737 ürün, 70+ satıcı, 140+ denetim bulgusu.
  - Bir test ürünü oluşturuldu ve gerçek bir karta bağlandı. Alarm akışı bununla tetiklendi.
- **Ekran genişlikleri:** 1024px, 1366px ve 375px (telefon); açık ve koyu tema.

### Uçtan uca çalışan akışlar (bulgu yok ya da küçük)

- **Stok:** yeni ürün, doğrulama, düzenleme, arama (Enter ile), "yalnızca kartı olmayanlar" süzgeci.
- **Ürün detayı:** linkle kart bağlama.
- **Eşleşmemiş Kartlar:** "Bizim değil" → "Kenara alınanlar" → "Kuyruğa geri al".
- **İlanlar:** favori ekle/kaldır, pazaryeri süzgeci.
- **İzlenen Markalar:** marka ekleme, "Şimdi tara" (onay + kuyruk), marka id önerisi (`+ marka id 104822 ekle` doğru çıktı), duraklatma.
- **Satıcı Politikası:** yetkili/yasaklı atama, vergi no kuralı, etkisiz kuralı silme (onaylı).
- **Marka Satıcıları:** seçim, **Seçilenlerin kimliğini çöz** (2/2 başarılı), **Kimlikleri Excel'e aktar**, kimlik paneli.
- **Denetim Bulguları:** bulgular, Kanıt, Eşikler.
- **Takip Edilen Ürünler:** süzgeçler, Diğer, Kayıtlı süzgeç, link ile ekleme (mükerrer link doğru reddedildi).
- **Alarmlar:** kart bağlandı → ilan turu → "Max üstünde +%373,5 (kuponlu)" ihlali ve "Yalnız yetkisiz satıcıda" bulunurluk uyarısı geldi.
- **Diğer:** Kâr Ayarları (varsayılan komisyon kaydı), İşler ("Çalıştır"), Rehber araması, Olaylar.

---

## 1. Bulgular

Önem sırasına göre. **Yüksek** = kullanıcıya yanlış bilgi veriyor, veri kirletiyor ya da bir akışı kullanılamaz kılıyor.

### 1.1 Yüksek

| # | Ekran | Bulgu | Nasıl görüldü |
|---|---|---|---|
| Y1 | Panel | "Açık bulgu" kartı **0** gösterirken Denetim Bulguları ekranı **129** bulgu gösteriyordu. Panel, 6 saatte bir çalışan "Denetim Bulguları" işinin kaydını okuyor; o iş çalışana kadar sayı en fazla 6 saat eski kalıyor ve ekranda bunu söyleyen bir şey yok. | İş elle **Çalıştır**'la başlatılınca Panel 142'ye çıktı. |
| Y2 | İzlenen Markalar | Arama terimi Trendyol'da bulanık aranıyor. "testmarka" terimi **4.911 alakasız ürün** getirdi (testere, matkap, bıçak...) ve hepsi takibe girdi; derin taramanın tahmini süresi 164 dk. Ürünlerin pazaryeri markası izlenen markayla uyuşmuyor ama hiçbir uyarı çıkmıyor. Gerçek bir müşteride bu, saatlerce gereksiz tarama, kirli rapor ve yanlış bulgu demek. | Takip Edilen Ürünler → kategori listesi: Testere (2112), Budama Testeresi (756)... |
| Y3 | İzlenen Markalar | Markayı **duraklatmak**, o markanın sürmekte olan "Marka Satıcı Taraması" işini durdurmuyor. Sunucu yeniden başlayınca iş kendiliğinden tekrar başlıyor. | Test Marka duraklatıldıktan sonra iş kuyruğunda kilitli kaldı ve yeniden başladı. |
| Y4 | Stok → ürün detayı → Bağlı kartlar | Marka taramasıyla bulunmuş bir kartın linki göreli yol (`/felicia/...-p-266709809?...&merchantId=107493`). Tıklayınca Trendyol yerine **uygulamanın kendi 404 sayfası** açılıyor. Link ayrıca `merchantId` taşıyor, yani tek bir satıcıya kilitli sayfayı açardı. İlanlar ekranındaki link doğru (tam adres). | `href` değeri doğrudan okundu. |
| Y5 | Takip Edilen Ürünler | Dar ekranda (1024px) **+ Link ile ekle** penceresi ekranın soluna taşıyor (sol kenar -82px) ve kenar çubuğunun altında kalıyor. Alan ve **Ekle** düğmesi fareyle kullanılamıyor; tıklama kenar çubuğuna gidiyor. 1366px'te sorun yok. | Ekran görüntüsü + konum ölçümü. |
| Y6 | Alarmlar | Bağlı bir kart varken (Test Kedi Maması, kartı duraklatılmış) boş durum mesajı "Henüz hiçbir ürününüze pazaryeri kartı bağlanmamış" diyor. Bu yanlış ve kullanıcıyı gereksiz yere Stok ekranına yolluyor. | Veri gelmeden önce. |
| Y7 | İlanlar | Bütün kartların durumu **Bilinmiyor** iken özet "Bu sayfadaki kartların hiçbiri bandın dışında değil" diyor. Bilinmeyen bir durumu "temiz" gibi gösteriyor. | |
| Y8 | Takip ürün detayı | **Toplam Görünen Stok 0**. Bütün satıcılarda stok bilinmiyor (—) olmasına rağmen 0 yazıyor; 0, "raf boş" diye okunur. | Felicia 2 kg, 45 satıcı. |
| Y9 | Alarmlar | Hiç bildirim kanalı ayarlı değilken BİLDİRİM sütunu "webhook bekliyor · e-posta bekliyor · SMS bekliyor" diyor. Bu bildirimler hiç gitmeyecek; doğru ifade "kanal ayarlı değil" olmalı. | |
| Y10 | Satıcı Politikası | Vergi numarası biçimi doğrulanmıyor; "12345" kabul edildi (VKN 10, TCKN 11 hane olmalı). Ayrıca "Elle ekle" formunda durum varsayılan olarak **Yetkili** seçili; yanlışlıkla yetkili kural yazılabilir. | Kural oluşturuldu, sonra silindi. |
| Y11 | Marka Karşılaştırması | SON GÜN "23sa 34dk önce" gösteriyor, oysa veri dakikalar önce toplanmıştı. Günlük kova UTC gece yarısından başlıyor ve ekran kovanın başlangıcını gösteriyor; Türkiye saatiyle 3 saat kayma var. Ayrıca "Ort. fiyat" 2 kg ile 12 kg'ı aynı ortalamaya katıyor. | |
| Y12 | İzlenen Markalar | **Kaldır** markayı siliyor ama bulduğu ürünler takipte kalıyor (kod: `watched_brand_id` boşa düşer). Onay metni yalnız "geçmişleri silinmez" diyor. Yanlış eklenmiş bir markanın 4.911 ürününü topluca temizlemenin bir yolu yok. | |

### 1.2 Orta

| # | Ekran | Bulgu |
|---|---|---|
| O1 | Denetim Bulguları | Tek bir yetkili satıcı tanımlanınca kalan 109 satıcı için 109 ayrı "Yetkili listesinde yok" kartı açılıyor ve liste bunlarla doluyor. Tek bir özet tablo olmalı. |
| O2 | Denetim Bulguları | Tür çiplerinin hepsi açık başlıyor; birine tıklamak o türü **gizliyor** (129 → 119). Kullanıcı "yalnız bunu göster" bekliyor. |
| O3 | Denetim Bulguları | Tek marka olsa bile ekran marka seçilmeden boş açılıyor. |
| O4 | Eşleşmemiş Kartlar | 737 kartlık kuyrukta arama, marka süzgeci ve toplu işlem yok. Kart buradan bir stok ürününe doğrudan bağlanamıyor; kullanıcı linki kopyalayıp ürün sayfasına yapıştırmak zorunda. |
| O5 | Eşleşmemiş Kartlar | **Bizim değil** kartı onaysız ve "geri al" bildirimi olmadan hemen kaldırıyor. "Kuyruğa dön" ile "Kuyruğa geri al" adları birbirine çok benziyor. |
| O6 | Stok / formlar | Form hataları sayfanın en üstünde çıkıyor ve form ekranın altındayken görünmüyor; hatalı alan işaretlenmiyor (Stok, ürün detayı, Satıcı Politikası). |
| O7 | Ürün detayı | Kart eklerken **Adet çarpanı** boş bırakılınca "1 veya daha büyük olmalı" hatası çıkıyor. Varsayılan 1 olmalı. |
| O8 | Yetki | İlanlar'daki favori yıldızı İzleyici'ye açık. Sunucu 403 dönüyor ama cevap kontrol edilmiyor; kullanıcı hiçbir şey olmadığını görüyor, hata mesajı yok. Satıcı ayrıntısındaki grup formu da İzleyici'ye kapatılmamış (orada en azından hata gösteriliyor). |
| O9 | Marka Satıcıları / Satıcı ayrıntısı | Hangi satıcının kimliğinin çözüldüğü tabloda görünmüyor. Satıcı ayrıntısı sayfasında çözülmüş kimlik ve markadaki politika durumu yok; kimlik yalnız Marka Satıcıları panelinde. |
| O10 | Takip ürün detayı | "Fiyat" ile "Müşteri Fiyatı" sütunları hemen her satırda aynı. Bu bir hata değil: Trendyol'un fiyatı promosyonu zaten içeriyor (pelapati 874 × 0,9 = 786,60; `normalize.ts` yorumu). Ancak aynı değeri gösteren iki sütun kullanıcıyı "sepet indirimi yansımamış" diye düşündürüyor. Tek sütun yeterli; kampanya metni ipucu olarak gösterilebilir. |
| O11 | CSV | Stok dışa aktarması `;` ile ayrılıyor, diğer bütün "Excel'e aktar" dosyaları `,` ile. Türkçe bölgesel ayarlı Excel `;` bekler; virgüllü dosya çift tıklayınca tek sütuna yığılabilir. Gerçek bir Excel'de doğrulanmalı. |
| O12 | İşler | Çalışma geçmişinde tamamlanan işler İngilizce **completed** yazıyor. Süreler "84.9 sn" biçiminde (ondalık nokta). Geçmiş her dakika "Bildirim Gönderimi 0/0" ve "Takip Ürün Turu 0/0" satırlarıyla doluyor. Hiç ürün olmayan Hepsiburada'nın tur sayacı dakikada bir artıyor (#21, #22...). Sıklık ham saniye olarak giriliyor ("86400 sn"). |
| O13 | Olaylar | Mesajlar İngilizce ("Tracked-product sweep pass #22 completed: 0 product(s) in 0 min"). Hepsiburada'da ürün yokken dakikada 2 olay yazılıyor (günde ~2.900 gürültü satırı). |
| O14 | Performans | Tarama sürerken (tek süreç) sayfalar ~7 saniyede açılıyor. Yüklenirken kenar çubuğu yalnız Sistem öğelerini gösteriyor; modül menüsü sonradan beliriyor. |
| O15 | Mobil (375px) | Kenar çubuğu yalnız simgelerle ekranın ~1/3'ünü kaplıyor. Üst çubuk taşıyor ("…endyol" kesik, "Sistem Çalışıyor" iki satıra iniyor). Telefon için alt menü ya da hamburger menü yok. |
| O16 | İzlenen Markalar | 1024px'te işlem düğmeleri (Şimdi tara / Sadece katalog / Kaldır) yatay kaydırmanın sonunda kalıyor; kaydırınca marka adı görünmüyor ve yanlış satıra basma riski doğuyor. "bizim" ve "aktif" etiketleri aslında tıklanabilir düğme ama etikete benziyor. Ekleme formunda TÜR (bizim/rakip) seçimi yok. Marka eklenince başarı mesajı çıkmıyor. |
| O17 | İzlenen Markalar | "Şimdi tara" onay penceresi "Şu an 0 ürün kayıtlı" diyor; tarama 737 ürün çıkardı. Kaç ürün bulunduğu ve derin taramanın kaç dakika süreceği önceden gösterilmiyor. |

### 1.3 Düşük / metin / tutarlılık

- **404 sayfası** İngilizce ve tema dışı ("This page could not be found.").
- **Native dosya seçici** İngilizce ("Choose file / No file chosen"): Stok, Kâr Ayarları, Satıcı Politikası.
- **Satıcı jargonu marka kurulumuna sızıyor:**
  - Üst çubuktaki durdurma düğmesinin ipucu ("içe aktarma, buybox gözlemi, karar hesaplama ve fiyat gönderimi").
  - Rehber araması örneği ("taban fiyat").
  - Olaylar kod örneği ("SubmitPriceChanges").
- **Ortam değişkeni adları müşteriye gösteriliyor:** Bildirimler (`ALERTS_WEBHOOK_URL`, `SMTP_HOST`...) ve Bulgular (`FINDINGS_WEBHOOK_URL`).
- **Sayı biçimi tutarsız:**
  - Puan "8.5" (nokta); "0.0", değerlendirmesiz satıcı için "—" olmalı.
  - Sapma "%0,0" / "%-2,6" / "%-6,19" (farklı ondalık sayısı).
  - "₺590,00 – ₺590,00" (en düşük ve en yüksek aynıyken).
- **Panel:**
  - "Son 0 uyarı ve hata kaydı(teknik kayıt" (parantezden önce boşluk yok).
  - "Takip edilen ürün 5.648" ile "2 / 5.649 ürün" uyuşmuyor.
  - Takip edilen ürün 0 iken "Her ürüne en az bir kez bakıldı" yazıyor.
- **Hitap tutarsızlığı:** "Bu kart senin ürünün olabilir"; uygulamanın geri kalanı "siz" diliyle yazılmış.
- **Erişilebilirlik:**
  - Birçok form alanının etiketi alana bağlı değil; erişilebilir ad placeholder'dan geliyor.
  - Onay kutusu ve radyo düğmelerinin erişilebilir adı "on" (Stok, Satıcı Politikası).
- **Stok:**
  - **Yeni Ürün** açıkken iki iptal düğmesi var (mavi **Vazgeç** + **Kapat**).
  - Placeholder'lar dolu değer gibi görünüyor (PSF "1.249,90", Desi "4,5").
  - Geçersiz EAN uyarısı ancak kaydettikten sonra geliyor.
  - Düzenleme formu hangi ürünün düzenlendiğini yazmıyor.
- **Ürün detayı:** Ürünün kendisi bu sayfadan düzenlenemiyor ya da silinemiyor.
- **Kimlik paneli:**
  - Adres ham biçimde ("Mahalle/Semt:MERKEZ MAH. Cadde/Sokak:...").
  - Açıklama metni teknik ("satıcı adına sorulan sayfa kendisini her satırda kazanan gösterir").
- **Takip Edilen Ürünler:**
  - Kayıtlı süzgeç penceresi sağ kenardan taşıyor.
  - Ürün adları "Felicia - ..." önekiyle başladığı için dar sütunda ayırt edici kısım kesiliyor.
  - Mükerrer link mesajı mevcut ürüne bağlantı vermiyor.
- **İlanlar:**
  - KART sütununda ürün adı yerine kod (999999999) görünüyor.
  - 16 sütun var.
  - Pazaryeri süzgeci ancak **Ara**'ya basınca uygulanıyor (Marka Satıcıları'nda anında uygulanıyor).
- **Marka Satıcıları:**
  - "Tüm markalar" seçiliyken metin tekil ("markanın 193 buybox anı").
  - Fiyat aralığı farklı gramajları karıştırıyor (₺99 – ₺4.369).
- **Pazaryeri Eşleşmesi:** Barkod kapsamına duraklatılmış markanın ürünleri de sayılıyor; marka seçici yok.
- **Rehber:** Arama sonuçlarında eşleşen cümle gösterilmiyor.

### 1.4 Yetki (kod taraması)

- Marka modülündeki **bütün yazma route'ları** `catalogue.manage` (tarama: `jobs.operate`) ile korunuyor. Sunucu tarafında açık yok.
- Ekran tarafında yetki kapatması olmayanlar:
  - İlanlar (favori): O8.
  - Satıcı ayrıntısı (grup): O8.
  - Takip ürün detayı, Pazaryeri Eşleşmesi, Marka Karşılaştırması, Alarmlar: bu ekranlarda yazma işlemi yok, sorun değil.

### 1.5 Prod'u etkilemeyen, yerel ortam notu

Next build, worker kodunu derleme anında pakete gömüyor. `apps/worker/dist` eski kalınca yeni iş tipi (toplu kimlik) yerelde kaydolmadı. Release her şeyi temiz derlediği için prod etkilenmez; yalnız geliştirme makinesinde dikkat gerektiriyor.

---

## 2. Tasarım: daha sade, modern ve anlaşılır

Bugünkü ekranların ortak sorunları:
- Her sayfa 2–4 satırlık uyarı ve açıklama paragrafıyla başlıyor.
- Tablolar çok sütunlu ve yatay kaydırma gerektiriyor.
- Aynı nesneyle (bir satıcı, bir ürün) ilgili bilgi 3–4 ekrana dağılmış.
- İç terimler kullanıcıya gösteriliyor: bakış, tur, kova, süpürme, etkisiz kural, buybox anı.

### 2.1 Bilgi mimarisi: 12 düz menü yerine 4 grup

Bugün "Marka Denetimi" altında 12 öğe alt alta duruyor. Önerilen gruplama:

| Grup | İçerik | Not |
|---|---|---|
| **Bugün** | Panel | Yapılacaklar listesi (bkz. 2.2) |
| **Ürünlerim** | Stok, İlanlar, Alarmlar, Bağlanacak Kartlar | "Eşleşmemiş Kartlar" → **Bağlanacak Kartlar** |
| **Satıcılar** | Satıcılar (Marka Satıcıları + Satıcı Politikası birleşik), Bulgular | Politika, satıcı listesinde bir sütun ve süzgeç olur |
| **Pazar** | İzlenen Markalar, Takip Edilen Ürünler, Karşılaştırma, Pazaryeri Eşleşmesi | Daha seyrek kullanılır |

Kâr Ayarları ve Eşikler **Ayarlar** altına taşınır. Ayar ekranlarının günlük menüde durmaması gerekir.

### 2.2 Panel: "durum" değil "yapılacaklar"

Panel, marka kullanıcısına sabah ilk bakışta ne yapacağını söylemeli:

- **Karar bekleyenler (tek tıkla):**
  - 3 yeni satıcı (Yetkili / Yasaklı / Sonra).
  - 2 yeni ihlal.
  - 12 bağlanacak kart.
  - Kimliği çözülmemiş 4 yasaklı satıcı.
- **Haftanın 4 sayısı (yönetim göstergesi):**
  - Fiyat uyum oranı.
  - Yetkili satıcıların buybox payı.
  - Yetkisiz satıcı sayısı.
  - Ortalama piyasa fiyatı / PSF oranı.
  - Her biri küçük bir eğilim çizgisi ve geçen haftaya göre değişimle.
- "Güvenlik Anahtarları / Genel durdurma" kartı marka kurulumunda kaldırılır; durdurma zaten üst çubukta.
- Sayılar her zaman güncel olur (Y1) ya da "x saat önce hesaplandı · Şimdi yenile" diye açıkça yazar.

### 2.3 "Satıcı 360" ve "Ürün 360"

- **Satıcı sayfası:** Bir satıcıyla ilgili her şey tek sayfada:
  - Kimlik (unvan, VKN, KEP).
  - Her markadaki politikası ve tek tıkla değiştirme.
  - Sattığı ürünler ve fiyat davranışı.
  - Bulguları ve ihlal geçmişi.
  - İşlemler: kimliği çöz, ihtar taslağı, not.
  - Bugün bunlar Marka Satıcıları paneli, Satıcı Politikası, Satıcı ayrıntısı ve Bulgular arasında dağınık.
- **Ürün sayfası:** Stok ürünü, bağlı kartlar, kartlardaki satıcılar, fiyat geçmişi grafiği, açık alarmlar ve bandı düzenleme tek yerde. Bugün Stok detayı, İlanlar, Takip ürün detayı ve Alarmlar ayrı ekranlar.
- Listeden bir satıra tıklayınca sayfa değiştirmek yerine **sağdan açılan bir panel** (drawer) önerilir; liste bağlamı kaybolmaz.

### 2.4 Tablolar ve araç çubuğu: her ekranda aynı kalıp

- Üst satır her ekranda aynı: **Ara · Süzgeçler (seçilince hemen uygulanır) · Sütunlar · Excel**.
  - Bugün Excel düğmesinin yeri, "Ara" düğmesi gerekip gerekmediği ve süzgeç davranışı ekrandan ekrana değişiyor.
- **Varsayılan 6–7 sütun**; gerisi Sütunlar menüsünde. İlanlar 16 sütunla açılıyor.
- **İlk sütun (ad) ve işlem sütunu yapışkan.** Yatay kaydırmada satırın ne olduğu kaybolmuyor (O16).
- **Toplu işlem** her listede: seç → Yetkili/Yasaklı, Bizim değil, Kimliği çöz, Duraklat.
- Durum gösteren çipler ile tıklanabilir çipler görsel olarak ayrılmalı (O16).

### 2.5 Formlar ve geri bildirim

- Hata mesajı alanın altında çıkmalı ve alan kırmızı çerçeveyle işaretlenmeli; sayfanın en üstünde değil (O6).
- Akıllı varsayılanlar: çarpan 1; politika durumu boş, bilinçli seçim istenir.
- Kayıttan sonra kısa bir başarı bildirimi (toast). Geri alınabilir işlemler (Bizim değil, Favori, Duraklat) için "Geri al" düğmeli bildirim; modal yalnız geri alınamaz işlemlerde.
- Arka arkaya iki modal yerine tek onay ve ardından bildirim ("Şimdi tara").

### 2.6 Dil

- Başlık altındaki açıklama tek satıra iner. Kurallar ve uyarılar "?" simgesine ve Rehber'e taşınır.
- İç terimler yerine kullanıcı dili kullanılır:

| Bugün | Öneri |
|---|---|
| bakış | kontrol |
| tarama turu | güncelleme |
| buybox anı | buybox kaydı |
| etkisiz kural | henüz eşleşmeyen kural |
| Eşleşmemiş Kartlar | Bağlanacak Kartlar |
| derin tarama | satıcı taraması |

- Her mesaj, olay ve iş durumu Türkçe olmalı (O12, O13); sayılar Türkçe biçimde.

### 2.7 İlk kurulum rehberi (marka modülü)

Boş bir kurulumda ekranların yarısı boş açılıyor. Bunun yerine bir **ilerleme listesi**:

1. Markanı ekle.
2. Katalog taraması: N ürün bulundu (Y2 uyarısı burada verilir).
3. Ürünlerini Stok'a yükle.
4. Kartları bağla.
5. Yetkili satıcılarını gir.
6. Bildirim alıcılarını gir.

Her adım tamamlanınca işaretlenir.

### 2.8 Görsel

- Kırmızı yalnız ihlal için, turuncu "bakılmalı" için kullanılır. Bugün turuncu kutular çok sık ve uyarı yorgunluğu yaratıyor.
- Tablo başlıkları büyük harf ve kalın yerine normal ağırlıkta; sayılar sağa hizalı ve aynı ondalık sayısında.
- **Mobil:** Panel ve Alarmlar için kart düzeni ve alt sekme çubuğu. Marka müdürünün telefondan bakacağı iki ekran bunlar.
- Uygulama içi **zil simgesi**: okunmamış alarm ve bulgu sayısı.

---

## 3. Beyin fırtınası: distribütör gözünden

Varsayım: Markanın Türkiye distribütörüyüm. Üç işim var:
- Fiyatın düşmemesi (marka değeri ve bayi kârlılığı).
- Kanalın düzenli kalması (yetkisiz satış yok).
- Sahte ve gri ürün satılmaması.

`docs/superpowers/specs/2026-11-20-brand-module-roadmap-design.md` içindeki fikirler burada tekrar edilmedi: vaka/ihtar dosyası, haftalık özet, uyum karnesi, kampanya takvimi, raf uyarıları, kupon ayrımı, satış hızı. Aşağıdakiler onlara **ek**.

### 3.1 Fiyatı ve değeri korumak

| Fikir | Ne işe yarar | Veri | Emek |
|---|---|---|---|
| **"Fiyatı ilk kıran"** | Bir fiyat savaşında zincirin ilk halkasını bulur: kim ilk düştü, diğerleri kaç saat içinde takip etti. İhtar doğru kişiye gider. | var (gözlem serisi) | orta |
| **Fiyat erozyon endeksi** | Ürün bazında 30/90 günlük medyan fiyatın PSF'ye oranı ve eğimi. "Bu ürün 6 haftadır her hafta %2 düşüyor" erken uyarısı. Tek seferlik ihlalden önce gelir. | türetilir | küçük |
| **Paket/çoklu birim maskesi** | "3 Kg x 3 Adet" gibi çoklu satışlarda birim fiyat bandın altına iniyor. Başlıktan çarpanı otomatik önerip birim fiyatla değerlendirir. Bugün çarpan elle giriliyor. | var (başlık) | küçük |
| **Efektif müşteri fiyatı** | Sepette indirim, X TL'ye Y indirim ve kargo bedava eşiğiyle müşterinin gerçekten ödediği fiyat. Bant bununla karşılaştırılır (O10). | kısmen var (promosyon metni) | orta |
| **Uyuma bağlı bayi primi** | Çeyrek sonunda her yetkili bayinin uyum oranı (bant içinde geçen süre). Distribütör iskonto ve prim hesabına doğrudan girdi. Fiyat disiplinini ödülle destekler. | türetilir | orta |
| **Yaptırım merdiveni** | 1. ihlal: bilgilendirme, 2.: yazılı uyarı, 3.: sevkiyat durdurma önerisi. Sistem hangi basamakta olunduğunu ve sıradakini söyler (vaka dosyasının kural motoru). | türetilir + vaka | orta |
| **PSF önerisi** | Ürün başına piyasa medyanı, en düşük yetkili fiyat ve rakip markanın endeksinden "gerçekçi PSF" önerisi. Bant yanlışsa alarm gürültüye döner. | türetilir | küçük |

### 3.2 Sahte ve gri piyasa

| Fikir | Ne işe yarar | Veri | Emek |
|---|---|---|---|
| **Satıcı risk skoru** | Şu sinyallerin bileşiminden 0–100 bir puan: yeni mağaza (ilk görülme), düşük puan veya az değerlendirme, kimliği çözülmemiş, distribütör birim fiyatının altında satış (zararına), çok dağınık kategori, sadece birkaç kodda agresif fiyat. "Önce bunlara bak" listesi. | çoğu var | orta |
| **"Gerçek olamayacak kadar ucuz"** | Fiyat, distribütörün bayiye satış fiyatının belirgin altındaysa ya mal başka kaynaktan geliyor ya da sahte. Zararına satış (§6.7) bunun bir parçası; sahte şüphesi olarak ayrı etiketlenmeli. | türetilir | küçük |
| **Barkod/GTIN doğrulama** | Kartın barkodu markanın resmi GTIN listesinde (Stok) yoksa ya da pazaryeri kodu (`TYB…`) ise "kayıt dışı varyant / paralel ithalat / sahte" şüphesi. | var | küçük |
| **Markamı izinsiz kullanan kartlar** | Arama terimiyle çıkıp marka id'siyle çıkmayan ürünlerden gerçekten başka markaya ait olup başlığında bizim markayı geçirenler. Y2'nin çözümünün olumlu yüzü: gürültüyü ayıklayıp kalanları "marka adı istismarı" bulgusu yapar. | var | orta |
| **Gizli alım (test alımı) iş akışı** | Şüpheli satıcıdan alım planla; gelen ürünün lot/seri no, SKT, ambalaj fotoğrafı ve sonucunu (orijinal / sahte / gri) kaydet; vaka dosyasına delil olarak bağla. | yeni (kullanıcı girer) | orta |
| **Lot/seri ile sızıntı tespiti** | Distribütör hangi lotun hangi yetkili bayiye gittiğini ERP'den yükler. Test alımında gelen lot no, malı yetkisiz satıcıya **hangi bayinin** sızdırdığını gösterir. Kanal yönetiminde en güçlü kanıt. | yeni (ERP/Excel) | orta |
| **Ambalajda QR doğrulama** | Ambalaja tek kullanımlık kod; tüketici okutur ve sistem orijinal mi, daha önce okutulmuş mu (kopya) bilgisini verir. Okutma konumu ve sayısı sahte yoğunluğunu gösterir. | yeni (fiziksel + basit sayfa) | büyük |
| **Platform şikâyet paketi** | Trendyol/Hepsiburada marka koruma başvurusu için tek tıkla delil paketi: URL, tarih-saat, ekran görüntüsü, satıcı unvanı/VKN/KEP, fiyat geçmişi, test alımı sonucu (PDF/ZIP). Gönderimi insan yapar. | var + ekran görüntüsü | orta |
| **İhlal anı ekran görüntüsü** | Hukuki delil için ihlal açıldığında sayfanın tarihli görüntüsü, değiştirilemez (hash'li) kayıtla. Playwright zaten var; yalnız ihlal anında çekilir, tarama maliyeti artmaz. | yeni | orta |
| **Yorumlarda sahte sinyali** | "Orijinal değil", "kokusu farklı", "SKT geçmiş", "faturasız" gibi ifadeler. Yeni bir veri kaynağı; kurallar gereği önce dürüst istekle ölçülür (yol haritasında ertelenmiş, sahte bağlamında yeniden değerlendirilmeli). | yeni | büyük |

### 3.3 Kanal düzeni

| Fikir | Ne işe yarar | Veri | Emek |
|---|---|---|---|
| **Sell-in ↔ sell-out tutarlılığı** | Bayinin distribütörden aldığı miktar (ERP) ile pazaryerinde görünen satış hızı ve stok karşılaştırılır. Aldığından çok satan bayi malı başka yerden buluyordur. | yeni (ERP) + var | orta |
| **Firma bazında takip (VKN)** | Yasaklanan bir firma yeni mağaza açtığında aynı VKN'yle otomatik yakalanır. Yeni görülen satıcıların kimliği otomatik çözülür (günlük küçük kota). Vergi no kuralı zaten var; eksik olan otomatik kimlik. | var | küçük |
| **Yetkili bayi çatışması** | Yetkili bayilerin birbirine karşı fiyat kırması ayrı bulgu. Distribütör bunu yetkisiz satıştan farklı yönetir (bölge/kanal anlaşması). | türetilir | küçük |
| **Bayiye otomatik uyum özeti** | Her yetkili bayiye haftalık "ürünlerinizde bant uyumu %94, şu 3 üründe altındasınız" taslağı. İnsan onaylayıp gönderir. | türetilir | orta |
| **Kanal sağlığı göstergesi** | Yetkili vs yetkisiz buybox payının zaman serisi. Yönetimin tek bakışta anlayacağı ana gösterge. | var | küçük |

### 3.4 Pazar görüşü

| Fikir | Ne işe yarar | Veri | Emek |
|---|---|---|---|
| **Diğer kanallar** | n11, Amazon TR, Çiçeksepeti, Pazarama, PttAVM ve fiyat karşılaştırma siteleri (Akakçe, Cimri). Fiyat kırılması çoğu zaman pazaryeri dışında başlar. Her kaynak kurallar gereği dürüst başlar ve ölçülür. | yeni | büyük |
| **Rakip lansman ve fiyat hamlesi** | Rakip markada yeni kart açılması ve topluca fiyat indirimi. Kendi PSF kararından önce bilinmeli. | var (katalog taraması) | küçük |
| **Arama görünürlüğü** | "Markam kategoride kaçıncı sırada". Yol haritasında ertelenmiş; distribütör için önemli bir pazarlama göstergesi. | yeni | orta |

### 3.5 Önerilen öncelik

Mevcut veriyle ve az emekle en çok değeri verenler:

1. **Y2'nin düzeltilmesi ve "markamı izinsiz kullanan kartlar"**: veri kirliliğini önler, sahte/istismar bulgusu üretir.
2. **Satıcı risk skoru ve "gerçek olamayacak kadar ucuz" etiketi**: sahte şüphesini sıraya koyar.
3. **"Fiyatı ilk kıran" ve fiyat erozyon endeksi**: ihtarı doğru kişiye ve zamanında yöneltir.
4. **Firma bazında takip (yeni satıcıya otomatik kimlik)**: yasaklı firmanın yeni mağazasını yakalar.
5. **Platform şikâyet paketi ve ihlal anı ekran görüntüsü**: bulguyu sonuca (kaldırma) dönüştürür.

Sonraki adım ERP bağlantısı (lot ve sell-in) olur. Kanal sızıntısını kanıtlamanın en güçlü yolu bu.

---

## 4. Test verisi ve temizlik

Temizlikten önce yerel veritabanının yedeği alındı: `app-before-cleanup.db`, oturumun scratchpad klasöründe.

Silinen ya da geri alınan, oturumda oluşan veriler:

- **Felicia** izlenen markası ve 737 takip edilen ürünü (uygulama API'siyle). Gözlemler ve bağlı kayıtlar ürünlerle birlikte silindi.
- **Test Marka**'nın taramasının getirdiği 4.911 alakasız ürün. Marka yeniden **aktif** yapıldı ve 0 ürünle başlangıçtaki haline döndü.
- "Gece Testi Kedi Maması 1 kg" stok ürünü ve kart bağı.
- ERNAPET (yasaklı) ve MOMENTUM (yetkili) politika kuralları; "12345" vergi no kuralı.
- ERNAPET ve MOMENTUM kimlikleri (**Kimliği unut** ile).
- Kâr Ayarları'ndaki varsayılan komisyon (15,5 → boş).
- Doğrudan SQL ile:
  - Oturumda oluşan 182 rakip satıcı kaydı.
  - 3 bildirim teslim kaydı.
  - 41 tarama turu sayacı.
  - Bir sonraki worker başlangıcında Test Marka'yı yeniden tarayacak olan 3 kilitli kuyruk satırı.
- `.claude/launch.json`'a eklenen worker'lı önizleme tanımı geri alındı.

Bilerek bırakılanlar:
- Teknik günlükler (İşler geçmişi, Olaylar): tarihçe niteliğinde.
- `apps/worker/dist` ve `.next` derlemesi: derleme çıktısı, depoya girmez.

Uyarı: Test Marka'nın arama terimi hâlâ "testmarka". Worker yerelde bir sonraki çalıştığında günlük katalog taraması aynı 4.911 ürünü yeniden getirir (Y2). Terimi değiştirmek ya da markayı duraklatmak önerilir.
