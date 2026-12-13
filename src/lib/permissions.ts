import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { Geolocation } from '@capacitor/geolocation'
import { ensureContactsPermission } from './contacts'

export type StartupPermission = 'microphone' | 'camera' | 'location' | 'contacts' | 'bluetooth'

interface PermissionResult {
  granted: boolean
  permissions?: Record<string, boolean>
}

/** Bağlı Bluetooth/kablolu ses çıkış cihazı (kulaklık, araç kiti, hoparlör...). */
export interface AudioOutputDevice {
  id: number
  name: string
  kind: 'bluetooth_a2dp' | 'bluetooth_sco' | 'wired' | 'earpiece' | 'speaker' | 'other'
  address: string
  isBluetooth: boolean
}

/** Aktif ses çıkış cihazı değişikliği (kulaklık bağlandı/koptu, hoparlör açıldı...). */
export interface AudioDeviceChange {
  id: number
  kind: string
}

interface KaytomPermissionsPlugin {
  request(options: { permissions: StartupPermission[] }): Promise<PermissionResult>
  check(options: { permissions: StartupPermission[] }): Promise<PermissionResult>
  /** Android hoparlör/kulaklık ses çıkışını arama için açar. */
  speaker(options: { enabled: boolean }): Promise<void>
  /** Arama başında/sonunda ses odağı ve Bluetooth SCO yönetimi. */
  callAudio(options: { enabled: boolean }): Promise<void>
  /** Bağlı ses çıkış cihazlarını listeler (Bluetooth + kablolu + ahize/hoparlör). */
  getBluetoothDevices(): Promise<{ devices: AudioOutputDevice[] }>
  /** Ses çıkışını seçilen cihaza yönlendirir (-1 = otomatik/sistem). */
  setAudioDevice(options: { id: number }): Promise<void>
  /** Sinyal soketlerini Doze'da uyutmayan öncelikli servis. */
  startCallService(options?: { keepalive?: boolean }): Promise<void>
  stopCallService(): Promise<void>
  batteryOptimization(): Promise<void>
  showIncomingCall(options: { callId: string; caller: string; video: boolean }): Promise<void>
  hideIncomingCall(): Promise<void>
  /** Android 14+ tam ekran arama izni; gerekmiyorsa settings ekranı açabilir. */
  fullScreenIntentAccess(): Promise<{ required?: boolean; allowed?: boolean; canOpenSettings?: boolean }>
  fullScreenIntentStatus(): Promise<{ allowed?: boolean }>
  /** Üreticiye özel arka plan / derin uyku koruma ekranını açar. */
  openAutoStartSettings(): Promise<void>
  /** Kilit ekranında aramayı engelleyen kritik izinlerin durumu. */
  criticalPermissionStatus(): Promise<CriticalPermissionStatus>
  /** Aktif ses çıkış cihazı değişikliği (Bluetooth bağlandı/koptu...). */
  addListener(
    eventName: 'audioDeviceChanged',
    listener: (change: AudioDeviceChange) => void,
  ): Promise<PluginListenerHandle> & PluginListenerHandle
}

interface KaytomNetworkPlugin {
  /** Aktif arama sırasında Wi-Fi + CPU uyku kilitlerini alır. */
  acquireCallLocks(): Promise<{ ok: boolean; wifi?: boolean; wake?: boolean }>
  /** Aktif arama bitince Wi-Fi + CPU uyku kilitlerini serbest bırakır. */
  releaseCallLocks(): Promise<{ ok: boolean }>
}

export interface CriticalPermissionStatus {
  notification: boolean
  battery: boolean
  fullScreenIntent: boolean
  overlay: boolean
  manufacturer: string
}

const nativePermissions = registerPlugin<KaytomPermissionsPlugin>('KaytomPermissions')
const nativeNetwork = registerPlugin<KaytomNetworkPlugin>('KaytomNetwork')

/** Ses çıkış cihazı değiştiğinde JS olayı (KaytomPermissions → audioDeviceChanged). */
export const AUDIO_DEVICE_CHANGE_EVENT = 'kaytom:audio-device-changed'

