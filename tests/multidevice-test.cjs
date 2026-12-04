// Çoklu cihaz oturumu doğrulaması: AYNI kimlikle iki aktif WebSocket; ikisi de
// 'ready' alır, hiçbiri 'replaced' ile kapanmaz ve bir mesaj İKİ cihaza da iner.
// Koşul: `node tests/multidevice-test.cjs` (sunucudan bağımsız, yerel)
const WebSocket = require('ws');
const fs = require('fs'), assert = require('assert'), c = require('crypto'), os = require('os'), path = require('path');
const { start } = require('../server/tomkay/server');
const R = require('../server/tomkay/crypto-ref');
const PORT = 18097, DBF = path.join(os.tmpdir(), 'kaytom-multidevice-test.json'); try { fs.unlinkSync(DBF); } catch {}
const srv = start(PORT, DBF);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0; const pass = n => console.log('  ✔ ' + n) || ok++;

function openSocket(me) {
  return new Promise((resolve) => {
    const ws = new WebSocket('ws://localhost:' + PORT);
    const inbox = []; const events = []; const waiters = {};
    let rid = 0; let nonce;
    ws.on('message', async (d) => {
      const m = JSON.parse(d);
      if (m.t === 'challenge') nonce = Buffer.from(m.nonce, 'base64');
      if (m.t === 'msg') inbox.push(m);
      else events.push(m);
      if (typeof m.r === 'number' && waiters[m.r]) { waiters[m.r](m); delete waiters[m.r]; }
    });
    ws.on('close', (code, reason) => events.push({ t: 'closed', code, reason }));
    const req = (o) => new Promise((res) => { const r = ++rid; o.r = r; waiters[r] = res; ws.send(JSON.stringify(o)); });
    const b = (k) => k.toString('base64');
    ws.on('open', async () => {
      await sleep(40);
      await req({ t: 'register', id: me.id, edPub: b(me.edPub), xPub: b(me.xPub) });
      const sig = c.sign(null, nonce, me.e.privateKey);
      ws.send(JSON.stringify({ t: 'auth', id: me.id, sig: b(sig), platform: 'electron' }));
      await sleep(120);
      resolve({ ws, req, events, inbox, close: () => ws.close() });
    });
  });
}

(async () => {
  console.log('Çoklu cihaz oturumu testi');
  // AYNI kimlik/key çifti — telefon ve PC'nin kimlik paylaştığı senaryo.
  const dana = R.identity('dana');
  const devPhone = await openSocket(dana);
  const devPc = await openSocket(dana);

  assert(devPhone.events.some(m => m.t === 'ready'), 'telefon ready almadı');
  assert(devPc.events.some(m => m.t === 'ready'), 'PC ready almadı');
  pass('İki ayrı cihaz aynı kimlikle oturum açtı (telefon + PC)');

  await sleep(50);
  assert(!devPhone.events.some(m => m.t === 'closed' || m.code === 'replaced'), 'yeni cihaz telefonu ATMADI');
  assert(!devPc.events.some(m => m.t === 'closed' || m.code === 'replaced'), 'telefon PC\'yi ATMADI');
  pass('Yeni cihaz bağlandığında eski cihaz sistemden atılmadı');

  // Üçüncü kullanıcı dana'ya mesaj gönderir.
  const bob = new Bus('bob');
  await bob.open();
  const peer = await bob.lookup('dana');
  const env = R.seal(bob.box(), 'dana', peer.xPub, Buffer.from(JSON.stringify({ b: 'multidevice selam' })));
  const sent = await bob.req({ t: 'send', to: 'dana', env });
  assert.equal(sent.delivered, true, 'teslim bilgisi false döndü');
  await sleep(150);

  assert(devPhone.inbox.some(m => m.from === 'bob'), 'telefon mesajı almadı');
  assert(devPc.inbox.some(m => m.from === 'bob'), 'PC mesajı almadı');
  pass('Gelen mesaj hem telefona hem PC\'ye eşzamanlı iletildi');

  // Bir cihaz kapatılınca diğeri çevrimiçi kalır.
  devPhone.close(); await sleep(120);
  assert(!devPc.events.some(m => m.t === 'closed'), 'telefon kapanınca PC de kapanmamalı');
  pass('Bir cihaz kapanınca diğeri hâlâ bağlı kalır');

  console.log(`\n${ok} test geçti`);
  await srv.close(); process.exit(0);
})().catch(e => { console.error('HATA:', e); process.exit(1); });

class Bus {
  constructor(id) { this.id = id; this.me = R.identity(id); }
  async open() {
    this.ws = new WebSocket('ws://localhost:' + PORT);
    this.waiters = {}; this.rid = 0;
    this.ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'challenge') this.nonce = Buffer.from(m.nonce, 'base64'); if (typeof m.r === 'number' && this.waiters[m.r]) { this.waiters[m.r](m); delete this.waiters[m.r]; } });
    await new Promise(r => this.ws.on('open', r)); await sleep(30);
    const b = (k) => k.toString('base64');
    await this.req({ t: 'register', id: this.me.id, edPub: b(this.me.edPub), xPub: b(this.me.xPub) });
    const sig = c.sign(null, this.nonce, this.me.e.privateKey);
    this.ws.send(JSON.stringify({ t: 'auth', id: this.me.id, sig: b(sig) }));
    await sleep(60);
  }
  box() { return this.me; }
  req(o) { const r = ++this.rid; return new Promise(res => { this.waiters[r] = res; this.ws.send(JSON.stringify({ ...o, r })); }); }
  async lookup(to) { const u = await this.req({ t: 'lookup', id: to }); return { id: to, xPub: Buffer.from(u.xPub, 'base64') }; }
}