import {
  decryptMessage,
  encryptMessage,
  generateIdentity,
  isValidEnvelopeString,
  type IdentityKeys,
} from './crypto'
import { secureGet, secureSet } from './secureStore'
import { supabase } from './supabase'
import type { AppUser } from './types'

/**
 * E2EE bağlantı katmanı.
 * Özel anahtar yalnızca cihazın güvenli deposunda tutulur; sunucuya yalnızca
 * X25519 ortak anahtarı ve okunamaz şifreli zarf gönderilir.
 */
const IDENTITY_KEY = 'kaytom_e2ee_identity'
let identityCache: IdentityKeys | null = null

export async function getIdentity(): Promise<IdentityKeys> {
  if (identityCache) return identityCache
  const stored = await secureGet(IDENTITY_KEY)
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as IdentityKeys
      if (parsed.privateKey && parsed.publicKey) {
        identityCache = parsed
        return parsed
      }
    } catch {
      /* bozuk kayıt yeniden oluşturulur */
    }
  }
  const fresh = generateIdentity()
  await secureSet(IDENTITY_KEY, JSON.stringify(fresh))
  identityCache = fresh
  return fresh
}

/** Ortak anahtarı profilimize yayınlar (RLS migration uygulanmamışsa sessizce atlanır). */
export async function publishPublicKey(userId: string): Promise<void> {
  if (!supabase) return
  try {
    const identity = await getIdentity()
    await supabase.from('profiles').update({ public_key: identity.publicKey }).eq('id', userId)
  } catch {
    /* public_key kolonu yoksa düz metin uyumluluğu korunur */
  }
}

/** Mesajı alıcıların ortak anahtarlarıyla şifreler; anahtar yoksa hata fırlatır. */
export async function encryptBody(body: string, me: AppUser, recipients: AppUser[]): Promise<string> {
  if (!body) return body
  const identity = await getIdentity()
  const keys: Record<string, string> = { [me.id]: identity.publicKey }

  recipients.forEach((recipient) => {
    if (recipient.id !== me.id && recipient.publicKey) keys[recipient.id] = recipient.publicKey
  })

  const missing = recipients
    .filter((recipient) => recipient.id !== me.id && !recipient.publicKey)
    .map((recipient) => recipient.id)

  if (missing.length > 0 && supabase) {
    try {
      const { data } = await supabase.from('profiles').select('id, public_key').in('id', missing)
      data?.forEach((row: Record<string, any>) => {
        if (typeof row.public_key === 'string' && row.public_key) keys[row.id] = row.public_key
      })
    } catch {
      /* profil okunamıyorsa anahtar yok sayılır */
    }
  }

  // En az bir alıcının ortak anahtarı yoksa düz metin yedeğine izin vermek için hata fırlat.
  if (recipients.length > 0 && Object.keys(keys).length < 2) throw new Error('E2EE_ALICI_YOK')
  return encryptMessage(body, identity, keys)
}

/** Gelen zarfı cihazdaki özel anahtarla açar; düz metinse değiştirmeden döner. */
export async function decryptBody(body: string, recipientId: string): Promise<string> {
  if (!isValidEnvelopeString(body)) return body
  const identity = await getIdentity()
  return decryptMessage(body, identity, recipientId)
}
