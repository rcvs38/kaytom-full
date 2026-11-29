import { Capacitor } from '@capacitor/core'
import { SecureStoragePlugin } from 'capacitor-secure-storage-plugin'

/**
 * Cihaz içi güvenli depolama.
 * - Android/iOS: Android Keystore / iOS Keychain (capacitor-secure-storage-plugin)
 * - Windows/macOS: Electron safeStorage (DPAPI / Keychain) + IPC
 * - Tarayıcı: güvenli depolama olmadığı için yalnızca yerel yedek (geliştirme)
 */
interface ElectronSecureBridge {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<boolean>
  remove(key: string): Promise<boolean>
}

function desktopBridge(): ElectronSecureBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as unknown as { kaytomSecure?: ElectronSecureBridge }).kaytomSecure
  return bridge && typeof bridge.get === 'function' ? bridge : null
}

const LEGACY_PREFIX = 'kaytom_secure_'

export async function secureGet(key: string): Promise<string | null> {
  const desktop = desktopBridge()
  if (desktop) {
    try { return await desktop.get(key) } catch { return null }
  }
  if (Capacitor.isNativePlatform()) {
    try {
      const { value } = await SecureStoragePlugin.get({ key })
      return value
    } catch {
      return null
    }
  }
  try { return localStorage.getItem(LEGACY_PREFIX + key) } catch { return null }
}

export async function secureSet(key: string, value: string): Promise<boolean> {
  const desktop = desktopBridge()
  if (desktop) return desktop.set(key, value)
  if (Capacitor.isNativePlatform()) {
    try {
      const { value: ok } = await SecureStoragePlugin.set({ key, value })
      return ok
    } catch {
      return false
    }
  }
  try { localStorage.setItem(LEGACY_PREFIX + key, value); return true } catch { return false }
}

export async function secureRemove(key: string): Promise<boolean> {
  const desktop = desktopBridge()
  if (desktop) return desktop.remove(key)
  if (Capacitor.isNativePlatform()) {
    try {
      const { value: ok } = await SecureStoragePlugin.remove({ key })
      return ok
    } catch {
      return false
    }
  }
  try { localStorage.removeItem(LEGACY_PREFIX + key); return true } catch { return false }
}

export async function secureStorageBackend(): Promise<string> {
  if (desktopBridge()) return 'electron-safeStorage'
  if (Capacitor.isNativePlatform()) {
    try {
      const { value } = await SecureStoragePlugin.getPlatform()
      return `native-${value}`
    } catch {
      return 'native'
    }
  }
  return 'browser-fallback'
}
