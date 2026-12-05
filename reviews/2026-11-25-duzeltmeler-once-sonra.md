# Marka denetimi incelemesi — düzeltmeler, önce / sonra (25.11.2026)

Bu belge, `2026-11-25-marka-denetimi-gece-incelemesi.md` raporundaki bulguların nasıl düzeltildiğini
tek tek listeler. Her satırda **önce** (raporda görülen), **sonra** (şimdi ne oluyor) ve
**yerelde nasıl kontrol edilir** var.

- **Dal:** `fix/brand-review-findings` — `development`'a **birleştirilmedi**, **push edilmedi**.
- **Eski hâli görmek için:** prod (v0.2.12) eski koddur. Yerel önizleme (port 3100) yeni koddur.
- **Önizleme verisi:** gece testinden kalan yedek (`app-before-cleanup.db`) kopyalanarak kullanıldı;
  asıl yerel veritabanına (`apps/web/data/app.db`) dokunulmadı.
- **Testler:** her düzeltme önce kırmızı bir testle yazıldı. Sonuç bölüm 5'te.

İşaretler: ✅ düzeltildi · 🟡 kısmen · ⏸️ bilerek bırakıldı (nedeni yazılı)

---

## 1. Yüksek önem

| # | Önce | Sonra | Yerelde kontrol |
|---|---|---|---|
| Y1 ✅ | Panel "Açık bulgu 0", Bulgular ekranı 129. Sayı 6 saate kadar eski, ekranda bunu söyleyen bir şey yok. | Bir markanın satıcı taraması bitince o markanın bulguları **hemen** yeniden hesaplanır (kuyruğa iş eklenir). Panel kartı **"… önce hesaplandı"** ya da **"henüz hesaplanmadı"** der. | Panel → "Açık bulgu" kartının alt satırı. |
| Y2 ✅ | "testmarka" araması 4.911 testere/matkap getirdi, hepsi takibe girdi. | Arama teriminden gelen ürün yalnız **markasında ya da adında terimi taşıyorsa** takibe girer (Türkçe harf/boşluk fark etmez). Alakasız sayfaya gelince sayfalama durur. Atlanan sayısı Olaylar'a yazılır (`BrandSweepIrrelevantSkipped`). | Testle doğrulandı; gerçek tarama yerelde yapılmadı (bkz. §4). |
| Y3 ✅ | Markayı duraklatmak sürmekte olan satıcı taramasını durdurmuyordu; yeniden başlatmada iş geri geliyordu. | Tarama her 50 ürünlük bölümden sonra markaya bakar; duraklatılmış ya da silinmişse durur (`BrandSellerScrapePaused`). Duraklatılmış markanın kuyruktaki işi hiç okumaz. | Testle doğrulandı. |
| Y4 ✅ | Ürün detayındaki kart linki göreli yoldu → uygulamanın 404'ü; link `merchantId` taşıyordu. | Link pazaryeri adresine gider, `merchantId` atılır (ürün sayfası o an buybox'taki satıcıyla açılır). Bu düzeltme **bütün** kart linklerine uygulanır. | Stok → bir ürün → Bağlı kartlar → kart adının `href`'i. |
| Y5 ✅ | 1024px'te "+ Link ile ekle" penceresi kenar çubuğunun altına taşıyordu. | Açılır pencereler ana alanın içinde kalacak şekilde kaydırılır; genişlik ekranı aşmaz. "Kayıtlı" süzgeç penceresinin sağdan taşması da aynı düzeltmeyle gitti. | Takip Edilen Ürünler, pencere 1024px. |
| Y6 ✅ | Bağlı kart duraklatılmışken Alarmlar "hiçbir ürününüze kart bağlanmamış" diyordu. | "Bağlı kartlarınızın hepsi duraklatılmış; duraklatılmış karta bakılmaz…" der. Hiç kart yoksa eski mesaj. | Alarmlar (bağlı kartı duraklatıp). |
| Y7 ✅ | Bütün durumlar "Bilinmiyor" iken "hiçbiri bandın dışında değil". | "N kartın bant durumu henüz bilinmiyor" ayrıca yazılır; bilinen kart yoksa "temiz" cümlesi hiç çıkmaz. | İlanlar, tablonun üstü. |
| Y8 ✅ | Stok bilinmezken "Toplam Görünen Stok 0". | Hiç satıcı stok göstermiyorsa **bilinmiyor**, bazıları gösteriyorsa **en az N**. | Takip Edilen Ürünler → bir ürün. |
| Y9 ✅ | Kanal ayarlı değilken "webhook bekliyor · e-posta bekliyor · SMS bekliyor". | Kanal kurulu değilse **"… ayarlı değil"**; nedeni üzerine gelince. | Alarmlar → Bildirim sütunu. |
| Y10 ✅ | "12345" vergi no kabul edildi; "Elle ekle"de durum **Yetkili** seçili geliyordu. | Vergi no 10 ya da 11 haneli rakam olmalı (sunucu + form). Durum boş gelir, seçmeden Ekle'ye basınca **"Durumu seçin"** formun altında çıkar. | Satıcı Politikası → Elle ekle. |
| Y11 ✅ | "SON GÜN 23sa 34dk önce" (UTC kova başlangıcı); ortalama gramajları karıştırıyordu. | Son gün **tarih** olarak (25.11.2026). Başlık **"Ort. fiyat (tüm ürünler)"**, üzerine gelince karışık gramaj uyarısı. | Marka Karşılaştırması. |
| Y12 ✅ | Kaldır, ürünleri takipte bırakıyordu; toplu temizlik yolu yoktu. | Onay penceresinde **"Bulduğu N ürünü de sil"** kutusu (işaretsiz gelir). İşaretlenirse ürünler silinir; **stoka bağlı kartlar ve favoriler korunur**. | İzlenen Markalar → Kaldır. |

