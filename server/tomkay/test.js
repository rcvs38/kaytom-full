const WebSocket = require('ws');
const fs = require('fs'), assert = require('assert'), c = require('crypto'), os = require('os'), path = require('path');
const { start } = require('./server');
const R = require('./crypto-ref');
const PORT = 18099, DBF = path.join(os.tmpdir(), 'kaytom-tomkay-test.json'); try { fs.unlinkSync(DBF); } catch {}
const srv = start(PORT, DBF);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let ok = 0; const pass = n => console.log('  ✔ ' + n) || ok++;

class Client {
  constructor(id) { this.me = R.identity(id); this.inbox = []; this.ev = []; this.waiters = {}; this.rid = 0; }
  async connect(badSig) {
    this.ws = new WebSocket('ws://localhost:' + PORT);
    this.ws.on('message', d => {
      const m = JSON.parse(d);
      if (m.t === 'challenge') this.nonce = Buffer.from(m.nonce, 'base64');
      if (m.r && this.waiters[m.r]) { this.waiters[m.r](m); delete this.waiters[m.r]; } else this.ev.push(m);
      if (m.t === 'msg') this.inbox.push(m);
    });
    await new Promise(r => this.ws.on('open', r)); await sleep(50);
    const b = k => k.toString('base64');
    const reg = await this.req({ t: 'register', id: this.me.id, edPub: b(this.me.edPub), xPub: b(this.me.xPub) });
    if (reg.t === 'error') return reg;
    const sig = badSig ? c.randomBytes(64) : c.sign(null, this.nonce, this.me.e.privateKey);
    this.ws.send(JSON.stringify({ t: 'auth', id: this.me.id, sig: b(sig) }));
    await sleep(120); return this.ev.find(m => m.t === 'ready' || m.t === 'error');
  }
  req(o) { const r = ++this.rid; o.r = r; return new Promise(res => { this.waiters[r] = res; this.ws.send(JSON.stringify(o)); }); }
  async lookup(id) { const u = await this.req({ t: 'lookup', id }); return { id, xPub: Buffer.from(u.xPub, 'base64'), edPub: Buffer.from(u.edPub, 'base64') }; }
  async say(to, text) { const peer = await this.lookup(to); return this.req({ t: 'send', to, env: R.seal(this.me, to, peer.xPub, Buffer.from(JSON.stringify({ b: text }))) }); }
  async read(m) { const peer = await this.lookup(m.from); const t = JSON.parse(R.open(this.me, m.from, peer.xPub, m.env)).b; this.ws.send(JSON.stringify({ t: 'ack', mid: m.mid })); return t; }
}

(async () => {
  console.log('Tomkay sunucu + şifreleme testi');
  const A = new Client('alice'), B = new Client('bob'), C = new Client('carol');
  assert.equal((await A.connect()).t, 'ready'); assert.equal((await B.connect()).t, 'ready'); pass('Alice ve Bob kayıt + imzalı giriş');

  const bad = new Client('mallory'); assert.equal((await bad.connect(true)).code, 'auth_failed'); pass('Yanlış imza reddedildi');
  const thief = new Client('alice'); const r = await thief.connect(); assert.equal(r.code, 'id_taken'); pass('Başkasının kimliğini (farklı anahtarla) alma reddedildi');

  const secret = 'Gizli: toplantı 15:00 — Merhaba Tomkay!';
  const sent = await A.say('bob', secret); assert.equal(sent.delivered, true); await sleep(150);
  const got = B.inbox[0]; assert(got); assert.equal(got.from, 'alice');
  assert(!JSON.stringify(got).includes('Gizli') && !JSON.stringify(got).includes('toplantı')); pass('Sunucunun gördüğü zarfta düz metin yok');
  assert.equal(await B.read(got), secret); pass('Bob mesajı doğru çözdü');
  await sleep(100); assert(A.ev.find(m => m.t === 'delivered')); pass('Teslim bilgisi Alice’e ulaştı');

  const tam = { ...got.env, ct: Buffer.from(got.env.ct, 'base64').map((x, i) => (i === 3 ? x ^ 1 : x)).toString('base64') };
  const peerA = await B.lookup('alice'); assert.throws(() => R.open(B.me, 'alice', peerA.xPub, tam)); pass('Zarf değiştirilirse çözme başarısız (bütünlük)');
  assert.throws(() => R.open(B.me, 'carol', peerA.xPub, got.env)); pass('Başka gönderen adına çözme başarısız (kimlik bağlama)');

  const q = await A.req({ t: 'send', to: 'nobody', env: { v: 1 } });
  assert.equal(q.code, 'no_user'); pass('Kayıtsız alıcıya gönderim hata veriyor');
  await C.connect(); await C.ws.close(); await sleep(100);
  await A.say('carol', 'Carol çevrimdışıyken yazıldı'); await sleep(100);
  C.ev = []; C.inbox = []; assert.equal((await C.connect()).t, 'ready'); await sleep(150);
  assert.equal(C.inbox.length, 1); assert.equal(await C.read(C.inbox[0]), 'Carol çevrimdışıyken yazıldı'); pass('Çevrimdışı kuyruk: Carol bağlanınca mesajı aldı');

  await sleep(100); const before = C.ev.length; await A.say('carol', 'grup-1'); await A.say('bob', 'grup-1'); await sleep(150);
  assert.equal(await C.read(C.inbox.at(-1)), 'grup-1'); assert.equal(await B.read(B.inbox.at(-1)), 'grup-1'); pass('Grup: üyelere ayrı ayrı şifreli gönderim (fan-out)');

  await A.req({ t: 'watch', ids: ['bob'] }); B.ws.close(); await sleep(200);
  assert(A.ev.some(m => m.t === 'presence' && m.list[0].id === 'bob' && m.list[0].online === false)); pass('Çevrimiçi/çevrimdışı bilgisi (yeşil nokta) geldi');

  const fpA = R.fingerprint(A.me, B.me), fpB = R.fingerprint(B.me, A.me); assert.equal(fpA, fpB); pass('Güvenlik kodu iki tarafta aynı: ' + fpA);
  console.log(`\n${ok} test geçti`); await srv.close(); process.exit(0);
})().catch(e => { console.error('HATA:', e); process.exit(1); });
