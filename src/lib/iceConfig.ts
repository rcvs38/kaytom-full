/**
 * WebRTC medya yolu için STUN/TURN yapılandırması.
 *
 * - Operatör/Wi-Fi fark etmeksizin birden fazla TURN sağlayıcısı tanımlanır.
 * - Cihazda tanımlı özel TURN bilgileri ve derleme zamanı ayarları önceliklidir.
 * - Her TURN sağlayıcısı kısa süreli bir RTCPeerConnection ile sınanır; relay
 *   adayı üretenler öne alınır, hiçbiri yanıt vermezse tümü yedek olarak kalır.
 * - Ağ değiştiğinde `refreshIceServers()` çağrılarak kimlik bilgileri yenilenir.
 * - Tüm ölçümler `kaytom:ice-diagnostic` olayı ile diagnostik ekranına taşınır.
 */

import { secureGet } from './secureStore'

export const ICE_DIAGNOSTIC_EVENT = 'kaytom:ice-diagnostic'

export type IceDiagnosticPhase = 'config' | 'probe' | 'gather' | 'state' | 'candidate' | 'error' | 'restart'

export interface IceDiagnosticDetail {
  at: number
  phase: IceDiagnosticPhase
  callId?: string
  participantId?: string
  provider?: string
  url?: string
  state?: string
  candidateType?: string
  latencyMs?: number
  message?: string
  ok?: boolean
}

type DiagnosticInput = Omit<IceDiagnosticDetail, 'at'>

export function emitIceDiagnostic(detail: DiagnosticInput): void {
  const value: IceDiagnosticDetail = { ...detail, at: Date.now() }
  try {
    window.dispatchEvent(new CustomEvent(ICE_DIAGNOSTIC_EVENT, { detail: value }))
  } catch {
    /* olay tahtası yok */
  }
  try {
    console.debug('[KAYTOM][ICE]', JSON.stringify(value))
  } catch {
    /* konsol yok */
  }
}

interface TurnProvider {
  id: string
  urls: string[]
  username?: string
  credential?: string
}

const CACHE_TTL_MS = 10 * 60 * 1000
/**
 * TURN sınaması için üst sınır. Eski 1.8 sn değeri, yavaş mobil ağlarda ve
 * Render/relay gecikmelerinde relay adayı gelmeden testi "başarısız" bitiriyordu.
 */
const PROBE_TIMEOUT_MS = 5_000

let cache: { servers: RTCIceServer[]; signature: string; at: number } | null = null
let inFlight: Promise<RTCIceServer[]> | null = null

const encoder = new TextEncoder()

function base64(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

function splitUrls(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter((item) => /^(stun|stuns|turn|turns):/i.test(item))
}

function envValue(name: string): string {
  try {
    return String((import.meta.env as Record<string, unknown>)[name] ?? '').trim()
  } catch {
    return ''
  }
}

/** Ayarlar ekranında varsayılan olarak gösterilen, build sırasında .env'den gömülen yapılandırma. */
export interface TurnUserConfig {
  urls: string[]
  username: string
  credential: string
  sharedKey: string
  stunUrls: string[]
}

export function defaultTurnUserConfig(): TurnUserConfig {
  return {
    urls: splitUrls(envValue('VITE_TURN_URLS')),
    username: envValue('VITE_TURN_USERNAME'),
    credential: envValue('VITE_TURN_CREDENTIAL'),
    sharedKey: envValue('VITE_TURN_SHARED_KEY'),
    stunUrls: splitUrls(envValue('VITE_STUN_URLS')),
  }
}

async function hmacCredential(text: string, sharedKey: string): Promise<string> {
  if (!globalThis.crypto?.subtle) return ''
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(sharedKey),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  )
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(text)))
  return base64(signature)
}

async function meteredStaticProvider(): Promise<TurnProvider | null> {
  if (!globalThis.crypto?.subtle) return null
  const sharedKey = 'openrelayprojectsecret'
  const username = `${Math.floor(Date.now() / 1000) + 60 * 60}:kaytom`
  const credential = await hmacCredential(username, sharedKey)
  if (!credential) return null
  return {
    id: 'metered-static',
    username,
    credential,
    urls: [
      'turns:staticauth.openrelay.metered.ca:443?transport=tcp',
      'turn:staticauth.openrelay.metered.ca:443?transport=tcp',
      'turn:staticauth.openrelay.metered.ca:443',
      'turn:staticauth.openrelay.metered.ca:80',
    ],
  }
}

