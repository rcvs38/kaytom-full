// Protokolün Node referans uygulaması (Flutter/Dart tarafı bununla birebir aynı işlemleri yapar).
const c = require('crypto');
const XS = Buffer.from('302a300506032b656e032100', 'hex');
const raw = (k) => k.export({ type: 'spki', format: 'der' }).subarray(-32);
const xPub = b => c.createPublicKey({ key: Buffer.concat([XS, b]), format: 'der', type: 'spki' });
const hk = (ikm, salt) => Buffer.from(c.hkdfSync('sha256', ikm, salt, 'tomkay-v1-msg', 32));
const aadOf = (from, to, eph) => Buffer.concat([Buffer.from(`${from}|${to}|`), eph]);

function identity(id) {
  const x = c.generateKeyPairSync('x25519'), e = c.generateKeyPairSync('ed25519');
  return { id, x, e, xPub: raw(x.publicKey), edPub: raw(e.publicKey) };
}
function seal(me, toId, toX, plain) {
  const eph = c.generateKeyPairSync('x25519'), ephPub = raw(eph.publicKey), rem = xPub(toX);
  const d1 = c.diffieHellman({ privateKey: eph.privateKey, publicKey: rem });
  const d2 = c.diffieHellman({ privateKey: me.x.privateKey, publicKey: rem });
  const key = hk(Buffer.concat([d1, d2]), Buffer.concat([ephPub, toX]));
  const n = c.randomBytes(12), ci = c.createCipheriv('chacha20-poly1305', key, n, { authTagLength: 16 });
  ci.setAAD(aadOf(me.id, toId, ephPub));
  const ct = Buffer.concat([ci.update(plain), ci.final(), ci.getAuthTag()]);
  return { v: 1, eph: ephPub.toString('base64'), n: n.toString('base64'), ct: ct.toString('base64') };
}
function open(me, fromId, fromX, env) {
  const ephPub = Buffer.from(env.eph, 'base64');
  const d1 = c.diffieHellman({ privateKey: me.x.privateKey, publicKey: xPub(ephPub) });
  const d2 = c.diffieHellman({ privateKey: me.x.privateKey, publicKey: xPub(fromX) });
  const key = hk(Buffer.concat([d1, d2]), Buffer.concat([ephPub, me.xPub]));
  const ct = Buffer.from(env.ct, 'base64'), de = c.createDecipheriv('chacha20-poly1305', key, Buffer.from(env.n, 'base64'), { authTagLength: 16 });
  de.setAAD(aadOf(fromId, me.id, ephPub)); de.setAuthTag(ct.subarray(-16));
  return Buffer.concat([de.update(ct.subarray(0, -16)), de.final()]);
}
// Güvenlik kodu (iki tarafta aynı çıkar; sunucunun araya girmediğini sözlü/yüz yüze doğrulamak için)
function fingerprint(a, b) {
  const [p, q] = [a, b].sort((u, v) => (u.id < v.id ? -1 : 1));
  const d = c.createHash('sha256').update(Buffer.concat([p, q].map(u => Buffer.concat([Buffer.from(u.id), u.edPub, u.xPub])))).digest();
  return Array.from({ length: 12 }, (_, i) => String(((d[2 * i] << 8) | d[2 * i + 1]) % 100000).padStart(5, '0')).join(' ');
}
module.exports = { identity, seal, open, fingerprint };
