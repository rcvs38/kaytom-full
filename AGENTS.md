# KAYTOM — Agent Kuralları (AGENTS.md)

Bu depoda çalışan tüm aracılar (OpenCode ve diğer) için bağlayıcı kurallardır.
Bu projede yapılan her özellik ekleme, hata düzeltme veya güncelleme sonrasında
kullanıcı ayrıca söylemese bile şu adımlar **ZORUNLU** olarak tamamlanmalıdır:

1. **Sürüm numarasını artır.**
   - `android/app/build.gradle`: `versionCode` **+1**, `versionName` yeni sürüme
     (örn. `versionCode 3`, `versionName "1.0.3"`).
   - `package.json`: `version` alanını ve sürüm/tarih etiketini aynı sürüme
     getir (örn. `"version": "1.0.3"`).
   - Sürüm adlandırması her zaman `vX.Y.Z` biçimindedir (örn. `v1.0.3`).

2. **GitHub'a push et ve CI yayınını başlat.**
   - Değişiklikleri `git add` + `git commit` (Türkçe, açıklayıcı mesajla) yap.
   - `git push origin main` ile GitHub'a gönder.
   - Yeni sürüm etiketini oluştur ve push et: `git tag v<version>` + `git push origin v<version>`.
   - CI workflow (`release-builds`) çalışıp yeni sürüm varlıklarını (`.apk` ve
     `.exe`) yayınlayana kadar izle; gerekirse varlıkları
     `scripts/gh-upload.mjs` (veya `gh release`) ile elle yayınla.
   - CI varlıkları: `KAYTOM-GUNCEL.apk`, `KAYTOM-<version>.apk`,
     `KAYTOM-Setup-<version>.exe`.

3. **Sunucuya OTA bildirimi yap.**
   - `scripts/publish-release.ps1` ile yeni sürümü OTA olarak sunucuya kaydet
     (GitHub Releases'e yükler + relay `/api/update/publish` ile tüm bağlı
     kullanıcılara anında `app_update` bildirimi gönderir):
     ```powershell
     powershell -ExecutionPolicy Bypass -File scripts/publish-release.ps1 `
       -Version 1.0.3 -Notes "<değişiklik özeti>" -Pin <SAHIP_PIN>
     ```
   - Bu adım atlanamaz: istemciler (Android APK / PC EXE) yeni sürümü ancak bu
     bildirimden sonra görür.

4. **Yayını raporla.**
   - Yayınlanan yeni GitHub Release linkini
     (`https://github.com/rcvs38/kaytom-full/releases/tag/v<version>`) ve sürüm
     numarasını kullanıcıya net şekilde raporla.

## Ek kurallar

- **Scratch dosyaları** (`_*.js`, `_*.mjs`, `_*.txt` vb.) ve `.env`,
  `secrets/` asla commit edilmez.
- `.apk` / `.exe` dosyaları depoya değil yalnızca GitHub Releases varlığı olarak
  yüklenir.
- Sürüm artırılmadan hiçbir özellik tamamlanmış sayılmaz (bkz. yukarıdaki 4 adım).
