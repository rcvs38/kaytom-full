import { chacha20poly1305 } from '@noble/ciphers/chacha'
import { ed25519, x25519 } from '@noble/curves/ed25519'
import { phoneDigits } from './phone'

export type TomkayIdentity = {
  id: string
  phone: string
  edPriv: Uint8Array
  edPub: Uint8Array
  xPriv: Uint8Array
  xPub: Uint8Array
}

export type TomkayEnvelope = {
  v: 1
  eph: string
  n: string
  ct: string
}

export type TomkayPeerState = 'online' | 'background' | 'offline' | 'unregistered'

export type TomkayPeer = {
  id: string
  edPub: string
  xPub: string
  phone?: string
  /** Sunucuya aktif bir soketle bağlı (uygulama açık). */
  online?: boolean
  /** Sunucuda kayıtlı bir Tomkay kullanıcısı. */
  registered?: boolean
  /** FCM jetonu kayıtlı; uygulama kapalıyken bile uyandırılabilir. */
  pushReady?: boolean
  /** Push ya da son 24 saat içinde görülme: arka planda hazır. */
  backgroundReady?: boolean
  /** Son görülme zamanı (epoch ms; 0 = bilinmiyor). */
  lastSeen?: number
  /** Dört durumlu erişilebilirlik özeti. */
  state?: TomkayPeerState
}

const encoder = new TextEncoder()

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary)
}

export function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const result = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return bytes
}

export function phoneToId(phone: string): string {
  // +49..., 0049... ve 49... aynı kimliğe düşer; ulusal biçim tomkayRelay
  // tarafından E.164'e çevrilerek buraya verilir.
  const digits = phoneDigits(phone)
  if (!digits) throw new Error('Telefon numarası boş')
  return digits
}

export async function tomkayIdForPhone(phone: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`tomkay:phone:${phoneToId(phone)}`))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)
}

export async function createTomkayIdentity(phone: string): Promise<TomkayIdentity> {
  const id = await tomkayIdForPhone(phone)
  const edPriv = randomBytes(32)
  const xPriv = randomBytes(32)
  return {
    id,
    phone: phoneToId(phone),
    edPriv,
    edPub: ed25519.getPublicKey(edPriv),
    xPriv,
    xPub: x25519.getPublicKey(xPriv),
  }
}

type SerializedTomkayIdentity = {
  id: string
  phone: string
  edPriv: string
  edPub: string
  xPriv: string
  xPub: string
}

export function serializeTomkayIdentity(identity: TomkayIdentity): SerializedTomkayIdentity {
  return {
    id: identity.id,
    phone: identity.phone,
    edPriv: bytesToBase64(identity.edPriv),
    edPub: bytesToBase64(identity.edPub),
    xPriv: bytesToBase64(identity.xPriv),
    xPub: bytesToBase64(identity.xPub),
  }
}

export function deserializeTomkayIdentity(value: unknown): TomkayIdentity | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<SerializedTomkayIdentity>
  if (!v.id || !v.phone || !v.edPriv || !v.edPub || !v.xPriv || !v.xPub) return null
  try {
    return {
      id: v.id,
      phone: v.phone,
      edPriv: base64ToBytes(v.edPriv),
      edPub: base64ToBytes(v.edPub),
      xPriv: base64ToBytes(v.xPriv),
      xPub: base64ToBytes(v.xPub),
    }
  } catch {
    return null
  }
}

export function signTomkayChallenge(identity: TomkayIdentity, nonce: Uint8Array): string {
  return bytesToBase64(ed25519.sign(nonce, identity.edPriv))
}

async function deriveMessageKey(ikm: Uint8Array, salt: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: encoder.encode('tomkay-v1-msg') as BufferSource },
    key,
    256,
  )
  return new Uint8Array(bits)
}

function aadFor(from: string, to: string, ephPub: Uint8Array): Uint8Array {
  return concat(encoder.encode(`${from}|${to}|`), ephPub)
}

export async function sealTomkayEnvelope(
  identity: TomkayIdentity,
  toId: string,
  toXPubBase64: string,
  payload: unknown,
): Promise<TomkayEnvelope> {
  const recipientX = base64ToBytes(toXPubBase64)
  const ephPriv = randomBytes(32)
  const ephPub = x25519.getPublicKey(ephPriv)
  const ikm = concat(x25519.getSharedSecret(ephPriv, recipientX), x25519.getSharedSecret(identity.xPriv, recipientX))
  const key = await deriveMessageKey(ikm, concat(ephPub, recipientX))
  const nonce = randomBytes(12)
  const plaintext = encoder.encode(JSON.stringify(payload))
  const cipher = chacha20poly1305(key, nonce, aadFor(identity.id, toId, ephPub))
  return {
    v: 1,
    eph: bytesToBase64(ephPub),
    n: bytesToBase64(nonce),
    ct: bytesToBase64(cipher.encrypt(plaintext)),
  }
}

export async function openTomkayEnvelope<T = unknown>(
  identity: TomkayIdentity,
  fromId: string,
  fromXPubBase64: string,
  envelope: TomkayEnvelope,
): Promise<T> {
  if (envelope.v !== 1) throw new Error('Desteklenmeyen Tomkay zarf sürümü')
  const ephPub = base64ToBytes(envelope.eph)
  const senderX = base64ToBytes(fromXPubBase64)
  const ikm = concat(
    x25519.getSharedSecret(identity.xPriv, ephPub),
    x25519.getSharedSecret(identity.xPriv, senderX),
  )
  const key = await deriveMessageKey(ikm, concat(ephPub, identity.xPub))
  const cipher = chacha20poly1305(key, base64ToBytes(envelope.n), aadFor(fromId, identity.id, ephPub))
  const plaintext = cipher.decrypt(base64ToBytes(envelope.ct))
  return JSON.parse(new TextDecoder().decode(plaintext)) as T
}

export async function tomkaySecurityCode(a: Pick<TomkayIdentity, 'id' | 'edPub' | 'xPub'>, b: TomkayPeer): Promise<string> {
  const self = { id: a.id, edPub: bytesToBase64(a.edPub), xPub: bytesToBase64(a.xPub) }
  const [first, second] = [self, b].sort((left, right) => (left.id < right.id ? -1 : 1))
  const input = concat(
    encoder.encode(first.id),
    base64ToBytes(first.edPub),
    base64ToBytes(first.xPub),
    encoder.encode(second.id),
    base64ToBytes(second.edPub),
    base64ToBytes(second.xPub),
  )
  const digest = await crypto.subtle.digest('SHA-256', input as BufferSource)
  const bytes = new Uint8Array(digest)
  const groups: string[] = []
  for (let i = 0; i < 12; i += 1) {
    groups.push(String(((bytes[2 * i] << 8) | bytes[2 * i + 1]) % 100000).padStart(5, '0'))
  }
  return groups.join(' ')
}
