# KAYTOM — Firebase / FCM kurulumu

FCM yalnızca iki dosya da doğru yere konursa aktif olur. Eksikse uygulama sessizce yerel/offline modda çalışır; hata ekranı gösterilmez.

## 1) Android tarafı — `google-services.json`

1. Firebase Console → projeniz → **Project settings** → **Your apps** → Android uygulaması (paket adı **`com.kaytom.app`**).
2. `google-services.json` dosyasını indirin.
3. Dosyayı şu yere kopyalayın:

   ```
   C:\Users\AR\Desktop\BENIM PROGRAMLAR\OEN CODE  KAYTOM\android\app\google-services.json
   ```

4. APK’yı yeniden derleyin:

   ```
   npm run build:android
   ```

`android/app/build.gradle` dosyası `google-services.json` varsa Google Services eklentisini otomatik uygular; yoksa FCM’i sessizce atlar. Firebase projesi ile aşağıdaki servis hesabı **aynı proje** olmalıdır.

## 2) Sunucu tarafı — servis hesabı JSON

1. Firebase Console → **Project settings** → **Service accounts** → **Generate new private key**.
2. İndirilen JSON dosyasını şu klasöre koyun (klasör `.gitignore` içindedir):

   ```
   C:\Users\AR\Desktop\BENIM PROGRAMLAR\OEN CODE  KAYTOM\secrets\kaytom-fcm-service-account.json
   ```

3. Ortam değişkenlerini ayarlayın:

   | Değişken | Zorunlu | Değer |
   |---|---|---|
   | `KAYTOM_FCM_SERVICE_ACCOUNT` | Hayır* | Servis hesabı JSON’unun **tam dosya yolu** (yerel kullanım) |
   | `KAYTOM_FCM_SERVICE_ACCOUNT_JSON` | Hayır* | Servis hesabı JSON’unun **tam içeriği** (bulut Secret variable). Tanımlıysa dosya yolundan önce kullanılır. |
   | `KAYTOM_FCM_PROJECT_ID` | Hayır | Firebase proje ID’si; boşsa JSON içindeki `project_id` kullanılır |
   | `KAYTOM_PUBLIC_TOMKAY_URL` | Hayır | Herkese açık Tomkay rölesi adresi, yalnızca `wss://...` ise uyandırma ipucuna eklenir; boşsa `VITE_TOMKAY_RELAY_URL` kullanılır |

   \* İkisinden biri tanımlı olmalıdır.

   Örnek:

   ```
   KAYTOM_FCM_SERVICE_ACCOUNT=C:\Users\AR\Desktop\BENIM PROGRAMLAR\OEN CODE  KAYTOM\secrets\kaytom-fcm-service-account.json
   KAYTOM_FCM_PROJECT_ID=kaytom-projeniz
   KAYTOM_PUBLIC_TOMKAY_URL=wss://sunucunuz.example/tomkay
   ```

### Nereye yazılır?

- **Geliştirme:** proje kökündeki `.env` dosyasına (`server/tomkay/env.js` otomatik okur).
- **Paketlenmiş Windows EXE:** Electron `userData` klasöründeki `kaytom.env` dosyasına (Windows’ta genellikle `%APPDATA%\KAYTOM\kaytom.env`). Uygulama bu dosyayı açılışta okur ve Tomkay rölesini başlatmadan önce ortama yükler.
- **Bulut (Render/Railway):** servis ayarlarında `KAYTOM_FCM_SERVICE_ACCOUNT_JSON` Secret variable olarak eklenir; bkz. [`CLOUD_DEPLOY.md`](CLOUD_DEPLOY.md). JSON içeriği asla Git’e konmaz.
- **Alternatif:** uygulamayı/ sunucuyu başlatmadan önce kabukta tanımlayın:

  ```powershell
  $env:KAYTOM_FCM_SERVICE_ACCOUNT = 'C:\...\secrets\kaytom-fcm-service-account.json'
  $env:KAYTOM_FCM_PROJECT_ID = 'kaytom-projeniz'
  & 'C:\Users\AR\Desktop\KAYTOM-Setup-1.0.0.exe'
  ```

Komut satırında tanımlı değerler `.env` dosyasındakileri geçersiz kılar.

## 3) Doğrulama

- `npm run doctor` → FCM/Firebase başlıklı kontrolleri gösterir.
- Uygulamada **Ayarlar → Şifreli Tomkay rölesi → Arama ve Bağlantı Test Loglarını Dışa Aktar** raporunda Tomkay/MQTT durumları görünür.
- FCM gönderimi başarısız olursa sunucu tek cihazın hatasını yoksayar; diğer cihazlara göndermeye devam eder.

Servis hesabı dosyasını asla repoya veya APK/EXE içine koymayın; yalnızca sunucunun okuyabildiği yerde tutun.
