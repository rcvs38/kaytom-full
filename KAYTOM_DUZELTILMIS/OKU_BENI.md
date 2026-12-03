# KAYTOM düzeltmeleri

Zip içinde yalnızca `src`, `AndroidManifest.xml`, `package.json`, `tsconfig.json` vardı.
`server/tomkay`, `electron/main.cjs`, `scripts/*.ps1`, `capacitor.config.*`, `vite.config.*`, `.env`
ve `android/` klasörü gelmedi; bu dosyaları göremediğim için onlar hakkında varsayım yaptım (aşağıda).

## 1) Yazılı sohbet

| Dosya | Hata | Düzeltme |
|---|---|---|
| `AppContext.tsx` | Birebir sohbet her cihazda RASTGELE kimlikle açılıyordu; alıcı cihazda üyeler eşleşmiyor, sohbet çift oluşuyor, yazıyor/okundu bilgisi yanlış sohbete gidiyordu | Birebir sohbet kimliği iki kullanıcı kimliğinden türetilir (`dm_...`). Gelen paketlerde üyeler telefon numarasıyla bu cihazın kimliklerine çevrilir; mevcut sohbet varsa o kullanılır. "İletildi" bilgisi geri gönderilir |
| `AppContext.tsx` | Kendi mesajını ayıklamak için numaralar düz metinle karşılaştırılıyordu (`+49…` ≠ `0049…`) | `phoneMatches` ile karşılaştırılır |
| `tomkayRelay.ts` | Gönderenin anahtarı bulunamazsa mesaj yine de "ack" ediliyor ve kalıcı kayboluyordu | Ack gönderilmez (sunucu yeniden teslim eder); çözme hatasında anahtar önbelleği yenilenip bir kez daha denenir |
| `tomkayRelay.ts` | `.env` içinde `VITE_TOMKAY_RELAY_URL` yoksa (Android derlemesi) röle adresi boş kalıyor, sohbet hiç bağlanmıyordu | Gömülü varsayılan `wss://kaytom-tomkay-relay.onrender.com` eklendi (**sizin adresiniz farklıysa `.env`'e yazın veya dosyadaki sabiti değiştirin**) |
| `phone.ts` | Başında 0 olmayan 11 haneli ulusal numaralar (ör. Almanya cep) yanlış ülke koduyla normalize ediliyordu → kimlik/kanal eşleşmiyordu | Sınır 10 → 11 |

## 2) Sesli/görüntülü arama

| Dosya | Hata | Düzeltme |
|---|---|---|
| `internetSignaling.ts` | MQTT çerçeve ayrıştırıcı, uzunluk baytı iki parçaya bölünürse sahte çerçeve üretiyordu; bağlantı/abonelik zaman aşımı mobil ağ için 4 sn ile fazla kısaydı | Eksik uzunluk `-1` döner ve bir sonraki parçayı bekler; zaman aşımları 8 sn |
| `iceConfig.ts` | `candidate.type` bazı WebView'larda boş → TURN testi hep "başarısız" görünüyordu; test süresi kısa; setConfiguration için uygun olmayan ayar | Tür SDP satırından okunur; test 3,5 sn + toplam üst sınır; `getRtcUpdateConfiguration` eklendi |
| `CallContext.tsx` | `setConfiguration(bundlePolicy…)` InvalidModificationError atıp sessizce yutuluyor → ağ değişince TURN yenilenmiyordu | Yalnızca `iceServers` + `iceTransportPolicy` verilir |
| `CallContext.tsx` | Davet/zil sinyali TURN testi bitene kadar bekliyordu (karşı taraf geç çalıyordu) | Davet hemen gider; ICE hazırlığı yalnızca offer/answer/ice için beklenir |
| `CallContext.tsx` | Kamera yoksa/kullanımdaysa görüntülü arama komple düşüyordu; ses işleme (yankı/gürültü) kapalıydı | Kamera hatasında sesli moda düşer; echoCancellation/noiseSuppression/autoGainControl açık |
| `CallContext.tsx` | Gelen aramada mikrofon alınamazsa arayan 60 sn çalmaya devam ediyordu | `decline` gönderilir |
| `CallContext.tsx` | Uzak akış sonradan track eklenince arayüz yenilenmiyordu | `event.streams[0]` kullanılır, her track'te state güncellenir |
| `AndroidManifest.xml` | Kamera/mikrofon `uses-feature` (required=false) yoktu | Eklendi (`android/app/src/main/` içine koyun) |
| `scripts/patch-electron-media.mjs` | Windows (Electron) tarafında oynatma ve izin ayarı bilinmiyor | `electron/main.cjs`'e autoplay + kamera/mikrofon izni ekler |

## Dürüst notlar
- Gerçek telefonla/sunucuyla test edemedim. TypeScript derlemesi (`tsc --noEmit`) hatasız geçti; davranış testleri sizde yapılmalı.
- `server/tomkay` gelmediği için sunucu protokolünü doğrulayamadım. Render ücretsiz planda sunucu uyur; ilk bağlantı 30-60 sn sürebilir.
- MQTT sinyalleri tüm uygulamalarda aynı sabit anahtarla (`APP_SALT`) şifreleniyor ve herkese açık brokerlardan geçiyor. Bu gizlilik açısından zayıf; üretimde kendi broker'ınızı (`VITE_MQTT_BROKERS`) kullanın.
- Herkese açık Metered TURN ücretsiz ve kota sınırlı. Operatör ağlarında (CGNAT) güvenilir arama için kendi TURN'ünüzü `.env`'e yazın: `VITE_TURN_URLS`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL`.
- Android'de yerel Wi-Fi rölesi `http://` kullanıyor. `capacitor.config` içinde `androidScheme` `https` ise WebView bunu engeller; internet üzerinden (Tomkay/MQTT) çalışma bundan etkilenmez.
