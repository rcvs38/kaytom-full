/**
 * Yerel sinyal rölesi istemcisi.
 *
 * Windows sürümü Electron ana sürecinde HTTP tabanlı bir röle açar.
 * Aynı ağdaki Android cihaz röleyi otomatik keşfeder; kaydedilmiş adres
 * veya QR ile girilen adres yedek olarak kullanılır. Sinyaller (arama
 * daveti / SDP / ICE) bu kanal üzerinden taşınır; mesajlar ve kişiler
 * cihazda kalır.
 */

import { Capacitor } from '@capacitor/core'
import { getLocalNetworkInfo, NETWORK_CHANGE_EVENT, startNetworkEvents } from './networkInfo'
import { getAndroidRelayInfo, startAndroidRelay } from './relayServer'

const RELAY_URL_KEY = 'kaytom_relay_url_v1'
const RELAY_PORT = 47832
const DISCOVER_TIMEOUT_MS = 1200

export interface RelayPeer {
  id: string
  name: string
  phone: string
}

export interface SignalingIdentity {
  id: string
  name: string
  phone: string
}

interface SignalingCallbacks {
  onPeers: (peers: RelayPeer[]) => void
  onSignal: (row: unknown) => void
}

let identity: SignalingIdentity | null = null
let callbacks: SignalingCallbacks | null = null
let base = ''
let token = ''
let joined = false
let timer: number | null = null
let lastSuccessfulAt = 0
let reconnectTimer: number | null = null
let relayRecoveryTimer: number | null = null
let lastDiscoveryAt = 0
let networkListenerAttached = false
let lastNetworkKey = ''

export function getStoredRelayUrl(): string {
  try {
    return localStorage.getItem(RELAY_URL_KEY) ?? ''
  } catch {
    return ''
  }
}

export function setStoredRelayUrl(value: string): void {
  try {
    localStorage.setItem(RELAY_URL_KEY, value.trim())
  } catch {
    /* storage unavailable */
  }
}

function uniqueUrls(...groups: Array<Array<string | undefined | null> | undefined>): string[] {
  const values: Array<string | undefined | null> = []
  groups.forEach((group) => {
    if (group) values.push(...group)
  })
  return Array.from(new Set(values.filter((item): item is string => Boolean(item))))
}

async function getBridgeRelayInfo(): Promise<{ url: string; urls: string[] }> {
  const bridge = (window as unknown as {
    kaytomRelay?: { info?: () => Promise<{ url?: string; urls?: string[] }> }
  }).kaytomRelay
  try {
    const info = await bridge?.info?.()
    if (info?.url) return { url: info.url, urls: uniqueUrls([info.url], info.urls) }
  } catch {
    /* ElectronBridge yoksa web/Android modu */
  }
  return { url: '', urls: [] }
}

export async function getRelayInfo(): Promise<{ url: string; urls: string[] }> {
  const bridge = await getBridgeRelayInfo()
  const stored = getStoredRelayUrl()
  const android = getAndroidRelayInfo()
  const urls = uniqueUrls(
    [stored, bridge.url],
    bridge.urls,
    [android?.url],
    android?.urls,
  )
  return { url: urls[0] ?? '', urls }
}

function configure(url: string): void {
  try {
    const parsed = new URL(url)
    token = parsed.searchParams.get('token') ?? ''
    parsed.search = ''
    parsed.hash = ''
    base = parsed.toString().replace(/\/$/, '')
  } catch {
    base = ''
    token = ''
  }
}

function endpoint(path: string): string {
  const separator = path.includes('?') ? '&' : '?'
  return `${base}${path}${separator}token=${encodeURIComponent(token)}`
}

function isValidRelayUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return ['http:', 'https:'].includes(parsed.protocol) && Boolean(parsed.searchParams.get('token'))
  } catch {
    return false
  }
}

async function fetchRelayUrls(candidate: string): Promise<string[]> {
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), DISCOVER_TIMEOUT_MS)
  try {
    const parsed = new URL(candidate)
    parsed.pathname = '/discover'
    parsed.search = ''
    parsed.hash = ''
    const response = await fetch(parsed.toString(), { signal: controller.signal, cache: 'no-store' })
    if (!response.ok) return []
    const data = (await response.json()) as { url?: string; urls?: string[] }
    return Array.from(
      new Set(
        [data.url, ...(data.urls ?? [])].filter(
          (item): item is string => typeof item === 'string' && isValidRelayUrl(item),
        ),
      ),
    )
  } catch {
    return []
  } finally {
    window.clearTimeout(timeout)
  }
}

