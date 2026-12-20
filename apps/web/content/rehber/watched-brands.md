---
id: watched-brands
title: İzlenen Markalar
section: screens
order: 24
module: brand
routes:
  - /watched-brands
---

**Marka Denetimi → İzlenen Markalar** ekranı, pazaryerlerinde ürünlerini izlemek istediğiniz markaların listesidir. Bir markayı buraya eklediğinizde o markanın pazaryerindeki **bütün** ürünleri bulunur ve [Takip Edilen Ürünler](/rehber/tracked-products) listesine girer. Bu ekran yalnızca raporlama içindir; hiçbir fiyatı etkilemez. Yeni bir marka eklerken ve taramaların sağlıklı ilerleyip ilerlemediğini kontrol ederken açın.

Rakip verisi yalnızca raporlama içindir. Bkz. [Rakip Verisi](/rehber/concepts-competitor-data).

## Gruplar ve markalar

Markalar **gruplar** altında tutulur. Bir grup birden çok marka içerebilir; örneğin bir üretici şirketin sahip olduğu birkaç marka aynı grupta durur. Her grup ekranda ayrı bir tablo olarak görünür. Grup başlığının yanındaki **Grubu sil**, grubu ve altındaki markaları onay sonrası siler.

Bir markayı arama terimiyle veya marka koduyla bulabilirsiniz.

- **Trendyol** için arama terimini, adresteki `wb` numarasını veya ikisini birlikte girin. Örneğin `wb=105401` için marka kodu `105401` olur. Ürün kartları farklı bir iç numara gösterdiğinde sistem marka adını da kontrol eder.
- **Hepsiburada** için arama terimini girin. İsterseniz marka sayfasının kısa adını da marka koduna yazın. Örneğin `hepsiburada.com/acana` için `acana` yazın. Marka sayfası doğrulanamazsa sistem aramayla devam eder ve [Olaylar](/rehber/events) ekranına uyarı ekler.

Hepsiburada’da sistem, aynı ürünün farklı sayfalarda tekrar görünmesini azaltmak için hem marka sayfasını hem kelime aramasını **Yeni eklenenler** sırasıyla tarar. Aynı SKU iki kaynakta da varsa bir kez sayılır.

Marka kodu ve arama terimi birlikte girilirse sistem ikisini de tarar. Yalnızca kelime aramasında çıkan bir ürün marka adını izinsiz kullanıyor olabilir. Hepsiburada marka sayfası eksik kaldığında sistem bu farka dayanarak yeni bir bulgu oluşturmaz.

Pazaryerinin araması bulanıktır; kelimeye yalnızca benzeyen alakasız ürünler de döner. Bu yüzden arama teriminden gelen bir ürün yalnız markasında ya da adında bu terim geçiyorsa takibe alınır; geri kalanı atlanır ve kaç ürünün atlandığı [Olaylar](/rehber/events) ekranına yazılır. Büyük/küçük harf, Türkçe karakterler ve boşluklar fark etmez.

## Marka veya grup ekleme

**Marka veya grup ekle** düğmesi ekleme formunu açar (**Ekleme formunu gizle** kapatır). Hiç grup yoksa form kendiliğinden açılır. Ekleme Yönetici ve Fiyat Yöneticisi rollerine açıktır.

1. **Yeni marka grubu** alanına grubun adını yazıp **Grup Ekle**'ye tıklayın.
2. Marka eklemek için **Grup**'u ve **Pazaryeri**'ni seçin.
3. **Marka adı** alanına markanın adını yazın.
4. Pazaryerine göre **Arama terimi** ve **Marka kodu (isteğe bağlı)** alanlarını doldurun.
5. **Tür**'ü seçin: **Bizim marka** (varsayılan) ya da **Rakip marka**. Rakip markalar yalnız fiyat karşılaştırması için izlenir, denetim bulgusu üretmez.
6. **Marka Ekle**'ye tıklayın. Ekranın üstünde **… eklendi** mesajı çıkar.

Marka kodunu bilmiyorsanız boş bırakın. Trendyol kartlarında geçerli bir marka kodu bulunursa **Nasıl aranıyor** sütununda bir öneri görebilirsiniz.

Aynı markayı Trendyol ve Hepsiburada için ayrı ayrı eklersiniz.

## Sütunlar

**Sütunlar** menüsünden sütunları gizleyebilir ve sıralarını değiştirebilirsiniz. Sütun kenarını sürükleyerek genişliği ayarlayabilirsiniz.

- **Marka**: markanın adı. Tıklayınca Takip Edilen Ürünler bu markaya filtrelenmiş olarak açılır.
- **Pazaryeri**
- **Nasıl aranıyor**: **marka id: …** ve/veya **arama: …**. Sistem bir marka id önerirse **+ marka id … ekle** bağlantısı görünür; üzerine gelince ürünlerin yüzde kaçının bu id'yi taşıdığını görürsünüz. Tıklayınca id markaya eklenir.
- **Tür**: **bizim** ya da **rakip**. Tıklayarak değiştirirsiniz; tıklanabilir etiketlerin yanında **⇄** işareti vardır.
  - **bizim**: kendi markanız. Denetim bulguları (yetkisiz satıcı, tavsiye fiyat altı satış vb.) üretilir.
  - **rakip**: rakip marka. Aynı şekilde taranır ve fiyatları karşılaştırılır, ama denetim bulgusu üretilmez.
  - **bizim**'den **rakip**'e geçerken onay istenir, çünkü bulgular bundan sonra durur.
