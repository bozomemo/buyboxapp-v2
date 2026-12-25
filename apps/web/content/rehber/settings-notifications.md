---
id: settings-notifications
title: Bildirimler
section: screens
order: 48
module: null
routes:
  - /settings/notifications
---

**Bildirimler** sekmesi, fiyat bandı ihlallerinin size hangi kanallardan ve kimlere bildirileceğini gösterir. Bir satıcı ürününüzü belirlediğiniz fiyat bandının dışında satmaya başladığında haberdar olmak için bu ayarı yaparsınız.

Kurallar:

- Bir ihlal açılınca bildirim kuyruğuna eklenir. Devam etmesi veya kapanması ayrı bir bildirim oluşturmaz.
- Gönderim gecikirse bu sırada kapanan alarmlar özette **Kapandı** olarak işaretlenir. Önce açık alarmlar listelenir. Her fiyat, ihlalin son görüldüğü taramaya aittir.
- Aynı satıcı 6 saat içinde yeniden bandın dışına çıkarsa kayıt tutulur ama tekrar bildirilmez.

İhlallerin kendisini [Satıcı Politikası](/rehber/seller-policy) ve [Marka Alarmları](/rehber/brand-alerts) bölümlerinde bulabilirsiniz.

## Kanallar

Üç kanal listelenir: **Webhook**, **E-posta** ve **SMS**. Her kanalın yanında durumu yazar:

- **hazır**: kanal kullanılabilir.
- Hazır değilse nedeni yazar (ör. sunucu ayarı eksik).

Kanalların açıklamaları:

- **Webhook**: Slack veya Teams gibi bir sohbet kanalına mesaj gönderir. Adresi sunucuda ayarlanır; bu ekrandan girilmez.
- **E-posta**: e-posta sunucusu sunucuda ayarlanır; alıcıları aşağıda girersiniz.
- **SMS**: tek satırlık bir özet gönderir, örneğin _3 yeni fiyat ihlali (14:05) — Alarmlar ekranına bakın_. Saat, en yeni ihlalin açıldığı saattir. SMS, Netgsm üzerinden gider ve sunucuda Netgsm ayarları yapıldığında etkinleşir; numaraları aşağıda girersiniz.

Webhook adresi, e-posta sunucusu veya SMS sağlayıcısı ayarlanmamışsa kurulumu yapan kişiye başvurun.

Kanalda gönderim yapıldıysa altında sayılar görünür: **gönderildi**, **bekliyor**, **başarısız**, **gönderim dışı** (6 saat kuralı veya gönderim öncesi kayıtlar).

**Test gönder** yalnızca seçilen kanaldan bir deneme mesajı gönderir. E-posta ve SMS testleri o kanaldaki tüm kayıtlı alıcılara gider. Listeyi değiştirdiyseniz önce kaydedin. Başka bir kullanıcı alıcıları değiştirdiyse ekranı yenileyip listeyi kontrol edin.

Test gönderimi bekleyen bildirimleri göndermez. E-posta ve SMS ayrı ayrı kapalı başlar. Alıcıları kaydettikten sonra **Bundan sonra gönder** düğmesiyle yalnızca o andan sonra oluşan bildirimleri açarsınız. **Duraklat** ile durdurup yeniden başlattığınızda aradaki kayıtlar da gönderim dışında kalır. Webhook ayrı çalışır.

## Alıcılar

- **E-posta adresleri (her satıra bir tane)**: bildirim alacak e-posta adresleri.
- **SMS numaraları (her satıra bir tane)**: bildirim alacak cep telefonu numaraları.

Listeyi düzenleyip **Kaydet**'e tıklayın. **Alıcılar kaydedildi.** mesajı görünür.

## Kim değiştirebilir?

**Test gönder** ve **Kaydet** yalnızca Yönetici rolüne açıktır. Diğer roller ayarları görebilir.

## Sık sorulanlar

**Test mesajı geldi ama gerçek ihlallerde bildirim gelmiyor.**
Yalnızca yeni açılan ihlaller bildirilir. Aynı satıcı 6 saat içinde tekrar bandın dışına çıktıysa bildirim gönderilmez; sayılarda **gönderim dışı** olarak görünür.

**E-posta kanalı "hazır" değil.**
E-posta sunucusu ayarı bu ekrandan yapılmaz. Kurulumu yapan kişiye başvurun.

**SMS testi başarısız oldu, "Netgsm 30" yazıyor.**
Netgsm kullanıcı adını, API alt kullanıcısının şifresini ya da sunucunun IP adresini kabul etmedi. Netgsm panelinde **Abonelik İşlemleri → API işlemleri** altında API izni ve IP kısıtlaması kontrol edilmelidir. Sunucu değiştiyse yeni IP adresi eklenmelidir. Kurulumu yapan kişiye başvurun.

**SMS testi başarısız oldu, "Netgsm 40" yazıyor.**
Sunucuda ayarlı gönderici adı Netgsm hesabında tanımlı ya da onaylı değil. Netgsm panelinde **SMS Hizmeti → SMS Ayarları → Başlıklarım** altında kontrol edilmelidir.

**Bildirimleri tamamen kapatmak istiyorum.**
Alıcı listelerini boşaltıp **Kaydet**'e tıklayın. Webhook kanalı sunucu ayarıyla çalıştığı için onu kapatmak için kurulumu yapan kişiye başvurun.

<!-- kaynak: doc 17 §6; api-references §4 (Netgsm); packages/jobs/src/pipeline/band-notifications.ts; apps/web/src/app/settings/notifications/page.tsx, settings/notifications/notifications-client.tsx, app/api/settings/notifications/route.ts, app/api/settings/notifications/test/route.ts -->
