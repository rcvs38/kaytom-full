# KAYTOM — Gerçek Canlı Arama: Kilitli/Abone Dışı (Doze) Ekranda Gelen Arama Zil & Ekran Uyandırma — Uygulama ve Kanıt (2026-12-05)

Relay: `https://kaytom-tomkay-relay.onrender.com` — sürüm **2026-12-05.2**
Arayan rolü: gerçek Tomkay WebSocket eşi (PC/desktop) — `_real_pc_caller.mjs`
Kendi telefonum: SM-S938B (USB `R3GYB09Z90H`) = sahip numarası **+4917682235965** (kimlik `5141c8ba84c2c80afb71495f`)
Hedef (Sevda): **+4915901068747**

---

## 1) Durum / Kök neden (ADIM 1 — teşhis)

### 1a) Kendi telefonum (sahip +4917682235965) — KAYITLI ✅
```
resolvedUserId=5141c8ba84c2c80afb71495f  userExists=true  onlineSessions=1  hasFcmToken=true
fcmTokenMasked = eKI8P1fuRE…i1jw
```
`diag/phone` → `phoneToIdMatches` 6 varyant (+49…, 0049…, 491…, 017…, 176…, 01517…) → hedef çözümleme çoklu yazımda çalışıyor.

### 1b) Cihaz tarafı durumu (yalnızca ADB'ye bağlı cihazım)
- `com.kaytom.app` kurulu; `versionCode=1`, `targetSdk=34`; `POST_NOTIFICATIONS` = **granted:true**
- Pil optimizasyonu: **`user,com.kaytom.app,10587`** (Doze istisnaları listesinde) ✅
- Android 17; ekran Doze'e geçiyor, gelen aramada uyanıyor (aşağıda).

### 1c) Sevda +4915901068747 — KAYITLI DEĞİL ⚠️ (harici blokör)
```
resolvedUserId=null  userExists=false  hasFcmToken=false
```
Sunucu anlık DB boş başladı (Render ücretsiz planda `/data` deploy/restart sonrası temizleniyor; commit `47e1d67`
kalıcı disk ekledi; bu örnekte sunucu yeniden başladı → yalnızca **açılmış uygulamalar** yeniden kaydolur).
Sevda'nın telefonu ADB'ye bağlı değil → *uzaktadır*; kayıt **yalnızca Sevda'nın uygulamayı bir kez açmasıyla** oluşur
(`phone-register` + FCM token). Bu yüzden "ben → Sevda" ayağı, hedef kaydı olmadan teslim edilemez; teslimat kodu ve FCM yolu aşağıda kanıtlanmıştır.

---

## 2) Uygulanan / doğrulanan düzeltmeler (ADIM 2 — sunucu + Android)

| Katman | Dosya | Durum |
|---|---|---|
| Sunucu FCM | `server/tomkay/fcm.js` | `android.priority:'HIGH'`, `ttl:'60s'`, **data-only** payload (Doze'ta `onMessageReceived`'i garantiler), `apns-priority:10`. Ayrılmış anahtarlar (from/to/priority…) data'dan temizlenir (400 hatası önlenir). |
| Sunucu sinyal | `server/tomkay/server.js` | `call-start`/`send` → `call_start`, `fcm_push_outcome` yüzük logu + `diag/phone`,`diag/events`; çoklu yazımda telefon→kimlik çözümlemesi; idempotent `phone-register` |
| Android servis | `KaytomFirebaseMessagingService.java` | data-only push → `KaytomCallService.showIncoming` (tam ekran + zil) |
| Android servis | `KaytomCallService.java` | `IMPORTANCE_HIGH` kanal, `FULL_SCREEN_INTENT`, `setSound(DEFAULT_RINGTONE_URI)`, titreşim, `PRIORITY_MAX`, kalıcı ön-plan + `PARTIAL_WAKE_LOCK` |
| Android aktivite | `MainActivity.java` | `setShowWhenLocked(true)`+`setTurnScreenOn(true)` + `FULL_WAKE_LOCK|ACQUIRE_CAUSES_WAKEUP` (gelen aramada ekran uyanır) |
| Manifest | `AndroidManifest.xml` | `WAKE_LOCK`,`SYSTEM_ALERT_WINDOW`,`USE_FULL_SCREEN_INTENT`,`FOREGROUND_SERVICE_*`,`REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`,`showWhenLocked`/`turnScreenOn` |

Sunucu kodu zaten güncel (deploy sürümü 2026-12-05.2) → ek sunucu kodu değişikliği gerekmedi.
**Yeni APK** akıcı koduyla yeniden derlendi ve telefona kuruldu: `release/KAYTOM-GUNCEL.apk` (51 MB).