- **Ürün**: markada bulunan ürün sayısı. Tıklayınca ürünler açılır. **(… değerlendirmesiz)** pazaryerinde hiç değerlendirmesi olmayan ürün sayısıdır; tıklayınca yalnızca onlar açılır.
- **Satıcısız**: son başarılı bakışta kimsenin satmadığı ürün sayısı (turuncu). Tıklayınca bu ürünler açılır. **(+… bakılmadı)** henüz hiç bakılmamış ürünlerdir; bunlar satıcısız değil, bilinmiyor demektir.
- **Son Tarama**: markanın kataloğunun en son ne zaman tarandığı. **henüz taranmadı** ise hiç taranmamıştır.
- **Durum**: **aktif** ya da **duraklatıldı**. Tıklayarak değiştirirsiniz. Duraklatılan marka düzenli taramaya girmez. O sırada sürmekte olan satıcı taraması da elindeki küçük ürün grubunu bitirip durur; marka yeniden aktif yapılınca kalan ürünler sıradaki taramada ilk okunur.

**Excel'e Aktar** tüm markaları gruplarıyla birlikte dosya olarak indirir.

## Satır düğmeleri

- **Şimdi tara**: önce markanın kataloğunu tarar, sonra bulunan **her ürünün satıcılarını** tek tek okur. Her ürün tek tek sorgulandığı için büyük bir markada saatler sürebilir. Onay ister ve arka planda çalışır. Onay penceresi kayıtlı ürün sayısını ve satıcı taramasının yaklaşık kaç dakika süreceğini yazar; marka hiç taranmadıysa ürün sayısının tarama bitince belli olacağını söyler.

Dar ekranda tablo yana kaydırılabilir; **Marka** sütunu ile işlem düğmeleri kaydırırken yerinde kalır.
- **Sadece katalog**: yalnızca markada hangi ürünlerin olduğunu bulur; satıcı ve buybox verisi toplamaz. Çok daha hızlıdır.
- **Kaldır**: markayı izleme listesinden çıkarır. Onay penceresinde **Bulduğu … ürünü de sil** kutusu vardır ve işaretsiz gelir:
  - İşaretlemezseniz bulunan ürünler ve geçmişleri silinmez; yalnızca markayla bağları kalkar.
  - İşaretlerseniz markanın bulduğu ürünler ve geçmişleri silinir. Stok ürününe bağlı kartlar ve favoriler bu durumda da silinmez. Yanlış eklenmiş bir markanın ürünlerini topluca temizlemenin yolu budur.

İki tarama düğmesi de işi kuyruğa alır; ilerlemeyi [İşler](/rehber/jobs) ekranından izlersiniz. Tarama başlatma, tür ve durum değiştirme ile kaldırma Yönetici ve Fiyat Yöneticisi rollerine açıktır.

## Ölü ürün önerisi

Bu kutuda yalnızca aktif ve değerlendirme sayısı sıfır olan ürünler önerilir. Değerlendirme sayısı okunamayan ürünler öneriye girmez. Aynı marka iki pazaryerinde izleniyorsa her biri için ayrı işlem yapabilirsiniz.

Her satırda marka, pazaryeri, aktif ürün sayısı, bunların kaçının değerlendirme almadığı ve hepsini duraklatırsanız satıcı taramasının tahmini süresi gösterilir.

**Duraklat** ile tek seferde en fazla 500 ürünü duraklatabilirsiniz. İşlem sonunda kaç ürünün duraklatıldığını ve varsa kaçının kaldığını görürsünüz. Uygun ürün kalmadığında öneri kaybolur. Ürünler listede kaldığı için tablodaki toplam değişmez. Duraklatılanların sayısı ayrıca gösterilir. [Takip Edilen Ürünler](/rehber/tracked-products) ekranında **Sürdür** ile taramayı yeniden başlatabilirsiniz. Bu işlem Yönetici ve Fiyat Yöneticisi rollerine açıktır.

## Sık sorulanlar

**Markayı ekledim ama ürün görünmüyor.**
Ekleme taramayı başlatmaz. **Şimdi tara** ya da **Sadece katalog**'a tıklayın ve [İşler](/rehber/jobs) ekranından ilerlemeyi izleyin.

**"Şimdi tara" ile "Sadece katalog" arasındaki fark nedir?**
**Sadece katalog** yalnızca ürün listesini günceller ve hızlıdır. **Şimdi tara** ayrıca her ürünün satıcılarını ve fiyatlarını okur; büyük bir markada saatler sürer.

**Rakip markayı neden "rakip" olarak işaretlemeliyim?**
Yetkili satıcı ve tavsiye fiyat kuralları yalnızca kendi markanız için anlamlıdır. **rakip** markada fiyatlar izlenir ama gereksiz denetim bulgusu üretilmez.

**Bir markayı kaldırırsam ürün geçmişi kaybolur mu?**
Hayır. Ürünler ve geçmişleri kalır; yalnızca markayla bağları kalkar.

<!-- kaynak: doc 06 §12.4; api-references §1.7 (meaning only); apps/web/src/app/watched-brands/watched-brands-client.tsx; api/watched-brands/**, api/tracked-products/prune-suggestion permissions -->
