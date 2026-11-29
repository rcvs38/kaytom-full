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
  const kind = hint.kind === 'call' || hint.kind === 'message' ? hint.kind : '';
  if (!kind) return null;
  const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
  const data = {
    type: kind === 'call' ? 'kaytom-call' : 'kaytom-message',
    kind,
    callId: text(hint.callId, 80),
    conversationId: text(hint.conversationId, 80),
    callKind: hint.callKind === 'video' ? 'video' : 'audio',
    fromName: text(hint.fromName, 80),
    ts: String(Date.now()),
  };
  // KAYTOM_PUBLIC_TOMKAY_URL boşsa, istemcinin varsayılan röle adresini kullan.
  // Böylece tek bir wss:// adresi hem uygulamaya hem FCM uyandırma sinyaline gider.
  const configured = text(process.env.KAYTOM_PUBLIC_TOMKAY_URL || process.env.VITE_TOMKAY_RELAY_URL, 200).replace(/\/$/, '');
  const publicUrl = configured.replace(/^https:\/\//, 'wss://');
  if (/^wss:\/\//.test(publicUrl)) data.serverUrl = publicUrl;
  return data;
}

async function sendOne(token, data) {
  const auth = await getAccessToken();
  const message = {
    token,
    data,
    // Veri-only mesaj: uygulama kapalıyken de onMessageReceived çalışır ve
    // tam ekran arama bildirimini native servisimiz gösterir.
    android: {
      priority: 'HIGH',
      ttl: '60s',
    },
    apns: {
      payload: { aps: { 'content-available': 1, sound: 'default', 'mutable-content': 1 } },
      headers: { 'apns-priority': '10' },
    },
  };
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
