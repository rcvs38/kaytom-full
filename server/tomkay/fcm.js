// Tomkay rölesi için FCM HTTP v1 gönderici. Kimlik bilgisi yoksa sessizce pasif kalır.
const fs = require('fs');
const crypto = require('crypto');

let account = null;
let projectId = '';
let accessToken = '';
let accessTokenExpiry = 0;

function configure() {
  // Yerelde dosya yolu, bulutta doğrudan JSON ortam değişkeni kullanılabilir.
  const sources = [];
  const inline = String(process.env.KAYTOM_FCM_SERVICE_ACCOUNT_JSON || '').trim();
  if (inline.startsWith('{')) sources.push(inline);
  const path = process.env.KAYTOM_FCM_SERVICE_ACCOUNT || '';
  if (path) {
    try {
      sources.push(fs.readFileSync(path, 'utf8'));
    } catch {
      /* dosya yoksa inline JSON denenir */
    }
  }
  for (const raw of sources) {
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.client_email || !parsed.private_key) continue;
      account = parsed;
      projectId = process.env.KAYTOM_FCM_PROJECT_ID || parsed.project_id || '';
      if (projectId) return true;
    } catch {
      /* sıradaki kaynağa geç */
    }
  }
  account = null;
  return false;
}

const enabled = configure();

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

