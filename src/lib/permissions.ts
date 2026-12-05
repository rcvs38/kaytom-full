import { Capacitor, registerPlugin } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import { ensureContactsPermission } from './contacts'
import { requestNotificationPermission } from './notifications'

export type StartupPermission = 'microphone' | 'camera' | 'location' | 'contacts'

interface PermissionResult {
  granted: boolean
  permissions?: Record<string, boolean>
}

interface KaytomPermissionsPlugin {
  request(options: { permissions: StartupPermission[] }): Promise<PermissionResult>
  check(options: { permissions: StartupPermission[] }): Promise<PermissionResult>
  /** Android hoparlör/kulaklık ses çıkışını arama için açar. */
  speaker(options: { enabled: boolean }): Promise<void>
  /** Arama başında/sonunda ses odağı ve Bluetooth SCO yönetimi. */
  callAudio(options: { enabled: boolean }): Promise<void>
  /** Sinyal soketlerini Doze'da uyutmayan öncelikli servis. */
  startCallService(): Promise<void>
  stopCallService(): Promise<void>
  batteryOptimization(): Promise<void>
  showIncomingCall(options: { callId: string; caller: string; video: boolean }): Promise<void>
  hideIncomingCall(): Promise<void>
  /** Android 14+ tam ekran arama izni; gerekmiyorsa settings ekranı açabilir. */
  fullScreenIntentAccess(): Promise<{ required?: boolean; allowed?: boolean; canOpenSettings?: boolean }>
  fullScreenIntentStatus(): Promise<{ allowed?: boolean }>
}

const nativePermissions = registerPlugin<KaytomPermissionsPlugin>('KaytomPermissions')

const REQUESTED_KEY = 'kaytom_startup_permissions_v1'
const BATTERY_KEY = 'kaytom_battery_optimization_requested_v1'
const FS_INTENT_KEY = 'kaytom_full_screen_intent_requested_v1'

/** Rehber izni verildiğinde otomatik içe aktarmayı yeniden tetiklemek için kullanılır. */
export const CONTACTS_PERMISSION_EVENT = 'kaytom_contacts_permission_ready'

export async function requestPermission(permission: StartupPermission): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  try {
    const result = await nativePermissions.request({ permissions: [permission] })
    return result.granted
  } catch {
    return false
  }
}

export async function requestLocationPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  try {
    const current = await Geolocation.checkPermissions()
    if (current.location === 'granted') return true
    const result = await Geolocation.requestPermissions()
    return result.location === 'granted' || result.coarseLocation === 'granted'
  } catch {
    return false
  }
}

/** Sesli arama yalnızca mikrofon, görüntülü arama mikrofon + kamera ister. */
export type CallPermissionKind = 'audio' | 'video'

export async function hasCallPermissions(kind: CallPermissionKind = 'video'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  const permissions: StartupPermission[] = kind === 'video' ? ['microphone', 'camera'] : ['microphone']
  try {
    const result = await nativePermissions.check({ permissions })
    return result.granted
  } catch {
    return true
  }
}

/** Arama öncesi izinler kaybedildiyse tekrar ister; başarılıysa dialog göstermez. */
export async function ensureCallPermissions(kind: CallPermissionKind = 'video'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  if (await hasCallPermissions(kind)) return true
  const microphone = await requestPermission('microphone')
  if (!microphone) return false
  if (kind === 'video') return requestPermission('camera')
  return true
}

async function requestBatteryOptimizationOnce(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    if (localStorage.getItem(BATTERY_KEY) === '1') return
  } catch {
    /* storage unavailable */
  }
  try {
    await nativePermissions.batteryOptimization()
    localStorage.setItem(BATTERY_KEY, '1')
  } catch {
    /* kullanıcı reddettiyse tekrar sorulmaz */
  }
}

async function requestFullScreenIntentOnce(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    const status = await nativePermissions.fullScreenIntentStatus()
    if (status.allowed) return
  } catch {
    return
  }
  try {
    if (localStorage.getItem(FS_INTENT_KEY) === '1') return
  } catch {
    /* storage unavailable */
  }
  try {
    await nativePermissions.fullScreenIntentAccess()
    localStorage.setItem(FS_INTENT_KEY, '1')
  } catch {
    /* kullanıcı reddettiyse tekrar sorulmaz */
  }
}

/**
 * Ana ekran yüklendikten sonra gerekli izinleri sırayla ister. Rehber veya
 * kişi ekleme sırasında izin dialogu gösterilmez. Mikrofon/kamera verilmediyse
 * "soruldu" işareti yazılmaz; bir sonraki aramada tekrar denenebilir.
 */
export async function requestStartupPermissions(force = false): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  if (!force) {
    try {
      if (localStorage.getItem(REQUESTED_KEY) === '1') return
    } catch {
      /* storage unavailable */
    }
  }

  const microphone = await requestPermission('microphone')
  const camera = await requestPermission('camera')
  await requestLocationPermission()
  const contactsPermission = await ensureContactsPermission(true)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(CONTACTS_PERMISSION_EVENT, {
        detail: { granted: contactsPermission === 'granted' },
      }),
    )
  }
  await requestNotificationPermission()
  await requestBatteryOptimizationOnce()
  await requestFullScreenIntentOnce()

  if (microphone && camera) {
    try {
      localStorage.setItem(REQUESTED_KEY, '1')
    } catch {
      /* storage unavailable */
    }
  }
}

export async function setSpeakerphone(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.speaker({ enabled })
  } catch {
    /* audio routing is optional */
  }
}

export async function setCallAudio(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.callAudio({ enabled })
  } catch {
    /* audio focus is optional */
  }
}

export async function startCallService(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.startCallService()
  } catch {
    /* service is optional on unsupported devices */
  }
}

export async function stopCallService(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.stopCallService()
  } catch {
    /* ignore */
  }
}

export async function showIncomingCallNotification(input: {
  callId: string
  caller: string
  video: boolean
}): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.showIncomingCall(input)
  } catch {
    /* notification is optional */
  }
}

export async function hideIncomingCallNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.hideIncomingCall()
  } catch {
    /* ignore */
  }
}
