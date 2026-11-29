# KAYTOM

Türkçe / Deutsch / English — Web, Windows, macOS, Android ve iOS için tek kod tabanlı mesajlaşma uygulaması.

## Özellikler

- İlk açılışta dil seçimi (TR / DE / EN), Ayarlar'dan anında değişim, `localStorage` kalıcılığı
- Açık / koyu / sistem teması
- Sunucu gerektirmeyen yerel backend: tüm veriler cihazda (localStorage + IndexedDB), harici ağ isteği yok
- Gerçek zamanlı mesajlar, yazıyor göstergesi, çevrimiçi / son görülme
- Gönderildi (✓) / İletildi (✓✓) / Okundu (✓✓ turkuaz) durumları
- Fotoğraf, video, dosya ve mikrofondan sesli mesaj
- Grup oluşturma, üye ekleme/çıkarma, yönetici yetkileri, grup düzenleme
- Sohbet içi mesaj arama, sesli uyarı ve sistem bildirimi
- PWA (tarayıcıya yüklenebilir), Electron (Windows/macOS), Capacitor (Android/iOS)

## Kurulum

```powershell
# 1) Bağımlılıklar
npm install

# 2) İkonları üret
npm run icons

# 3) Yapılandırma gerekmez
# .env dosyası boş olabilir; uygulama otomatik olarak yerel modda çalışır.
# (İsteğe bağlı: VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY girilirse sunucu moduna geçer.)

# 4) Geliştirme
npm run dev                 # tarayıcı: http://localhost:5173
npm run electron:dev        # masaüstü penceresi
```

`.env` boş olsa bile uygulama yerel modda tam işlevsel açılır; sahte/örnek kişi veya sohbet gösterilmez. Windows'ta e-posta, Android'de telefon numarasıyla giriş yapılır; oturum cihazda saklanır ve "Beni hatırla" ile otomatik giriş sağlanır.

## Paketleme

```powershell
# Windows installer (release/KAYTOM-Setup-1.0.0.exe)
.\scripts\build-windows.ps1

# Android APK (telefona doğrudan kurulum için)
.\scripts\build-android.ps1

# macOS DMG (macOS üzerinde)
npm run build:mac

# iOS (macOS + Xcode gerektirir)
npm run cap:add:ios
npm run cap:ios
```

Android için `ANDROID_HOME`/`ANDROID_SDK_ROOT` ve Java 17+ gerekir. Oluşan APK `release/` klasörüne kopyalanır; telefona aktarıp "Bilinmeyen kaynaklardan yükleme" ile kurabilirsiniz. iOS için Apple geliştirici hesabı ve Xcode zorunludur; iPad/iPhone imzalama Apple tarafından yapılır, bu ortamdan IPA üretilemez.

## Kontroller

```powershell
node scripts/doctor.mjs
npm run typecheck
npm run build
```

## Proje yapısı

| Yol | Açıklama |
| --- | --- |
| `src/components/` | Arayüz bileşenleri |
| `src/lib/AppContext.tsx` | Uygulama durumu ve Supabase iş mantığı |
| `src/lib/supabase.ts` | Supabase yerel/sunucu istemci seçimi ve storage yükleme |
| `src/lib/localBackend.ts` | Cihaz içi veri tabanı, oturum, medya ve yerel realtime katmanı |
| `src/lib/audio.ts` | MediaRecorder ile sesli mesaj |
| `src/lib/notifications.ts` | Bildirim ve ses |
| `src/i18n/locales/` | `tr.json`, `de.json`, `en.json` |
| `supabase/supabase_schema.sql` | Tablolar, RLS, trigger, storage, realtime |
| `electron/` | Electron ana süreç ve preload |
| `scripts/` | Derleme ve tanılama scriptleri |