async function getAccessToken() {
  if (!account || Date.now() < accessTokenExpiry - 60_000) return accessToken;
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const input = `${header}.${payload}`;
  const signature = crypto.createSign('RSA-SHA256').update(input).sign(account.private_key, 'base64url');
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${input}.${signature}`,
    }),
  });
  if (!response.ok) throw new Error(`fcm_auth_${response.status}`);
  const data = await response.json();
  accessToken = data.access_token;
  accessTokenExpiry = Date.now() + (Number(data.expires_in) || 3600) * 1000;
  return accessToken;
}

function cleanHint(hint) {
  if (!hint || typeof hint !== 'object') return null;
  
  // Hint formatını belirle: 'call' veya 'message'
  const kind = hint.type === 'call' || hint.kind === 'call' ? 'call' : 
               hint.type === 'message' || hint.kind === 'message' ? 'message' : '';
  if (!kind) return null;
  
  const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
  // FCM v1 data mesajlarında kullanılamayan ayrılmış anahtarlar:
  // "from"/"to"/"priority"/"message_type"/"collapse_key"/"ttl" vb. ile
  // firebase.* / google.* / gcm önekleri. Bu anahtarların data payload'da
  // bulunması FCM'in 400 INVALID_ARGUMENT döndürmesine ve push'un sessizce
  // düşmesine neden olur (arama uyandırma bu yüzden asla ulaşmıyordu).
  const reserved = new Set([
    'from', 'to', 'priority', 'message_type', 'collapse_key', 'ttl',
    'time_to_live', 'notification', 'content-available', 'mutable-content',
    'icon', 'tag', 'color', 'click_action', 'title_loc_key', 'title_loc_args',
    'body_loc_key', 'body_loc_args', 'sound', 'channel_id', 'image',
  ]);
  const isReserved = (key) => reserved.has(key)
    || key.startsWith('google.')
    || key.startsWith('firebase.')
    || key.startsWith('gcm')
    || key === 'xds.';
  const sanitizeKey = (key) => {
    if (!isReserved(key)) return key;
    // Ayrılmış anahtarı güvenli bir adla taşı (arayan kimliği korunur).
    if (key === 'from' || key === 'to') return 'caller';
    if (key === 'priority') return 'prio';
    return '_' + key;
  };

  const data = {
    type: kind === 'call' ? 'kaytom-call' : 'kaytom-message',
    kind,
    ts: String(Date.now()),
  };
  
  // Ortak alanlar — caller gerçek eş kaynağı; ayrılmış "from" YERİNE "caller" kullanılır.
  data.caller = text(hint.from || hint.caller, 80);
  // Görünen arayan adı (varsa) — istemci "caller" yerine bunu gösterir.
  if (hint.fromName) data.fromName = text(hint.fromName, 80);
  // Gönderenin telefon numarası (E.164) — istemci rehber/eşleşme için kullanır.
  if (hint.fromPhone) data.fromPhone = text(hint.fromPhone, 40);
  if (hint.title) data.title = text(hint.title, 80);
  if (hint.body) data.body = text(hint.body, 160);
  if (hint.priority) data.prio = text(hint.priority, 10);
  
  // Call-specific alanlar
  if (kind === 'call') {
    data.callId = text(hint.callId || hint.data?.callId, 80);
    data.callType = hint.callType === 'video' || hint.data?.callType === 'video' ? 'video' : 'audio';
    data.fullScreenIntent = hint.fullScreenIntent || hint.data?.fullScreenIntent || 'true';
    data.sdp = hint.sdp || hint.data?.sdp || '';
  }
  
  // Message-specific alanlar
  if (kind === 'message') {
    data.mid = text(hint.mid || hint.data?.mid, 80);
  }
  
  // Ortak data alanları — her anahtar ayrılmış mı diye doğrulanarak kopyalanır.
  if (hint.data && typeof hint.data === 'object') {
    for (const [key, value] of Object.entries(hint.data)) {
      if (typeof value !== 'string' || value.length >= 100) continue;
      const safe = sanitizeKey(key);
      // caller zaten ayrılmış from'dan dolduruldu; çakışmasın.
      if (safe === 'caller' && key !== 'caller') continue;
      if (key === 'from' || key === 'to' || key === 'priority') continue;
      data[safe] = value;
    }
  }
  
  // KAYTOM_PUBLIC_TOMKAY_URL boşsa, istemcinin varsayılan röle adresini kullan.
  // Böylece tek bir wss:// adresi hem uygulamaya hem FCM uyandırma sinyaline gider.
  const configured = text(process.env.KAYTOM_PUBLIC_TOMKAY_URL || process.env.VITE_TOMKAY_RELAY_URL, 200).replace(/\/$/, '');
  const publicUrl = configured.replace(/^https:\/\//, 'wss://');
  if (/^wss:\/\//.test(publicUrl)) data.serverUrl = publicUrl;
  
  return data;
}

async function sendOne(token, data) {
  const auth = await getAccessToken();
  
  // Veri-ODAKLI (data-only) yüksek öncelikli mesaj: çağrı için bilinçli olarak
  // android.notification BLOĞU EKLENMEZ. FCM, veri-odaklı mesajları uygulama
  // arka plandayken/kapalıyken bile HER ZAMAN FirebaseMessagingService.
  // onMessageReceived()'e iletir. Hibrit (data + notification) mesajlarda ise
  // Android arka planda bildirimi SİSTEM kendi çizer ve onMessageReceived'i
  // çağırmaz; sonuçta tam ekran intent + zil + titreşim asla çalışamazdı.
  // Bu yüzden "Kabul Et / Reddet" ve zil sesi istemci tarafında üretilir.
  const message = {
    token,
    data,
    android: {
      // Data-only + HIGH öncelik: uygulama kapalı/arka planda olsa bile
      // FirebaseMessagingService.onMessageReceived anında çalışır.
      priority: 'HIGH',
      // Arama sinyali bayatlamadan iletilmeli; mesajlar ise kısa süre kuyrukta
      // kalabilsin (cihaz çevrimdışıyken kaybolmasın).
      ttl: data.kind === 'call' ? '0s' : '3600s',
    },
    apns: {
      headers: data.kind === 'call'
        ? { 'apns-priority': '10', 'apns-push-type': 'background' }
        : { 'apns-priority': '5' },
    },
  };
  
  // Çağrı için iOS tarafında da görünür bir uyarı/arka plan iletimi (opsiyonel).
  if (data.kind === 'call') {
    message.apns.payload = {
      aps: {
        alert: {
          title: data.title || 'Incoming Call',
          body: data.body || 'Call from ' + (data.from || 'someone'),
        },
        sound: 'default',
        'content-available': 1,
        'mutable-content': 1,
        category: 'CALL_CATEGORY'
      }
    };
  }
  
  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    },
  );
  if (!response.ok) throw new Error(`fcm_send_${response.status}`);
  return response.json();
}

async function push(tokens, hint, from) {
  if (!enabled || !Array.isArray(tokens) || tokens.length === 0) return { sent: 0, ok: false, results: [] };
  const data = cleanHint(hint);
  if (!data) return { sent: 0, ok: false, results: [] };
  // FCM v1 "from" ayrılmış anahtardır; veri mesajında kullanılamaz. Arayan
  // kimliğini güvenli "caller" başlığında taşırız.
  data.caller = String(from || data.caller || '').slice(0, 64);
  let sent = 0;
  const results = [];
  const mask = (token) => (typeof token === 'string' && token.length > 16 ? token.slice(0, 10) + '…' + token.slice(-4) : '—');
  for (const token of tokens.slice(0, 5)) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 512) continue;
    const entry = { masked: mask(token), ok: false };
    try {
      await sendOne(token, data);
      sent += 1;
      entry.ok = true;
      entry.status = 200;
    } catch (error) {
      // tek bir cihazın hatası diğerlerini engellemez
      entry.status = Number(String(error.message || '').replace(/^fcm_send_/, '')) || 0;
      entry.error = String(error.message || error || 'fcm_send_error');
    }
    results.push(entry);
  }
  return { sent, ok: sent > 0, results };
}

module.exports = { enabled, push };
