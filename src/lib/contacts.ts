import { Capacitor } from '@capacitor/core'
import { Contacts, EmailType, PhoneType } from '@capacitor-community/contacts'
import { phoneDigits, toE164 } from './phone'
import type { AppUser, Contact } from './types'
import { avatarDataUrl, uid } from './utils'

/** Rehber kayıtları E.164 biçiminde saklanır. */
export function normalizePhone(value: string, defaultDialCode = ''): string {
  return toE164(value, defaultDialCode)
}

export function normalizeEmail(value: string): string {
  return value.trim().toLocaleLowerCase()
}

export function phoneMatches(a: string, b: string): boolean {
  const first = phoneDigits(a)
  const second = phoneDigits(b)
  if (first.length < 7 || second.length < 7) return false
  return first === second || first.endsWith(second) || second.endsWith(first)
}

export function contactMatchesUser(contact: Pick<Contact, 'userId' | 'name' | 'phone' | 'email'>, user: AppUser): boolean {
  if (contact.userId === user.id) return true
  if (contact.email && user.email && normalizeEmail(contact.email) === normalizeEmail(user.email)) return true
  if (contact.phone && user.phone && phoneMatches(contact.phone, user.phone)) return true
  return false
}

export function contactIdentity(contact: Pick<Contact, 'phone' | 'email' | 'name'>): string {
  const phone = phoneDigits(contact.phone)
  if (phone.length >= 7) return `phone:${phone}`
  if (contact.email) return `email:${normalizeEmail(contact.email)}`
  return `name:${contact.name.trim().toLocaleLowerCase()}`
}

function firstText(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? '').trim()
    if (text && text !== 'null' && text !== 'undefined') return text
  }
  return ''
}

/**
 * Android/iOS rehberlerinde isim farklı alanlarda gelebilir. Öncelik:
 * displayName → name.display → givenName + familyName → diğer alanlar → numara.
 */
export function contactDisplayName(item: unknown, phone = '', email = ''): string {
  const source = (item ?? {}) as Record<string, any>
  const name = (source.name ?? {}) as Record<string, any>

  const direct = firstText(source.displayName, name.display, name.displayName, name.formatted)
  if (direct) return direct

  const given = firstText(name.given, name.givenName, source.givenName)
  const family = firstText(name.family, name.familyName, source.familyName)
  const composed = [given, family].filter(Boolean).join(' ').trim()
  if (composed) return composed

  const middle = firstText(name.middle, name.middleName, source.middleName)
  const withMiddle = [given, middle, family].filter(Boolean).join(' ').trim()
  if (withMiddle) return withMiddle

  return firstText(
    source.nickname,
    name.nickname,
    source.organization?.company,
    source.company,
    phone,
    email,
  )
}

function parseVcf(text: string): Contact[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, '')
  const blocks = unfolded.split(/BEGIN:VCARD/i).slice(1)
  const now = new Date().toISOString()

  return blocks
    .map((rawBlock, index) => {
      const block = rawBlock.split(/END:VCARD/i)[0] ?? ''
      const properties: Record<string, string[]> = {}
      block.split(/\r?\n/).forEach((line) => {
        const separator = line.indexOf(':')
        if (separator < 1) return
        const key = line.slice(0, separator).split(';')[0]?.toUpperCase() ?? ''
        const value = line.slice(separator + 1).trim()
        if (!key || !value) return
        properties[key] ??= []
        properties[key].push(value)
      })

      // vCard N alanı: family;given;middle;prefix;suffix
      const [family = '', given = '', middle = ''] = (properties.N?.[0] ?? '').split(';')
      const composedName = [given, middle, family].filter(Boolean).join(' ').trim()
      const phone = properties.TEL?.[0]?.trim() ?? ''
      const email = properties.EMAIL?.[0]?.trim() ?? ''
      // Adı olmayan gerçek kayıtlarda numara/e-posta görünen ad olur; uydurma ad üretilmez.
      const name = firstText(properties.FN?.[0], composedName, phone, email)
      const photo = (properties.PHOTO?.[0] ?? '').replace(/\s/g, '')
      const avatarUrl = photo
        ? photo.startsWith('data:')
          ? photo
          : `data:image/jpeg;base64,${photo}`
        : avatarDataUrl(name, `vcf-${index}-${phone || email || name}`)

      return { id: uid('contact'), name, phone, email, avatarUrl, source: 'device' as const, createdAt: now }
    })
    .filter((contact) => Boolean(contact.name || contact.phone || contact.email))
}

