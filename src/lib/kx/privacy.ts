import { phoneDigits } from '../phone'
import { contactPhones, isContactPhone } from './env'
import { getKxPrefs, type Visibility } from './prefs'
import { PersistedStore } from './store'
import { registerKxHandler, sendKx } from './transport'

export type PrivacyField = 'lastSeen' | 'online' | 'photo' | 'readReceipts'

type PeerPrivacy = Record<PrivacyField, Visibility>

/** Kişilerin bize bildirdiği gizlilik tercihleri (numara rakamları -> tercih). */
export const peerPrivacyStore = new PersistedStore<Record<string, PeerPrivacy>>('peerprivacy', () => ({}), (raw) =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {},
)

/** Bu kişinin ayarlarına göre alanı görebilir miyiz? Paket gelmediyse varsayılan: görünür. */
export function canSeePeer(phone: string | undefined, field: PrivacyField): boolean {
  if (!phone) return true
  const entry = peerPrivacyStore.get()[phoneDigits(phone)]
  if (!entry) return true
  return entry[field] !== 'nobody'
}

/** Kendi tercihimize göre bu kişiye (alıcıya) alan paylaşılır mı? */
export function allowsShareWith(field: PrivacyField, phone: string): boolean {
  const value = getKxPrefs().privacy[field]
  if (value === 'everyone') return true
  if (value === 'nobody') return false
  return isContactPhone(phone)
}

function snapshot(): PeerPrivacy {
  const { lastSeen, online, photo, readReceipts } = getKxPrefs().privacy
  return { lastSeen, online, photo, readReceipts }
}

const DEFAULT_SIGNATURE = JSON.stringify({ lastSeen: 'everyone', online: 'everyone', photo: 'everyone', readReceipts: 'everyone' })
const sentSignatures = new Map<string, string>()

/** Gizlilik tercihlerini henüz güncel haliyle almamış kişilere gönderir. */
export function syncPrivacyToContacts(): void {
  const current = snapshot()
  const signature = JSON.stringify(current)
  const pending = contactPhones().filter((phone) => {
    const key = phoneDigits(phone)
    const previous = sentSignatures.get(key)
    if (previous === signature) return false
    if (previous === undefined && signature === DEFAULT_SIGNATURE) return false
    return true
  })
  if (pending.length === 0) return
  pending.forEach((phone) => sentSignatures.set(phoneDigits(phone), signature))
  void sendKx(pending, 'privacy', current)
}

export function registerPrivacyHandlers(): () => void {
  return registerKxHandler('privacy', (data, envelope) => {
    const phone = envelope.from.phone
    if (!phone || !data) return
    const valid = (value: unknown): Visibility => (value === 'nobody' || value === 'contacts' ? value : 'everyone')
    const entry: PeerPrivacy = {
      lastSeen: valid(data.lastSeen),
      online: valid(data.online),
      photo: valid(data.photo),
      readReceipts: valid(data.readReceipts),
    }
    peerPrivacyStore.set((previous) => ({ ...previous, [phoneDigits(phone)]: entry }))
  })
}
