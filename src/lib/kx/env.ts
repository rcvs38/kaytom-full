import type { AppContextValue } from '../AppContext'
import { getOwnPhone } from '../ownPhone'
import { phoneDigits } from '../phone'
import { canonicalPeerPhone, resolvePeerPhone, samePhone } from '../peerTargets'
import type { Contact } from '../types'

/**
 * KxProvider her render'da güncel uygulama durumunu buraya yazar; böylece
 * React dışındaki servis fonksiyonları (durum yayını, paket işleyicileri)
 * güncel kişi/sohbet listesine erişebilir.
 */
let current: AppContextValue | null = null

export function setKxApp(value: AppContextValue | null): void {
  current = value
}

export function getKxApp(): AppContextValue | null {
  return current
}

export function ownPhoneNow(): string {
  return getOwnPhone() || current?.me?.phone || ''
}

/** Rakam anahtarı: anket oyu, etkinlik yanıtı ve izleyici listelerinde kimlik olarak kullanılır. */
export function ownKey(): string {
  return phoneDigits(ownPhoneNow())
}

export function ownName(): string {
  return current?.me?.displayName || 'KAYTOM'
}

/** Rehberdeki (numarası olan) kişilerin kanonik numaraları. */
export function contactPhones(): string[] {
  const own = ownPhoneNow()
  const phones = new Set<string>()
  ;(current?.contacts ?? []).forEach((contact: Contact) => {
    const phone = canonicalPeerPhone(contact.phone, own)
    if (phone && !samePhone(phone, own)) phones.add(phone)
  })
  return [...phones]
}

/** Bir sohbetin diğer üyelerinin numaraları. */
export function conversationPhones(conversationId: string): string[] {
  const app = current
  if (!app?.me) return []
  const conversation = app.conversations.find((item) => item.id === conversationId)
  if (!conversation) return []
  const lookup = { users: app.users, contacts: app.contacts, ownPhone: ownPhoneNow() }
  return conversation.memberIds
    .filter((id) => id !== app.me?.id)
    .map((id) => resolvePeerPhone(id, lookup))
    .filter(Boolean)
}

/** Numaraya karşılık gelen rehber adı (yoksa verilen yedek ad). */
export function nameForPhone(phone: string, fallback = ''): string {
  const app = current
  if (!app) return fallback || phone
  const contact = app.contacts.find((item) => item.phone && samePhone(item.phone, phone))
  if (contact?.name) return contact.name
  const user = app.users.find((item) => item.phone && samePhone(item.phone, phone))
  return user?.displayName || fallback || phone
}

export function isContactPhone(phone: string): boolean {
  const app = current
  if (!app) return false
  return app.contacts.some((item) => item.phone && samePhone(item.phone, phone))
}
