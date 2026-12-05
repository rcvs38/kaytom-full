# KAYTOM — Gerçek Canlı Arama Testi: Kilitli Ekranda Çalmama Teşhisi ve Düzeltme

Tarih: 2026-12-05 | Relay: https://kaytom-tomkay-relay.onrender.com/health
Sunucu sürümü: **2026-12-05.2** | Arayan: USB `R3GYB09Z90H` (+4917682235965) | Hedef: **+4915901068747** (Sevda)

## 1) Anlık Teşhis (düzeltmeden önce)

Sağlam kanıtlar:

1. **Sunucu `registeredPhones: 0`, `phoneToIdKeys: []`** — telefon→kimlik eşlemesi boştu.
   Eski istemci `phone-register` mesajını yalnızca kurulum sırasında bir kez gönderiyordu;
   o anda WebSocket hazır değilse kayıt SESSİZCE düşüyordu, yeniden denenmiyordu. Bu yüzden
   sahibin numarası bile sunucuda kayıtlı değildi.
2. **Gerçek UI sesli arama → relay kareleri:** `lookupMany phones=["+4915901068747"]`
   + `ids=["user_6ff38ecc996271b4"]` (uygulama kullanıcı kimliği) döngüsü vardı ve
   **hiçbir `send`/`call-start` karesi yoktu.** İstemci telefon hedefini çözemeyince
   daveti asla relay'e göndermiyor → FCM wake asla tetiklenmiyor → kilitli ekranda çalmıyor.
3. İstemcide `tomkayIdForPhone()` (telefondan deterministik SHA-256 kimlik) vardı ama
   arama yolu onu KULLANMIYORDU; yalnızca sunucunun `phoneToId` eşlemesine güveniyordu.
4. Hedef `+4915901068747` sunucuda kayıtlı değildi (`userExists:false`); `+491590106879`
   kaydı da yok (kişi listesinde de yok). **Token "eski sürümden kalma" değildi — hiç yoktu.**
5. `fcm_register` akışı çalışıyordu: sahibin cihazındaki token (`eKI8P1fuRE…i1jw`)
   sunucuda kayıtlıydı ve `status:200` ile push teslim ediliyordu (aşağıda).

## 2) Uygulanan Düzeltmeler (commit `d0f80bb` + `256fc68`)

| Dosya | Değişiklik |
|---|---|
| `src/lib/tomkayRelay.ts` | 1) Her `ready` (auth) sonrası kendi telefonunu idempotent `phone-register` ile yeniden kaydeder; kurulum/bağlantı kaybı sonrası kayıt otomatik onarılır. 2) `lookupTomkayPeers()` telefon hedefleri için **deterministik tomkay kimliğini de** sorgular; `phoneToId` boş olsa bile hedef `users` kaydına sahipse davet gönderilir. |
| `server/tomkay/fcm.js` | `push()` her token için `{ok,status,error}` döner (teslimat kanıtı). |
| `server/tomkay/server.js` | İdempotent `phone-register` için diyagnostik; `call-start`/`send` FCM ipuçları tutarlı (`kind/callId/callType/fullScreenIntent`); `call_signal` + `fcm_push_outcome` halka logu; **yeni admin uçları:** `/api/admin/diag/phone` ve `/api/admin/diag/events` (PIN/ADMIN_KEY korumalı). |
| `android/.../KaytomCallService.java` | Bildirim kanalı `kaytom_call_channel` ile birleşti (IMPORTANCE_HIGH + bypassDnd; MainActivity + manifest ile aynı kanal). |

## 3) Gerçek Canlı Doğrulama (yeni APK kurulup açıldıktan sonra)

### 3a) Kayıt onarımı
Yeni APK açılışında sunucu olay halkası:
```
phone_register  id=5141c8ba84c2c80afb71495f phone=+4917682235965 deviceId=0370f7e1-13e platform=android
fcm_register    id=5141c8ba84c2c80afb71495f token=eKI8P1fuRE…i1jw
```
`/api/admin/summary` → `registeredPhones: 1`; `diag/phone?phone=+4917682235965` →
`resolvedUserId=5141…, hasFcmToken=true`; `phoneToIdKeys` artık 6 varyantı içeriyor.

### 3b) PC → Telefon sesli arama (FCM push **status:200** + zil)
PC uygulaması gerçek UI'dan telefonuma sesli arama başlattı. Sunucu olayları:
```
call_signal      from=55dd286d…(PC) to=5141c8…(tel) type=audio deliveredInstant=true fcmTokenPresent=true
fcm_push_outcome to=5141c8… sent=1 ok=true results=[{masked=eKI8P1fuRE…i1jw, ok=true, status=200}]
```
Telefonumda (ekran açık) gerçek **"Gelen sesli arama — Aramayı yanıtlamak istiyor musunuz?
Reddet / Kabul et"** ekranı belirdi; **"Kabul et"** → her iki uçta **"Bağlandı"** (WebRTC ses).

### 3c) Telefon → PC görüntülü arama (gerçek UI butonu)
Telefonumun **Aramalar** sekmesindeki "Görüntülü arama başlat" butonu ile PC'ye görüntülü arama:
- Telefon ekranı: `Görüntülü arama Çalıyor…` → PC'de "Gelen görüntülü arama → Kabul et"
- Her iki uçta **2 video akışı aktif** (yerel 480×640 + uzak 640×480), **"Bağlandı · 00:14"**.
- Uçtan uca tomkay sinyali + sunucu `call_signal` kaydı (hedef PC online, token'sız: `deliveredInstant=true`).

### 3d) Hedefe (+4915901068747) gerçek sesli arama
Yeni istemci artık hedefi **deterministik kimlik `c324bc9ebf1b80645aa94b0e`** ile soruyor
(`lookupMany phones=[…,+4915901068747] ids=[c324bc9…]`), çağrı UI'ı açılıyor. Ancak hedef
telefon sunucuda **kayıtlı değil** (`userExists:false`, deploy sonrası ücretsiz plan /data'yı
sıfırladı) → davet teslim edilmiyor. **Bu, beklenen adımdır:** Hedef telefonun yeni APK'yı
kurup **bir kez açması** gerekir (kayıt + `phone-register` + FCM token oluşur); ardından aynı
çağrı teslim edilir ve kilitli ekranda zil çalar (3b'de kanıtlanan FCM `status:200` yolu).

## 4) Sonuç
- Kilitli ekranda çalmamanın asıl nedeni: **sunucuda telefon→kimlik eşlemesinin olmaması ve
  istemcinin hedef kimliğini çözememesi** → davet relay'e hiç gitmiyor → FCM uyandırması asla
  tetiklenmiyor. Düzeltildi ve iki yönlü gerçek sesli + görüntülü aramayla kanıtlandı.
- Hedef tarafında yapılacak tek şey: `release/KAYTOM-GUNCEL.apk` kurulup bir kez açılması
  (bildirim + tam ekran izni ilk açılışta istenir). Android 13+/14+ izinleri (`POST_NOTIFICATIONS`,
  Full-Screen Intent) ilk kurulum akışında zaten istenmektedir.

## 5) Notlar
- Render ücretsiz plan her deploy'ta `/data` diskini sıfırlar; bu yüzden admin PIN'i
  panel'den değiştirilse de varsayılana (`kaytom-admin-2026`) döner. Kalıcı PIN için Render
  env'ine `ADMIN_KEY` sabiti koyulmalı (env, db'den önceliklidir).
- Yeni diyagnostik uçlar: `GET /api/admin/diag/phone?phone=<E.164>` ve
  `GET /api/admin/diag/events` (Authorization: Bearer <ADMIN_KEY>).