async function configuredProvider(): Promise<TurnProvider | null> {
  const urls = splitUrls(envValue('VITE_TURN_URLS'))
  const username = envValue('VITE_TURN_USERNAME')
  const credential = envValue('VITE_TURN_CREDENTIAL')
  const sharedKey = envValue('VITE_TURN_SHARED_KEY')
  if (urls.length === 0) return null
  const resolvedUsername = username || (sharedKey ? `${Math.floor(Date.now() / 1000) + 60 * 60}:kaytom` : '')
  if (!resolvedUsername) return null
  const resolvedCredential = credential || (sharedKey ? await hmacCredential(resolvedUsername, sharedKey) : '')
  if (!resolvedCredential) return null
  return { id: 'configured', urls, username: resolvedUsername, credential: resolvedCredential }
}

async function storedProvider(): Promise<TurnProvider | null> {
  const raw = await secureGet('kaytom_turn_config_v1')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as {
      urls?: string | string[]
      username?: string
      credential?: string
      sharedKey?: string
    }
    const urls = Array.isArray(parsed.urls) ? parsed.urls : splitUrls(parsed.urls)
    if (urls.length === 0) return null
    const username = String(parsed.username ?? '').trim()
    const sharedKey = String(parsed.sharedKey ?? '').trim()
    const resolvedUsername = username || (sharedKey ? `${Math.floor(Date.now() / 1000) + 60 * 60}:kaytom` : '')
    if (!resolvedUsername) return null
    const credential = String(parsed.credential ?? '').trim() ||
      (sharedKey ? await hmacCredential(resolvedUsername, sharedKey) : '')
    if (!credential) return null
    return { id: 'stored', urls, username: resolvedUsername, credential }
  } catch {
    return null
  }
}

/** Ayarlar ekranında girilen ek STUN adresleri (TURN yapılandırmasıyla aynı kayıt). */
async function storedStunUrls(): Promise<string[]> {
  const raw = await secureGet('kaytom_turn_config_v1')
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as { stunUrls?: string | string[] }
    return Array.isArray(parsed.stunUrls) ? parsed.stunUrls : splitUrls(parsed.stunUrls)
  } catch {
    return []
  }
}

function fallbackProvider(): TurnProvider {
  return {
    id: 'metered-open',
    username: 'openrelayproject',
    credential: 'openrelayproject',
    urls: [
      'turn:openrelay.metered.ca:80',
      'turn:openrelay.metered.ca:443',
      'turns:openrelay.metered.ca:443?transport=tcp',
    ],
  }
}

function stunServers(extra: string[] = []): RTCIceServer[] {
  const urls = [...new Set([
    'stun:stun.l.google.com:19302',
    'stun:stun1.l.google.com:19302',
    'stun:stun.cloudflare.com:3478',
    ...extra,
    ...splitUrls(envValue('VITE_STUN_URLS')),
  ])]
  return [{ urls }]
}

function toIceServer(provider: TurnProvider): RTCIceServer {
  return {
    urls: [...provider.urls],
    username: provider.username,
    credential: provider.credential,
  }
}

function providerSignature(providers: TurnProvider[]): string {
  return providers.map((item) => `${item.id}:${item.urls.join('|')}`).join(';')
}

/**
 * Tek bir TURN sağlayıcısını sınar.
 *
 * Sağlayıcının birden çok URL'si olabilir (UDP/TCP/TLS). Chrome bunlardan
 * birine bağlanamadığında `onicecandidateerror` üretir; eski sürüm ilk hatada
 * testi başarısız sayıp diğer (çalışan) URL'leri denemeden peer'ı kapatıyordu.
 * Artık hatalar yalnızca tanılama için kaydedilir; en az bir `relay` adayı
 * üretildiyse sağlayıcı çalışıyor kabul edilir.
 */
