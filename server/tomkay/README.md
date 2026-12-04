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

Ortam değişkenleri: `ADMIN_KEY` (Uygulama Sahibi yayın/yonetim anahtarı; boşsa varsayılan
`kaytom-admin-2026` kullanılır — üretimde mutlaka Render panelinden değiştirin),
`OWNER_PHONE` (Uygulama Sahibi numarası, varsayılan `+4917682235965`), `GITHUB_OWNER`,
`GITHUB_REPO`, `GITHUB_TOKEN` (opsiyonel, GitHub API kotasını artırır),
`UPDATE_VERSION` vb. (isteğe bağlı env tabanlı sabit sürüm).

## Yönetim (Admin) API — Uygulama Sahibi

Tüm yazma uçları `Authorization: Bearer <ADMIN_KEY>` (veya `?key=`) ile doğrulanır;
geçersiz anahtar **401 Unauthorized** döndürür. PIN `/api/admin/change-pin` ile kalıcı
(db) değiştirilebilir; uygulama paneline girmeden cihaz içinden de çağrılabilir.

| Metot | Uç | Açıklama |
|---|---|---|
| GET | `/api/admin/summary` | Sunucu durumu, toplam kullanıcı, bağlı telefon/PC, kuyruk, lisans, VIP sayısı |
| GET | `/api/admin/vip` | Ücretsiz/VIP numara listesi |
| POST | `/api/admin/vip/add` | İstenen numarayı ücretsiz (VIP) listeye ekle `{phone}` |
| POST | `/api/admin/vip/remove` | Listeden çıkar `{phone}` |
| GET/POST | `/api/admin/license` | Lisans modu + Lemon Squeezy Store/Product/Checkout |
| POST | `/api/admin/change-pin` | Mevcut PIN'i doğrula, yeni yönetici şifresini kalıcı kaydet |
| POST | `/api/admin/ban` / `unban` | Numara bazlı engelleme/kaldırma `{phone}` |
| GET | `/api/admin/banned` | Engellenen numaralar |
| POST | `/api/admin/broadcast` | Tüm cihazlara anlık duyuru/bakım bandı `{message, kind}` |
| DELETE | `/api/admin/broadcast` | Duyuruyu kaldır |
| GET | `/api/broadcast` | (açık) mevcut duyuru bandı |

```bash
# VIP ekle
curl -X POST https://<relay>/api/admin/vip/add \
  -H 'Content-Type: application/json' -H 'Authorization: Bearer SAHIP_PIN' \
  -d '{"phone":"+4915123456789"}'
# PIN değiştir
curl -X POST https://<relay>/api/admin/change-pin \
  -H 'Content-Type: application/json' -H 'Authorization: Bearer SAHIP_PIN' \
  -d '{"currentPin":"kaytom-admin-2026","newPin":"yeni-pin-2026"}'
```

## Çoklu cihaz oturumları

Sunucu aynı kimliğe (telefon) bağlı birden fazla aktif WebSocket oturumunu `online`
haritasında bir küme (Set) olarak tutar; yeni cihaz eski cihazı atmaz. Gelen mesaj,
medya parçası ve çağrı sinyali o kimliğe kayıtlı **tüm** aktif cihazlara eşzamanlı
iletilir; her cihaz bağlandığında kuyruktaki mesajları ayrıca alır. Çağrı hangi
cihazda kabul edilirse diğerindeki çalma ekranı istemci tarafından kapatılır.
Tam çoklu cihaz kriptografisi (iki cihazın aynı numara için ayrı anahtar çiftleriyle
aynı zarfları açması) link akışı gerektirir — bu sürümde telefon/PC kimlik paylaşımı
ile çalışır; sunucu kimlik devralmayı (`id_taken`) güvenlik gereği reddeder.

Yerel yayın betiği: `scripts/publish-release.ps1 -Version 1.0.1 -Pin <SAHIP_PIN>`
— `release/KAYTOM-GUNCEL.apk` + `KAYTOM-Setup-<Version>.exe` dosyalarını GitHub
Release'e yükler ve sunucuya bildirir. CI: `.github/workflows/release-builds.yml`
(`v*` etiketi veya `main` push → otomatik derleme + release varlığı).
