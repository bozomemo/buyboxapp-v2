# Geliştirmeden Windows sürümüne geçiş

13 Aralık 2026 · Marka Denetimi ve ortak çalışma zamanı

## Bağlayıcı yayın kuralı

Geliştirme ortamı üretimden farklı olabilir. Teslim edilecek her davranış temiz bir Git commit’inden üretilebilmeli ve kurulu sistemin yapılandırmasıyla çalışmalıdır. Yalnızca bir geliştirme konteynerinde çalışan değişiklik yayınlanamaz. Ortam farkı giderilemiyorsa ilgili geliştirme paket dışında kalır ve nedeni sürüm kaydına yazılır. Mevcut kullanıcı işlevinin kaybı, güvenlik veya veri bütünlüğü riski yayını durdurur.

## Yayın türü (25 Aralık 2026)

**Varsayılan yayın yalnızca imzalı otomatik güncellemedir.** “Release çıkalım” talebi için `installer/release.ps1` çalıştırılır. GitHub'a `update.json`, `update.json.sig` ve yalnızca değişen bileşenlerin arşivleri yüklenir. Kaynak etiketi tam kurulum işi başlatmaz. Güncelleme için tam kurulum derlemesi beklenmez.

**Tam Windows kurulum dosyası yalnızca kullanıcı açıkça isterse veya geliştirme teknik olarak zorunlu kılarsa hazırlanır.** Örneğin güncelleyicinin kuramadığı yeni bir Windows hizmeti gerekiyorsa bu gerekçe sürüm notlarına yazılır. Bu iki durumda `-FullInstaller`, `installer/build-package.ps1` veya GitHub Actions üzerinden manuel çalıştırma kullanılabilir. Rutin ekran, rapor ve iş kuralı değişiklikleri bu gerekçeyi oluşturmaz.

Her iki yayın türünde de testler, Windows uyumluluk denetimi ve paketli uygulamanın sağlık kontrolü zorunludur. Yayını hazırlamak canlı ortama kurulum yetkisi vermez.

## Hedef ve farklar

| Konu | Üretimde doğrulanacak davranış |
| --- | --- |
| İşletim sistemi | Windows x64, WinSW, paketli Node 22, PowerShell 5.1, Next.js standalone ve paketle gelen Chromium. Sürümler için `installer/release.ps1` esas alınır. |
| Veri | Mevcut marka kurulumu PostgreSQL 16 kullanır. Uygulama veritabanını kurulum ayarlarından bulur. SQLite ve MySQL için desteklenen mevcut işlevler korunur. Şema değişikliği tüm desteklenen motorlarda migration ve yükseltme testi gerektirir. |
| Web ve işçi | Kurulu hizmette gömülü worker ve gerçek sağlık kaydı kullanılır. Docker’a özel ayrı süreç, heartbeat dosyası, hostname, proxy, sabit port veya volume gerektiren kod taşınmaz. |
| Marka paneli | Dönem analizi PostgreSQL’in tutarlı okuma ve geçmiş sorgularını kullanır. PostgreSQL’de yalnız marka modülünde açılır. Diğer kurulumlarda mevcut ana panel ve satış kontrolleri korunur. Ürün grafiği ve PSF toleransı ortak veri erişimini kullanır. |
| Gizlilik | Veritabanı kopyası, kimlik bilgisi, deneme lisansı, tek kullanımlık test ekranı, sabit alıcı ve yerel ağ geçitleri kaynak ve paket dışında kalır. Testlerin üretim servislerine erişimi olmamalıdır. |

## Windows dizinleri

Belge 14’teki kurulumda uygulama `C:\Program Files\BuyBox`, hizmetin çalışma dizini `C:\ProgramData\BuyBox` altındadır. Windows paket doğrulamasında iki dizini aynı sürücüde tutun. 0.2.15’in GitHub Windows testinde paket D sürücüsünde ve çalışma dizini C sürücüsündeyken Next.js yanlış birleştirilmiş bir yolda `.next/routes-manifest.json` aradı. Sağlık isteği HTTP 500 döndü. PostgreSQL sunucusunun veya veritabanı dosyalarının konumu bu kısıta dahil değildir.

Farklı sürücü yerleşimi bu sürümde doğrulanmadı. Desteği genişletmeden önce paketli uygulamanın başlangıç dizini ile veri dizinini ayrı ayrı sınayın. Hem aynı sürücüde hem ayrı sürücülerde sağlık yanıtı, gömülü işçi, göreli SQLite konumu ve ayarların veri dizininde kalması doğrulanmalıdır.

## Her değişiklikte

1. Etkilenen modülü, izinleri, işlerin nasıl çalıştırıldığını ve desteklenen veri motorlarını belirle. Docker bağlamalarını temiz kaynakla karşılaştır. Derlenmiş `dist` düzenlemesini veya geçici UI yamasını doğrudan taşımak yerine kaynak kodu ve testini yaz.
2. Müşteri ayarlarını, genel durdurmayı, zamanlamaları, fiyat gönderme yetkisini, bildirim kuyruğunu ve lisans kontrollerini koru. Yazma işlemlerini ve hata yollarını geçici veritabanında doğrula. Gerçek satıcı hesabı veya e-posta alıcısı kullanma.
3. Sürüm betiği kaynak ve paket taramasını, Windows tip kontrolünü, SQLite ve geçici PostgreSQL testlerini, temiz derlemeyi, yerel modül ABI kontrolünü ve paketli sağlık testini çalıştırır. Kaynakta ve pakette bilinen geliştirme izlerini `scripts/release/check-runtime.mjs` denetler. Bu kontrol kod incelemesini tamamlar. Yeni bir ortama özgü bağımlılık ortaya çıktığında taramayı ve testini genişlet.
4. Üretim benzeri PostgreSQL kopyasında ilgili ekranları salt okunur doğrula. Fiyat, geçmiş, stok, alarm ve iş sonucu semantiğinin değişmediğini kontrol et. Hedef motor dışındaki davranışları ve doğrulanamayan noktaları kaydet.
5. Kaynak commit’i, çıktı özetlerini ve imzayı doğrula. Önceki sürümden kullanılan bileşenlerin adres ve özetlerini denetle. Yalnız sürüm dosyalarını yayınla. Yayınlama ayrı, müşteri kurulumunda **Şimdi kur** ayrı bir işlemdir. Canlı veritabanına veya servise müdahale etme.

İlgili belgeler [Dağıtım](../../14-deployment.md) ve [İmzalı güncelleme](2026-11-04-auto-update-design.md).
