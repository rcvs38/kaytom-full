import { clearLocalBackendData } from '../localBackend'
import { clearOwnPhone } from '../ownPhone'
import { canonicalPeerPhone, samePhone } from '../peerTargets'
import { secureGet, secureRemove, secureSet } from '../secureStore'
import { supabase } from '../supabase'
import { uuid } from '../utils'
import { contactPhones, getKxApp, ownName, ownPhoneNow } from './env'
import { tomkayIdForPhone } from '../tomkayCrypto'
import { clearAllKxBlobs } from './media'
import { getKxPrefs, patchKxPrefs } from './prefs'
import { hashSecret, verifySecret } from './secret'
import { PersistedStore, wipeAllStores } from './store'
import { registerKxHandler, sendKx } from './transport'

const CHAT_LOCK_KEY = 'kx_chatlock_secret'
const TWO_STEP_KEY = 'kx_twostep_secret'
const SESSION_OK_KEY = 'kaytom_kx_2sv_ok'
export const TWO_STEP_RESET_DAYS = 7

/* -------------------------------------------------------------------------- */
/* Güvenlik günlüğü                                                            */
/* -------------------------------------------------------------------------- */

export interface SecurityEvent {
  id: string
  at: string
  type:
    | 'two_step_on'
    | 'two_step_off'
    | 'two_step_pin_changed'
    | 'chat_lock_set'
    | 'device_linked'
    | 'device_removed'
    | 'number_changed'
    | 'contact_number_changed'
    | 'contact_deleted_account'
    | 'link_request_rejected'
    | 'device_revoked'
    | 'device_revoked_all'
  detail: string
}

export const securityLogStore = new PersistedStore<SecurityEvent[]>('seclog', () => [], (raw) =>
  Array.isArray(raw) ? (raw as SecurityEvent[]).slice(0, 100) : [],
)

export function logSecurity(type: SecurityEvent['type'], detail = ''): void {
  securityLogStore.set((previous) => [{ id: uuid(), at: new Date().toISOString(), type, detail }, ...previous].slice(0, 100))
  if (getKxPrefs().account.securityNotifications) {
    window.dispatchEvent(new CustomEvent('kaytom:security-event', { detail: { type, detail } }))
  }
}

/* -------------------------------------------------------------------------- */
/* Sohbet kilidi parolası                                                      */
/* -------------------------------------------------------------------------- */

export async function setChatLockSecret(secret: string): Promise<boolean> {
  if (secret.length < 4) return false
  const ok = await secureSet(CHAT_LOCK_KEY, await hashSecret(secret))
  if (ok) {
    patchKxPrefs('account', { chatLockSecretSet: true })
    logSecurity('chat_lock_set')
  }
  return ok
}

export async function verifyChatLockSecret(secret: string): Promise<boolean> {
  const stored = await secureGet(CHAT_LOCK_KEY)
  if (!stored) return false
  return verifySecret(secret, stored)
}

export async function clearChatLockSecret(): Promise<void> {
  await secureRemove(CHAT_LOCK_KEY)
  patchKxPrefs('account', { chatLockSecretSet: false })
}

/* -------------------------------------------------------------------------- */
/* İki adımlı doğrulama (6 haneli PIN)                                         */
/* -------------------------------------------------------------------------- */

export const TWO_STEP_PIN = /^\d{6}$/

export async function enableTwoStep(pin: string, email = ''): Promise<boolean> {
  if (!TWO_STEP_PIN.test(pin)) return false
  const ok = await secureSet(TWO_STEP_KEY, await hashSecret(pin))
  if (!ok) return false
  patchKxPrefs('account', { twoStepEnabled: true, twoStepEmail: email.trim(), twoStepResetRequestedAt: 0 })
  markTwoStepVerified()
  logSecurity('two_step_on')
  return true
}

export async function verifyTwoStep(pin: string): Promise<boolean> {
  const stored = await secureGet(TWO_STEP_KEY)
  if (!stored) return false
  const ok = await verifySecret(pin, stored)
  if (ok) markTwoStepVerified()
  return ok
}

