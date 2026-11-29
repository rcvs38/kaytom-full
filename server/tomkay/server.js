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

  const server = http.createServer((q, r) => { r.writeHead(q.url === '/health' ? 200 : 404); r.end(q.url === '/health' ? 'ok' : ''); });
  const wss = new WebSocketServer({ server, maxPayload: MAX_ENV + 4096 });

  wss.on('connection', ws => {
    ws.nonce = crypto.randomBytes(32); ws.id = null; ws.count = 0;
    const rl = setInterval(() => (ws.count = 0), 1000);
    send(ws, { t: 'challenge', nonce: ws.nonce.toString('base64') });

    ws.on('message', raw => {
      if (++ws.count > 60) return ws.close(4429, 'rate');
      let m; try { m = JSON.parse(raw); } catch { return; }
      const err = (code) => send(ws, { t: 'error', code, r: m.r });

      if (m.t === 'register') {
        if (!validId(m.id) || !validKey(m.edPub) || !validKey(m.xPub)) return err('bad_request');
        const u = db.users[m.id];
        if (u && (u.edPub !== m.edPub || u.xPub !== m.xPub)) return err('id_taken');
        if (!u) { db.users[m.id] = { edPub: m.edPub, xPub: m.xPub, created: Date.now() }; dirty = true; }
        return send(ws, { t: 'registered', id: m.id, r: m.r });
      }
      if (m.t === 'auth') {
        const u = db.users[m.id];
        if (!u || !verify(u.edPub, ws.nonce, m.sig)) return err('auth_failed');
        const old = online.get(m.id); if (old && old !== ws) old.close(4000, 'replaced');
        ws.id = m.id; online.set(m.id, ws);
        const q = db.queue[m.id] || [];
        send(ws, { t: 'ready', queued: q.length });
        for (const it of q) send(ws, { t: 'msg', ...it });
        return notify(m.id, true);
      }
      if (!ws.id) return err('not_authenticated');

      if (m.t === 'lookup') {
        const u = db.users[m.id];
        return send(ws, { t: 'user', id: m.id, edPub: u?.edPub, xPub: u?.xPub, r: m.r });
      }
      if (m.t === 'lookupMany' && Array.isArray(m.ids)) {
        const users = m.ids.slice(0, 500).filter(i => db.users[i]).map(i => ({ id: i, edPub: db.users[i].edPub, xPub: db.users[i].xPub, online: online.has(i) }));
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
    ws.on('close', () => {
      clearInterval(rl);
      for (const s of watchers.values()) s.delete(ws);
      if (ws.id && online.get(ws.id) === ws) { online.delete(ws.id); notify(ws.id, false); }
    });
  });
  server.listen(port);
  return { server, wss, close: () => new Promise(r => { flush(); clearInterval(timer); wss.clients.forEach(c => c.terminate()); wss.close(() => server.close(r)); }) };
}
module.exports = { start };
if (require.main === module) {
  const port = +process.env.PORT || 8080;
  start(port, process.env.DB_FILE || './data.json');
  console.log('Tomkay sunucusu dinliyor: ' + port);
}