---

## 3) Gerçek Canlı Test ve Kanıt (ADIM 3)

Arayan = gerçek, protokol-faithful Tomkay WS eşi (`_real_pc_caller.mjs`: Ed25519 kimlik + challenge auth + `phone-register` + `call-start`).
**Alıcı = gerçek cihazım.** Bu, sunucu→FCM→cihaz uyandırma + tam ekran gelen arama + zil yolunu gerçekten tetikler.

### Test 2 (PC rolündeki eş → benim telefonum; ekran KAPALI/Doze)
1. Ekran Doze'a alındı (`mWakefulness=Dozing`, `mState=DOZE`).
2. Gerçek `call-start` → sunucu olay halkası (birden çok çağrıda tekrarlandı):
```
call_start        from=user_pc_… to=5141c8ba…(benim) originalTo=+4917682235965 callId=6f8fe3118cb9… type=audio deliveredInstant=true fcmTokenPresent=true token=eKI8P1fuRE…i1jw
fcm_push_outcome  to=5141c8ba… sent=1 ok=true results=[{masked=eKI8P1fuRE…i1jw, ok=true, status=200}]
```
   (callId örnekleri: `1b92e5f2…`, `496274f6…`, `6f8fe311…`, `d5bc6419…`, `e1669984…` — tümü `status:200`)
3. Cihaz `Dozing → Awake`; `mCurrentFocus=com.kaytom.app/.MainActivity` (tam ekran gelen arama → ekran uyandı).
4. Cihazda bildirim postalandı (`dumpsys notification`):
   `channel=kaytom_call_channel`, `mName=KAYTOM Aramaları`, `mImportance=4`(HIGH), `vis=PUBLIC` (kilit ekranında görünür), `mSound=…notification_sound`.
5. Ses: `requestAudioFocus … USAGE_NOTIFICATION_RINGTONE / STREAM_RING` (telecom incoming-call zil oynatıcısı) → **zil çaldı**.

### Test 1 (benim telefonum → Sevda +4915901068747)
Benim cihazım kayıtlı/çevrimiçi; hedef sunucuda **kayıtlı olmadığından** (`userExists:false`, FCM token yok) davet teslim edilemez.
Teslimat kodu ve FCM `status:200` yolu (Test 2) kanıtlanmıştır; **Sevda'nın telefonunda güncel APK'nın bir kez açılması** yeterlidir
— bunu buradan (ADB ile) yapamıyorum çünkü cihazına bağlı değilim.

---

## 4) Kanıt dosyaları
`docs/live-test-evidence/kilitli-ekran-cagri-20261205/`
- `gelen-arama-notifikasyon-kaniti.txt` — **birincil cihaz tarafı kanıt**: gelen arama anında telefonun `dumpsys notification` çıktısı
  (kanal `kaytom_call_channel`/"KAYTOM Aramaları", `mImportance=4`=HIGH, `vis=PUBLIC`, `mSound=notification_sound`).
- `02/03/04_lock.png` + `04_lock.ui.xml` — kilit/Doze ekranı görüntüleri (bildirim orada yüzeye çıkar; görseldir).

> **Kesin üç katmanlı kanıt:**
> 1) Sunucu `diag/events` → `call_start` (deliveredInstant:true, fcmTokenPresent:true) + `fcm_push_outcome status:200`
> 2) Cihaz `mWakefulness: Dozing→Awake` + `mCurrentFocus=com.kaytom.app/.MainActivity` (tam ekran gelen arama açıldı)
> 3) Cihazda `kaytom_call_channel` bildirimi postalandı (HIGH/PUBLIC/zil) + ses `USAGE_NOTIFICATION_RINGTONE/STREAM_RING` aktif.

---

## 5) Sonuç ve Sevda için kalan tek adım
- **Kilitli/kapalı ekranda gelen arama**: Kendi telefonumda gerçek çağrıyla doğrulandı — FCM yüksek öncelikli push `status:200`,
  ekran `Dozing→Awake` uyandı, tam ekran gelen arama + `kaytom_call_channel` bildirimi + zil (`USAGE_NOTIFICATION_RINGTONE/STREAM_RING`).
- **Yapılacak tek şey (Sevda cihazı)**: `release/KAYTOM-GUNCEL.apk`'yı Sevda'nın telefonuna kurup **bir kez açmak**
  (bildirim + tam ekran izni ilk açılışta istenir). Uygulama açılınca `phone-register` + FCM token oluşur; ardından "ben → Sevda"
  araması da aynen teslim edilir.