const REQUESTED_KEY = 'kaytom_startup_permissions_v1'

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
  await requestBluetoothPermission()
  const contactsPermission = await ensureContactsPermission(true)
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(CONTACTS_PERMISSION_EVENT, {
        detail: { granted: contactsPermission === 'granted' },
      }),
    )
  }
  // Bildirim, pil optimizasyonu, tam ekran ve üstte görünme izinleri artık native
  // taraftaki ilk açılış sihirbazı (KaytomPermissionWizard) tarafından sırayla
  // sorulup ilgili sistem ekranı açılıyor; burada tekrar istenirse çift diyalog çıkar.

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

export async function startCallService(keepalive = false): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.startCallService({ keepalive })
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

/** Üreticiye özel "Arka Plan Korumasını Aç" ekranını açar (Samsung/Xiaomi/Huawei/OPPO/vivo). */
export async function openAutoStartSettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.openAutoStartSettings()
  } catch {
    /* üretici ekranı açılamazsa sessizce geç */
  }
}

/** Kilit ekranında aramayı engelleyen kritik izinlerin anlık durumu. */
export async function getCriticalPermissionStatus(): Promise<CriticalPermissionStatus | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return await nativePermissions.criticalPermissionStatus()
  } catch {
    return null
  }
}

/* -------------------------------------------------------------------------- */
/* Bluetooth ses çıkışı ve ağ kilitleri                                        */
/* -------------------------------------------------------------------------- */

/** Android 12+ Bluetooth bağlantı izinlerini ister (BLUETOOTH_CONNECT + SCAN). */
export async function requestBluetoothPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  try {
    const result = await nativePermissions.request({ permissions: ['bluetooth'] })
    return result.granted
  } catch {
    return true // izin istenemediğinde sessizce geç (liste boş döner)
  }
}

/** Bağlı Bluetooth/kablolu ses çıkış cihazlarını listeler. */
export async function getBluetoothDevices(): Promise<AudioOutputDevice[]> {
  if (!Capacitor.isNativePlatform()) return []
  try {
    const result = await nativePermissions.getBluetoothDevices()
    return Array.isArray(result?.devices) ? result.devices : []
  } catch {
    return []
  }
}

/** Ses çıkışını seçilen cihaza yönlendirir (-1 = otomatik/sistem). */
export async function setAudioDevice(id: number): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativePermissions.setAudioDevice({ id })
  } catch {
    /* yönlendirme opsiyonel */
  }
}

/**
 * Aktif ses çıkış cihazı değiştiğinde (Bluetooth bağlandı/koptu, hoparlör
 * açıldı...) dinler. `nativePermissions` plugin olayını window CustomEvent'e
 * taşır; birden çok abone olabilir.
 */
export function onAudioDeviceChanged(listener: (change: AudioDeviceChange) => void): () => void {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<AudioDeviceChange | null>).detail
    if (detail) listener(detail)
  }
  window.addEventListener(AUDIO_DEVICE_CHANGE_EVENT, handler)
  try {
    nativePermissions.addListener('audioDeviceChanged', (change) => {
      window.dispatchEvent(new CustomEvent(AUDIO_DEVICE_CHANGE_EVENT, { detail: change }))
    })
  } catch {
    /* native olay desteklenmiyorsa yalnızca CustomEvent ile yaşar */
  }
  return () => window.removeEventListener(AUDIO_DEVICE_CHANGE_EVENT, handler)
}

/** Aktif görüntülü/sesli arama sırasında Wi-Fi + CPU uyku kilitlerini alır. */
export async function acquireCallLocks(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativeNetwork.acquireCallLocks()
  } catch {
    /* kilitler opsiyonel */
  }
}

/** Arama bitince Wi-Fi + CPU uyku kilitlerini serbest bırakır. */
export async function releaseCallLocks(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await nativeNetwork.releaseCallLocks()
  } catch {
    /* yok sayılır */
  }
}
