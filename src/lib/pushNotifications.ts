/**
 * Android FCM köprüsü. Firebase yapılandırması yoksa (google-services.json)
 * hiçbir şey yapmaz; uygulama yerel/offline modda normal çalışmaya devam eder.
 *
 * Gelen yüksek öncelikli veri mesajı:
 * - Uygulama kapalıyken native servis tam ekran arama bildirimini gösterir.
 * - Uygulama açıkken olay JS'e iletilir, Tomkay bağlantısı hemen yenilenir
 *   ve şifreli davet kuyruktan alınarak mevcut arama ekranına düşer.
 */

import { App } from '@capacitor/app'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { recordDiagnostic } from './diagnostics'
import { registerFcmToken, wakeTomkay } from './tomkayRelay'

export const PUSH_EVENT = 'kaytom:push'

interface KaytomPushPlugin {
  isAvailable(): Promise<{ available?: boolean }>
  getToken(): Promise<{ token?: string }>
  consumePending(): Promise<Record<string, unknown> | null>
  addListener(eventName: 'pushEvent', listener: (data: Record<string, unknown>) => void): Promise<{ remove: () => void }>
}

const plugin = registerPlugin<KaytomPushPlugin>('KaytomPush')
let started = false
let availability: boolean | null = null
let cleanups: Array<() => void> = []

/**
 * FCM bu derlemede kullanılabilir mi? (google-services.json yoksa false.)
 * false dönerse uygulama boştayken aramaları WebSocket ile almak zorundadır;
 * bu yüzden çağıran taraf sessiz ön plan servisini açar.
 */
export async function isPushAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  if (availability !== null) return availability
  const info = await plugin.isAvailable().catch(() => ({ available: false }))
  availability = Boolean(info.available)
  return availability
}

function routePush(payload: Record<string, unknown> | null | undefined): void {
  if (!payload || Object.keys(payload).length === 0) return
  recordDiagnostic('system', {
    event: 'push',
    kind: String(payload.kind ?? ''),
    type: String(payload.type ?? ''),
    callId: String(payload.callId ?? ''),
    fromName: String(payload.fromName ?? ''),
    fromPhone: String(payload.fromPhone ?? ''),
  })
  window.dispatchEvent(new CustomEvent(PUSH_EVENT, { detail: payload }))
  wakeTomkay()
}

async function consumePending(): Promise<void> {
  const pending = await plugin.consumePending().catch(() => null)
  routePush(pending)
}

/**
 * FCM jetonunu sessizce tazeler: uygulama ön plana geldiğinde veya ağ
 * değiştiğinde jeton döndürmüş olabilir. Yeni jeton röleye kaydedilir ve
 * bekleyen WebSocket bağlantısı uyandırılır.
 */
export async function refreshPushRegistration(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  const tokenInfo: { token?: string } = await plugin.getToken().catch(() => ({}))
  if (tokenInfo.token) registerFcmToken(tokenInfo.token)
  wakeTomkay()
}

export async function startPushNotifications(): Promise<boolean> {
  if (started || !Capacitor.isNativePlatform()) return false
  // Bildirim izni ilk açılış izin sırasında (mikrofon → kamera → konum →
  // rehber → bildirim) zaten istenir; burada ikinci bir dialog açılmaz.
  const available = await isPushAvailable()
  if (!available) return false

  started = true
  const pushListener = await plugin.addListener('pushEvent', (data) => routePush(data))
  cleanups.push(() => pushListener.remove())

  const tokenInfo: { token?: string } = await plugin.getToken().catch(() => ({}))
  if (tokenInfo.token) registerFcmToken(tokenInfo.token)

  await consumePending()
  const appHandle = await App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) {
      // Ön plana dönüşte bekleyen push'u işle, jetonu ve WS bağlantısını tazele.
      void consumePending()
      void refreshPushRegistration()
    }
  })
  cleanups.push(() => void appHandle.remove())
  return true
}

export function stopPushNotifications(): void {
  cleanups.forEach((cleanup) => cleanup())
  cleanups = []
  started = false
}