export async function changeTwoStepPin(oldPin: string, newPin: string): Promise<boolean> {
  if (!TWO_STEP_PIN.test(newPin) || !(await verifyTwoStep(oldPin))) return false
  const ok = await secureSet(TWO_STEP_KEY, await hashSecret(newPin))
  if (ok) logSecurity('two_step_pin_changed')
  return ok
}

export async function disableTwoStep(pin: string): Promise<boolean> {
  if (!(await verifyTwoStep(pin))) return false
  await secureRemove(TWO_STEP_KEY)
  patchKxPrefs('account', { twoStepEnabled: false, twoStepEmail: '', twoStepResetRequestedAt: 0 })
  logSecurity('two_step_off')
  return true
}

/** PIN unutulduysa: 7 gün bekledikten sonra doğrulama kapatılabilir. */
export function requestTwoStepReset(): void {
  if (!getKxPrefs().account.twoStepResetRequestedAt) {
    patchKxPrefs('account', { twoStepResetRequestedAt: Date.now() })
  }
}

export function twoStepResetRemainingMs(): number {
  const at = getKxPrefs().account.twoStepResetRequestedAt
  if (!at) return Number.POSITIVE_INFINITY
  return Math.max(0, at + TWO_STEP_RESET_DAYS * 86_400_000 - Date.now())
}

export async function completeTwoStepReset(): Promise<boolean> {
  if (twoStepResetRemainingMs() > 0) return false
  await secureRemove(TWO_STEP_KEY)
  patchKxPrefs('account', { twoStepEnabled: false, twoStepEmail: '', twoStepResetRequestedAt: 0 })
  logSecurity('two_step_off', 'reset')
  markTwoStepVerified()
  return true
}

/** PIN doğrulaması bu süre boyunca (7 gün) tekrar istenmez; çıkış yapınca sıfırlanır. */
const TWO_STEP_REMEMBER_MS = TWO_STEP_RESET_DAYS * 86_400_000

export function markTwoStepVerified(): void {
  try {
    localStorage.setItem(SESSION_OK_KEY, String(Date.now()))
  } catch {
    /* depolama yok */
  }
}

export function clearTwoStepSession(): void {
  try {
    localStorage.removeItem(SESSION_OK_KEY)
  } catch {
    /* yoksay */
  }
}

export function isTwoStepSessionVerified(): boolean {
  try {
    const at = Number(localStorage.getItem(SESSION_OK_KEY) ?? 0)
    return Number.isFinite(at) && Date.now() - at < TWO_STEP_REMEMBER_MS
  } catch {
    return true
  }
}

/* -------------------------------------------------------------------------- */
/* Numara değiştirme ve hesap silme                                            */
/* -------------------------------------------------------------------------- */

export async function changeOwnNumber(rawPhone: string): Promise<string> {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  const previous = ownPhoneNow()
  const next = canonicalPeerPhone(rawPhone, previous)
  if (!next) throw new Error('invalid_phone')
  if (previous && samePhone(next, previous)) throw new Error('same_phone')
  const recipients = contactPhones()
  // Kişiler yeni numarayı eski kimlikle gönderilen pakete bakarak güncelleyebilsin.
  await sendKx(recipients, 'number_changed', { oldPhone: previous, newPhone: next, name: ownName() })
  await new Promise((resolve) => window.setTimeout(resolve, 600))
  await app.setOwnPhoneNumber(next)
  await app.setTomkayServer(app.tomkayServerUrl)
  logSecurity('number_changed', next)
  return next
}