async function discoveryCandidates(knownUrls: string[]): Promise<string[]> {
  const hosts: string[] = []
  const addHost = (host: string) => {
    if (!host || hosts.includes(host)) return
    hosts.push(host)
  }
  const addUrl = (value: string) => {
    try {
      addHost(new URL(value).hostname)
    } catch {
      /* geçersiz adres */
    }
  }
  knownUrls.forEach(addUrl)
  addUrl(getStoredRelayUrl())

  if (Capacitor.isNativePlatform()) {
    const network = await getLocalNetworkInfo()
    if (network.gateway) addHost(network.gateway)
    const subnet = network.subnet || (network.ip ? network.ip.slice(0, network.ip.lastIndexOf('.') + 1) : '')
    if (subnet) {
      for (let host = 1; host <= 254; host += 1) addHost(`${subnet}${host}`)
    }
  }

  ;['192.168.1.1', '192.168.0.1', '10.0.0.1', '172.16.0.1'].forEach(addHost)
  return hosts.map((host) => `http://${host}:${RELAY_PORT}`)
}

async function discoverRelay(knownUrls: string[]): Promise<string[]> {
  // Android HTTPS (https://localhost/) üzerinden çalışırken yerel HTTP LAN keşfi
  // Mixed Content hatası üretir. Native Android platformunda keşfi atlarız.
  if (Capacitor.isNativePlatform()) return []
  
  const candidates = await discoveryCandidates(knownUrls)
  const found: string[] = []
  // Bir partide vazgeçmek, cihazların farklı röleyi seçmesine yol açardı.
  // Tüm alt ağı tarayıp bulunanları birleştiririz; ortak seçim aşağıda yapılır.
  for (let index = 0; index < candidates.length; index += 24) {
    const batch = candidates.slice(index, index + 24)
    const results = await Promise.all(batch.map((candidate) => fetchRelayUrls(candidate)))
    found.push(...results.flat())
  }
  return Array.from(new Set(found))
}

async function join(): Promise<void> {
  if (!base || !identity) return
  try {
    const response = await fetch(endpoint('/join'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(identity),
    })
    joined = response.ok
  } catch {
    joined = false
  }
}

async function poll(): Promise<void> {
  if (!identity || !callbacks) return
  if (!base || !token) {
    const stored = getStoredRelayUrl()
    if (stored) configure(stored)
  }
  if (!base || !token) return
  try {
    if (!joined) {
      await join()
      if (!joined) return
    }
    const response = await fetch(endpoint(`/poll?id=${encodeURIComponent(identity.id)}`), {
      cache: 'no-store',
    })
    if (response.status === 404) {
      joined = false
      scheduleRelayRecovery()
      return
    }
    if (!response.ok) return
    const data = (await response.json()) as { peers?: RelayPeer[]; signals?: Array<{ from: string; row: unknown }> }
    lastSuccessfulAt = Date.now()
    if (Array.isArray(data.peers)) callbacks.onPeers(data.peers)
    for (const item of data.signals ?? []) callbacks.onSignal(item.row)
  } catch {
    joined = false
    scheduleRelayRecovery()
  }
}

/** Röle bir kez çalıştıysa ve sonradan düştüyse arka planda yeniden keşfet. */
function scheduleRelayRecovery(): void {
  if (!identity || !callbacks || lastSuccessfulAt === 0) return
  if (relayRecoveryTimer !== null || Date.now() - lastDiscoveryAt < 15_000) return
  relayRecoveryTimer = window.setTimeout(() => {
    relayRecoveryTimer = null
    lastDiscoveryAt = Date.now()
    void reconnectRelay(true)
  }, 1500)
}

async function tryRelayUrls(urls: string[], remember: boolean): Promise<boolean> {
  for (const url of urls) {
    if (!isValidRelayUrl(url)) continue
    configure(url)
    await join()
    await poll()
    if (joined) {
      if (remember) setStoredRelayUrl(url)
      return true
    }
  }
  return false
}

