# Tomkay sunucusu

Yalnızca şifreli zarf taşır. Mesajlar teslim edilene kadar (en fazla 30 gün) kuyrukta şifreli durur.

## Yerelde dene
    npm install && npm test      # 13 test
    npm start                    # ws://localhost:8080

## Yayına alma

- **Render / Railway (ücretsiz, GitHub’dan):** kökteki `render.yaml`, `railway.json`
  ve `Dockerfile` hazırdır. Adım adım: [`docs/CLOUD_DEPLOY.md`](../../docs/CLOUD_DEPLOY.md).
- **VPS (~5 €/ay):** alan adınızı IP’ye yönlendirin, `Caddyfile` içindeki
  `alanadi.com` değerini değiştirin, bu klasörde `docker compose up -d` çalıştırın.
  Uygulamada Ayarlar → Şifreli Tomkay rölesi → adres: `wss://alanadi.com`.

Her zaman `wss://` (TLS) kullanın. `ws://` yalnızca yerel test içindir.
Bulut servisi `PORT` değişkenini otomatik verir; `DB_FILE` varsayılanı
`/data/data.json`'dur.

## OTA (Uygulama İçi) Güncelleme

Sunucu, uygulamalara dağıtılacak sürümü kalıcı olarak tutar ve canlı WebSocket
kullanıcılarına anında bildirir.

- `GET /api/update/latest` → `{ ok, update: { version, buildCode, apkUrl, exeUrl,
  notes, mandatory, publishedAt, source } }`. Sürüm sırasıyla **ortam
  değişkenleri (Render paneli) > disk (`/data/data-update.json`, kalıcı) > GitHub
  Releases API** kaynağından okunur; sunucu yeniden başlasa bile kaybolmaz.
- `POST /api/update/publish` → yalnızca `key` = `ADMIN_KEY` ile çalışır. `source:
  'github'` ise GitHub'daki en yeni yayını çeker; `source: 'manual'` ise
  `version`/`apkUrl`/`exeUrl`/`notes`/`mandatory` alanları kullanılır. Yayın
  diske yazılır ve o an bağlı **tüm** WebSocket istemcilerine
  `{ t: 'app_update', ... }` gönderilir.

```bash
# Yayınla (GitHub yedeğinden)
curl -X POST https://<relay>/api/update/publish \
  -H 'Content-Type: application/json' \
  -d '{"key":"SAHIP_PIN","source":"github","notes":"v2 notlar","mandatory":false}'
```

Ortam değişkenleri: `ADMIN_KEY` (Uygulama Sahibi yayın anahtarı; boşsa varsayılan
`kaytom-admin-2026` kullanılır — üretimde mutlaka Render panelinden değiştirin),
`GITHUB_OWNER`, `GITHUB_REPO`, `GITHUB_TOKEN` (opsiyonel, GitHub API kotasını
artırır), `UPDATE_VERSION` vb. (isteğe bağlı env tabanlı sabit sürüm).

Yerel yayın betiği: `scripts/publish-release.ps1 -Version 1.0.1 -Pin <SAHIP_PIN>`
— `release/KAYTOM-GUNCEL.apk` + `KAYTOM-Setup-<Version>.exe` dosyalarını GitHub
Release'e yükler ve sunucuya bildirir. CI: `.github/workflows/release-builds.yml`
(`v*` etiketi veya `main` push → otomatik derleme + release varlığı).