## 2. Orta önem

| # | Önce | Sonra |
|---|---|---|
| O1 ✅ | 109 ayrı "Yetkili listesinde yok" kartı. | 3'ten fazlaysa **tek tablo**: "N satıcı yetkili listesinde yok" (satıcı, ürün sayısı, son görülme) + Satıcı Politikası bağlantısı. |
| O2 ✅ | Tür çipine tıklamak o türü **gizliyordu**. | **Tümü** + tür çipleri: çipe tıklamak **yalnız o türü** gösterir. |
| O3 ✅ | Birden çok marka varken ekran boş açılıyordu. | Aktif markalardan adı alfabede ilk olanla açılır. |
| O4 ✅ | Eşleşmemiş Kartlar'da arama, marka süzgeci, toplu işlem, doğrudan bağlama yoktu. | Arama (ad/ürün kodu/barkod), marka seçici, satır seçimi + "Seçilen N kart bizim değil", barkod önerisi olmayan kartta **Stok ürünü seç + çarpan + Ürüne bağla**. |
| O5 ✅ | "Bizim değil" geri alınamıyordu; "Kuyruğa dön"/"Kuyruğa geri al" karışıyordu. | İşlemden sonra **"… kenara alındı. Geri al"**. Liste düğmesi **"Kuyruğu göster"** oldu. |
| O6 ✅ | Form hataları sayfanın en üstünde, form aşağıdayken görünmüyordu. | Stok, ürün detayı (çarpan), Satıcı Politikası formlarında hata **formun içinde/alanın altında**. |
| O7 ✅ (spesifikasyona göre) | Çarpan boşken kuru hata. | Çarpan **bilerek** boş gelir (doc 17 §2.4: "sorulur, varsayılmaz"); hata alanın altında ne yazılacağını söyler: "Tek ürünse 1, 3'lü paketse 3". |
| O8 ✅ | İzleyici'de favori yıldızı açık, 403 sessiz; satıcı grup formu açık. | Yıldız ve grup formu İzleyici'ye pasif; sunucu reddederse mesaj görünür. |
| O9 ✅ | Kimliği çözülmüş satıcı tabloda belli değildi; satıcı ayrıntısında kimlik yoktu. | Tabloda **✓ Kimlik** (üzerine gelince unvan); satıcı ayrıntısında **Firma** bölümü. |
| O10 ✅ | "Fiyat" ve "Müşteri Fiyatı" hemen hep aynı. | Tek **Fiyat** sütunu; sepet fiyatı farklıysa altında **"sepette …"**. Excel'de iki sütun kalır. |
| O11 ✅ | Stok `;`, diğer bütün dışa aktarmalar `,`. | **Hepsi** `;` + ondalık virgül (49,90); barkod/vergi no metin (baştaki sıfır korunur). Gerçek Excel'de açılış henüz denenmedi. |
| O12 ✅ | "completed", "84.9 sn", 0/0 satırları, ürünü olmayan HB'de tur sayacı, sıklık ham saniye. | **Tamamlandı**, **1dk 24sn**, **Boş çalışmaları gizle** (varsayılan açık), ürün yokken tur açılmaz, sıklığın yanında **"= 1 günde bir"**. Ayrıca: "Durum" süzgecindeki **Başarılı** seçeneği hiçbir zaman sonuç getirmiyordu (çalışma `completed` yazılıyor) — düzeldi. |
| O13 🟡 | Olaylar İngilizce; HB'de dakikada 2 boş tur olayı. | Boş tur olayı **artık yazılmıyor**. Tur ve marka satıcı taraması olayları Türkçe. **Diğer** iş olayları hâlâ İngilizce (çok sayıda; ayrı iş). |
| O14 🟡 | Tarama sürerken sayfalar ~7 sn; menü önce yalnız Sistem öğelerini gösteriyordu. | Menü yüklenirken modül öğelerinin yerinde **iskelet** satırlar (zıplama yok). **Yavaşlık düzeltilmedi:** tek süreçte tarayıcı (Playwright) web ile aynı süreçte çalışıyor; ayrı worker süreci gerekir (mimari karar). |
| O15 ✅ | Telefonda kenar çubuğu ekranın 1/3'ü; menü düğmesi yok. | Dar ekranda menü gizli; üst çubukta **☰ Menüyü aç**, menü sayfanın üstünde açılır; sayfa değişince kapanır. Üst çubuk satıra sarar. |
| O16 ✅ | 1024px'te işlem düğmeleri kaydırmanın sonunda, marka adı kayboluyor; etiketler düğme gibi görünmüyor; TÜR seçimi yok; başarı mesajı yok. | **Marka** sütunu ve işlem düğmeleri **yapışkan**; tıklanabilir etiketlerde **⇄**; ekleme formunda **Tür** (Bizim/Rakip); **"… eklendi"** mesajı. |
| O17 ✅ | "Şimdi tara" onayı "0 ürün kayıtlı" diyordu. | Hiç taranmamışsa "henüz hiç taranmadı"; taranmışsa **"N ürün … yaklaşık M dk sürer"**. |

