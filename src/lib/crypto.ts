import { x25519 } from '@noble/curves/ed25519'

/**
 * Uçtan uca şifreleme: X25519 anahtar değişimi + HKDF-SHA256 + AES-256-GCM.
 * Mesaj bir kez rastgele oturum anahtarıyla şifrelenir; oturum anahtarı her
 * alıcının X25519 ortak anahtarıyla ayrıca sarılır (grup sohbetleri dahil).
 * Sunucu/veritabanı yalnızca okunamaz şifreli zarfı görür.
 */

export const E2EE_ALGORITHM = 'X25519-HKDF-SHA256-AES-256-GCM' as const
export const E2EE_PREFIX = 'kaytom:e2ee:v1:'

interface WrappedKey {
  ep: string
  iv: string
  ct: string
  salt: string
}

export interface EncryptedEnvelope {
  v: 1
  alg: typeof E2EE_ALGORITHM
  id: string
  from: string
  iv: string
  ct: string
  keys: Record<string, WrappedKey>
}

export interface IdentityKeys {
  privateKey: string
  publicKey: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64ToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function randomBytes(length: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(length))
}

async function deriveWrappingKey(sharedSecret: Uint8Array, salt: Uint8Array): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey('raw', sharedSecret as BufferSource, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      info: encoder.encode(E2EE_ALGORITHM),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

function validatePublicKey(value: string | undefined): Uint8Array {
  if (!value) throw new Error('E2EE_ALIYOR_ANAHTAR_YOK')
  const bytes = base64ToBytes(value)
  if (bytes.length !== 32) throw new Error('E2EE_GECERSIZ_ANAHTAR')
  return bytes
}

export function generateIdentity(): IdentityKeys {
  const privateKey = x25519.utils.randomPrivateKey()
  return {
    privateKey: bytesToBase64(privateKey),
    publicKey: bytesToBase64(x25519.getPublicKey(privateKey)),
  }
}

export function isValidEnvelopeString(value: string): boolean {
  return typeof value === 'string' && value.startsWith(E2EE_PREFIX)
}

function parseEnvelope(value: string): EncryptedEnvelope {
  if (!isValidEnvelopeString(value)) throw new Error('E2EE_ZARF_DEGIL')
  const envelope = JSON.parse(value.slice(E2EE_PREFIX.length)) as EncryptedEnvelope
  if (envelope?.v !== 1 || envelope.alg !== E2EE_ALGORITHM || !envelope.keys || !envelope.ct) {
    throw new Error('E2EE_GECERSIZ_ZARF')
  }
  return envelope
}

/** Mesajı, verilen alıcı ortak anahtarları için şifreler. */
export async function encryptMessage(
  plaintext: string,
  sender: IdentityKeys,
  recipientPublicKeys: Record<string, string>,
): Promise<string> {
  const recipients = Object.entries(recipientPublicKeys).filter(([, key]) => Boolean(key))
  if (recipients.length === 0) throw new Error('E2EE_ALICI_YOK')

  const sessionKey = randomBytes(32)
  const iv = randomBytes(12)
  const key = await crypto.subtle.importKey('raw', sessionKey as BufferSource, 'AES-GCM', false, ['encrypt'])
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: encoder.encode(E2EE_ALGORITHM) },
    key,
    encoder.encode(plaintext),
  )

  const aad = encoder.encode(E2EE_ALGORITHM)
  const keys: Record<string, WrappedKey> = {}
  for (const [recipientId, publicKey] of recipients) {
    const ephemeralPrivate = x25519.utils.randomPrivateKey()
    const ephemeralPublic = x25519.getPublicKey(ephemeralPrivate)
    const shared = x25519.getSharedSecret(ephemeralPrivate, validatePublicKey(publicKey))
    const salt = randomBytes(16)
    const wrappingKey = await deriveWrappingKey(shared, salt)
    const wrappedIv = randomBytes(12)
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: wrappedIv as BufferSource, additionalData: aad },
      wrappingKey,
      sessionKey as BufferSource,
    )
    keys[recipientId] = {
      ep: bytesToBase64(ephemeralPublic),
      iv: bytesToBase64(wrappedIv),
      ct: bytesToBase64(new Uint8Array(wrapped)),
      salt: bytesToBase64(salt),
    }
  }

  const envelope: EncryptedEnvelope = {
    v: 1,
    alg: E2EE_ALGORITHM,
    id: bytesToBase64(randomBytes(16)),
    from: sender.publicKey,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
    keys,
  }
  return `${E2EE_PREFIX}${JSON.stringify(envelope)}`
}

/** Gelen zarfı yerel özel anahtarla açar; düz metinse olduğu gibi döner. */
export async function decryptMessage(
  value: string,
  identity: IdentityKeys,
  recipientId: string,
): Promise<string> {
  if (!isValidEnvelopeString(value)) return value
  const envelope = parseEnvelope(value)
  const wrapped = envelope.keys[recipientId] ?? Object.values(envelope.keys)[0]
  if (!wrapped) throw new Error('E2EE_ANAHTAR_BULUNAMADI')

  const shared = x25519.getSharedSecret(base64ToBytes(identity.privateKey), validatePublicKey(wrapped.ep))
  const wrappingKey = await deriveWrappingKey(shared, base64ToBytes(wrapped.salt))
  const sessionKey = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(wrapped.iv) as BufferSource,
      additionalData: encoder.encode(E2EE_ALGORITHM),
    },
    wrappingKey,
    base64ToBytes(wrapped.ct) as BufferSource,
  )
  const key = await crypto.subtle.importKey('raw', sessionKey, 'AES-GCM', false, ['decrypt'])
  const plaintext = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: base64ToBytes(envelope.iv) as BufferSource,
      additionalData: encoder.encode(E2EE_ALGORITHM),
    },
    key,
    base64ToBytes(envelope.ct) as BufferSource,
  )
  return decoder.decode(plaintext)
}

/** Şifreli mesajın düz metin boyutuna yakın bir özetini verir (arama/index için). */
export function envelopePreview(value: string): string {
  if (!isValidEnvelopeString(value)) return value
  return '🔒 Şifreli mesaj'
}