function probeTurn(server: RTCIceServer, id: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof RTCPeerConnection === 'undefined') {
      resolve(false)
      return
    }
    const started = Date.now()
    const firstUrl = Array.isArray(server.urls) ? String(server.urls[0] ?? '') : String(server.urls ?? '')
    let peer: RTCPeerConnection | null = null
    let timer: number | null = null
    let done = false
    let workingUrl = ''
    const finish = (ok: boolean, message?: string) => {
      if (done) return
      done = true
      if (timer !== null) clearTimeout(timer)
      emitIceDiagnostic({
        phase: 'probe',
        provider: id,
        url: workingUrl || firstUrl,
        ok,
        latencyMs: Date.now() - started,
        message,
      })
      try { peer?.close() } catch { /* kapatma hatası yok sayılır */ }
      resolve(ok)
    }
    try {
      peer = new RTCPeerConnection({
        iceServers: [server],
        iceTransportPolicy: 'relay',
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      })
      peer.onicecandidate = (event) => {
        if (!event.candidate) {
          finish(false, workingUrl ? 'relay-seen' : 'no-relay')
          return
        }
        const candidateUrl = (event as RTCPeerConnectionIceEvent & { url?: string }).url || firstUrl
        emitIceDiagnostic({ phase: 'candidate', provider: id, candidateType: event.candidate.type || undefined, url: candidateUrl })
        if (event.candidate.type === 'relay') {
          workingUrl = candidateUrl
          finish(true, 'relay')
        }
      }
      // Tek URL'nin UDP/TCP hatası tüm sağlayıcıyı geçersiz kılmaz.
      peer.onicecandidateerror = (event) => {
        emitIceDiagnostic({
          phase: 'candidate',
          provider: id,
          url: event.url || firstUrl,
          ok: false,
          message: event.errorText || `candidate-error-${event.errorCode}`,
        })
      }
      peer.createDataChannel('kaytom-probe')
      void peer.createOffer()
        .then((offer) => peer?.setLocalDescription(offer))
        .catch((error) => finish(false, String(error)))
      timer = setTimeout(() => finish(false, 'timeout'), PROBE_TIMEOUT_MS)
    } catch (error) {
      finish(false, String(error))
    }
  })
}

async function buildIceServers(): Promise<RTCIceServer[]> {
  const [custom, stored, metered, extraStun] = await Promise.all([
    configuredProvider(),
    storedProvider(),
    meteredStaticProvider(),
    storedStunUrls(),
  ])
  const providers: TurnProvider[] = []
  // Ayarlar'da kaydedilen yapılandırma, .env varsayılanını tamamen geçersiz kılar.
  // Kayıt yoksa derleme sırasında gömülen Metered TURN kullanılır.
  const active = stored ?? custom
  if (active) providers.push(active)
  // Kullanıcı kendi TURN sunucusunu tanımladıysa herkese açık Metered
  // uçları denemeyiz; arama medyası yalnızca girilen sunucu üzerinden gider.
  if (providers.length === 0) {
    if (metered) providers.push(metered)
    providers.push(fallbackProvider())
  }
  const stun = stunServers(extraStun)
  const turnServers = providers.map(toIceServer)
  emitIceDiagnostic({
    phase: 'config',
    message: `stun=${stun[0].urls.length} turn=${providers.map((item) => item.id).join(',')}`,
  })
  if (typeof RTCPeerConnection === 'undefined') return [...stun, ...turnServers]
  // Kullanıcının kendi TURN sunucusu yoksa yerleşik uçlar kullanılır. Bu uçlar
  // (openrelay/metered static) 2024'ten beri yanıt vermiyor; her aramada 5 sn
  // süren relay probe'u ilk aramanın kurulmasını geciktiriyordu. Yerleşik
  // uçlarda probe'u atla; ICE zaten doğrudan/STUN adaylarıyla ilerler.
  if (!(stored ?? custom)) {
    emitIceDiagnostic({ phase: 'probe', provider: 'builtin', ok: false, message: 'skipped-dead-turn' })
    return [...stun, ...turnServers]
  }
  const results = await Promise.all(turnServers.map((server, index) => probeTurn(server, providers[index].id)))
  const working = results.some(Boolean)
  const ordered = working ? turnServers.filter((_, index) => results[index]) : turnServers
  return [...stun, ...ordered]
}

export async function getIceServers(): Promise<RTCIceServer[]> {
  const providersSignature = await Promise.all([configuredProvider(), storedProvider(), storedStunUrls()])
    .then(([custom, stored, stun]) => {
      const active = stored ?? custom
      return `${providerSignature(active ? [active] : [])}::${stun.join('|')}`
    })
  if (cache && cache.signature === providersSignature && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.servers
  }
  if (inFlight) return inFlight
  inFlight = buildIceServers()
    .then((servers) => {
      cache = { servers, signature: providersSignature, at: Date.now() }
      return servers
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

/** Ağ değişince TURN kimlik bilgilerini ve erişilebilirlik ölçümünü yeniler. */
export function refreshIceServers(): void {
  cache = null
  emitIceDiagnostic({ phase: 'config', message: 'refresh' })
}

/** Tüm RTCPeerConnection'lar aynı CGNAT-uyumlu yapılandırmayı kullanır. */
export function getRtcConfiguration(iceServers: RTCIceServer[]): RTCConfiguration {
  return {
    iceServers,
    iceTransportPolicy: 'all',
    iceCandidatePoolSize: 4,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  }
}