function pickVcfFile(): Promise<Contact[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.vcf,.vcard,text/vcard,text/x-vcard'
    input.className = 'hidden'
    let settled = false
    const finish = (contacts: Contact[]) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(contacts)
    }
    input.addEventListener('change', async () => {
      const file = input.files?.[0]
      if (!file) return finish([])
      try {
        finish(parseVcf(await file.text()))
      } catch {
        finish([])
      }
    })
    input.addEventListener('cancel', () => finish([]))
    document.body.appendChild(input)
    input.click()
  })
}

/** Rehber izni durumunu ayırt edilebilir hale getirir. */
export type ContactsPermission = 'granted' | 'denied' | 'failed'

export async function ensureContactsPermission(request = false): Promise<ContactsPermission> {
  if (!Capacitor.isNativePlatform()) return 'failed'
  try {
    const current = await Contacts.checkPermissions()
    if (current.contacts === 'granted') return 'granted'
    // İzin yalnızca ilk açılış izin akışında veya kullanıcı "İzin Ver / Yenile"
    // düğmesine bastığında istenir; kişi ekleme/içe aktarma sırasında sorulmaz.
    if (!request) return 'denied'
    const status = await Contacts.requestPermissions()
    return status.contacts === 'granted' ? 'granted' : 'denied'
  } catch {
    // İzin isteği reddedildiğinde (veya sistem engellediğinde) yeniden dene
    // uyarısının görünmesi için 'denied' olarak işaretle.
    return 'denied'
  }
}

export async function importDeviceContacts(defaultDialCode = '', requestPermission = false): Promise<Contact[]> {
  if (!Capacitor.isNativePlatform()) return pickVcfFile()

  const permission = await ensureContactsPermission(requestPermission)
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'contacts_denied' : 'contacts_failed')

  let result
  try {
    result = await Contacts.getContacts({
      // Görsel olmadan okumak büyük rehberlerde çok daha hızlı ve güvenilirdir.
      projection: { name: true, phones: true, emails: true, image: false },
    })
  } catch (error) {
    throw new Error(error instanceof Error ? `contacts_failed: ${error.message}` : 'contacts_failed')
  }
  const now = new Date().toISOString()

  // Cihaz rehberinden gelen kayıtları E.164 telefon / küçük harf e-posta ile birleştir.
  // Aynı telefon/e-posta birden fazla kayıtta varsa (ör. SIM + Google hesabı) tek kayıta indir.
  const seenPhone = new Set<string>()
  const seenEmail = new Set<string>()
  const merged: Contact[] = []

  for (const item of result.contacts ?? []) {
    const phone = normalizePhone(item.phones?.find((entry) => entry.number)?.number?.trim() ?? '', defaultDialCode)
    const email = normalizeEmail(item.emails?.find((entry) => entry.address)?.address?.trim() ?? '')
    const name = contactDisplayName(item, phone, email)

    // Birincil anahtar: telefon (E.164), yoksa e-posta, yoksa isim
    const key = phone || email || name.toLocaleLowerCase()
    if (!key) continue

    // Zaten bu telefon/e-posta ile kayıt varsa atla
    if (phone && seenPhone.has(phone)) continue
    if (email && seenEmail.has(email)) continue

    const base64 = item.image?.base64String
    const avatarUrl = base64
      ? base64.startsWith('data:')
        ? base64
        : `data:image/jpeg;base64,${base64}`
      : avatarDataUrl(name, item.contactId)

    const contact: Contact = {
      id: uid('contact'),
      name,
      phone,
      email,
      avatarUrl,
      source: 'device' as const,
      createdAt: now,
    }

    if (phone) seenPhone.add(phone)
    if (email) seenEmail.add(email)
    merged.push(contact)
  }

  return merged.filter((contact) => Boolean(contact.phone || contact.email || contact.name))
}

export async function createDeviceContact(contact: Pick<Contact, 'name' | 'phone' | 'email'>): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  const permission = await ensureContactsPermission()
  if (permission !== 'granted') throw new Error(permission === 'denied' ? 'contacts_denied' : 'contacts_failed')
  await Contacts.createContact({
    contact: {
      name: { given: contact.name },
      phones: contact.phone
        ? [{ type: PhoneType.Mobile, label: 'mobile', number: contact.phone, isPrimary: true }]
        : [],
      emails: contact.email
        ? [{ type: EmailType.Home, label: 'home', address: contact.email, isPrimary: true }]
        : [],
    },
  })
}
