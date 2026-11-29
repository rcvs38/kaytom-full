// Tomkay protokolunun tarayıcı (noble + WebCrypto) uygulaması ile Node referans
// uygulamasının birbirini okuyup yazdığını doğrular.
import { createRequire } from 'node:module'
import { chacha20poly1305 } from '@noble/ciphers/chacha'
import { ed25519, x25519 } from '@noble/curves/ed25519'
const require = createRequire(import.meta.url)
const R = require('../server/tomkay/crypto-ref.js')
const enc = new TextEncoder()
const b64 = (b) => Buffer.from(b).toString('base64')
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'))
const cat = (...xs) => {
  const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0))
  let p = 0
  for (const x of xs) { o.set(x, p); p += x.length }
  return o
}
async function hk(ikm, salt) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('tomkay-v1-msg') }, k, 256))
}
function aad(from, to, eph) { return cat(enc.encode(`${from}|${to}|`), eph) }
function rand(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b }
async function sealTS(me, toId, toX, plain) {
  const ephPriv = rand(32), ephPub = x25519.getPublicKey(ephPriv), rec = unb64(toX)
  const key = await hk(cat(x25519.getSharedSecret(ephPriv, rec), x25519.getSharedSecret(me.xPriv, rec)), cat(ephPub, rec))
  const n = rand(12)
  const ct = chacha20poly1305(key, n, aad(me.id, toId, ephPub)).encrypt(enc.encode(JSON.stringify(plain)))
  return { v: 1, eph: b64(ephPub), n: b64(n), ct: b64(ct) }
}
async function openTS(me, fromId, fromX, env) {
  const eph = unb64(env.eph), sx = unb64(fromX)
  const key = await hk(cat(x25519.getSharedSecret(me.xPriv, eph), x25519.getSharedSecret(me.xPriv, sx)), cat(eph, me.xPub))
  return JSON.parse(new TextDecoder().decode(chacha20poly1305(key, unb64(env.n), aad(fromId, me.id, eph)).decrypt(unb64(env.ct))))
}
const A = R.identity('alice'), B = R.identity('bob')
const rawPriv = (key) => new Uint8Array(key.export({ format: 'der', type: 'pkcs8' }).subarray(-32))
const tsA = { id: A.id, xPriv: rawPriv(A.x.privateKey), xPub: new Uint8Array(A.xPub) }
const tsB = { id: B.id, xPriv: rawPriv(B.x.privateKey), xPub: new Uint8Array(B.xPub) }
const msg = { b: 'Merhaba Tomkay — doğrulama', t: 123 }
const env = await sealTS(tsA, B.id, B.xPub.toString('base64'), msg)
const tsOpened = JSON.parse(R.open(B, A.id, A.xPub, env).toString())
const nodeEnv = R.seal(A, B.id, B.xPub, Buffer.from(JSON.stringify(msg)))
const nodeOpened = await openTS(tsB, A.id, A.xPub.toString('base64'), nodeEnv)
if (JSON.stringify(tsOpened) !== JSON.stringify(msg) || JSON.stringify(nodeOpened) !== JSON.stringify(msg)) {
  throw new Error('Tomkay crypto interop başarısız')
}
console.log('TOMKAY_CRYPTO_INTEROP=OK')
