// Tomkay relay sunucusu: yalnızca ŞİFRELİ zarfları taşır, içeriği okuyamaz.
// Ayrıca Uygulama Sahibi (yönetici) için kalıcı yönetim API'si sunar:
// VIP ücretsiz liste, lisans modu kontrolü, PIN değiştirme, kullanıcı engelleme,
// genel duyuru ve canlı sistem/çoklu cihaz özeti. Tüm yazma işlemleri ADMIN_KEY
// (değiştirilebilir PIN) ile doğrulanır; geçersiz anahtar 401 Unauthorized döner.
// ÇOKLU CİHAZ: aynı kimlik (telefon) birden fazla aktif WebSocket oturumunu
// `online` haritasında bir Set olarak tutar; yeni cihaz eski cihazı ATMADIĞI gibi
// gelen mesaj/sinyal aynı kimliğe kayıtlı TÜM cihazlara eşzamanlı iletilir.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
require('./env').loadRuntimeEnv();
const fcm = require('./fcm');
const { UpdateManager } = require('./update');

const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
// Zarf üst sınırı 4 MB: istemci büyük dosyaları ~2 MB'lık parçalara bölüp her
// parçayı ayrı şifreli zarf olarak gönderir (1 GB'a kadar parçalı akış). Tek bir
// zarf ya da WebSocket frame'i bu sınırı aşarsa istemci başka parçayacağı için
// toplam dosya boyutu RAM'e değil diske yazılarak birleştirilir.
const MAX_ENV = 4 * 1024 * 1024, MAX_QUEUE = 6000, TTL = 30 * 24 * 3600 * 1000;

// OTA güncelleme: Uygulama Sahibi yayınlama yetkisi. Render panelinden (env)
// değiştirilebilir; ayrıca yönetici panelinden /api/admin/change-pin ile kalıcı
// olarak (db) değiştirilebilir. Kalıcı db.adminKey env'den önceliklidir.
const DEFAULT_ADMIN_KEY = process.env.ADMIN_KEY || 'kaytom-admin-2026';
// Uygulama Sahibi numarası: her zaman otomatik VIP; panel yalnızca bu numaraya görünür.
const DEFAULT_OWNER_PHONE = process.env.OWNER_PHONE || '+4917682235965';
// GitHub Releases kalıcı indirme kaynağı (env ile ayarlanabilir).
const GITHUB_OWNER = process.env.GITHUB_OWNER || 'rcvs38';
const GITHUB_REPO = process.env.GITHUB_REPO || 'kaytom-full';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
// Yayınlanmış sürümün diskte kalıcı kopyası (Render /data/ yeniden başlatmada korunur).
const updateStateFile = () =>
  process.env.UPDATE_STATE_FILE ||
  (process.env.DB_FILE ? String(process.env.DB_FILE).replace(/\.json$/, '') + '-update.json' : './update-state.json');
const validId = s => typeof s === 'string' && /^[a-z0-9_.-]{3,64}$/.test(s);
const validKey = s => typeof s === 'string' && Buffer.from(s, 'base64').length === 32;

// Telefon numarası normalizasyonu: her giriş biçimini (+49..., 0049..., 017...,
// 49... temiz rakam) aynı E.164 biçimine (+49176...) çevirir. Eski sürümde
// +49176... girildiğinde "+49" bir kez daha eklenip "+4949176..." oluşuyor,
// telefon eşleştirme tablosu ve gönderim adreslemesi birbirini bulamıyordu.
function normalizePhoneNumber(phone) {
  if (typeof phone !== 'string') return null;
  const raw = phone.trim();
  if (!raw) return null;

  // Açık uluslararası biçim (+90..., +49...) olduğu gibi korunur.
  if (raw.startsWith('+')) {
    const plusDigits = raw.replace(/\D/g, '');
    return plusDigits ? '+' + plusDigits : null;
  }

  let digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  // "00..." uluslararası öneki: +90..., +49...
  if (digits.startsWith('00')) {
    const rest = digits.substring(2);
    return rest ? '+' + rest : null;
  }

  // Ülke kodu zaten yazılmış çıplak biçimler.
  // Türkiye: 90 + 10 hane = 12 hane (905421522438)
  if (/^90\d{10}$/.test(digits)) return '+' + digits;
  // Almanya: 49 + en az 9 hane (4917682235965)
  if (/^49\d{9,12}$/.test(digits)) return '+' + digits;

  // Ulusal biçim: baştaki 0 (varsa) kaldırılır, desenle ülke kodu seçilir.
  const national = digits.replace(/^0/, '');
  // Türkiye mobil: 5XXXXXXXXX (10 hane)
  if (/^5\d{9}$/.test(national)) return '+90' + national;
  // Almanya ulusal (mobil 15x/16x/17x ve sabit hatlar)
  if (/^1[5-7]\d{8,9}$/.test(national)) return '+49' + national;
  // Geriye dönük uyum: bilinmeyen ulusal numaralar Almanya kabul edilir.
  return '+49' + national;
}
// Gercek telefon numarasi mi? Hex Tomkay ID'leri (21-24 kartkter, a-f harfleri
// icerir) telefonla karistirilamaz; aksi halde 'send'/'call-start' hedefi
// findUserIdByPhone ile boyle ve 'no_user' doner.
function looksLikePhone(value) {
  if (typeof value !== 'string' || !value) return false;
  if (value.includes('+')) return /^\+[0-9][0-9\s().-]{5,19}$/.test(value);
  return /^[0-9\s().-]{7,19}$/.test(value) && !/[a-fA-F]/.test(value);
}
// /health yanitinda gorunur: Render'daki canli sunucunun hangi surumu
// calistirdigini tek istekle dogrulamak icin artirilir.
const RELAY_VERSION = '2026-12-06.1';
const PROTOCOL = 1;
const STARTED_AT = Date.now();

// Varsayılan lisans ayarları; admin paneline girilmeden bile tüm alanlar anlamlıdır.
const DEFAULT_LICENSE = {
  mode: 'free', // 'free' | 'trial' | 'full'
  storeId: '',
  productId: '',
  checkoutUrl: '',
  trialDays: 7,
  trialStartsAt: 0,
  updatedAt: 0,
};

function normalizeMode(value) {
  return value === 'trial' || value === 'full' ? value : 'free';
}