/**
 * Elle girilen/Windows rölesi önce denenir. Android'de kendi rölesi "manual"
 * sayılmaz; her cihaz kendi rölesine kapanıp karşı tarafı kaçırmasın diye
 * keşfedilen röleler arasından sıralı olarak aynı adres seçilir.
 */
async function connectRelay(allowDiscovery: boolean): Promise<boolean> {
  const stored = getStoredRelayUrl()
  const bridge = await getBridgeRelayInfo()
  const android = Capacitor.isNativePlatform() ? getAndroidRelayInfo() : null
  const ownUrls = uniqueUrls([android?.url], android?.urls)
  const manual = uniqueUrls([stored, bridge.url], bridge.urls).filter(
    (url) => !ownUrls.includes(url),
  )
  if (await tryRelayUrls(manual, false)) return true
  if (!allowDiscovery) return false
  const discovered = await discoverRelay(uniqueUrls(manual, ownUrls, bridge.urls))
  if (discovered.length === 0) return false
  const ordered = [...discovered].sort((a, b) => a.localeCompare(b))
  return tryRelayUrls(ordered, true)
}

async function reconnectRelay(allowDiscovery: boolean): Promise<void> {
  if (!identity || !callbacks) return
  if (Capacitor.isNativePlatform()) await startAndroidRelay()
  await connectRelay(allowDiscovery)
}

function handleNetworkChange(event: Event): void {
  if (!identity || !callbacks) return
  const detail = (event as CustomEvent<{ event?: string; transport?: string; ip?: string; subnet?: string }>).detail ?? {}
  const key = `${detail.transport ?? ''}|${detail.ip ?? ''}|${detail.subnet ?? ''}`
  if (key === lastNetworkKey && detail.event !== 'lost') return
  lastNetworkKey = key
  joined = false
  base = ''
  token = ''
  lastSuccessfulAt = 0
  if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
  // Kısa gecikme, onAvailable + onCapabilitiesChanged çift olayını birleştirir.
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null
    void reconnectRelay(true)
  }, 600)
}

function attachNetworkListener(): void {
  if (networkListenerAttached) return
  startNetworkEvents()
  window.addEventListener(NETWORK_CHANGE_EVENT, handleNetworkChange)
  networkListenerAttached = true
}

function detachNetworkListener(): void {
  if (!networkListenerAttached) return
  window.removeEventListener(NETWORK_CHANGE_EVENT, handleNetworkChange)
  networkListenerAttached = false
}

export async function startSignaling(
  nextIdentity: SignalingIdentity,
  nextCallbacks: SignalingCallbacks,
): Promise<void> {
  stopSignaling()
  identity = nextIdentity
  callbacks = nextCallbacks
  attachNetworkListener()
  // Android cihaz kendi rölesini açar; iki telefon aynı Wi-Fi'de bu röleleri
  // keşfederek MQTT/Supabase olmadan da sinyal alışverişi yapabilir.
  if (Capacitor.isNativePlatform()) await startAndroidRelay()
  await connectRelay(true)
  if (timer === null) timer = window.setInterval(() => void poll(), 1500)
}

/** Kimlik değişiminde röleyi kapatmadan yeniden katılır ve kuyruğu korur. */
export async function updateSignalingIdentity(nextIdentity: SignalingIdentity): Promise<void> {
  if (!identity || !callbacks) {
    await startSignaling(nextIdentity, callbacks ?? { onPeers: () => undefined, onSignal: () => undefined })
    return
  }
  identity = nextIdentity
  if (!base || !token) return
  await join()
  if (joined) await poll()
}

export function stopSignaling(): void {
  if (timer !== null) {
    window.clearInterval(timer)
    timer = null
  }
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (relayRecoveryTimer !== null) {
    window.clearTimeout(relayRecoveryTimer)
    relayRecoveryTimer = null
  }
  detachNetworkListener()
  identity = null
  callbacks = null
  joined = false
  base = ''
  token = ''
  lastSuccessfulAt = 0
  lastDiscoveryAt = 0
}

export function isRelayActive(): boolean {
  return Boolean(base && token && identity && joined && Date.now() - lastSuccessfulAt < 5000)
}

export async function relaySignal(to: string, row: unknown, phone = ''): Promise<void> {
  if (!base || !identity) return
  try {
    await fetch(endpoint('/signal'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: identity.id, to, phone, row }),
    })
  } catch {
    /* röle geçici olarak kapalı */
  }
}
