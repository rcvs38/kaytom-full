/**
 * Alıcı hedef çözümlemesi: user_... kimliği, telefon numarası (E.164 / 0049 /
 * ulusal) ve Tomkay kimliği TEK yerde birleştirilir. Gönderirken de, gelen
 * paketin göndericisini eşlerken de aynı fonksiyonlar kullanılır; böylece
 * PC→mobil ve mobil→PC yönleri simetrik kalır.
 */

import { phoneMatches } from './contacts'
import { getOwnPhone } from './ownPhone'
import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'
import type { AppUser, Contact } from './types'

/** Yerel kişi e-postası `<rakamlar>@phone.kaytom.local` biçimindedir. */
const LOCAL_PHONE_EMAIL = /^(\d{7,15})@phone\.kaytom\.local$/i
const PHONE_LIKE = /^\+?\d{7,15}$/

export interface PeerLookup {
  users: AppUser[]
  contacts: Contact[]
  ownPhone?: string
}

/** +49..., 0049..., 0176... ve 49... biçimlerini tek E.164 numaraya çevirir; geçersizse ''. */
export function canonicalPeerPhone(raw: string, ownPhone: string = getOwnPhone()): string {
  const value = String(raw ?? '').trim()
  if (!value) return ''
  const normalized = toE164(value, dialCodeFromPhone(ownPhone) || dialCodeFromPhone(value))
  return phoneDigits(normalized).length >= 7 ? normalized : ''
}

/** İki numara aynı kişiyi gösteriyor mu (format bağımsız). */
export function samePhone(a: string, b: string): boolean {
  const first = canonicalPeerPhone(a)
  const second = canonicalPeerPhone(b)
  if (first && second) return phoneDigits(first) === phoneDigits(second)
  return phoneMatches(a, b)
}

function phoneFromLocalEmail(email: string | undefined): string {
  const match = LOCAL_PHONE_EMAIL.exec(String(email ?? '').trim())
  return match ? `+${match[1]}` : ''
}

/**
 * Bir kullanıcı kimliğinden alıcının telefon numarasını bulur. Sıra:
 * 1) çağıranın verdiği ipucu, 2) kullanıcı profili, 3) rehber kaydı,
 * 4) `<rakam>@phone.kaytom.local` e-postası, 5) kimliğin kendisi numara ise.
 */
export function resolvePeerPhone(peerId: string, lookup: PeerLookup, hint = ''): string {
  const own = lookup.ownPhone ?? getOwnPhone()
  const user = lookup.users.find((item) => item.id === peerId)
  const contact = lookup.contacts.find(
    (item) => item.userId === peerId || (Boolean(user?.phone) && phoneMatches(item.phone, user?.phone ?? '')),
  )
  const candidates = [
    hint,
    user?.phone ?? '',
    contact?.phone ?? '',
    phoneFromLocalEmail(user?.email),
    PHONE_LIKE.test(peerId) ? peerId : '',
  ]
  for (const candidate of candidates) {
    const phone = canonicalPeerPhone(candidate, own)
    if (phone) return phone
  }
  return ''
}

/**
 * MQTT kanal takma adları. Alıcı bunların HEPSİNE abone olur, gönderen
 * HEPSİNE yayınlar; telefonun hangi biçimde kayıtlı olduğu fark etmez.
 */
export function phoneAliasKeys(phone: string): string[] {
  const canonical = canonicalPeerPhone(phone) || String(phone ?? '').trim()
  const digits = phoneDigits(canonical)
  if (digits.length < 7) return canonical ? [canonical] : []
  return Array.from(
    new Set([`+${digits}`, digits, `00${digits}`, `${digits}@phone.kaytom.local`].filter(Boolean)),
  )
}

export interface PeerTarget {
  userId: string
  phone: string
}

/** Sohbetteki (ben hariç) üyelerin kimlik + telefon çiftleri. */
export function resolveConversationTargets(
  memberIds: string[],
  meId: string,
  lookup: PeerLookup,
): PeerTarget[] {
  const seen = new Set<string>()
  const targets: PeerTarget[] = []
  for (const userId of memberIds) {
    if (!userId || userId === meId) continue
    const phone = resolvePeerPhone(userId, lookup)
    const key = phone ? phoneDigits(phone) : userId
    if (seen.has(key)) continue
    seen.add(key)
    targets.push({ userId, phone })
  }
  return targets
}
