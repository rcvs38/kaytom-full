// 1 GB parçalı akış için gerekli ~3 MB zarfı yerel sunucu üzerinden doğrular.
const WebSocket = require('ws');
const fs = require('fs'), c = require('crypto'), os = require('os'), path = require('path');
const { start } = require('../server/tomkay/server');
const R = require('../server/tomkay/crypto-ref');
const PORT = 38124, DBF = path.join(os.tmpdir(), 'kaytom-tomkay-big-env.json'); try { fs.unlinkSync(DBF); } catch {}
const srv = start(PORT, DBF);
const sleep = ms => new Promise(r => setTimeout(r, ms));

class Client {
  constructor(id) { this.me = R.identity(id); this.inbox = []; this.ev = []; this.waiters = {}; this.rid = 0; }
  async connect() {
    this.ws = new WebSocket('ws://127.0.0.1:' + PORT);
    this.ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.t === 'challenge') this.nonce = Buffer.from(m.nonce, 'base64');
      if (m.r && this.waiters[m.r]) { this.waiters[m.r](m); delete this.waiters[m.r]; } else this.ev.push(m);
      if (m.t === 'msg') this.inbox.push(m);
    });
    await new Promise(r => this.ws.on('open', r)); await sleep(60);
    const b = k => k.toString('base64');
    const reg = await this.req({ t: 'register', id: this.me.id, edPub: b(this.me.edPub), xPub: b(this.me.xPub) });
    if (reg.t === 'error') return reg;
    const sig = c.sign(null, this.nonce, this.me.e.privateKey);
    this.ws.send(JSON.stringify({ t: 'auth', id: this.me.id, sig: b(sig) }));
    await sleep(120); return this.ev.find(m => m.t === 'ready' || m.t === 'error');
  }
  req(o) { const r = ++this.rid; o.r = r; return new Promise(res => { this.waiters[r] = res; this.ws.send(JSON.stringify(o)); }); }
  async lookup(id) { const u = await this.req({ t: 'lookup', id }); return { id, xPub: Buffer.from(u.xPub, 'base64'), edPub: Buffer.from(u.edPub, 'base64') }; }
}

(async () => {
  const A = new Client('alice-big'), B = new Client('bob-big');
  if ((await A.connect()).t !== 'ready') throw new Error('alice auth failed');
  if ((await B.connect()).t !== 'ready') throw new Error('bob auth failed');
  console.log('AUTH_OK');

  // 1 GB dosyanın 2 MB'lık bir parçasını şifreleyip zarfla gönder.
  const chunk = c.randomBytes(2 * 1024 * 1024);
  const peer = await A.lookup('bob-big');
  const env = R.seal(A.me, 'bob-big', peer.xPub, chunk);
  const envChars = JSON.stringify(env).length;
  console.log('ENV_CHARS=', envChars, '(MAX_ENV=4194304)');
  const resp = await A.req({ t: 'send', to: 'bob-big', env, hint: { kind: 'message', conversationId: 'c1', fromName: 'alice' } });
  console.log('SEND_RESP=', JSON.stringify({ t: resp.t, delivered: resp.delivered }));
  await sleep(200);
  const got = B.inbox[0];
  if (!got) throw new Error('bob didn\'t receive');
  const peerForOpen = await B.lookup('alice-big');
  const dec = R.open(B.me, 'alice-big', peerForOpen.xPub, got.env);
  if (dec.length !== chunk.length) throw new Error('chunk mismatch');
  console.log('ROUNDTRIP_OK bytes=', dec.length);
  A.ws.send(JSON.stringify({ t: 'ack', mid: got.mid }));

  // MAX_ENV üstünde zarf reddedilmeli.
  const tooBig = Buffer.alloc(4 * 1024 * 1024, 9).toString('base64');
  const errResp = await A.req({ t: 'send', to: 'bob-big', env: { enc: tooBig }, hint: {} });
  console.log('OVERSIZE_RESP=', JSON.stringify({ t: errResp.t, code: errResp.code }));
  if (errResp.code !== 'too_large') throw new Error('oversize not rejected');

  A.ws.close(); B.ws.close(); await srv.close();
  try { fs.unlinkSync(DBF); } catch {}
  console.log('BIG_ENV_TEST_OK');
  process.exit(0);
})().catch(e => { console.error('HATA:', e.message || e); try { fs.unlinkSync(DBF); } catch {} process.exit(1); });
