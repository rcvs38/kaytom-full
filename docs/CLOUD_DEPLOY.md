# Tomkay rölesini buluta dağıtma

Telefondan telefona bağlantı için sinyalin merkezde bulunması gerekir. Bu depo,
`server/tomkay` klasörünü Render veya Railway üzerinde `wss://...` adresiyle
çalıştıracak hazır yapılandırmayı içerir. Sunucu yalnızca şifreli zarf taşır;
mesaj, kişi ve medya içeriğini okuyamaz.

## 1. Render (önerilen, Blueprint ile)

1. GitHub’a pushlayın (`main` dalı hazır).
2. <https://dashboard.render.com/blueprints> → **New Blueprint Instance**.
3. Repo: `rcvs38/kaytom-full`, dal: `main`. `render.yaml` otomatik algılanır.
4. Servis adını onaylayın: `kaytom-tomkay-relay`. Blueprint şunları kurar:
   - Root directory: `server/tomkay`
   - Dockerfile: `server/tomkay/Dockerfile`
   - Health check: `/health`
   - `NODE_ENV=production`, `DB_FILE=/data/data.json`
5. **Create Resources**. Deploy bitince servis adresini kopyalayın:
   `https://kaytom-tomkay-relay.onrender.com` → röle adresi **`wss://kaytom-tomkay-relay.onrender.com`** olur.
6. **Environment** sekmesine şunu ekleyin:
   - `KAYTOM_PUBLIC_TOMKAY_URL` = `wss://kaytom-tomkay-relay.onrender.com`
7. FCM istiyorsanız aynı sekmeye **Secret** olarak ekleyin:
   - `KAYTOM_FCM_SERVICE_ACCOUNT_JSON` = Firebase servis hesabı JSON’unun tam içeriği
   - `KAYTOM_FCM_PROJECT_ID` = `kaytom-full` (opsiyonel; JSON’dan okunur)
   Bu değer asla Git’e girmez.

> Ücretsiz Render planında disk kalıcı değildir. Cihazlar yeniden bağlandığında
> kendiliğinden tekrar kayıt olur; çevrimdışı kuyruğu bir restart’ta sıfırlanabilir.

## 2. Railway

1. <https://railway.com/new> → **Deploy from GitHub repo** → `rcvs38/kaytom-full`.
2. `railway.json` otomatik okunur: kökteki `Dockerfile`, `/health` kontrolü,
   `node server.js` başlatma komutu kullanılır.
3. **Settings → Networking → Generate Domain**. Alan adını alın.
4. **Variables** sekmesine ekleyin:
   - `KAYTOM_PUBLIC_TOMKAY_URL` = `wss://<railway-domain>`
   - FCM için: `KAYTOM_FCM_SERVICE_ACCOUNT_JSON` = servis hesabı JSON içeriği
   - `KAYTOM_FCM_PROJECT_ID` = `kaytom-full` (opsiyonel)
5. Deploy tamamlandıktan sonra `https://<railway-domain>/health` adresi `ok`
   döndürmeli.

## 3. Bulut adresini uygulamaya bağlama

Bulut adresini aldıktan sonra proje kökündeki `.env` dosyasına (Git’e girmez)
şunları yazın:

```dotenv
VITE_TOMKAY_RELAY_URL=wss://<bulut-adresi>
KAYTOM_PUBLIC_TOMKAY_URL=wss://<bulut-adresi>
```

İkisi aynı olmalıdır. `KAYTOM_PUBLIC_TOMKAY_URL` boş bırakılırsa FCM,
`VITE_TOMKAY_RELAY_URL` değerini otomatik kullanır.

Ardından paketleri yeniden derleyin:

```powershell
npm run doctor
npm run build-android
npm run build-windows
```

`npm run doctor` çıktısında şunlar görünmelidir:

```text
[OK] Tomkay bulut rölesi: Varsayılan röle hazır: wss://...
[OK] FCM uyandırma rölesi: FCM serverUrl hazır: wss://...
[OK] FCM servis hesabı: ...
```

Ayarlar → **Şifreli Tomkay rölesi → Röle adresi** alanı bu adresle hazır gelir.
Kullanıcı isterse başka bir `wss://` adresi yazıp kaydedebilir; kayıt, `.env`
varsayılanını geçersiz kılar. Alanı temizleyip kaydetmek varsayılana döndürür.

## 4. MQTT yedeği neden mobilde çalışmıyor?

- Kodda ilk sırada `wss://mqtt.eclipseprojects.io:443/mqtt` vardı. Bu uç nokta
  27.11.2026 itibarıyla bağımsız bağlantı testlerinde hiçbir portta CONNACK
  döndürmedi (best-effort herkese açık sandbox).
- Diğer üç herkese açık broker `8084`, `8884`, `8081` portlarında çalışır.
  Birçok mobil operatör ve kurumsal Wi-Fi bu standart dışı portları engeller;
  WebSocket yalnızca `/mqtt` yolunda kabul edilir.
- Herkese açık brokerlarda authentication/ACL yoktur; teslim garantisi yoktur.
  Şifreleme sayesinde içerik görünmez ama bağlantı sürekliliği garanti edilmez.

Bu yüzden birincil kanal, 443 üzerinden çalışan kendi Tomkay rölenizdir.
Yine de kendi `wss://` broker’ınızı kullanmak isterseniz `.env` içine şunu ekleyin:

```dotenv
VITE_MQTT_BROKERS=wss://broker.example.com:443/mqtt
```

Tanımlı broker’lar önce denenir. Bağlantı sorununu Ayarlar → **Şifreli Tomkay
rölesi → Bağlantı testini dışa aktar** ile görmek için `.txt` raporunda
`BROKER_FAILED`, `CONNECT_FAILED`, `BROKER_SELECTED` satırlarına bakın.
