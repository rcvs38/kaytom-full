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
  const data = {
    type: kind === 'call' ? 'kaytom-call' : 'kaytom-message',
    kind,
    ts: String(Date.now()),
  };
  
  // Ortak alanlar
  if (hint.from) data.from = text(hint.from, 80);
  if (hint.title) data.title = text(hint.title, 80);
  if (hint.body) data.body = text(hint.body, 160);
  if (hint.priority) data.priority = text(hint.priority, 10);
  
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
  
  // Ortak data alanları
  if (hint.data && typeof hint.data === 'object') {
    for (const [key, value] of Object.entries(hint.data)) {
      if (typeof value === 'string' && value.length < 100) {
        data[key] = value;
      }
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
  
  // Mesaj yapısını oluştur
  const message = {
    token,
    data,
    android: {
      priority: 'HIGH',
      ttl: '60s',
    },
    apns: {
      payload: { aps: { 'content-available': 1, sound: 'default', 'mutable-content': 1 } },
      headers: { 'apns-priority': '10' },
    },
  };
  
  // Arama için özel Android notification konfigürasyonu
  if (data.kind === 'call' && data.fullScreenIntent === 'true') {
    message.android = {
      ...message.android,
      notification: {
        title: data.title || 'Incoming Call',
        body: data.body || 'Call from ' + (data.from || 'someone'),
        channelId: 'kaytom_call_channel',
        sound: 'default',
        priority: 'high',
        vibrateTimingsMillis: [0, 300, 200, 300, 200, 300],
        fullScreenIntent: true,
        actions: [
          {
            title: 'Accept',
            action: 'ACCEPT_CALL'
          },
          {
            title: 'Decline',
            action: 'DECLINE_CALL'
          }
        ]
      }
    };
    
    // iOS için de call notification
    message.apns.payload.aps = {
      alert: {
        title: data.title || 'Incoming Call',
        body: data.body || 'Call from ' + (data.from || 'someone'),
      },
      sound: 'default',
      'mutable-content': 1,
      category: 'CALL_CATEGORY'
    };
  } else if (data.kind === 'message') {
    // Mesaj için standart notification
    message.android = {
      ...message.android,
      notification: {
        title: data.title || 'New Message',
        body: data.body || 'You have a new message',
        channelId: 'kaytom_message_channel',
        sound: 'default',
        priority: 'default',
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
  if (!enabled || !Array.isArray(tokens) || tokens.length === 0) return 0;
  const data = cleanHint(hint);
  if (!data) return 0;
  data.from = String(from || '').slice(0, 64);
  let sent = 0;
  for (const token of tokens.slice(0, 5)) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 512) continue;
    try {
      await sendOne(token, data);
      sent += 1;
    } catch {
      // tek bir cihazın hatası diğerlerini engellemez
    }
  }
  return sent;
}

module.exports = { enabled, push };
