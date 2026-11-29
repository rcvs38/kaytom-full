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
`/data/data.json`’dur.
