import { Capacitor } from '@capacitor/core'
import { NativeBiometric } from '@capgo/capacitor-native-biometric'
import { PrivacyScreen } from '@capacitor-community/privacy-screen'
import { useSyncExternalStore } from 'react'
import { secureGet, secureSet } from './secureStore'

export interface SecurityPrefs {
  /** Uygulama kilidi açık/kapalı. Varsayılan kapalı; kullanıcı Ayarlar'dan açar. */
  appLock: boolean
  /** Mobil cihazlarda biyometrik doğrulama (PIN/Pattern yedeğiyle). */
  biometric: boolean
  /** Arka plana dönünce otomatik kilit (dakika). 0 = hemen. */
  autoLockMinutes: number
  /** Ekran görüntüsü / recents gizliliği (Android FLAG_SECURE). */
  privacyScreen: boolean
  /** Uçtan uca mesaj şifreleme. */
  e2ee: boolean
}

const PREFS_KEY = 'kaytom_security_prefs'
const PIN_KEY = 'kaytom_pin_hash'
const BIOMETRIC_SERVER = 'kaytom.app'

const defaultPrefs = (): SecurityPrefs => ({
  appLock: false,
  biometric: true,
  autoLockMinutes: 1,
  privacyScreen: true,
  e2ee: true,
})

function loadPrefs(): SecurityPrefs {
  const base = defaultPrefs()
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<SecurityPrefs>
    return {
      appLock: typeof parsed.appLock === 'boolean' ? parsed.appLock : base.appLock,
      biometric: typeof parsed.biometric === 'boolean' ? parsed.biometric : base.biometric,
      autoLockMinutes: typeof parsed.autoLockMinutes === 'number' ? parsed.autoLockMinutes : base.autoLockMinutes,
      privacyScreen: typeof parsed.privacyScreen === 'boolean' ? parsed.privacyScreen : base.privacyScreen,
      e2ee: typeof parsed.e2ee === 'boolean' ? parsed.e2ee : base.e2ee,
    }
  } catch {
    return base
  }
}

let prefs = loadPrefs()
const prefsListeners = new Set<() => void>()

export function useSecurityPrefs(): SecurityPrefs {
  return useSyncExternalStore(
    (listener) => { prefsListeners.add(listener); return () => { prefsListeners.delete(listener) } },
    () => prefs,
    () => prefs,
  )
}

export function getSecurityPrefs(): SecurityPrefs {
  return prefs
}

export function setSecurityPrefs(patch: Partial<SecurityPrefs>): void {
  prefs = { ...prefs, ...patch }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch { /* storage kapalı */ }
  prefsListeners.forEach((listener) => listener())
  void applyPrivacySettings()
}

let locked = prefs.appLock
const listeners = new Set<() => void>()

export function isAppLocked(): boolean {
  return locked
}

export function lockApp(): void {
  if (!prefs.appLock) return
  locked = true
  listeners.forEach((listener) => listener())
}

export function unlockApp(): void {
  locked = false
  listeners.forEach((listener) => listener())
}

export function useAppLock(): boolean {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    () => locked,
    () => locked,
  )
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

async function derivePin(pin: string, salt: Uint8Array): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations: 120_000 },
    material,
    256,
  )
  return bytesToBase64(new Uint8Array(bits))
}

export async function hasPin(): Promise<boolean> {
  return Boolean(await secureGet(PIN_KEY))
}

export async function setPin(pin: string): Promise<boolean> {
  if (!/^\d{4,12}$/.test(pin)) return false
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const hash = await derivePin(pin, salt)
  const ok = await secureSet(PIN_KEY, `${bytesToBase64(salt)}:${hash}`)
  if (ok) unlockApp()
  return ok
}

export async function verifyPin(pin: string): Promise<boolean> {
  const stored = await secureGet(PIN_KEY)
  if (!stored || !stored.includes(':')) return false
  const [saltValue, expected] = stored.split(':')
  const hash = await derivePin(pin, base64ToBytes(saltValue))
  return constantTimeEqual(hash, expected)
}

/** PIN karşılaştırmasında zaman yan kanalını önler. */
function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let index = 0; index < a.length; index += 1) {
    difference |= a.charCodeAt(index) ^ b.charCodeAt(index)
  }
  return difference === 0
}

export async function clearPin(): Promise<void> {
  await secureSet(PIN_KEY, '')
  locked = false
  listeners.forEach((listener) => listener())
}

export async function isBiometricAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const result = await NativeBiometric.isAvailable({ useFallback: true })
    return Boolean(result.isAvailable)
  } catch {
    return false
  }
}

/** Biyometrik doğrulama + native credential okumasıyla kilidi açar. */
export async function unlockWithBiometric(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    await NativeBiometric.verifyIdentity({
      reason: 'KAYTOM uygulamasının kilidini açmak için kimliğinizi doğrulayın.',
      title: 'KAYTOM Kilit Açma',
      subtitle: 'Biyometrik doğrulama',
      negativeButtonText: 'İptal',
      useFallback: true,
    })
    await NativeBiometric.getCredentials({ server: BIOMETRIC_SERVER })
    unlockApp()
    return true
  } catch {
    return false
  }
}

/** Kilit açıldığında biyometrik anahtarı kaydeder (sonraki açılışta doğrulama için). */
export async function registerBiometricCredential(pin: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    await NativeBiometric.setCredentials({
      username: 'kaytom-user',
      password: pin,
      server: BIOMETRIC_SERVER,
    })
    return true
  } catch {
    return false
  }
}

export async function applyPrivacySettings(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      if (prefs.privacyScreen) await PrivacyScreen.enable()
      else await PrivacyScreen.disable()
    } catch { /* plugin yoksa yoksay */ }
  }
  const bridge = (typeof window !== 'undefined'
    ? (window as unknown as { kaytomSecure?: { setContentProtection?: (value: boolean) => Promise<boolean> } }).kaytomSecure
    : undefined)
  try { await bridge?.setContentProtection?.(prefs.privacyScreen) } catch { /* masaüstü değil */ }
}

/** Uygulama arka planken döndüğünde kilitleme zamanlayıcısını yönetir. */
export function startAutoLockWatcher(): () => void {
  let timer: number | null = null
  const onVisibility = () => {
    if (document.visibilityState === 'visible') {
      if (timer) window.clearTimeout(timer)
      timer = null
      return
    }
    if (!prefs.appLock) return
    const delay = prefs.autoLockMinutes * 60_000
    if (delay === 0) return lockApp()
    timer = window.setTimeout(() => lockApp(), delay)
  }
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    if (timer) window.clearTimeout(timer)
  }
}