export async function deleteAccountEverywhere(): Promise<void> {
  const app = getKxApp()
  const phone = ownPhoneNow()
  await sendKx(contactPhones(), 'account_deleted', { phone, name: ownName() })
  await new Promise((resolve) => window.setTimeout(resolve, 800))
  try {
    await app?.signOut()
  } catch {
    /* oturum zaten kapalı */
  }
  clearLocalBackendData()
  clearOwnPhone()
  wipeAllStores()
  await clearAllKxBlobs()
  await Promise.all([secureRemove(CHAT_LOCK_KEY), secureRemove(TWO_STEP_KEY)])
  const databases = ['kaytom-local-media', 'kaytom-kx-media']
  await Promise.all(
    databases.map(
      (name) =>
        new Promise<void>((resolve) => {
          try {
            const request = indexedDB.deleteDatabase(name)
            request.onsuccess = () => resolve()
            request.onerror = () => resolve()
            request.onblocked = () => resolve()
          } catch {
            resolve()
          }
        }),
    ),
  )
  try {
    localStorage.clear()
    sessionStorage.clear()
  } catch {
    /* yoksay */
  }
  window.location.reload()
}

/** Kişilerden gelen numara değişikliği ve hesap silme bildirimlerini işler. */
export function registerAccountHandlers(): () => void {
  const offNumber = registerKxHandler('number_changed', (data, envelope) => {
    const app = getKxApp()
    const oldPhone = String(data?.oldPhone ?? envelope.from.phone ?? '')
    const newPhone = canonicalPeerPhone(String(data?.newPhone ?? ''), ownPhoneNow())
    if (!app || !oldPhone || !newPhone) return
    const contact = app.contacts.find((item) => item.phone && samePhone(item.phone, oldPhone))
    if (!contact) return
    void (async () => {
      await supabase.from('contacts').update({ phone: newPhone }).eq('id', contact.id)
      const user = app.users.find((item) => item.phone && samePhone(item.phone, oldPhone))
      if (user) await supabase.from('profiles').update({ phone: newPhone }).eq('id', user.id)
      await app.refresh()
      logSecurity('contact_number_changed', `${contact.name}|${newPhone}`)
    })()
  })
  const offDeleted = registerKxHandler('account_deleted', (data, envelope) => {
    logSecurity('contact_deleted_account', String(data?.name ?? envelope.from.name ?? envelope.from.phone))
  })
  const offDeviceRevoke = registerKxHandler('device_revoke', async (_data, envelope) => {
    const app = getKxApp()
    if (!app) return
    // Sunucudan gelen cihaz iptali sinyali: oturumu kapat ve anahtarları yenile
    logSecurity('device_revoked', String(envelope.from.name ?? envelope.from.phone))
    // Kullanıcıya bildir
    window.dispatchEvent(new CustomEvent('kaytom:device-revoked', { detail: { from: envelope.from } }))
    // Uygulamayı yeniden başlat (anahtarlar yenilenecek)
    window.setTimeout(() => window.location.reload(), 1500)
  })
  return () => {
    offNumber()
    offDeleted()
    offDeviceRevoke()
  }
}

/** Tüm bağlı cihazları iptal eder ve yeni anahtar çifti üretir. */
export async function revokeAllDevicesAndRotateKeys(): Promise<void> {
  const app = getKxApp()
  if (!app) return
  const phone = ownPhoneNow()
  // 1. Bağlı cihazlara iptal sinyali gönder
  const targets = contactPhones()
  if (targets.length > 0) {
    await sendKx(targets, 'device_revoke', { reason: 'user_revoked' }, { allowSelf: true })
  }
  // 2. Yerel Tomkay kimliğini sil (yeni anahtar çifti için)
  const id = await tomkayIdForPhone(phone)
  try {
    localStorage.removeItem(`kaytom_tomkay_identity_v1_${id}`)
  } catch { /* ignore */ }
  // 3. Eşleştirilmiş cihazları temizle
  const { primaryStore } = await import('./devices')
  primaryStore.set({ linked: [], pairing: null })
  // 4. Güvenlik logla
  logSecurity('device_revoked_all', 'user_initiated')
  // 5. Uygulamayı yeniden başlat (yeni kimlik oluşturulacak)
  window.setTimeout(() => window.location.reload(), 1500)
}
