// Tomkay relay sunucusu: yalnızca ŞİFRELİ zarfları taşır, içeriği okuyamaz.
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
require('./env').loadRuntimeEnv();
const fcm = require('./fcm');

const ED_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const MAX_ENV = 3 * 1024 * 1024, MAX_QUEUE = 2000, TTL = 30 * 24 * 3600 * 1000;
const validId = s => typeof s === 'string' && /^[a-z0-9_.-]{3,64}$/.test(s);
const validKey = s => typeof s === 'string' && Buffer.from(s, 'base64').length === 32;
// /health yanitinda gorunur: Render'daki canli sunucunun hangi surumu
// calistirdigini tek istekle dogrulamak icin artirilir.
const RELAY_VERSION = '2026-11-30.2';
const PROTOCOL = 1;
const STARTED_AT = Date.now();

function start(port, dbFile) {
  let db = { users: {}, queue: {}, fcm: {} };
  try { db = JSON.parse(fs.readFileSync(dbFile, 'utf8')); } catch {}
  db.fcm ||= {};
  for (const k of Object.keys(db.queue)) db.queue[k] = db.queue[k].filter(m => Date.now() - m.ts < TTL);
  let dirty = false;
  const flush = () => { if (dirty) { fs.writeFileSync(dbFile + '.tmp', JSON.stringify(db)); fs.renameSync(dbFile + '.tmp', dbFile); dirty = false; } };
  const timer = setInterval(flush, 1000); timer.unref();

  const online = new Map(), watchers = new Map();
  const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
  const notify = (id, on) => { for (const w of watchers.get(id) || []) send(w, { t: 'presence', list: [{ id, online: on }] }); };
  const verify = (edPub, nonce, sig) => {
    try {
      const key = crypto.createPublicKey({ key: Buffer.concat([ED_SPKI, Buffer.from(edPub, 'base64')]), format: 'der', type: 'spki' });
      return crypto.verify(null, nonce, key, Buffer.from(sig, 'base64'));
    } catch { return false; }
  };

  const server = http.createServer((q, r) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET,HEAD,OPTIONS',
      'access-control-allow-headers': '*',
      'cache-control': 'no-store',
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
      if (++ws.count > 60) return ws.close(4429, 'rate');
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
        const u = db.users[m.id];
        return send(ws, { t: 'user', id: m.id, edPub: u?.edPub, xPub: u?.xPub, phone: u?.phone, r: m.r });
      }
      if (m.t === 'lookupMany' && Array.isArray(m.ids)) {
        const users = m.ids.slice(0, 500).filter(i => db.users[i]).map(i => ({ 
          id: i, 
          edPub: db.users[i].edPub, 
          xPub: db.users[i].xPub, 
          phone: db.users[i].phone,
          online: online.has(i) 
        }));
        return send(ws, { t: 'users', users, r: m.r });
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
        // Telefon numarasını kaydet - sadece log'lama amaçlı
        if (typeof m.phone === 'string' && m.phone.length >= 7 && m.phone.length <= 20) {
          console.log('[tomkay] phone-register id=' + ws.id + ' phone=' + m.phone);
          // Telefon numarasını user verisine ekle (isteğe bağlı)
          const user = db.users[ws.id];
          if (user) {
            user.phone = m.phone;
            dirty = true;
          }
          return send(ws, { t: 'phone-registered', phone: m.phone, r: m.r });
        }
        return err('bad_request');
      }
      if (m.t === 'send') {
        if (!db.users[m.to]) return err('no_user');
        if (!m.env || JSON.stringify(m.env).length > MAX_ENV) return err('too_large');
        const q = (db.queue[m.to] ||= []);
        if (q.length >= MAX_QUEUE) return err('queue_full');
        const it = { mid: crypto.randomBytes(12).toString('hex'), from: ws.id, env: m.env, ts: Date.now() };
        q.push(it); dirty = true;
        const peer = online.get(m.to); if (peer) send(peer, { t: 'msg', ...it });
        if (m.hint) void fcm.push([db.fcm[m.to]], m.hint, ws.id);
        return send(ws, { t: 'sent', mid: it.mid, delivered: !!peer, r: m.r });
      }
      if (m.t === 'ack') {
        const q = db.queue[ws.id] || []; const i = q.findIndex(x => x.mid === m.mid);
        if (i >= 0) { const [it] = q.splice(i, 1); dirty = true; const s = online.get(it.from); if (s) send(s, { t: 'delivered', mid: it.mid, to: ws.id }); }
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
  return {
    server,
    wss,
    version: RELAY_VERSION,
    close: () => new Promise(r => {
      flush();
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
