import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Android tarafındaki yerel sinyal rölesini başlatır. Telefon↔telefon aynı
 * Wi-Fi çağrıları için gerekir; Electron sürümünde röle zaten ana süreçte açık.
 */
export interface RelayInfo {
  url?: string
  urls?: string[]
  port?: number
}

interface KaytomRelayPlugin {
  start(): Promise<RelayInfo>
  stop(): Promise<void>
  info(): Promise<RelayInfo>
  saveBackgroundCredentials(options: { userId: string; phone: string; relayUrl: string; edPub: string; edPriv: string; xPub: string; xPriv: string; keepalive: boolean; ntfyTopic?: string }): Promise<void>
}

const nativeRelay = registerPlugin<KaytomRelayPlugin>('KaytomRelay')

let started = false
let lastInfo: RelayInfo | null = null

export function getAndroidRelayInfo(): RelayInfo | null {
  return lastInfo
}

export async function startAndroidRelay(): Promise<RelayInfo | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const info = started ? await nativeRelay.info() : await nativeRelay.start()
    if (info?.url) lastInfo = info
    started = true
    return info
  } catch {
    return null
  }
}

export async function stopAndroidRelay(): Promise<void> {
  if (!Capacitor.isNativePlatform() || !started) return
  try {
    await nativeRelay.stop()
  } catch {
    /* relay already stopped */
  }
  started = false
  lastInfo = null
}

/** Tomkay kimlik bilgilerini native arka plan servisine kaydeder. */
export async function saveBackgroundRelayCredentials(
  userId: string,
  phone: string,
  relayUrl: string,
  edPub: string,
  edPriv: string,
  xPub: string,
  xPriv: string,
  keepalive: boolean,
  ntfyTopic?: string
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativeRelay.saveBackgroundCredentials({ userId, phone, relayUrl, edPub, edPriv, xPub, xPriv, keepalive, ntfyTopic })
  } catch {
    /* native eklenti yok veya hata */
  }
}
