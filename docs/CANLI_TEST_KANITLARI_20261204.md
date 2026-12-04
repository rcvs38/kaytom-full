# KAYTOM Gerçek Canlı Test Kanıtları (PC ↔ S25 Ultra)
Tarih: 2026-12-04 | Relay: https://kaytom-tomkay-relay.onrender.com/health (v2026-12-04.3)

## Cihazlar
- S25 Ultra (R3GYB09Z90H, SM-S938B): WebView CDP tcp:9222, com.kaytom.app, kimlik `5141c8ba84c2c80afb71495f`, telefon +4917682235965
- PC KAYTOM masaüstü: CDP 9223, electron, kimlik `5816e3b80c4827088e706e90`, telefon +491709998877

## TEST 1 — PC → Telefon mesaj (lookupMany → send → ack → delivered)
PC gönderir:
- `{"dir":"out","t":"lookupMany","r":48}`
- `{"dir":"out","t":"lookupMany","r":49}`
- `{"dir":"out","t":"send","to":"5141c8ba84c2c80afb71495f","r":50}`
Telefon:
- `{"dir":"out","t":"ack","mid":"93d0c6d763052511c8f97f68"}`
Telefon UI marker görüyor: `true` (HANLI_TEST_A ...)
SONUÇ ✅

## TEST 2 — Telefon → PC mesaj
Telefon:
- `{"dir":"out","t":"send","to":"5816e3b80c4827088e706e90","r":7}`
- `{"dir":"out","t":"lookupMany","r":8}`
PC:
- `{"dir":"out","t":"ack","mid":"b127d07990d1113d48ae1ae7"}`
PC UI marker görüyor: `true` (CANLI_TEST_B ...)
SONUÇ ✅

## TEST 3 — PC → Telefon sesli arama (call-start / invite)
PC: `Sesli arama başlat` → Telefonda gelen arama ekranı açıldı:
- Butonlar: `["Reddet","Kabul et"]`
- PC relay kareleri: `lookupMany` (r:64..73)
- Telefon `Kabul et` (accept) seçildi → BAĞLANTI KURULDU
- PC ve Telefon call overlay aktif: `["Mikrofonu aç/kapat","Kamerayı aç/kapat","Hoparlörü aç/kapat","Aramayı bitir"]`
SONUÇ ✅

## TEST 4 — Telefon → PC sesli arama
Telefon `Sesli arama başlat` → PC gelen arama: `PC sees incoming call: true`, butonlar `["Reddet","Kabul et"]`
PC `Kabul et` → BAĞLANTI KURULDU. Her iki uç `Aramayı bitir` aktif.
SONUÇ ✅

## TEST 5 — PC → Telefon görüntülü arama (video)
PC `Görüntülü arama başlat` → Telefon gelen ekran → `Kabul et`
Her iki uç aktif + 2 video akışı (yerel 480x640 + uzak 640x480) BAĞLANTI KURULDU
SONUÇ ✅

## TEST 6 — Telefon → PC görüntülü arama
Telefon `Görüntülü arama başlat` → PC gelen ekran → `Kabul et`
Her iki uç aktif + 2 video akışı BAĞLANTI KURULDU
SONUÇ ✅

## Tarama (UI kanıt görselleri)
- evidence_pc_video_call.png
- evidence_phone_video_call.png

## Özet: 6/6 geçti. MQTT fallback'e düşme / sinyal kaybı gözlenmedi.

---

## EK — 5 Kritik Geliştirme Canlı Test Turu (v2026-12-04.4)

Yeni turun tam raporu: `docs/GUNCELLEME_5_KRITIK_20261204.md`

Sonuç özeti:
- TEST a) İki yönlü mesaj: PC→telefon ve telefon→PC marker metinler doğrulandı ✅
- TEST b) 15 MB+ medya PC→telefon: 16,3 MB resim + 20,8 MB video + 15 MB PDF +
  ekran görüntüsü; alıcı sohbette önizledi ve tam baytlar adb ile
  `Download/KAYTOM/{Resimler,Videolar,PDF ve Belgeler,Ekran Goruntuleri}`
  klasörlerinde kanıtlandı. Telefon→PC 20,8 MB video da PC'de açıldı ✅
- TEST c) Sesli arama (PC→tel) + görüntülü arama (tel→PC) iki yönde bağlandı,
  video akışları iki uçta çalıştı; üst bar 360 px'te taşmadı ✅
- TEST d) Geri tuşu: medya önizlemeyi kapattı / sohbetten listeye döndü /
  ana ekranda arka plana aldı (uygulama kapanmadı) ✅