## 3. Küçük / metin

| Bulgu | Durum |
|---|---|
| 404 sayfası İngilizce | ✅ Türkçe, menü içinde, "Panele dön". |
| Dosya seçici "Choose file" | ✅ Stok, Kâr Ayarları, Satıcı Politikası: **Dosya seç / Dosya seçilmedi**. (Satış modülü ekranları değişmedi.) |
| Durdurma düğmesi ipucunda satış jargonu | ✅ Yalnız marka kuruluysa "katalog ve satıcı taramaları, bulgu hesaplama ve bildirimler". |
| Rehber arama örneği "taban fiyat" | ✅ "şifre, rakip, alarm". |
| Olaylar kod örneği "SubmitPriceChanges…" | ✅ "Failed, Halted". |
| Ortam değişkeni adları (ALERTS_WEBHOOK_URL…) | ⏸️ Bırakıldı: kurulumu yapan kişinin hangi ayarı gireceğini bilmesi için gerekli; metin zaten "kurulumu yapan kişi ekler" diyor. |
| Puan "8.5", "0.0" | ✅ "8,5"; değerlendirmesiz satıcıda "—". |
| Sapma "%0,0 / %-2,6 / %-6,19" | ✅ Her yerde tek ondalık. |
| "₺590,00 – ₺590,00" | ✅ Uçlar aynıysa tek fiyat. |
| Panel "kaydı(teknik" | ✅ Boşluk. |
| Panel 5.648 ↔ 2 / 5.649 | ✅ İki kart aynı toplamı kullanır. |
| 0 üründe "Her ürüne en az bir kez bakıldı" | ✅ "Henüz takip edilen ürün yok." |
| "Bu kart senin ürünün olabilir" | ✅ "sizin ürününüz". |
| Erişilebilirlik: etiketsiz alanlar, "on" adlı kutular | 🟡 Yeni/dokunulan alanlara ad verildi; genel tarama yapılmadı. |
| Stok: iki iptal düğmesi | ✅ Tek **Kapat**. |
| Stok: placeholder dolu değer gibi | ✅ "örn. 1.249,90", "örn. 4,5". |
| Stok: geçersiz EAN uyarısı kayıttan sonra | ✅ Yazarken alanın altında. |
| Stok: düzenlenen ürün belli değil | ✅ "Düzenleniyor: …". |
| Ürün detayından düzenleme/silme yok | ✅ **Düzenle** (Stok'ta formu açar) ve **Ürünü sil**. |
| Kimlik paneli: ham adres | ✅ "MERKEZ MAH., ATATÜRK CAD., Kapı No 12, ÇANKAYA"; ham hâli üzerine gelince. |
| Kimlik paneli: teknik açıklama | ✅ Sade cümle. |
| Takip: kayıtlı süzgeç penceresi taşıyor | ✅ Y5 düzeltmesiyle. |
| Takip: "Felicia - …" öneki ad sütununda kesiliyor | ⏸️ Değişmedi (tam ad üzerine gelince görünür; sütun genişletilebilir). |
| Takip: mükerrer link mesajı mevcut ürüne bağlanmıyor | ✅ "Listedeki ürünü aç". |
| İlanlar: KART sütununda kod | ✅ Kodla/linkle adlandırılmış kartta stok ürününün adı. |
| İlanlar: 16 sütun | ⏸️ Değişmedi (Sütunlar menüsünden gizlenebiliyor; varsayılanı değiştirmek tasarım kararı). |
| İlanlar: pazaryeri süzgeci "Ara"ya basınca | ⏸️ Kodda zaten anında uygulanıyor; tekrar denenmeli (bkz. §4). |
| Marka Satıcıları: "Tüm markalar"da tekil metin | ✅ "izlenen markaların". |
| Marka Satıcıları: fiyat aralığı gramajları karıştırıyor | ⏸️ Değişmedi (satıcının bütün ürünlerinin aralığı; gramaj bilgisi yok). |
| Pazaryeri Eşleşmesi: duraklatılmış marka sayılıyor | ✅ Sayılmıyor. Marka seçici eklenmedi. |
| Rehber: aramada eşleşen cümle yok | ✅ Sonucun altında. |

## 4. Kontrol edilmeyenler / dikkat

- **Y2 gerçek veriyle denenmedi:** yerelde gerçek Trendyol taraması bu turda çalıştırılmadı (test verisi
  kirletmemek için). Kanıt birim testleri. Prod'a çıkmadan önce bir markayla "Sadece katalog" denenmeli.
- **O11:** CSV'nin gerçek bir Türkçe Excel'de açılışı denenmedi.
- **Yetkiler:** İzleyici ve Yönetici ile giriş yapılmadı; yetki pasifleştirmeleri testle doğrulandı.
- **Y10 bir kuralı bilerek değiştirdi:** `seller-policies.ts` "uzunluk kontrolü yok" diyordu; artık 10/11 hane
  zorunlu. Daha önce kaydedilmiş geçersiz vergi no kuralları silinmez, yalnız yenisi reddedilir.
- **Y12:** "ürünleri de sil" geri alınamaz; onay penceresinde kutu işaretsiz gelir.

## 5. Testler

(Bölüm, tüm test paketi bittikten sonra doldurulacak.)
