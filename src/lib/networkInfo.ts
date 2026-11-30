import { Capacitor, registerPlugin } from '@capacitor/core'

export const NETWORK_CHANGE_EVENT = 'kaytom:network-changed'

export interface NetworkChangeInfo {
  event?: 'available' | 'lost' | 'changed'
  transport?: 'wifi' | 'cellular' | 'unknown'
  ip?: string
  gateway?: string
  subnet?: string
}

interface ListenerHandle {
  remove: () => Promise<void>
}

interface KaytomNetworkPlugin {
  getWifi(): Promise<{ ip?: string; gateway?: string; subnet?: string; transport?: string }>
  addListener(
    eventName: 'networkChanged',
    listener: (event: NetworkChangeInfo) => void,
  ): Promise<ListenerHandle>
}

const nativeNetwork = registerPlugin<KaytomNetworkPlugin>('KaytomNetwork')

export interface LocalNetworkInfo {
  ip: string
  gateway: string
  subnet: string
  transport: string
}

/**
 * Aynı ağ üzerinde tekrar eden NetworkCallback olaylarını ayırt etmek için
 * kullanılan anlamlı imza. IP, gateway, subnet ve taşıma tipi değişmediyse
 * bağlantıyı sıfırlamaya gerek yoktur.
 */
export function networkChangeSignature(info: NetworkChangeInfo | null | undefined): string {
  if (!info) return ''
  return [info.transport ?? '', info.ip ?? '', info.gateway ?? '', info.subnet ?? ''].join('|')
}

/** Aktif ağın IPv4 bilgilerini döndürür; web/Electron'ta boş döner. */
export async function getLocalNetworkInfo(): Promise<LocalNetworkInfo> {
  const empty: LocalNetworkInfo = { ip: '', gateway: '', subnet: '', transport: '' }
  if (!Capacitor.isNativePlatform()) return empty
  try {
    const result = await nativeNetwork.getWifi()
    const ip = result.ip ?? ''
    return {
      ip,
      gateway: result.gateway ?? '',
      subnet: result.subnet || (ip ? ip.slice(0, ip.lastIndexOf('.') + 1) : ''),
      transport: result.transport ?? '',
    }
  } catch {
    return empty
  }
}

/**
 * Uygulama açılırken mevcut ağın imzasını döndürür. Bu imza, ilk
 * `networkChanged` olayının (Android callback kaydından hemen sonra gelir)
 * bağlantıyı gereksiz yere sıfırlamaması için başlangıç değeri olarak kullanılır.
 */
export async function getNetworkSignature(): Promise<string> {
  const info = await getLocalNetworkInfo()
  return [info.transport, info.ip, info.gateway, info.subnet].join('|')
}

let started = false

/**
 * Android NetworkCallback olaylarını uygulama genelinde bir window event'ine
 * çevirir. Birden fazla dinleyici eklenmesini önler; sinyal katmanı bu event
 * üzerinden Wi-Fi/mobil veri geçişini anında yakalar.
 */
export function startNetworkEvents(): void {
  if (started || !Capacitor.isNativePlatform()) return
  started = true
  void nativeNetwork
    .addListener('networkChanged', (event) => {
      try {
        window.dispatchEvent(new CustomEvent(NETWORK_CHANGE_EVENT, { detail: event }))
      } catch {
        /* event unavailable */
      }
    })
    .catch(() => {
      started = false
    })
}
