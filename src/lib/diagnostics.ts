/**
 * Arama ve bağlantı olaylarını tek bir halkada toplar.
 *
 * - ICE/TURN ölçümleri `kaytom:ice-diagnostic`
 * - MQTT/WebSocket ve ping ölçümleri `kaytom:mqtt-diagnostic`
 * - Tomkay rölesi durum/kopma olayları `kaytom:tomkay-diagnostic`
 * - Ağ geçişleri `kaytom:network-changed`
 *
 * Kayıtlar bellek içinde tutulur; dışa aktarımda URL sorguları ve kimlik
 * bilgileri temizlenir.
 */

import { ICE_DIAGNOSTIC_EVENT, getIceServers } from './iceConfig'
import {
  MQTT_DIAGNOSTIC_EVENT,
  isInternetSignalingActive,
} from './internetSignaling'
import { NETWORK_CHANGE_EVENT } from './networkInfo'
import { isRelayActive } from './signaling'
import {
  TOMKAY_DIAGNOSTIC_EVENT,
  getActiveTomkayServerUrl,
  getTomkayStatus,
  normalizeTomkayServerUrl,
  subscribeTomkayStatus,
} from './tomkayRelay'

export interface DiagnosticEntry {
  at: number
  source: 'ice' | 'mqtt' | 'tomkay' | 'network' | 'system'
  [key: string]: unknown
}

const MAX_ENTRIES = 1500
const REDACTED_KEYS = new Set(['credential', 'username', 'password', 'token', 'sharedKey', 'secret'])

let entries: DiagnosticEntry[] = []
let activeCount = 0
let detach: (() => void) | null = null

function cleanUrl(value: string): string {
  try {
    const url = new URL(value)
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return value.replace(/\?.*$/, '')
  }
}

function sanitize(value: unknown): unknown {
  if (typeof value === 'string') return cleanUrl(value)
  if (Array.isArray(value)) return value.map(sanitize)
  if (value && typeof value === 'object') {
    const result: Record<string, unknown> = {}
    Object.entries(value).forEach(([key, item]) => {
      if (!REDACTED_KEYS.has(key)) result[key] = sanitize(item)
    })
    return result
  }
  return value
}

export function recordDiagnostic(source: DiagnosticEntry['source'], detail: Record<string, unknown>): void {
  const entry = sanitize({ ...detail, at: Number(detail.at) || Date.now(), source }) as DiagnosticEntry
  entries.push(entry)
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES)
}

function onCustomEvent(source: DiagnosticEntry['source']) {
  return (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail
    if (detail) recordDiagnostic(source, detail)
  }
}

function attach(): void {
  const onIce = onCustomEvent('ice')
  const onMqtt = onCustomEvent('mqtt')
  const onTomkay = onCustomEvent('tomkay')
  const onNetwork = (event: Event) => {
    const detail = (event as CustomEvent<Record<string, unknown>>).detail ?? {}
    recordDiagnostic('network', { event: NETWORK_CHANGE_EVENT, ...detail })
  }
  const onOnline = () => recordDiagnostic('system', { event: 'online' })
  const onOffline = () => recordDiagnostic('system', { event: 'offline' })

  window.addEventListener(ICE_DIAGNOSTIC_EVENT, onIce)
  window.addEventListener(MQTT_DIAGNOSTIC_EVENT, onMqtt)
  window.addEventListener(TOMKAY_DIAGNOSTIC_EVENT, onTomkay)
  window.addEventListener(NETWORK_CHANGE_EVENT, onNetwork)
  window.addEventListener('online', onOnline)
  window.addEventListener('offline', onOffline)
  const unsubscribeTomkay = subscribeTomkayStatus((state) => {
    recordDiagnostic('tomkay', { event: 'status', state, server: getActiveTomkayServerUrl() })
  })
  void getIceServers()
    .then((servers) => {
      const urls = servers.flatMap((server) =>
        (Array.isArray(server.urls) ? server.urls : [server.urls]).map(cleanUrl),
      )
      recordDiagnostic('system', { event: 'ice_config', urls })
    })
    .catch(() => undefined)

  detach = () => {
    window.removeEventListener(ICE_DIAGNOSTIC_EVENT, onIce)
    window.removeEventListener(MQTT_DIAGNOSTIC_EVENT, onMqtt)
    window.removeEventListener(TOMKAY_DIAGNOSTIC_EVENT, onTomkay)
    window.removeEventListener(NETWORK_CHANGE_EVENT, onNetwork)
    window.removeEventListener('online', onOnline)
    window.removeEventListener('offline', onOffline)
    unsubscribeTomkay()
    detach = null
  }
}

