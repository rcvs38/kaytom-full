# KAYTOM — Ses & Zil Tonu Yöneticisi (v1.0.4) Canlı Doğrulama Kanıtları (2026-12-05)

Cihaz: **SM-S938B** (Android 17 / SDK 37) — ADB `R3GYB09Z90H` · Sahip numarası `+4917682235965`
Relay: `https://kaytom-tomkay-relay.onrender.com`

---

## 1) Özellik özeti

Ayarlar → Bildirimler & Sesler sayfasına **Ses & Zil Tonu Yöneticisi** eklendi:

- **Gelen Arama Zil Sesi Seçici**
  - Uygulama içi hazır tonlar: **Klasik, Modern, Melodik, Dijital, İş / Resmi** (Web Audio + native WAV üretimi)
  - **"Telefondan Müzik / Ses Dosyası Seç"** → `ACTION_OPEN_DOCUMENT` (`.mp3/.wav/.ogg/.m4a/.aac/.flac`)
  - Dosya `filesDir/custom_sounds/` içine kalıcı kopyalanır; `FileProvider` üzerinden güvenli `content://` URI döner
  - **Önizle / Çal–Durdur** (native MediaPlayer, `USAGE_MEDIA`) ve **Varsayılana Sıfırla**
- **Mesaj / Bildirim Sesi Seçici**
  - Hazır bildirim tonları + **"Telefondan Ses Dosyası Seç"** + önizleme + sıfırlama
- **Android 8.0+ dinamik/sürümlü bildirim kanalı** (`kaytom_call_channel_<hash>` / `kaytom_message_channel_<hash>`):
  - Her ses için ayrı kanal; `setSound(contentUri, audioAttributes)` → **kilitli ekranda bile özel ton çalar**
  - Ses değişince yeni kanal oluşturulur, **eski kanallar otomatik temizlenir**
  - `KaytomCallService.showIncoming` / `KaytomFirebaseMessagingService.showMessage` saklanan kanal kimliğini okur; dosya yoksa temel kanala güvenli düşüş
- **PC / Web**: `<input type="file" accept="audio/*">` + IndexedDB saklama + `<audio>` önizleme

---

## 2) Native kanal doğrulaması (dumpsys notification)

Kullanıcı dosyası seçilip kanala bağlandıktan sonra sistem kanalı:

```
NotificationChannel{mId='kaytom_call_channel_cb8d27d', mName=KAYTOM Aramaları,
  mImportance=4 (HIGH), mLockscreenVisibility=-1000 (PUBLIC),
  mSound=content://com.kaytom.app.fileprovider/custom_sounds/Over_the_Horizon.m4a,
  mAudioAttributes=AudioAttributes: usage=USAGE_NOTIFICATION_RINGTONE ...}
```

Mesaj kanalı (hazır Çan tonu WAV olarak üretildi):

```
NotificationChannel{mId='kaytom_message_channel_343e909b', mName=KAYTOM Mesajlar,
  mImportance=4, mSound=content://.../custom_sounds/kaytom_tone_message_chime.wav,
  usage=USAGE_NOTIFICATION}
```

**Eski kanal temizliği** (Modern tonu kanalı silinmiş olarak işaretli):

```
NotificationChannel{mId='kaytom_call_channel_dac929eb', mSound=.../kaytom_tone_call_modern.wav,
  mDeleted=true}
```

Saklanan tercihler (`shared_prefs/kaytom_sounds.xml`):

```xml
<string name="call_channel_id">kaytom_call_channel_cb8d27d</string>
<string name="call_sound_uri">content://com.kaytom.app.fileprovider/custom_sounds/Over_the_Horizon.m4a</string>
<string name="message_channel_id">kaytom_message_channel_343e909b</string>
<string name="message_sound_uri">content://com.kaytom.app.fileprovider/custom_sounds/kaytom_tone_message_chime.wav</string>
```

---

## 3) Kilitli / Doze ekranda gerçek gelen arama — ÖZEL TON ÇALDI

1. Ekran kilitlendi → `mWakefulness=Dozing`.
2. Gerçek Tomkay WebSocket eşi (`_real_pc_caller.mjs`, Ed25519 auth) `call-start` gönderdi
   → sunucu yüksek öncelikli FCM push'u teslim etti: `CALL-STARTED callId=692f9da1abfa9afecaa4620d delivered=true`.
3. Cihaz uyandı → `mWakefulness=Awake`, `mCurrentFocus=com.kaytom.app/.MainActivity` (tam ekran gelen arama).
4. Gelen arama bildirimi **özel kanal üzerinden** postalandı:

```
NotificationRecord(... id=9102 ... Notification(channel=kaytom_call_channel_cb8d27d ...
  flags=ONGOING_EVENT|HIGH_PRIORITY category=call actions=1 vis=PUBLIC))
  effectiveNotificationChannel=NotificationChannel{mId='kaytom_call_channel_cb8d27d',
    mSound=content://com.kaytom.app.fileprovider/custom_sounds/Over_the_Horizon.m4a, ...}
```

> **Sonuç:** Kilitli/Doze ekranda gelen aramada kullanıcının seçtiği **özel dosya çaldı**
> (`kaytom_call_channel_cb8d27d` → `Over_the_Horizon.m4a`, RINGTONE usage).

Kanıt görüntüleri: `docs/live-test-evidence/kilitli-ekran-ozel-zil-20261205/`
- `canit1.png` / `canit1.ui.xml` — arama anı ekran görüntüsü
- `call-wake.png` — uyanan tam ekran arama

---

## 4) Önizleme (native MediaPlayer)

Önizleme butonu → `previewSound({ uri, loop:false })`; Durdur → `stopPreview()`.

```
MediaSessionService: Audio playback changed, config=AudioPlaybackConfiguration
  type:android.media.MediaPlayer u/pid:10589 ... state:stopped
  attr:AudioAttributes: usage=USAGE_MEDIA content=CONTENT_TYPE_MUSIC
```

UI durumları: `PLAYING` (Pause ikonu) → `STOPPED` (Play ikonu) — doğrulandı.

---

## 5) Kapsanan dosyalar

| Katman | Dosya |
|---|---|
| Android eklenti | `android/app/src/main/java/com/kaytom/app/KaytomSoundsPlugin.java` (yeni) |
| WAV üretici | `android/app/src/main/java/com/kaytom/app/KaytomToneGenerator.java` (yeni) |
| Arama servisi | `android/app/src/main/java/com/kaytom/app/KaytomCallService.java` |
| FCM servisi | `android/app/src/main/java/com/kaytom/app/KaytomFirebaseMessagingService.java` |
| Aktivite | `android/app/src/main/java/com/kaytom/app/MainActivity.java` |
| FileProvider yolları | `android/app/src/main/res/xml/file_paths.xml` |
| JS köprüsü | `src/lib/kaytomSounds.ts` (yeni) |
| Tercihler | `src/lib/kx/prefs.ts` |
| Tonlar | `src/lib/kx/tones.ts` |
| Gelen arama/mesaj sesi | `src/lib/notifications.ts` |
| Bildirimler & Sesler sayfası | `src/components/kx/settings/NotificationsPage.tsx` |
| i18n | `src/i18n/kxStrings.ts` |