function start(port, dbFile) {
  let db = { users: {}, queue: {}, fcm: {}, phoneToId: {}, vip: {}, adminKey: '', ownerPhone: '', license: {}, banned: {}, devices: {}, phones: {}, presence: {}, broadcast: null };
  try { db = JSON.parse(fs.readFileSync(dbFile, 'utf8')); } catch {}
  db.fcm ||= {};
  db.phoneToId ||= {};
  db.vip ||= {};
  db.banned ||= {};
  db.devices ||= {};
  db.phones ||= {};
  db.presence ||= {};
  db.license ||= {};
  db.license.mode = normalizeMode(db.license.mode);
  if (!db.license.updatedAt) db.license.updatedAt = 0;
  for (const k of Object.keys(db.queue)) db.queue[k] = db.queue[k].filter(m => Date.now() - m.ts < TTL);

  const adminKey = () => String(db.adminKey || DEFAULT_ADMIN_KEY || 'kaytom-admin-2026');
  const ownerPhone = () => String(db.ownerPhone || DEFAULT_OWNER_PHONE || '+4917682235965');
  const license = () => ({
    ...DEFAULT_LICENSE,
    ...db.license,
    mode: normalizeMode(db.license.mode),
  });
  const isOwner = (phone) => {
    const p = normalizePhoneNumber(String(phone || ''));
    const owner = normalizePhoneNumber(ownerPhone());
    return Boolean(p && owner && p === owner);
  };
  const isVip = (phone) => {
    const p = normalizePhoneNumber(String(phone || ''));
    if (!p) return false;
    if (isOwner(p)) return true; // Uygulama Sahibi her zaman VIP
    return Boolean(db.vip[p]);
  };

  // Lisans değerlendirmesi async işlem yok: ban + lisans kontrolü tek noktadan.
  // Dönüş: { ok:true } veya { ok:false, error, reason } (error: banned|license_required).
  function usageGate(phone) {
    const p = normalizePhoneNumber(String(phone || ''));
    if (!p) return { ok: false, error: 'bad_phone' };
    if (db.banned[p]) return { ok: false, error: 'banned', reason: db.banned[p]?.reason || 'banned' };
    const lic = license();
    if (lic.mode !== 'free' && !isVip(p)) {
      if (lic.mode === 'full') return { ok: false, error: 'license_required', reason: 'full_mode' };
      // 'trial': ücretsiz deneme süresi bitmediyse erişime izin ver.
      const start = Number(lic.trialStartsAt || 0) || 0;
      const end = start ? start + Number(lic.trialDays || 7) * 24 * 3600 * 1000 : Date.now() + Number(lic.trialDays || 7) * 24 * 3600 * 1000;
      if (Date.now() > end) return { ok: false, error: 'license_required', reason: 'trial_expired' };
    }
    return { ok: true };
  }

  let dirty = false;
  const flush = () => { if (dirty) { fs.writeFileSync(dbFile + '.tmp', JSON.stringify(db)); fs.renameSync(dbFile + '.tmp', dbFile); dirty = false; } };
  const timer = setInterval(flush, 1000); timer.unref();

  // Canlı teşhis: çağrı/FCM/telefon-kayıt olaylarını maskelemiş token'larla kısa
  // bir halkada tutar; Uygulama Sahibi /api/admin/diag/events ile okur. Tam
  // token veya özel anahtar ASLA buraya yazılmaz.
  const recentDiag = [];
  const DIAG_MAX = 300;
  const maskToken = (t) => (typeof t === 'string' && t.length > 16 ? t.slice(0, 10) + '…' + t.slice(-4) : '—');
  const diagRecord = (ev, fields) => {
    recentDiag.push({ at: Date.now(), ev, ...fields });
    if (recentDiag.length > DIAG_MAX) recentDiag.splice(0, recentDiag.length - DIAG_MAX);
  };
  // FCM push sözünü bekleyip sonucu halkaya yazar (asenkron, bloğu tutmaz).
  const recordPushOutcome = (toId, pushPromise) => {
    if (!pushPromise || typeof pushPromise.then !== 'function') return;
    pushPromise.then((res) => {
      const results = Array.isArray(res?.results) ? res.results : [];
      diagRecord('fcm_push_outcome', {
        to: toId,
        sent: res?.sent ?? 0,
        ok: Boolean(res?.ok),
        results,
      });
    }).catch(() => { /* push sözü asla reddetmez */ });
  };

  // ÇOKLU CİHAZ: online Map<id, Set<ws>> — aynı kimliğe bağlı tüm aktif oturumlar.
  const online = new Map(), watchers = new Map();
  const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const aliveSockets = (id) => {
    const set = online.get(id);
    if (!set) return [];
    return [...set].filter(ws => ws.readyState === 1);
  };
  const anyOnline = (id) => aliveSockets(id).length > 0;
  /** FCM jetonu kayıtlıysa cihaz uygulama kapalıyken bile uyandırılabilir. */
  const isPushReady = (id) => Boolean(id && db.fcm && db.fcm[id]);
  /** Son 24 saatte bağlanmış (ya da push jetonu olan) çevrimdışı kullanıcı. */
  const BACKGROUND_READY_MS = 24 * 3600 * 1000;
  const lastSeenFor = (id) => Number((db.presence[id] && db.presence[id].lastSeen) || (db.users[id] && db.users[id].lastSeen) || 0);
  /**
   * Dört durumlu presence modeli:
   *   online       → uygulaması açık ve soket bağlı (yeşil)
   *   background   → çevrimdışı ama FCM ile uyandırılabilir ya da son 24 saatte görüldü (mavi)
   *   offline      → kayıtlı, uzun süredir görülmedi (gri + son görülme)
   *   unregistered → KAYTOM yüklü/kayıtlı değil (davet)
   */
  const presenceItem = (id) => {
    const registered = Boolean(db.users && db.users[id]);
    const onlineNow = anyOnline(id);
    const lastSeen = lastSeenFor(id);
    const backgroundReady = Boolean(
      registered && !onlineNow && (isPushReady(id) || (lastSeen > 0 && Date.now() - lastSeen < BACKGROUND_READY_MS)),
    );
    const state = !registered ? 'unregistered' : onlineNow ? 'online' : backgroundReady ? 'background' : 'offline';
    return {
      id,
      phone: db.users[id]?.phone,
      online: onlineNow,
      registered,
      pushReady: isPushReady(id),
      backgroundReady,
      lastSeen,
      state,
    };
  };
  /** Bağlantı/heartbeat anında son görülme zamanını günceller. */
  const touchPresence = (id) => {
    if (!id || !db.users[id]) return;
    db.presence[id] = { ...(db.presence[id] || {}), lastSeen: Date.now() };
    dirty = true;
  };
  const notify = (id, on) => {
    const list = [{ ...presenceItem(id), online: Boolean(on) }];
    for (const w of watchers.get(id) || []) send(w, { t: 'presence', list });
  };
  const deviceLabel = (ws) => {
    if (!ws) return 'unknown';
    const p = String(ws.platform || '');
    if (p === 'android') return 'phone';
    if (p === 'electron' || p === 'desktop' || p === 'pc') return 'pc';
    return 'unknown';
  };

  // Telefon numarasından ID bulma
  // OTA güncelleme: POST gövdesini (küçük JSON) okur; bozuk isteklerde null döner.
  const readBody = (req, maxBytes) => new Promise((resolve) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) { try { req.destroy(); } catch { /* kapatıldı */ } }
    });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve(null); }
    });
  });
  const findUserIdByPhone = (phone) => {
    // Önce normalize edilmiş versiyonu dene
    const normalized = normalizePhoneNumber(phone);
    if (normalized && db.phoneToId[normalized]) {
      return db.phoneToId[normalized];
    }
    // Diğer varyasyonları dene
    const variations = [
      phone,
      phone.replace(/^00/, '+'),
      phone.replace(/^0/, '+49'),
      phone.startsWith('+') ? phone.replace('+', '00') : null,
      phone.startsWith('+49') ? phone.replace('+49', '0') : null,
      phone.startsWith('+49') ? phone.replace('+49', '') : null,
    ].filter(v => v && v.length >= 7);

    for (const variation of variations) {
      if (db.phoneToId[variation]) {
        return db.phoneToId[variation];
      }
    }
    return null;
  };
  const verify = (edPub, nonce, sig) => {
    try {
      const key = crypto.createPublicKey({ key: Buffer.concat([ED_SPKI, Buffer.from(edPub, 'base64')]), format: 'der', type: 'spki' });
      return crypto.verify(null, nonce, key, Buffer.from(sig, 'base64'));
    } catch { return false; }
  };

  // OTA güncelleme: WebSocket yayını için wss hazır olunca oluşturulur.
  const updates = new UpdateManager({
    stateFile: updateStateFile(),
    broadcast: (payload) => {
      let count = 0;
      for (const client of wss.clients) {
        if (client.readyState === 1) {
          try { client.send(JSON.stringify(payload)); count += 1; } catch { /* istemci koptu */ }
        }
      }
      return count;
    },
  });

  const server = http.createServer((q, r) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,HEAD,POST,OPTIONS',
      'access-control-allow-headers': '*',
      'cache-control': 'no-store',
    };
    const reply = (code, body) => {
      r.writeHead(code, { ...cors, 'content-type': 'application/json; charset=utf-8' });
      r.end(JSON.stringify(body));
    };
    if (q.method === 'OPTIONS') { r.writeHead(204, cors); r.end(); return; }

    // ADMIN doğrulaması: `Authorization: Bearer <ADMIN_KEY>` veya `?key=` gerekir.
    // Geçersiz/eksik anahtar 401 Unauthorized döndürür.
    const keyMatches = (a, b) => {
      const left = Buffer.from(String(a || ''), 'utf8');
      const right = Buffer.from(String(b || ''), 'utf8');
      if (left.length === right.length) return crypto.timingSafeEqual(left, right);
      return left.length === right.length && left.equals(right);
    };
    const authed = (requireKey) => {
      const header = (q.headers && q.headers.authorization) || '';
      const fromQuery = new URL(q.url, 'http://x').searchParams.get('key') || '';
      const fromHeader = String(header).replace(/^Bearer\s+/i, '').trim();
      const key = fromHeader || fromQuery;
      const ok = Boolean(key) && keyMatches(key, adminKey());
      if (!ok && requireKey) { reply(401, { ok: false, error: 'unauthorized' }); return false; }
      return ok;
    };

    const deviceCounts = () => {
      const counts = { phone: 0, pc: 0, unknown: 0 };
      for (const set of online.values()) for (const ws of set) {
        if (ws.readyState !== 1) continue;
        counts[deviceLabel(ws)] = (counts[deviceLabel(ws)] || 0) + 1;
      }
      return counts;
    };

    if (q.url === '/health' || q.url === '/healthz') {
      r.writeHead(200, { ...cors, 'content-type': 'application/json; charset=utf-8' });
      r.end(JSON.stringify({
        ok: true,
        service: 'kaytom-tomkay-relay',
        version: RELAY_VERSION,
        protocol: PROTOCOL,
        uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
        clients: wss.clients.size,
        online: online.size,
        users: Object.keys(db.users).length,
        queued: Object.values(db.queue).reduce((n, list) => n + list.length, 0),
        licenseMode: license().mode,
        vipCount: Object.keys(db.vip).length,
        now: new Date().toISOString(),
      }));
      return;
    }
    // OTA güncelleme: en güncel sürüm (env + disk + GitHub Releases yedeği).
    if (q.url === '/api/update/latest') {
      reply(200, { ok: true, update: updates.latest() });
      return;
    }
    // OTA güncelleme: Uygulama Sahibi (ADMIN_KEY) yayınlar; bağlı WS istemcilerine app_update gönderir.
    if (q.method === 'POST' && q.url === '/api/update/publish') {
      void (async () => {
        const body = await readBody(q, 64 * 1024);
        if (!body) return reply(400, { ok: false, error: 'bad_request' });
        if (!authed(true)) return;
        // authed() db > env > default sırasıyla GÜNCEL PIN'i doğrular; aynı
        // anahtar UpdateManager'a geçirilmezse panelden değiştirilen PIN ile
        // yapılan yayın 403 unauthorized dönüyordu.
        const result = await updates.publish(body, adminKey());
        if (result.error) {
          const status = result.error === 'unauthorized' ? 403 : (result.error === 'github_unavailable' ? 502 : 400);
          return reply(status, { ok: false, error: result.error, detail: result.detail });
        }
        reply(200, { ok: true, update: result.update, broadcast: result.broadcast });
      })();
      return;
    }

    // Toplu presence sorgusu: kişi listesi açılınca telefon numaralarının
    // dört durumlu erişilebilirliğini tek istekle döner. Şifreli içerik
    // taşımaz; yalnızca kayıt/çevrimiçi/arka plan/son görülme bilgisidir.
    if (q.method === 'POST' && q.url === '/api/presence/check') {
      void (async () => {
        const body = await readBody(q, 64 * 1024);
        if (!body) return reply(400, { ok: false, error: 'bad_request' });
        const rawPhones = Array.isArray(body.phones) ? body.phones.slice(0, 500) : [];
        const rawIds = Array.isArray(body.ids) ? body.ids.slice(0, 500) : [];
        const byPhone = (phone) => {
          const normalized = normalizePhoneNumber(String(phone || ''));
          if (!normalized) return { phone: String(phone || ''), registered: false, state: 'unregistered' };
          let id = findUserIdByPhone(normalized);
          if (!id) {
            // Telefon eşleme tablosu henüz yazılmamış olabilir; kayıtlı
            // kullanıcıların telefon alanını normalize ederek tara.
            for (const [userId, user] of Object.entries(db.users)) {
              if (user && normalizePhoneNumber(String(user.phone || '')) === normalized) { id = userId; break; }
            }
          }
          if (!id || !db.users[id]) {
            return { phone: normalized, id: '', registered: false, online: false, pushReady: false, backgroundReady: false, lastSeen: 0, state: 'unregistered' };
          }
          return { phone: normalized, ...presenceItem(id) };
        };
        const presence = [
          ...rawPhones.filter((value) => typeof value === 'string' && value.trim()).map(byPhone),
          ...rawIds
            .filter((value) => typeof value === 'string' && value.trim())
            .map((id) => presenceItem(id)),
        ];
        return reply(200, { ok: true, presence, checkedAt: Date.now() });
      })();
      return;
    }

    // ---------- YÖNETİM (ADMIN) API — Uygulama Sahibi'ne özel ----------
    if (q.url.startsWith('/api/admin/')) {
      void (async () => {
        const url = new URL(q.url, 'http://x');
        const path = url.pathname;
        const method = q.method;

        // Sistem & çoklu cihaz özeti (okuma — anahtar ister).
        if (method === 'GET' && path === '/api/admin/summary') {
          if (!authed(true)) return;
          // adminKey kaynağını belirle: db > env > default
          const adminKeySource = db.adminKey ? 'database' : (process.env.ADMIN_KEY ? 'env' : 'default');
          return reply(200, {
            ok: true,
            version: RELAY_VERSION,
            uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
            serverStatus: wss.clients.size > 0 ? 'online' : 'idle',
            totalUsers: Object.keys(db.users).length,
            registeredPhones: Object.keys(db.phones).length,
            onlineUsers: online.size,
            onlineClients: wss.clients.size,
            devices: deviceCounts(),
            connectedDevices: Object.values(db.devices).length,
            queued: Object.values(db.queue).reduce((n, list) => n + list.length, 0),
            vipCount: Object.keys(db.vip).length,
            license: license(),
            ownerPhone: ownerPhone(),
            memoryMb: Math.round((process.memoryUsage?.()?.heapUsed || 0) / 1024 / 1024),
            now: new Date().toISOString(),
            adminKeySource,
          });
        }

        // ---------- CANLI TEŞHİS (Uygulama Sahibi) ----------
        // Hedef telefonun kaydı, çevrimiçi oturumu ve FCM token durumunu döner.
        // Varsayılan yanıt sadece gerekli alanları içerir; ?full=1 ile ham listeler de dönülür.
        if (method === 'GET' && path === '/api/admin/diag/phone') {
          if (!authed(true)) return;
          const phoneParam = String(url.searchParams.get('phone') || '').trim();
          const full = url.searchParams.get('full') === '1';
          const p = normalizePhoneNumber(phoneParam) || '';
          const resolvedId = p ? findUserIdByPhone(p) : null;
          const user = resolvedId ? db.users[resolvedId] : null;
          const fcmToken = resolvedId ? String(db.fcm[resolvedId] || '') : '';
          const matches = [];
          for (const [key, id] of Object.entries(db.phoneToId)) {
            if (p && normalizePhoneNumber(key) === p) matches.push({ key, id });
          }
          // Eşleşmeyi farklı yazımda arayan kullanıcı kayıtları (user.phone alanı)
          const userPhoneHits = p
            ? Object.entries(db.users).filter(([, u]) => u && u.phone && normalizePhoneNumber(u.phone) === p).map(([id, u]) => ({ id, phone: u.phone }))
            : [];
          const response = {
            ok: true,
            query: phoneParam,
            normalized: p || '',
            resolvedUserId: resolvedId || null,
            userExists: Boolean(user),
            onlineSessions: resolvedId ? aliveSockets(resolvedId).length : 0,
            hasFcmToken: Boolean(fcmToken),
            fcmTokenMasked: maskToken(fcmToken),
            phoneToIdMatches: matches,
            userPhoneHits,
          };
          if (full) {
            response.totalPhoneToId = Object.keys(db.phoneToId).length;
            response.totalFcm = Object.keys(db.fcm).length;
            response.totalUsers = Object.keys(db.users).length;
            response.phoneToIdKeys = Object.keys(db.phoneToId);
            response.userIds = Object.keys(db.users);
            response.fcmIds = Object.keys(db.fcm);
          }
          return reply(200, response);
        }

        // Son teşhis olayları (token'lar maskelidir)
        if (method === 'GET' && path === '/api/admin/diag/events') {
          if (!authed(true)) return;
          return reply(200, { ok: true, count: recentDiag.length, events: recentDiag.slice(-120) });
        }

        // VIP listesi (okuma)
        if (method === 'GET' && path === '/api/admin/vip') {
          if (!authed(true)) return;
          return reply(200, { ok: true, vip: Object.keys(db.vip), count: Object.keys(db.vip).length, owner: ownerPhone() });
        }

        // VIP ekle — telefon numarası +49... (veya herhangi) normalize edilir.
        if ((method === 'POST' || method === 'PUT') && path === '/api/admin/vip/add') {
          const body = await readBody(q, 64 * 1024);
          if (!body || !body.phone) return reply(400, { ok: false, error: 'bad_phone' });
          if (!authed(true)) return;
          const phone = normalizePhoneNumber(body.phone);
          if (!phone) return reply(400, { ok: false, error: 'bad_phone' });
          db.vip[phone] = { addedAt: Date.now() };
          dirty = true;
          return reply(200, { ok: true, phone, vip: Object.keys(db.vip), count: Object.keys(db.vip).length });
        }

        // VIP çıkar
        if ((method === 'POST' || method === 'PUT') && path === '/api/admin/vip/remove') {
          const body = await readBody(q, 64 * 1024);
          if (!body || !body.phone) return reply(400, { ok: false, error: 'bad_phone' });
          if (!authed(true)) return;
          const phone = normalizePhoneNumber(body.phone);
          if (phone) { delete db.vip[phone]; dirty = true; }
          return reply(200, { ok: true, phone, vip: Object.keys(db.vip), count: Object.keys(db.vip).length });
        }

        // Lisans modu & Lemon Squeezy ayarları
        if ((method === 'POST' || method === 'PUT') && path === '/api/admin/license') {
          const body = await readBody(q, 64 * 1024);
          if (!body) return reply(400, { ok: false, error: 'bad_request' });
          if (!authed(true)) return;
          const next = { ...license() };
          if (body.mode) next.mode = normalizeMode(body.mode);
          if (body.storeId !== undefined) next.storeId = String(body.storeId || '').slice(0, 80);
          if (body.productId !== undefined) next.productId = String(body.productId || '').slice(0, 160);
          if (body.checkoutUrl !== undefined) next.checkoutUrl = String(body.checkoutUrl || '').slice(0, 500);
          if (body.trialDays !== undefined) next.trialDays = Math.max(0, Math.min(365, Number(body.trialDays) || 7));
          // 'trial' moduna ilk geçişte deneme başlangıcı kaydedilir.
          if (next.mode === 'trial' && !next.trialStartsAt) next.trialStartsAt = Date.now();
          next.updatedAt = Date.now();
          db.license = next;
          dirty = true;
          return reply(200, { ok: true, license: license() });
        }
        if (method === 'GET' && path === '/api/admin/license') {
          if (!authed(true)) return;
          return reply(200, { ok: true, license: license() });
        }

        // Uygulama İçi Yönetici Şifresi (PIN) değiştirme — kalıcı (db)
        if ((method === 'POST' || method === 'PUT') && path === '/api/admin/change-pin') {
          const body = await readBody(q, 64 * 1024);
          if (!body) return reply(400, { ok: false, error: 'bad_request' });
          const current = String(body.currentPin || '');
          const newPin = String(body.newPin || '');
          if (current !== adminKey()) return reply(401, { ok: false, error: 'wrong_pin' });
          if (newPin.length < 6 || newPin.length > 128) return reply(400, { ok: false, error: 'pin_too_short' });
          if (newPin === current) return reply(400, { ok: false, error: 'pin_unchanged' });
          db.adminKey = newPin;
          dirty = true;
          return reply(200, { ok: true, changed: true });
        }

        // Kullanıcı engelleme (ban) — telefon numarasıyla
        if ((method === 'POST' || method === 'PUT') && (path === '/api/admin/ban' || path === '/api/admin/unban')) {
          const body = await readBody(q, 64 * 1024);
          if (!body || !body.phone) return reply(400, { ok: false, error: 'bad_phone' });
          if (!authed(true)) return;
          const phone = normalizePhoneNumber(body.phone);
          if (!phone) return reply(400, { ok: false, error: 'bad_phone' });
          if (isOwner(phone)) return reply(400, { ok: false, error: 'cannot_ban_owner' });
          if (path === '/api/admin/ban') {
            db.banned[phone] = { reason: String(body.reason || 'banned').slice(0, 120) || 'banned', at: Date.now() };
            // Engellenen kullanıcının açık oturumlarını kapat.
            const id = db.phoneToId[phone];
            if (id) for (const ws of aliveSockets(id)) { try { ws.close(4031, 'banned'); } catch { /* ignore */ } }
          } else {
            delete db.banned[phone];
          }
          dirty = true;
          return reply(200, { ok: true, phone, banned: Boolean(db.banned[phone]) });
        }
        if (method === 'GET' && path === '/api/admin/banned') {
          if (!authed(true)) return;
          return reply(200, { ok: true, banned: Object.keys(db.banned), count: Object.keys(db.banned).length });
        }

        // Genel duyuru yayını (anlık band / bakım modu) — tüm cihazlara WS sinyali.
        if ((method === 'POST' || method === 'PUT') && path === '/api/admin/broadcast') {
          const body = await readBody(q, 64 * 1024);
          if (!body) return reply(400, { ok: false, error: 'bad_request' });
          if (!authed(true)) return;
          const text = String(body.message || body.text || '').slice(0, 1000);
          if (!text.trim()) return reply(400, { ok: false, error: 'bad_message' });
          const kind = body.kind === 'maintenance' ? 'maintenance' : 'announcement';
          const record = { text: text.trim(), kind, at: Date.now(), id: crypto.randomBytes(8).toString('hex') };
          db.broadcast = record;
          dirty = true;
          // Tüm aktif cihazlara anlık yayın.
          for (const client of wss.clients) {
            if (client.readyState === 1) {
              try { client.send(JSON.stringify({ t: 'admin_broadcast', ...record })); } catch { /* ignore */ }
            }
          }
          return reply(200, { ok: true, broadcast: record, pushed: wss.clients.size });
        }
        if (method === 'DELETE' && path === '/api/admin/broadcast') {
          if (!authed(true)) return;
          db.broadcast = null;
          dirty = true;
          for (const client of wss.clients) {
            if (client.readyState === 1) {
              try { client.send(JSON.stringify({ t: 'admin_broadcast_clear' })); } catch { /* ignore */ }
            }
          }
          return reply(200, { ok: true, cleared: true });
        }

        // Bilinmeyen admin ucu
        reply(404, { ok: false, error: 'not_found' });
      })();
      return;
    }

    // Genel (açık) duyuru/bakım bandı — istemciler açılışta bunu alır.
    if (q.url === '/api/broadcast') {
      reply(200, { ok: true, broadcast: db.broadcast });
      return;
    }

    r.writeHead(404, cors); r.end('');
  });

  // Render TLS'i kendi reverse-proxy'sinde sonlandirir; container'a duz HTTP
  // `Upgrade: websocket` istegi gelir. Origin kisitlamasi yoktur: Capacitor
  // WebView (https://localhost), Electron ve tarayici istemcileri ayni sekilde
  // kabul edilir. noServer + handleUpgrade, proxy'nin ilettigi basliklari
  // oldugu gibi korur.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_ENV + 4096, perMessageDeflate: false });

  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => { /* kapanan soket */ });
    const origin = req.headers.origin || '-';
    console.log('[tomkay] upgrade path=' + (req.url || '/') + ' origin=' + origin);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.origin = origin;
      wss.emit('connection', ws, req);
    });
  });

  server.on('clientError', (err, socket) => { try { socket.destroy(); } catch { /* ignore */ } });

  wss.on('connection', (ws, req) => {
    ws.nonce = crypto.randomBytes(32); ws.id = null; ws.count = 0; ws.isAlive = true;
    ws.openedAt = Date.now();
    ws.remote = (req && req.socket && req.socket.remoteAddress) || '-';
    ws.on('pong', () => { ws.isAlive = true; });
    ws.on('error', () => { /* istemci koptu */ });
    const rl = setInterval(() => (ws.count = 0), 1000);
    console.log('[tomkay] open remote=' + ws.remote + ' origin=' + (ws.origin || '-'));
    send(ws, { t: 'challenge', nonce: ws.nonce.toString('base64') });
    console.log('[tomkay] challenge sent bytes=32');
    // Kayit/imza 15 sn icinde tamamlanmazsa soket bosuna acik kalmasin.
    ws.authTimer = setTimeout(() => {
      if (ws.id) return;
      console.warn('[tomkay] auth_timeout remote=' + ws.remote + ' ms=' + (Date.now() - ws.openedAt));
      try { ws.close(4408, 'auth_timeout'); } catch { /* ignore */ }
    }, 15000);
    if (ws.authTimer.unref) ws.authTimer.unref();

    ws.on('message', raw => {
      // Parçalı dosya aktarımı saniyede onlarca zarf gönderebilir; istek fırtınası
      // koruması yine de aktif kalsın ama 60/sn eşiği büyük dosya akışını kırıyordu.
      if (++ws.count > 300) return ws.close(4429, 'rate');
      let m; try { m = JSON.parse(raw); } catch { return; }
      const err = (code) => send(ws, { t: 'error', code, r: m.r });

      if (m.t === 'register') {
        if (!validId(m.id) || !validKey(m.edPub) || !validKey(m.xPub)) { console.warn('[tomkay] register bad_request'); return err('bad_request'); }
        const u = db.users[m.id];
        if (u && (u.edPub !== m.edPub || u.xPub !== m.xPub)) {
          if (m.recovery) {
            console.log('[tomkay] register recovery id=' + m.id);
            db.users[m.id] = { edPub: m.edPub, xPub: m.xPub, created: Date.now(), recovered: true };
            dirty = true;
          } else {
            // Farklı anahtar çifti: güvenlik gereği mevcut kimlik devralınmaz.
            // Çoklu cihaz tarafında istemci aynı kimliği paylaşmak için sunucu
            // /api/admin/... değil, kimlik senkronizasyonunu kullanır.
            console.warn('[tomkay] register id_taken id=' + m.id);
            err('id_taken');
            return ws.close(4003, 'id_taken');
          }
        }
        if (!u) { db.users[m.id] = { edPub: m.edPub, xPub: m.xPub, created: Date.now() }; dirty = true; }
        console.log('[tomkay] register ok id=' + m.id + (u ? (m.recovery ? ' recovered' : ' existing') : ' new'));
        return send(ws, { t: 'registered', id: m.id, r: m.r });
      }
      if (m.t === 'auth') {
        const u = db.users[m.id];
        if (!u || !verify(u.edPub, ws.nonce, m.sig)) { console.warn('[tomkay] auth_failed id=' + m.id); err('auth_failed'); return ws.close(4003, 'auth_failed'); }
        if (ws.authTimer) { clearTimeout(ws.authTimer); ws.authTimer = null; }
        // ÇOKLU CİHAZ: eski oturum kapatılmaz; yeni oturum aynı kimlik kümesine eklenir.
        ws.id = m.id;
        ws.platform = m.platform === 'android' ? 'android' : (m.platform === 'electron' || m.platform === 'desktop' || m.platform === 'pc') ? 'electron' : 'unknown';
        let set = online.get(m.id);
        if (!set) { set = new Set(); online.set(m.id, set); }
        set.add(ws);
        touchPresence(m.id);
        const q = db.queue[m.id] || [];
        send(ws, { t: 'ready', queued: q.length });
        for (const it of q) send(ws, { t: 'msg', ...it });
        console.log('[tomkay] auth ok id=' + m.id + ' queued=' + q.length + ' devices=' + set.size + ' platform=' + ws.platform);
        return notify(m.id, true);
      }
      if (!ws.id) return err('not_authenticated');

      // Uygulama açıkken periyodik "buradayım" sinyali: son görülme ve
      // arka plan hazır durumu bu damgadan beslenir.
      if (m.t === 'heartbeat') {
        touchPresence(ws.id);
        return send(ws, { t: 'pong', at: Date.now(), r: m.r });
      }

      if (m.t === 'lookup') {
        // 'id' alanı ID veya telefon numarası olabilir
        let lookupId = m.id;

        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.id)) {
          const foundId = findUserIdByPhone(m.id);
          if (foundId) {
            lookupId = foundId;
          } else {
            // Kullanıcı bulunamadı: numara KAYTOM yüklü değil. Durum bilgisi
            // yine döner ki istemci "kayıtlı değil" kararını kesinleştirsin.
            return send(ws, {
              t: 'user',
              id: m.id,
              phone: normalizePhoneNumber(m.id),
              registered: false,
              online: false,
              pushReady: false,
              backgroundReady: false,
              lastSeen: 0,
              state: 'unregistered',
              error: 'not_found',
              r: m.r
            });
          }
        }

        const u = db.users[lookupId];
        return send(ws, {
          t: 'user',
          ...presenceItem(lookupId),
          id: lookupId,
          edPub: u?.edPub,
          xPub: u?.xPub,
          phone: u?.phone,
          error: u ? undefined : 'not_found',
          originalLookup: m.id !== lookupId ? m.id : undefined,
          r: m.r
        });
      }
      if (m.t === 'lookupMany' && (Array.isArray(m.ids) || Array.isArray(m.phones))) {
        const rawIds = Array.isArray(m.ids) ? m.ids.slice(0, 500) : [];
        const rawPhones = Array.isArray(m.phones) ? m.phones.slice(0, 500) : [];
        const resolved = new Map();
        const addUser = (id, original) => {
          const u = db.users[id];
          if (!u || resolved.has(id)) return;
          resolved.set(id, {
            ...presenceItem(id),
            id,
            edPub: u.edPub,
            xPub: u.xPub,
            phone: u.phone,
            ...(original && original !== id ? { originalLookup: original } : {}),
          });
        };
        const missingPhones = [];
        for (const raw of rawIds) {
          if (typeof raw !== 'string' || !raw) continue;
          let id = raw;
          if (looksLikePhone(raw)) {
            id = findUserIdByPhone(raw) || raw;
          }
          if (db.users[id]) addUser(id, raw);
        }
        for (const raw of rawPhones) {
          if (typeof raw !== 'string' || !raw) continue;
          const id = findUserIdByPhone(raw);
          if (id) addUser(id, raw);
          else missingPhones.push(normalizePhoneNumber(raw) || raw);
        }
        return send(ws, { t: 'users', users: [...resolved.values()], missingPhones, r: m.r });
      }
      if (m.t === 'watch' && Array.isArray(m.ids)) {
        const ids = m.ids.slice(0, 500);
        for (const i of ids) { if (!watchers.has(i)) watchers.set(i, new Set()); watchers.get(i).add(ws); }
        return send(ws, { t: 'presence', list: ids.map(presenceItem), r: m.r });
      }
      if (m.t === 'fcm') {
        if (typeof m.token !== 'string' || m.token.length < 20 || m.token.length > 512) return err('bad_request');
        db.fcm[ws.id] = m.token; dirty = true;
        touchPresence(ws.id);
        diagRecord('fcm_register', { id: ws.id, token: maskToken(m.token) });
        // Jeton yeni kaydedildiyse bu kullanıcıyı izleyenlere "ulaşılabilir"
        // durumunu anında yayınla; çevrimdışı olsa da arka planda uyandırılabilir.
        notify(ws.id, anyOnline(ws.id));
        return send(ws, { t: 'fcm_registered', r: m.r });
      }
      if (m.t === 'phone-register') {
        // Telefon numarasını kaydet, eşleştirme tablosuna ekle ve LİSANS/BAN kapısından geçir.
        if (typeof m.phone === 'string' && m.phone.length >= 7 && m.phone.length <= 20) {
          const normalized = normalizePhoneNumber(m.phone);
          if (normalized) {
            // Engel (ban) / lisans kontrolü. Reddedilirse eşleştirme kaydedilmez.
            const gate = usageGate(normalized);
            if (!gate.ok) {
              console.warn('[tomkay] phone-register BLOCKED id=' + ws.id + ' phone=' + normalized + ' -> ' + gate.error);
              if (gate.error === 'license_required') return err('license_required');
              return err('banned');
            }
            const user = db.users[ws.id];
            if (user) {
              user.phone = normalized;
              dirty = true;
            }
            // Cihaz/gönderim izleme.
            db.phones[normalized] = ws.id;
            const deviceId = String(m.deviceId || '').slice(0, 120) || ws.id;
            const platform = m.platform === 'android' ? 'phone' : (m.platform === 'electron' || m.platform === 'desktop' || m.platform === 'pc') ? 'pc' : 'unknown';
            db.devices[normalized + ':' + deviceId] = {
              phone: normalized,
              deviceId,
              platform,
              lastSeen: Date.now(),
            };
            dirty = true;
            // Telefon numarasını normalize et ve eşleşmeleri kaydet.
            const phoneVariations = [
              normalized,
              normalized.replace('+', '00'),
              normalized.replace('+', ''),
              normalized.startsWith('+49') ? normalized.replace('+49', '0') : null,
              normalized.startsWith('+49') ? normalized.replace('+49', '') : null,
              // Eski kod burada '015' ekleyip 015176... gibi var olmayan bir
              // numara için yanlış eşleme üretiyordu; ulusal yazım yukarıdaki
              // '0' varyasyonuyla zaten üretiliyor.
              normalized.startsWith('+49') ? normalized.replace('+49', '0049') : null,
            ].filter(v => v && v.length >= 7);

            for (const phoneVar of phoneVariations) {
              db.phoneToId[phoneVar] = ws.id;
            }
            dirty = true;

            console.log('[tomkay] phone mapping added: ' + normalized + ' -> ' + ws.id);
            diagRecord('phone_register', { id: ws.id, phone: normalized, deviceId: String(m.deviceId || '').slice(0, 60), platform: m.platform || 'unknown' });
            touchPresence(ws.id);
            notify(ws.id, anyOnline(ws.id));
            return send(ws, { t: 'phone-registered', phone: normalized, vip: isVip(normalized), r: m.r });
          }
        }
        return err('bad_request');
      }
      if (m.t === 'send') {
        // 'to' alanı ID veya telefon numarası olabilir
        let receiverId = m.to;

        // Gönderen engelli mi?
        const senderGate = usageGate(db.phones[ws.id] || db.users[ws.id]?.phone || '');
        if (senderGate.error === 'banned') return err('banned');
        if (senderGate.error === 'license_required') return err('license_required');

        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.to)) {
          receiverId = findUserIdByPhone(m.to);
          if (!receiverId) {
            console.log('[tomkay] User not found for phone: ' + m.to);
            return err('no_user');
          }
          // Alıcı engeli: telefona bağlı kimlik ise ban kontrolü.
          const receiverPhone = db.phones[receiverId] || db.users[receiverId]?.phone;
          if (receiverPhone && db.banned[normalizePhoneNumber(receiverPhone)]) return err('banned');
        }

        // Eski userId sorunu: receiverId (eski userId) bulunamazsa, hint.receiverPhone ile çözmeyi dene.
        if (!db.users[receiverId]) {
          const hintIn = (m.hint && typeof m.hint === 'object') ? m.hint : {};
          const hintPhone = hintIn.receiverPhone;
          if (hintPhone) {
            const resolvedByHint = findUserIdByPhone(hintPhone);
            if (resolvedByHint && db.users[resolvedByHint]) {
              console.log('[tomkay] Resolved receiver via hint.receiverPhone: ' + hintPhone + ' -> ' + resolvedByHint);
              receiverId = resolvedByHint;
            }
          }
        }

        if (!db.users[receiverId]) return err('no_user');
        if (!m.env || JSON.stringify(m.env).length > MAX_ENV) return err('too_large');

        const q = (db.queue[receiverId] ||= []);
        if (q.length >= MAX_QUEUE) return err('queue_full');

        const it = {
          mid: crypto.randomBytes(12).toString('hex'),
          from: ws.id,
          env: m.env,
          ts: Date.now(),
          originalTo: m.to !== receiverId ? m.to : undefined // Orijinal telefon numarasını sakla
        };

        q.push(it);
        dirty = true;

        // ÇOKLU CİHAZ: alıcının TÜM aktif oturumlarına eşzamanlı ilet.
        const receivers = aliveSockets(receiverId);
        if (receivers.length > 0) {
          for (const peer of receivers) send(peer, { t: 'msg', ...it });
          console.log('[tomkay] Message delivered instantly to ' + receivers.length + ' device(s): ' + receiverId);
        }

        // Çevrimdışıysa veya çağrı sinyaliyse FCM push gönder.
        const fcmToken = db.fcm[receiverId];
        const hintIn = (m.hint && typeof m.hint === 'object') ? m.hint : {};
        // Gönderenin telefon numarasını al (phone-register sırasında kaydedilir).
        const fromPhone = db.users[ws.id]?.phone || db.phones[ws.id] || '';
        // isCall, FCM token olmayan çevrimdışı kullanıcı dalında da kullanılıyor;
        // bu yüzden blok dışında tanımlanır (eski kod ReferenceError veriyordu).
        const isCall = hintIn.kind === 'call' || hintIn.type === 'call';
        if (fcmToken) {
          const hint = isCall ? {
            type: 'call',
            kind: 'call',
            from: ws.id,
            fromName: String(hintIn.fromName || '').slice(0, 60),
            fromPhone: fromPhone,
            priority: 'high',
            title: hintIn.fromName ? 'Incoming call from ' + String(hintIn.fromName).slice(0, 40) : 'Incoming Call',
            body: hintIn.callKind === 'video' ? 'Incoming video call' : 'Incoming voice call',
            callId: String(hintIn.callId || it.mid).slice(0, 80),
            callType: hintIn.callKind === 'video' ? 'video' : 'audio',
            fullScreenIntent: true,
            data: {
              callId: String(hintIn.callId || it.mid).slice(0, 80),
              from: ws.id,
              callType: hintIn.callKind === 'video' ? 'video' : 'audio',
              fullScreenIntent: 'true',
              conversationId: String(hintIn.conversationId || '').slice(0, 80),
            },
          } : {
            type: 'message',
            kind: 'message',
            from: ws.id,
            fromName: String(hintIn.fromName || '').slice(0, 60),
            fromPhone: fromPhone,
            priority: 'high',
            title: hintIn.fromName ? String(hintIn.fromName).slice(0, 40) : 'New Message',
            body: 'You have a new message',
            data: { mid: it.mid, from: ws.id, conversationId: String(hintIn.conversationId || '').slice(0, 80) },
          };
          const pushPromise = fcm.push([fcmToken], hint, ws.id);
          console.log('[tomkay] FCM push sent to: ' + receiverId + ' kind=' + (isCall ? 'call' : 'message') + ' online=' + (receivers.length > 0));
          if (isCall) {
            diagRecord('call_signal', {
              from: ws.id,
              to: receiverId,
              originalTo: String(m.to || ''),
              mid: it.mid,
              type: hintIn.callKind === 'video' ? 'video' : 'audio',
              deliveredInstant: receivers.length > 0,
              fcmTokenPresent: true,
              token: maskToken(fcmToken),
            });
            recordPushOutcome(receiverId, pushPromise);
          }
        } else if (receivers.length === 0) {
          console.log('[tomkay] No FCM token for offline user: ' + receiverId);
          if (isCall) {
            diagRecord('call_signal', {
              from: ws.id,
              to: receiverId,
              originalTo: String(m.to || ''),
              mid: it.mid,
              type: hintIn.callKind === 'video' ? 'video' : 'audio',
              deliveredInstant: false,
              fcmTokenPresent: false,
              notOnline: true,
            });
          }
        } else if (isCall) {
          // Hedef ÇEVRİMİÇİ ama FCM token'ı yok: çağrı WS üzerinden anında ulaşır.
          diagRecord('call_signal', {
            from: ws.id,
            to: receiverId,
            originalTo: String(m.to || ''),
            mid: it.mid,
            type: hintIn.callKind === 'video' ? 'video' : 'audio',
            deliveredInstant: true,
            fcmTokenPresent: false,
            notOnline: false,
          });
        }

        return send(ws, {
          t: 'sent',
          mid: it.mid,
          delivered: receivers.length > 0,
          queued: !(receivers.length > 0),
          receiverId: receiverId,
          r: m.r
        });
      }
      if (m.t === 'ack') {
        const q = db.queue[ws.id] || []; const i = q.findIndex(x => x.mid === m.mid);
        if (i >= 0) { const [it] = q.splice(i, 1); dirty = true; for (const s of aliveSockets(it.from)) send(s, { t: 'delivered', mid: it.mid, to: ws.id }); }
      }

      if (m.t === 'call-start') {
        // Arama başlatma sinyali
        let receiverId = m.to;

        const senderGate = usageGate(db.phones[ws.id] || db.users[ws.id]?.phone || '');
        if (senderGate.error === 'banned') return err('banned');
        if (senderGate.error === 'license_required') return err('license_required');

        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.to)) {
          receiverId = findUserIdByPhone(m.to);
          if (!receiverId) {
            console.log('[tomkay] Call target not found for phone: ' + m.to);
            return err('no_user');
          }
          const receiverPhone = db.phones[receiverId] || db.users[receiverId]?.phone;
          if (receiverPhone && db.banned[normalizePhoneNumber(receiverPhone)]) return err('banned');
        }

        // Eski userId sorunu: receiverId (eski userId) bulunamazsa, hint.receiverPhone ile çözmeyi dene.
        if (!db.users[receiverId]) {
          const hintIn = (m.hint && typeof m.hint === 'object') ? m.hint : {};
          const hintPhone = hintIn.receiverPhone;
          if (hintPhone) {
            const resolvedByHint = findUserIdByPhone(hintPhone);
            if (resolvedByHint && db.users[resolvedByHint]) {
              console.log('[tomkay] Call resolved receiver via hint.receiverPhone: ' + hintPhone + ' -> ' + resolvedByHint);
              receiverId = resolvedByHint;
              // Ban kontrolü tekrar yap.
              const receiverPhone = db.phones[receiverId] || db.users[receiverId]?.phone;
              if (receiverPhone && db.banned[normalizePhoneNumber(receiverPhone)]) return err('banned');
            }
          }
        }

        if (!db.users[receiverId]) return err('no_user');

        const callId = crypto.randomBytes(12).toString('hex');
        const callData = {
          callId,
          from: ws.id,
          to: receiverId,
          type: m.callType || 'audio', // 'audio' veya 'video'
          sdp: m.sdp,
          ts: Date.now()
        };

        // ÇOKLU CİHAZ: çağrı sinyali alıcının TÜM aktif cihazlarına ilet.
        const receivers = aliveSockets(receiverId);
        if (receivers.length > 0) {
          for (const peer of receivers) send(peer, { t: 'call-incoming', ...callData });
          console.log('[tomkay] Call signal sent to ' + receivers.length + ' device(s): ' + receiverId + ' type: ' + callData.type);
        }

        // Her durumda FCM push gönder (yüksek öncelikli, full screen intent)
        const fcmToken = db.fcm[receiverId];
        if (fcmToken) {
          const callerName = db.users[ws.id]?.displayName
            || db.users[ws.id]?.name
            || db.phones[ws.id]
            || '';
          const fromPhone = db.users[ws.id]?.phone || db.phones[ws.id] || '';
          const hint = {
            type: 'call',
            kind: 'call',
            from: ws.id,
            fromName: callerName,
            fromPhone: fromPhone,
            priority: 'high',
            title: 'Incoming ' + (callData.type === 'video' ? 'Video' : 'Voice') + ' Call',
            body: 'Incoming ' + (callData.type === 'video' ? 'video' : 'voice') + ' call' + (callerName ? ' from ' + callerName : ''),
            callId,
            callType: callData.type,
            fullScreenIntent: true,
            data: {
              callId,
              from: ws.id,
              callType: callData.type,
              sdp: callData.sdp,
              fullScreenIntent: 'true',
              timestamp: Date.now(),
            },
          };
          const pushPromise = fcm.push([fcmToken], hint, ws.id);
          console.log('[tomkay] FCM call push sent to: ' + receiverId);
          diagRecord('call_start', {
            from: ws.id,
            to: receiverId,
            originalTo: String(m.to || ''),
            callId,
            type: callData.type,
            deliveredInstant: receivers.length > 0,
            fcmTokenPresent: true,
            token: maskToken(fcmToken),
          });
          recordPushOutcome(receiverId, pushPromise);
        } else if (receivers.length > 0) {
          // Hedef çevrimiçi; FCM token yok — çağrı WS üzerinden anında ulaşır.
          diagRecord('call_start', {
            from: ws.id,
            to: receiverId,
            originalTo: String(m.to || ''),
            callId,
            type: callData.type,
            deliveredInstant: true,
            fcmTokenPresent: false,
          });
        } else {
          diagRecord('call_start', {
            from: ws.id,
            to: receiverId,
            originalTo: String(m.to || ''),
            callId,
            type: callData.type,
            deliveredInstant: false,
            fcmTokenPresent: false,
          });
        }

        return send(ws, {
          t: 'call-started',
          callId,
          delivered: receivers.length > 0,
          receiverId,
          r: m.r
        });
      }
    });
    ws.on('close', (code, reason) => {
      clearInterval(rl);
      if (ws.authTimer) { clearTimeout(ws.authTimer); ws.authTimer = null; }
      for (const s of watchers.values()) s.delete(ws);
      if (ws.id) {
        const set = online.get(ws.id);
        if (set) {
          set.delete(ws);
          touchPresence(ws.id);
          if (set.size === 0) { online.delete(ws.id); notify(ws.id, false); }
          else notify(ws.id, true);
        }
      }
      console.log('[tomkay] close id=' + (ws.id || '-') + ' code=' + code + ' reason=' + String(reason || '').slice(0, 80)
        + ' ms=' + (Date.now() - ws.openedAt));
    });
  });

  // Render/proxy aradaki baglantiyi sessizce dusurebilir; TCP FIN gelmeden
  // olu soketleri temizlemek icin ping/pong.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        console.warn('[tomkay] heartbeat timeout id=' + (ws.id || '-'));
        try { ws.terminate(); } catch { /* ignore */ }
        continue;
      }
      ws.isAlive = false;
      try { ws.ping(); } catch { /* ignore */ }
    }
  }, 30000);
  heartbeat.unref();

  server.listen(port, () => console.log('[tomkay] relay ' + RELAY_VERSION + ' listening on ' + port + ' health=/health'));
  updates.startRefresh();
  return {
    server,
    wss,
    updates,
    version: RELAY_VERSION,
    close: () => new Promise(r => {
      flush();
      updates.stopRefresh();
      clearInterval(timer);
      clearInterval(heartbeat);
      try { wss.clients.forEach(c => c.terminate()); } catch { /* ignore */ }
      wss.close(() => server.close(r));
    }),
  };
}
module.exports = { start };
if (require.main === module) {
  const port = +process.env.PORT || 8080;
  start(port, process.env.DB_FILE || './data.json');
  console.log('Tomkay sunucusu dinliyor: ' + port);
}