# KAYTOM 5 Kritik Geliştirme — Uygulama + Gerçek Canlı Test Raporu
Tarih: 2026-12-04 | Relay: https://kaytom-tomkay-relay.onrender.com/health (v2026-12-04.4)

Cihazlar
- S25 Ultra (R3GYB09Z90H, SM-S938B): WebView CDP tcp:9222, com.kaytom.app,
  kimlik `5141c8ba84c2c80afb71495f`, telefon +4917682235965
- PC KAYTOM: CDP 9223, electron (KAYTOM-Setup-1.0.0.exe), kimlik `5816e3b80c4827088e706e90`, telefon +491709998877

## 1) Maksimum dosya gönderim/alım limiti 1 GB + parçalı akış
- Kesin sınır `MAX_FILE_BYTES = 1.073.741.824` (1 GB / 1.024 MB) — AppContext,
  Composer (küçük limit yok), AdminPanel (varsayılan 1024 MB, üst sınır 1024).
- Büyük dosyalar `File.slice()` ile ~2 MB'lık parçalara bölünür ve `file_chunk`
  zarflarıyla taşınır; parçalar arası 20 ms beklemeyle sunucunun istek-saniye
  eşiği aşılmaz. Gönderen dosyayı RAM'e almaz; alıcı her parçayı geldiği an
  IndexedDB'ye (`transfer-chunks` store) yazar, tamamlanınca diske birleştirir
  (OOM koruması). Eski 24 MB/256 KB tavan ve 40 KB inline eşiği korunmuş; 40 KB
  altı küçük dosyalar yine zarf içinde gider.
- Sunucu (`server/tomkay/server.js`): `MAX_ENV = 4 MB`, `MAX_QUEUE = 6000`,
  istek koruması 300/sn, `normalizePhoneNumber` "+49" çift-kod hatası düzeltildi
  (bu sayede telefon eşleştirmesi de tutarlı). Sürüm 2026-12-04.4.
- Hedef çözümü deterministik `tomkayIdFor(phone)` ile yapılır; `file_chunk`
  parçaları sunucu telefon eşleştirmesine bağımlı kalmadan teslim edilir.

## 2) Android otomatik KAYTOM klasörleri
- Yeni yerel eklenti `KaytomMediaPlugin` (MediaStore Downloads / API 29+).
- Açılışta `ensureKaytomFolders()` çağrılır; alınan medya türüne göre otomatik
  kaydedilir (akışlı `streamChunk`/`commitStream` ile, dosya RAM'e alınmadan):
  - Download/KAYTOM/KAYTOM Resimler         (image)
  - Download/KAYTOM/KAYTOM Videolar         (video)
  - Download/KAYTOM/KAYTOM PDF ve Belgeler  (pdf/belge)
  - Download/KAYTOM/KAYTOM Ekran Goruntuleri (ekran görüntüsü adlı resimler)
- MediaViewer / dosya balonu: Android'de KAYTOM klasörüne kaydedip uygun
  uygulamayla açma (native intent) + PC'de indirme.

## 3) Android sistem geri tuşu
- `@capacitor/app` `backButton` dinleyicisi + `src/lib/backButton.ts` (key bazlı
  tek-kayıt katman yığını).
- Sıra: medya önizleme/modal/çekmece/arama kapanır → sohbetten listeye döner →
  sekmeler arası döner → yalnızca ana ekranda arka plana alır (minimize).

## 4) Sohbet üst barı (360–430 px)
- Mobilde avatar `sm`, ikonlar `header-call-btn` (36 px tam dokunulabilir) ve
  `header-sec-btn` (32 px) sıkı grid; başlık `min-w-0` truncate. Kanıt: 360 px
  genişlikte header 8 butonu [6…354] aralığında sığdırdı; sesli/görüntülü arama
  hiçbir öğenin altında kalmadan tam görünüyor (`evidence_phone_header_360dp.png`).

## 5) Gerçek canlı testler (PC ↔ S25 Ultra) — TÜMÜ ✅
- TEST A: Mesajlaşma iki yönlü (marker doğrulandı).
- TEST B1: PC→telefon 16,3 MB resim, 20,8 MB video, 15 MB PDF, ekran görüntüsü.
  Alıcı sohbette önizliyor (img naturalWidth 8000; video readyState 4; dosya +
  kapıdaki "Yüklemek için dokun"→ video yüklendi) ve adb kanıtı:
  - `/sdcard/Download/KAYTOM/KAYTOM Resimler/kaytom-test-image-16mb.jpg` (17.087.312 B tam)
  - `/sdcard/Download/KAYTOM/KAYTOM Videolar/kaytom-test-video-18mb.mp4` (21.768.009 B tam)
  - `/sdcard/Download/KAYTOM/KAYTOM PDF ve Belgeler/kaytom-test-doc-15mb.pdf` (15.728.640 B tam)
  - `/sdcard/Download/KAYTOM/KAYTOM Ekran Goruntuleri/Screenshot_20261204_Test.png`
- TEST B2: telefon→PC 20,8 MB video → PC sohbette blob video olarak göründü.
- TEST C: sesli arama PC→telefon (iki uç bağlandı) ve görüntülü arama telefon→PC
  (iki uçta 2 video akışı: 480×640 + 640×480). Kanıtlar:
  `evidence_pc_video_call.png`, `evidence_phone_video_call.png`.
- TEST D: geri tuşu — sohbetten listeye döndü; açık medya önizlemesini kapatıp
  sohbette kaldı; ana ekranda arka plana aldı (app kapanmadı: pid korundu).

## Paketler
- `release/KAYTOM-GUNCEL.apk` (= KAYTOM-20261204-2022.apk, 51,2 MB, son sürüm)
- `release/KAYTOM-Setup-1.0.0.exe` (131,3 MB, imzalı; son sürüm)

## Commit + deploy
- `main` push edildi → Render otomatik deploy tamam: `/health` versiyon 2026-12-04.4.
