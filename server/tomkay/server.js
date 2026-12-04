// Tomkay relay sunucusu: yalnızca ŞİFRELİ zarfları taşır, içeriği okuyamaz.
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
// değiştirilebilir; boşsa yerleşik geliştirme anahtarı kullanılır.
const ADMIN_KEY = process.env.ADMIN_KEY || 'kaytom-admin-2026';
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
  let digits = phone.replace(/\D/g, '');
  if (!digits) return null;
  // "00..." ülke kodu öneki olduğu gibi bırakılır
  if (digits.startsWith('00')) {
    digits = digits.substring(2);
  }
  if (digits.startsWith('49') && digits.length >= 11 && !digits.startsWith('490')) {
    // Zaten uluslararası Almanya koduyla: +4917682235965 / 4917682235965
    digits = '+' + digits;
  } else if (digits.startsWith('0')) {
    // Ulusal biçim (0176...): ülke kodunu ekle
    digits = '+49' + digits.substring(1);
  } else {
    // Çıplak numara: Almanya varsay
    digits = '+49' + digits;
  }
  digits = digits.replace(/\+\+/g, '+');
  return digits;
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
const RELAY_VERSION = '2026-12-04.6';
const PROTOCOL = 1;
const STARTED_AT = Date.now();

function start(port, dbFile) {
  let db = { users: {}, queue: {}, fcm: {}, phoneToId: {} };
  try { db = JSON.parse(fs.readFileSync(dbFile, 'utf8')); } catch {}
  db.fcm ||= {};
  for (const k of Object.keys(db.queue)) db.queue[k] = db.queue[k].filter(m => Date.now() - m.ts < TTL);
  let dirty = false;
  const flush = () => { if (dirty) { fs.writeFileSync(dbFile + '.tmp', JSON.stringify(db)); fs.renameSync(dbFile + '.tmp', dbFile); dirty = false; } };
  const timer = setInterval(flush, 1000); timer.unref();

  const online = new Map(), watchers = new Map();
  const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const notify = (id, on) => { for (const w of watchers.get(id) || []) send(w, { t: 'presence', list: [{ id, online: on }] }); };
  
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
        const result = await updates.publish(body);
        if (result.error) {
          const status = result.error === 'unauthorized' ? 403 : (result.error === 'github_unavailable' ? 502 : 400);
          return reply(status, { ok: false, error: result.error, detail: result.detail });
        }
        reply(200, { ok: true, update: result.update, broadcast: result.broadcast });
      })();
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
        const old = online.get(m.id); if (old && old !== ws) old.close(4000, 'replaced');
        ws.id = m.id; online.set(m.id, ws);
        const q = db.queue[m.id] || [];
        send(ws, { t: 'ready', queued: q.length });
        for (const it of q) send(ws, { t: 'msg', ...it });
        console.log('[tomkay] auth ok id=' + m.id + ' queued=' + q.length);
        return notify(m.id, true);
      }
      if (!ws.id) return err('not_authenticated');

      if (m.t === 'lookup') {
        // 'id' alanı ID veya telefon numarası olabilir
        let lookupId = m.id;
        
        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.id)) {
          const foundId = findUserIdByPhone(m.id);
          if (foundId) {
            lookupId = foundId;
          } else {
            // Kullanıcı bulunamadı
            return send(ws, { t: 'user', id: m.id, error: 'not_found', r: m.r });
          }
        }
        
        const u = db.users[lookupId];
        return send(ws, { 
          t: 'user', 
          id: lookupId, 
          edPub: u?.edPub, 
          xPub: u?.xPub, 
          phone: u?.phone, 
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
            id,
            edPub: u.edPub,
            xPub: u.xPub,
            phone: u.phone,
            online: online.has(id),
            ...(original && original !== id ? { originalLookup: original } : {}),
          });
        };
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
        }
        return send(ws, { t: 'users', users: [...resolved.values()], r: m.r });
      }
      if (m.t === 'watch' && Array.isArray(m.ids)) {
        const ids = m.ids.slice(0, 500);
        for (const i of ids) { if (!watchers.has(i)) watchers.set(i, new Set()); watchers.get(i).add(ws); }
        return send(ws, { t: 'presence', list: ids.map(i => ({ id: i, online: online.has(i) })), r: m.r });
      }
      if (m.t === 'fcm') {
        if (typeof m.token !== 'string' || m.token.length < 20 || m.token.length > 512) return err('bad_request');
        db.fcm[ws.id] = m.token; dirty = true;
        return send(ws, { t: 'fcm_registered', r: m.r });
      }
      if (m.t === 'phone-register') {
        // Telefon numarasını kaydet ve eşleştirme tablosuna ekle
        if (typeof m.phone === 'string' && m.phone.length >= 7 && m.phone.length <= 20) {
          console.log('[tomkay] phone-register id=' + ws.id + ' phone=' + m.phone);
          // Telefon numarasını normalize et
          const normalized = normalizePhoneNumber(m.phone);
          if (normalized) {
            // Telefon numarasını user verisine ekle
            const user = db.users[ws.id];
            if (user) {
              user.phone = normalized;
              dirty = true;
            }
            // Telefon -> ID eşleşmesini kaydet (farklı formatlar için)
            const phoneVariations = [
              normalized,
              normalized.replace('+', '00'),
              normalized.replace('+', ''),
              normalized.replace('+49', '0'),
              normalized.replace('+49', ''),
              normalized.startsWith('+49') ? normalized.replace('+49', '015') : null,
              normalized.startsWith('+49') ? normalized.replace('+49', '0049') : null,
            ].filter(v => v && v.length >= 7);
            
            for (const phoneVar of phoneVariations) {
              db.phoneToId[phoneVar] = ws.id;
            }
            dirty = true;
            
            console.log('[tomkay] phone mapping added: ' + normalized + ' -> ' + ws.id);
            return send(ws, { t: 'phone-registered', phone: normalized, r: m.r });
          }
        }
        return err('bad_request');
      }
      if (m.t === 'send') {
        // 'to' alanı ID veya telefon numarası olabilir
        let receiverId = m.to;
        
        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.to)) {
          receiverId = findUserIdByPhone(m.to);
          if (!receiverId) {
            console.log('[tomkay] User not found for phone: ' + m.to);
            return err('no_user');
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
        
        const peer = online.get(receiverId); 
        if (peer) {
          // Alıcı çevrimiçi, doğrudan gönder
          send(peer, { t: 'msg', ...it });
          console.log('[tomkay] Message delivered instantly to online user: ' + receiverId);
        }

        // Çevrimdışıysa veya çağrı sinyaliyse FCM push gönder.
        // İstemci şifreli zarfla birlikte hint gönderir; sunucu içeriği okuyamaz,
        // sadece uyandırma/çağrı bildirimi için hint'i kullanır.
        const fcmToken = db.fcm[receiverId];
        if (fcmToken) {
          const hintIn = (m.hint && typeof m.hint === 'object') ? m.hint : {};
          const isCall = hintIn.kind === 'call' || hintIn.type === 'call';
          const hint = isCall ? {
            type: 'call',
            kind: 'call',
            from: ws.id,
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
            priority: 'high',
            title: hintIn.fromName ? String(hintIn.fromName).slice(0, 40) : 'New Message',
            body: 'You have a new message',
            data: { mid: it.mid, from: ws.id, conversationId: String(hintIn.conversationId || '').slice(0, 80) },
          };
          void fcm.push([fcmToken], hint, ws.id);
          console.log('[tomkay] FCM push sent to: ' + receiverId + ' kind=' + (isCall ? 'call' : 'message') + ' online=' + !!peer);
        } else if (!peer) {
          console.log('[tomkay] No FCM token for offline user: ' + receiverId);
        }
        
        return send(ws, { 
          t: 'sent', 
          mid: it.mid, 
          delivered: !!peer, 
          queued: !peer,
          receiverId: receiverId,
          r: m.r 
        });
      }
      if (m.t === 'ack') {
        const q = db.queue[ws.id] || []; const i = q.findIndex(x => x.mid === m.mid);
        if (i >= 0) { const [it] = q.splice(i, 1); dirty = true; const s = online.get(it.from); if (s) send(s, { t: 'delivered', mid: it.mid, to: ws.id }); }
      }
      
      if (m.t === 'call-start') {
        // Arama başlatma sinyali
        let receiverId = m.to;
        
        // Eğer telefon numarası formatındaysa, ID'ye çevir
        if (looksLikePhone(m.to)) {
          receiverId = findUserIdByPhone(m.to);
          if (!receiverId) {
            console.log('[tomkay] Call target not found for phone: ' + m.to);
            return err('no_user');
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
        
        const peer = online.get(receiverId);
        if (peer) {
          // Alıcı çevrimiçi, doğrudan arama sinyali gönder
          send(peer, { t: 'call-incoming', ...callData });
          console.log('[tomkay] Call signal sent to online user: ' + receiverId + ' type: ' + callData.type);
        }
        
        // Her durumda FCM push gönder (yüksek öncelikli, full screen intent)
        const fcmToken = db.fcm[receiverId];
        if (fcmToken) {
          const hint = {
            type: 'call',
            from: ws.id,
            priority: 'high',
            title: 'Incoming ' + (callData.type === 'video' ? 'Video' : 'Voice') + ' Call',
            body: 'Call from ' + ws.id.substring(0, 8) + '...',
            data: { 
              callId, 
              from: ws.id, 
              callType: callData.type,
              sdp: callData.sdp,
              fullScreenIntent: true,
              timestamp: Date.now()
            }
          };
          void fcm.push([fcmToken], hint, ws.id);
          console.log('[tomkay] FCM call push sent to: ' + receiverId);
        }
        
        return send(ws, { 
          t: 'call-started', 
          callId, 
          delivered: !!peer,
          receiverId,
          r: m.r 
        });
      }
    });
    ws.on('close', (code, reason) => {
      clearInterval(rl);
      if (ws.authTimer) { clearTimeout(ws.authTimer); ws.authTimer = null; }
      for (const s of watchers.values()) s.delete(ws);
      if (ws.id && online.get(ws.id) === ws) { online.delete(ws.id); notify(ws.id, false); }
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
      wss.clients.forEach(c => c.terminate());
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