/** Uygulama açık olduğu sürece olayları kaydeder; birden çok çağrı güvenlidir. */
export function startDiagnosticsRecorder(): () => void {
  activeCount += 1
  if (activeCount === 1) attach()
  return () => {
    activeCount = Math.max(0, activeCount - 1)
    if (activeCount === 0) detach?.()
  }
}

function stamp(at: number): string {
  const date = new Date(at)
  return `${date.toISOString().slice(11, 23)}`
}

function formatDetail(detail: Record<string, unknown>): string {
  return Object.entries(detail)
    .filter(([key, value]) => key !== 'at' && key !== 'source' && value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : String(value)}`)
    .join(' ')
}

export async function buildDiagnosticsReport(): Promise<string> {
  const servers = await getIceServers().catch(() => [])
  const iceUrls = servers.flatMap((server) =>
    (Array.isArray(server.urls) ? server.urls : [server.urls]).map(cleanUrl),
  )
  const lines: string[] = [
    'KAYTOM - Arama ve Bağlantı Test Raporu',
    `Olusturma: ${new Date().toISOString()}`,
    `Sayfa: ${cleanUrl(location.href)}`,
    `Agent: ${navigator.userAgent}`,
    `Tomkay durumu: ${getTomkayStatus()}`,
    `Tomkay sunucusu: ${normalizeTomkayServerUrl(getActiveTomkayServerUrl()) || '(yerel)'}`,
    `LAN rölesi: ${isRelayActive() ? 'aktif' : 'pasif'}`,
    `MQTT/WebSocket: ${isInternetSignalingActive() ? 'aktif' : 'pasif'}`,
    `ICE sunuculari: ${iceUrls.join(', ') || '(yok)'}`,
    `Kayit sayisi: ${entries.length}`,
    '',
    '[OLAYLAR]',
  ]
  for (const entry of entries) {
    lines.push(`${stamp(entry.at)} ${entry.source.toUpperCase().padEnd(7)} ${formatDetail(entry)}`)
  }
  lines.push('', '[OZET]')
  const pings = entries.filter((entry) => entry.source === 'mqtt' && entry.event === 'PING')
  if (pings.length > 0) {
    const values = pings.map((entry) => Number(entry.latencyMs) || 0)
    lines.push(`MQTT ping: ${values.length} olcum, min=${Math.min(...values)} ms, max=${Math.max(...values)} ms, ort=${Math.round(values.reduce((a, b) => a + b, 0) / values.length)} ms`)
  } else {
    lines.push('MQTT ping: olcum yok')
  }
  const closes = entries.filter(
    (entry) =>
      (entry.source === 'mqtt' && /CLOSE|ERROR|FAILED|TIMEOUT|RECONNECT/.test(String(entry.event ?? ''))) ||
      (entry.source === 'tomkay' && /close|error/.test(String(entry.event ?? ''))) ||
      (entry.source === 'ice' && entry.phase === 'error'),
  )
  lines.push(`Kopma/hata olayi: ${closes.length}`)
  const relays = entries.filter((entry) => entry.source === 'ice' && entry.provider === 'turn')
  lines.push(`TURN kullanimi: ${relays.length} olcum`)
  return lines.join('\n')
}
