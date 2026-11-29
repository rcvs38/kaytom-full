# Tomkay sunucusu

Yalnızca şifreli zarf taşır. Mesajlar teslim edilene kadar (en fazla 30 gün) kuyrukta şifreli durur.

## Yerelde dene
    npm install && npm test      # 13 test
    npm start                    # ws://localhost:8080

## Yayına alma (VPS, ~5 €/ay yeterli)
1. Alan adınızı sunucunun IP'sine yönlendirin, Caddyfile içindeki alanadi.com'u değiştirin.
2. Sunucuda Docker kurun, bu klasörü kopyalayın:  docker compose up -d
3. Uygulamada Ayarlar → Sunucu ve güvenlik → adres: wss://alanadi.com

Her zaman wss:// (TLS) kullanın. ws:// yalnızca yerel test içindir.
