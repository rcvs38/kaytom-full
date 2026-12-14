/**
 * Tomkay şifreli zarf rölesi istemcisi.
 *
 * Sunucu yalnızca ŞİFRELİ zarf taşır; telefon numarası, mesaj metni ve
 * medya bu kanala düz metin olarak çıkmaz. Kimlik numarası telefon
 * numarasından türetilir, özel anahtarlar cihazda saklanır.
 */

import {
  createTomkayIdentity,
  deserializeTomkayIdentity,
  openTomkayEnvelope,
  sealTomkayEnvelope,
  serializeTomkayIdentity,
  signTomkayChallenge,
  tomkayIdForPhone,
  type TomkayEnvelope,
  type TomkayIdentity,
  type TomkayPeer,
  type TomkayPeerState,
} from './tomkayCrypto'
import { getOwnPhone } from './ownPhone'
import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'
import { saveBackgroundRelayCredentials } from './relayServer'

const SERVER_KEY = 'kaytom_tomkay_server_v1'
const IDENTITY_PREFIX = 'kaytom_tomkay_identity_v1_'
const RECONNECT_DELAYS = [1000, 2000, 5000, 10000, 30000]
/** Render cold-start sırasında WebSocket el sıkışması uzun sürebilir. */
const SOCKET_OPEN_TIMEOUT_MS = 45_000
/** Soket açıldıktan sonra challenge/ready akışı için üst sınır. */
const AUTH_READY_TIMEOUT_MS = 10_000
/** Uyuyan Render servisini WebSocket'ten önce uyandıran HTTP isteği. */
const WAKE_TIMEOUT_MS = 8_000
/** Son başarılı bağlantıdan bu kadar süre geçtiyse sunucu uyumuş olabilir. */
const WAKE_FRESH_MS = 60_000
/** Başarısız denemelerde her seferinde 8 sn beklememek için uyandırma aralığı. */
const WAKE_RETRY_MS = 30_000

export const TOMKAY_DIAGNOSTIC_EVENT = 'kaytom:tomkay-diagnostic'

/** Sunucudaki genel duyuru/bakım bandı içeriği (yönetici yayınlar). */
export type AdminBroadcast = { id: string; text: string; kind: 'announcement' | 'maintenance'; at: number }

/** Bu istemcinin platform türü (sunucu çoklu cihaz özetinde telefon/PC ayrımı yapar). */
function detectPlatform(): string {
  try {
    const w = window as unknown as Record<string, unknown>
    if (typeof navigator !== 'undefined') {
      const ua = String(navigator.userAgent || '')
      if (/Android/i.test(ua)) return 'android'
      if (/Electron/i.test(ua)) return 'electron'
    }
    if (typeof w !== 'undefined' && (w.kaytomAppUpdate || w.kaytomTomkay)) return 'electron'
  } catch {
    /* platform tespit edilemedi */
  }
  return 'unknown'
}

const broadcastListeners = new Set<(b: AdminBroadcast | null) => void>()

/** Genel duyuru bandı aboneliği: sunucudan anlık `admin_broadcast` gelince çağrılır. */
export function subscribeAdminBroadcast(listener: (b: AdminBroadcast | null) => void): () => void {
  broadcastListeners.add(listener)
  return () => broadcastListeners.delete(listener)
}

/** Açılışta sunucudan mevcut duyuru bandını (varsa) getirir. */
export async function fetchAdminBroadcast(): Promise<AdminBroadcast | null> {
  try {
    const base = await getActiveTomkayServerUrlHttps()
    const res = await fetch(`${base}/api/broadcast`, { cache: 'no-store', credentials: 'omit' })
    if (!res.ok) return null
    const data = await res.json()
    return data?.broadcast ?? null
  } catch {
    return null
  }
}

async function getActiveTomkayServerUrlHttps(): Promise<string> {
  const relay = getActiveTomkayServerUrl()
  try {
    const parsed = new URL(relay)
    parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:'
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return 'https://kaytom-tomkay-relay.onrender.com'
  }
}

export type TomkayStatus = 'offline' | 'connecting' | 'online'

/** Sunucudan dönen dört durumlu presence kaydı. */
export interface TomkayPresenceEntry {
  id?: string
  phone?: string
  registered: boolean
  online?: boolean
  pushReady?: boolean
  backgroundReady?: boolean
  lastSeen?: number
  state: TomkayPeerState
}

export type TomkayIncoming = {
  mid: string
  from: string
  payload: any
  envelope: TomkayEnvelope
}

export type TomkayHandlers = {
  onReady?: (identity: TomkayIdentity) => void
  onMessage?: (message: TomkayIncoming) => void
  onPresence?: (list: TomkayPresenceEntry[]) => void
}

let socket: WebSocket | null = null
let identity: TomkayIdentity | null = null
let serverUrl = ''
let handlers: TomkayHandlers = {}
let status: TomkayStatus = 'offline'
let stopped = true
let reconnectAttempt = 0
let reconnectTimer: number | null = null
let requestCounter = 0
const pending = new Map<number, (message: any) => void>()
const peers = new Map<string, TomkayPeer>()
const statusListeners = new Set<(value: TomkayStatus) => void>()
const watchIds = new Set<string>()
let lastWatchSignature = ''
let heartbeatTimer: number | null = null
let fcmToken = ''
const outbound: QueuedSend[] = []
let retryTimer: number | null = null
let flushing = false
let openTimer: number | null = null
let readyTimer: number | null = null
let connectInFlight = false
let connectGeneration = 0
let lastReadyAt = 0
let lastWakeAt = 0
let inboundFrameCount = 0
let lastSocketOpenedAt = 0
let startedPhone = ''
let selfRelayPhone = ''
let pendingDeviceId = ''
const MAX_OUTBOUND = 50
/**
 * `id_taken`: sunucu bu kimliği başka bir anahtar çiftiyle kayıtlı tutuyor
 * (uygulama silinip yüklenince eski kimlik/anahtar kaybolur ya da yedekten
 * eski kimlik geri gelir). Her bağlantı oturumunda en fazla bu kadar kez
 * yerel kimlik silinip yeni anahtar çiftiyle yeniden kayıt denenir.
 */
const MAX_ID_TAKEN_RECOVERIES = 2
let idTakenRecoveries = 0
let recoveringIdTaken = false

type QueuedSend = {
  toIds: string[]
  payload: unknown
  hint?: TomkayPushHint
  attempts: number
}

/**
 * +49..., 0049..., 017... ve 49... biçimlerinin tamamını aynı E.164 numaraya
 * çevirir. Rehber ve cihaz sahibi numarası farklı formatta kaydedilmiş olsa
 * bile Tomkay kimliği ve presence sorgusu aynı hedefi bulur.
 */
function canonicalPhone(value: string): string {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const own = getOwnPhone()
  const normalized = toE164(raw, dialCodeFromPhone(own) || dialCodeFromPhone(raw))
  return phoneDigits(normalized).length >= 7 ? normalized : raw
}

function emitDiagnostic(event: string, detail: Record<string, unknown> = {}): void {
  try {
    window.dispatchEvent(new CustomEvent(TOMKAY_DIAGNOSTIC_EVENT, { detail: { at: Date.now(), event, ...detail } }))
  } catch {
    /* olay tahtası yok */
  }
}

function setStatus(value: TomkayStatus): void {
  if (status === value) return
  status = value
  emitDiagnostic('status', { state: value, server: serverUrl })
  statusListeners.forEach((listener) => listener(value))
}

export function getTomkayStatus(): TomkayStatus {
  return status
}

function watchSignature(): string {
  return [...watchIds].sort().join(',')
}

/** Uygulama açıkken 4 dakikada bir "buradayım" sinyali (son görülme/arka plan). */
const PRESENCE_HEARTBEAT_MS = 4 * 60 * 1000

function stopPresenceHeartbeat(): void {
  if (heartbeatTimer !== null) {
    window.clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

function startPresenceHeartbeat(): void {
  stopPresenceHeartbeat()
  send({ t: 'heartbeat' })
  heartbeatTimer = window.setInterval(() => {
    if (status === 'online') send({ t: 'heartbeat' })
  }, PRESENCE_HEARTBEAT_MS)
}

export function subscribeTomkayStatus(listener: (value: TomkayStatus) => void): () => void {
  statusListeners.add(listener)
  listener(status)
  return () => statusListeners.delete(listener)
}

export function getStoredTomkayServerUrl(): string {
  try {
    const raw = localStorage.getItem(SERVER_KEY) ?? ''
    const normalized = normalizeTomkayServerUrl(raw)
    // Bozuk/eski adres (örn. wss://://...) kalıcı olarak temizlenir; aksi
    // halde raporlar gerçek bağlantıyı değil bozuk kaydı gösterir.
    if (raw && !normalized) localStorage.removeItem(SERVER_KEY)
    return normalized
  } catch {
    return ''
  }
}

export function setStoredTomkayServerUrl(value: string): void {
  const normalized = normalizeTomkayServerUrl(value)
  try {
    if (normalized) localStorage.setItem(SERVER_KEY, normalized)
    else localStorage.removeItem(SERVER_KEY)
  } catch {
    /* storage unavailable */
  }
}

export function normalizeTomkayServerUrl(value: string): string {
  const raw = value.trim()
  if (!raw) return ''
  // Bozuk şema ("wss://://host", "wss:///host") ONARILMAZ. Eski kod bunu
  // "wss://host" yapıyordu; "wss://://onrender.com" böylece Render'ın tanıtım
  // sitesine bağlanıyor ve el sıkışması hiç tamamlanmıyordu. Geçersiz sayıp
  // gömülü varsayılan röleye düşmek tek doğru davranış.
  if (/^[a-z][a-z0-9+.-]*:\/\/[\/:]/i.test(raw)) return ''
  try {
    const parsed = new URL(raw)
    if (['http:', 'https:'].includes(parsed.protocol)) parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:'
    if (!['ws:', 'wss:'].includes(parsed.protocol) || !parsed.hostname) return ''
    // Çıplak "onrender.com" röle değil, Render'ın kendi sitesidir. Röle
    // "kaytom-tomkay-relay.onrender.com" alt alan adındadır.
    if (parsed.hostname.toLowerCase() === 'onrender.com') return ''
    parsed.pathname = parsed.pathname.replace(/\/$/, '')
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return ''
  }
}

/** Build sırasında .env'den gömülen varsayılan bulut rölesi. 
 * Varsayılan olarak canlı Render sunucusuna bağlanır.
 */
export function defaultTomkayServerUrl(): string {
  try {
    // 1. Önce environment'dan al
    const envValue = String((import.meta.env as Record<string, unknown>).VITE_TOMKAY_RELAY_URL ?? '')
    const normalizedEnv = normalizeTomkayServerUrl(envValue)
    
    // 2. Environment boşsa, doğrudan canlı sunucu URL'sini döndür
    if (normalizedEnv) {
      return normalizedEnv
    }
    
    // 3. Varsayılan canlı Render sunucusu
    const defaultLiveUrl = 'wss://kaytom-tomkay-relay.onrender.com'
    console.info('[tomkay] Varsayılan canlı sunucu kullanılıyor:', defaultLiveUrl)
    return normalizeTomkayServerUrl(defaultLiveUrl)
  } catch {
    // Fallback olarak canlı sunucu
    return normalizeTomkayServerUrl('wss://kaytom-tomkay-relay.onrender.com')
  }
}

async function getBridgeTomkayUrl(): Promise<string> {
  const bridge = (window as unknown as {
    kaytomTomkay?: { info?: () => Promise<{ url?: string; lanUrls?: string[] }> }
  }).kaytomTomkay
  try {
    const info = await bridge?.info?.()
    return normalizeTomkayServerUrl(info?.url ?? '')
  } catch {
    return ''
  }
}

export async function resolveTomkayServerUrl(): Promise<string> {
  // Kullanıcı kaydı > .env varsayılanı > Windows yerel köprüsü.
  return normalizeTomkayServerUrl(getStoredTomkayServerUrl()) || defaultTomkayServerUrl() || (await getBridgeTomkayUrl())
}

/** Diagnostik raporunun gösterdiği, gerçekten kullanılan sunucu adresi. */
export function getActiveTomkayServerUrl(): string {
  return serverUrl || normalizeTomkayServerUrl(getStoredTomkayServerUrl()) || defaultTomkayServerUrl()
}

async function loadTomkayIdentity(phone: string): Promise<TomkayIdentity> {
  if (identity) return identity
  const canonical = canonicalPhone(phone) || phone
  const id = await tomkayIdForPhone(canonical)
  let stored: TomkayIdentity | null = null
  try {
    const raw = localStorage.getItem(`${IDENTITY_PREFIX}${id}`)
    if (raw) stored = deserializeTomkayIdentity(JSON.parse(raw))
  } catch {
    stored = null
  }
  if (!stored) {
    // Eski sürümde ulusal numaradan türetilmiş kimlik vardı: anahtarları
    // koruyup yeni kanonik ID ile yeniden kaydet, böylece güvenlik kodu değişmez.
    const legacyId = await tomkayIdForPhone(phone)
    if (legacyId !== id) {
      try {
        const raw = localStorage.getItem(`${IDENTITY_PREFIX}${legacyId}`)
        if (raw) stored = deserializeTomkayIdentity(JSON.parse(raw))
      } catch {
        stored = null
      }
    }
  }
  if (stored) {
    if (stored.id !== id) stored = { ...stored, id }
  } else {
    stored = await createTomkayIdentity(canonical)
  }
  try {
    localStorage.setItem(`${IDENTITY_PREFIX}${id}`, JSON.stringify(serializeTomkayIdentity(stored)))
  } catch {
    /* storage unavailable: oturum boyunca bellekte tutulur */
  }
  identity = stored
  return stored
}

export async function getActiveTomkayIdentity(): Promise<TomkayIdentity | null> {
  return identity
}

function send(message: Record<string, unknown>): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
}

function request(message: Record<string, unknown>): Promise<any> {
  const r = ++requestCounter
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pending.delete(r)
      resolve({ t: 'error', code: 'timeout' })
    }, 8000)
    pending.set(r, (value) => {
      window.clearTimeout(timer)
      resolve(value)
    })
    send({ ...message, r })
  })
}

function scheduleReconnect(): void {
  if (stopped || reconnectTimer !== null) return
  const delay = RECONNECT_DELAYS[Math.min(reconnectAttempt, RECONNECT_DELAYS.length - 1)]
  reconnectAttempt += 1
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null
    void connect()
  }, delay)
}

async function onSocketMessage(event: MessageEvent<string>): Promise<void> {
  let message: any
  try {
    message = JSON.parse(event.data)
  } catch {
    inboundFrameCount += 1
    emitDiagnostic('frame', {
      type: 'invalid_json',
      first: inboundFrameCount === 1,
      bytes: typeof event.data === 'string' ? event.data.length : 0,
      preview: typeof event.data === 'string' ? event.data.slice(0, 120) : '',
      server: serverUrl,
    })
    return
  }
  inboundFrameCount += 1
  const frameType = typeof message?.t === 'string' ? message.t : 'unknown'
  // El sıkışması görünür olsun: ilk frame türü, challenge/registered/error
  // sırası ve beklenmeyen yanıtlar tanılama kaydına yazılır.
  if (status !== 'online' || frameType !== 'msg') {
    emitDiagnostic('frame', {
      type: frameType,
      first: inboundFrameCount === 1,
      count: inboundFrameCount,
      request: typeof message?.r === 'number' ? message.r : null,
      code: typeof message?.code === 'string' ? message.code : '',
      server: serverUrl,
    })
  }
  if (typeof message?.r === 'number' && pending.has(message.r)) {
    const resolve = pending.get(message.r)
    pending.delete(message.r)
    resolve?.(message)
  }

  // Sunucu kayıt/imza doğrulamasını reddederse eski kod bunu yalnızca
  // "request" sözüne bırakıyordu; istemci "connecting" durumunda asılı
  // kalıyordu. Şimdi açıkça loglanır ve soket kapatılıp yeniden bağlanılır.
  if (message?.t === 'error') {
    const code = String(message.code ?? 'unknown')
    emitDiagnostic('server_error', {
      code,
      request: typeof message.r === 'number' ? message.r : null,
      server: serverUrl,
      state: status,
    })
    if (code === 'id_taken' && (await recoverFromIdTaken())) return
    if (['auth_failed', 'id_taken', 'bad_request', 'unknown_type'].includes(code)) {
      emitDiagnostic('handshake_failed', { code, server: serverUrl })
      clearSocketTimers()
      const current = socket
      socket = null
      if (current) {
        try { current.close(4002, `handshake_${code}`) } catch { /* ignore */ }
      }
      if (!stopped) {
        setStatus('offline')
        scheduleReconnect()
      }
    }
    return
  }

  if (message?.t === 'challenge' && identity) {
    try {
      const challengeSocket = socket
      const challengeIdentity = identity
      const nonce = Uint8Array.from(atob(message.nonce), (char) => char.charCodeAt(0))
      const sig = signTomkayChallenge(identity, nonce)
      const registered = await request({
        t: 'register',
        id: identity.id,
        edPub: btoa(String.fromCharCode(...identity.edPub)),
        xPub: btoa(String.fromCharCode(...identity.xPub)),
        recovery: recoveringIdTaken || idTakenRecoveries > 0,
      })
      emitDiagnostic('register', {
        response: String(registered?.t ?? 'none'),
        code: String(registered?.code ?? ''),
        nonceBytes: nonce.length,
        server: serverUrl,
      })
      // Kayıt sırasında id_taken kurtarması soketi/kimliği değiştirdiyse eski
      // nonce ile imzalanmış auth gönderilmez.
      if (socket !== challengeSocket || identity !== challengeIdentity || !identity) return
      send({ t: 'auth', id: identity.id, sig, platform: detectPlatform() })
      emitDiagnostic('auth_sent', { id: identity.id, server: serverUrl })
    } catch (error) {
      emitDiagnostic('challenge_failed', { error: String(error), server: serverUrl })
      const current = socket
      socket = null
      if (current) {
        try { current.close(4003, 'challenge_failed') } catch { /* ignore */ }
      }
      if (!stopped) {
        setStatus('offline')
        scheduleReconnect()
      }
    }
    return
  }
  if (message?.t === 'challenge' && !identity) {
    emitDiagnostic('challenge_without_identity', { server: serverUrl })
    return
  }

  if (message?.t === 'ready') {
    reconnectAttempt = 0
    idTakenRecoveries = 0
    lastReadyAt = Date.now()
    if (readyTimer !== null) window.clearTimeout(readyTimer)
    readyTimer = null
    setStatus('online')
    lastWatchSignature = ''
    if (watchIds.size > 0) {
      lastWatchSignature = watchSignature()
      send({ t: 'watch', ids: [...watchIds].slice(0, 500) })
    }
    if (fcmToken) send({ t: 'fcm', token: fcmToken })
    if (selfRelayPhone) sendRelayPhoneRegister()
    startPresenceHeartbeat()
    void flushOutbound()
    // Native arka plan servisine kimlik bilgilerini kaydet (keepalive modunda çalışacak)
    // edPriv: native Java tarafında Ed25519 challenge imzalamak için
    // xPub: sunucuya kayıt sırasında gönderilecek gerçek X25519 public key
    // xPriv: native Java tarafında şifreli zarfları (mesaj/arama) çözmek için
    // ntfyTopic: Ayarlar → Pil & Arka Plan Koruması altından kullanıcının girdiği ntfy topic URL'i
    const ntfyTopic = localStorage.getItem('kaytom_ntfy_topic') || undefined
    void saveBackgroundRelayCredentials(
      identity!.id,
      startedPhone,
      serverUrl,
      btoa(String.fromCharCode(...identity!.edPub)),
      btoa(String.fromCharCode(...identity!.edPriv)),
      btoa(String.fromCharCode(...identity!.xPub)),
      btoa(String.fromCharCode(...identity!.xPriv)),
      true,
      ntfyTopic
    )
    handlers.onReady?.(identity!)
    return
  }

  if (message?.t === 'user' || message?.t === 'users') {
    const list = message.t === 'users' && Array.isArray(message.users) ? message.users : [message]
    list.forEach((peer: TomkayPeer) => {
      cacheTomkayPeer(peer)
    })
    return
  }

  if (message?.t === 'presence' && Array.isArray(message.list)) {
    // Presence çerçevesi her zaman güncel durumu taşır; önbellekteki eşin
    // çevrimiçi/arka plan/son görülme alanlarını da tazele.
    message.list.forEach((item: Partial<TomkayPresenceEntry> & { id?: unknown }) => {
      if (!item?.id) return
      const cached = peers.get(String(item.id))
      if (!cached) return
      const next = mergePresenceFields(cached, item)
      peers.set(next.id, next)
      if (next.phone) peers.set(canonicalPhone(next.phone) || next.phone, next)
    })
    handlers.onPresence?.(message.list as TomkayPresenceEntry[])
    return
  }

  // Canlı OTA sinyali: sunucudan tüm kullanıcılara yayınlanan yeni sürüm.
  if (message?.t === 'app_update') {
    void import('./appUpdate').then((m) => m.consumeIncomingAppUpdate(message))
    return
  }

  // Genel duyuru / bakım bandı yayını (Uygulama Sahibi'nden).
  if (message?.t === 'admin_broadcast') {
    const b: AdminBroadcast = {
      id: String(message.id || ''),
      text: String(message.text || message.message || ''),
      kind: message.kind === 'maintenance' ? 'maintenance' : 'announcement',
      at: Number(message.at || Date.now()),
    }
    broadcastListeners.forEach((listener) => listener(b))
    return
  }
  if (message?.t === 'admin_broadcast_clear') {
    broadcastListeners.forEach((listener) => listener(null))
    return
  }

  if (message?.t === 'msg' && identity) {
    const from = String(message.from ?? '')
    const peer = peers.get(from) ?? (await lookupTomkayPeer(from))
    if (peer) {
      try {
        const payload = await openTomkayEnvelope<any>(identity, from, peer.xPub, message.env as TomkayEnvelope)
        emitDiagnostic('TOMKAY_RECV', { mid: String(message.mid ?? ''), from, type: String(payload?.type ?? '') })
        handlers.onMessage?.({ mid: String(message.mid ?? ''), from, payload, envelope: message.env })
      } catch {
        // Bozuk/uyuşmayan zarf sessizce atılır; sunucu içeriği zaten okuyamaz.
      }
    }
    send({ t: 'ack', mid: message.mid })
  }
}

/** localStorage'daki TÜM kayıtlı Tomkay kimliklerini siler (eski/yedekten dönen kopyalar dahil). */
function purgeStoredIdentities(): number {
  let removed = 0
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key && key.startsWith(IDENTITY_PREFIX)) keys.push(key)
    }
    keys.forEach((key) => {
      localStorage.removeItem(key)
      removed += 1
    })
  } catch {
    /* storage unavailable */
  }
  return removed
}

/**
 * `id_taken` otomatik kurtarma: eski yerel kimliği temizler, yeni anahtar
 * çiftiyle kimliği yeniden üretir ve beklemeden yeniden bağlanıp kaydolur.
 * Dönüş değeri true ise kurtarma başlatıldı (çağıran normal geri çekilmeyi atlar).
 */
async function recoverFromIdTaken(): Promise<boolean> {
  if (stopped || recoveringIdTaken || !startedPhone) return false
  if (idTakenRecoveries >= MAX_ID_TAKEN_RECOVERIES) {
    emitDiagnostic('id_taken_giveup', { attempts: idTakenRecoveries, server: serverUrl })
    return false
  }
  recoveringIdTaken = true
  idTakenRecoveries += 1
  const generation = ++connectGeneration
  try {
    const oldId = identity?.id ?? ''
    const removed = purgeStoredIdentities()
    emitDiagnostic('id_taken_recovery', { attempt: idTakenRecoveries, oldId, removed, server: serverUrl })

    clearSocketTimers()
    const current = socket
    socket = null
    connectInFlight = false
    if (current) {
      try { current.close(4004, 'id_taken_recovery') } catch { /* ignore */ }
    }
    pending.forEach((resolve) => resolve({ t: 'error', code: 'closed' }))
    pending.clear()

    const fresh = await createTomkayIdentity(startedPhone)
    try {
      localStorage.setItem(`${IDENTITY_PREFIX}${fresh.id}`, JSON.stringify(serializeTomkayIdentity(fresh)))
    } catch {
      /* storage unavailable: oturum boyunca bellekte tutulur */
    }
    if (stopped || generation !== connectGeneration) return true
    identity = fresh
    peers.clear()
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    reconnectAttempt = 0
    lastWatchSignature = ''
    setStatus('connecting')
    emitDiagnostic('id_taken_recovered', { id: fresh.id, server: serverUrl })
    void connect()
    return true
  } catch (error) {
    emitDiagnostic('id_taken_recovery_failed', { error: String(error), server: serverUrl })
    return false
  } finally {
    recoveringIdTaken = false
  }
}

function clearSocketTimers(): void {
  if (openTimer !== null) window.clearTimeout(openTimer)
  if (readyTimer !== null) window.clearTimeout(readyTimer)
  openTimer = null
  readyTimer = null
}

/** wss://host -> https://host/health; yerel/şifresiz adreslerde uyandırma yapılmaz. */
function serverWakeUrl(url: string): string {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'wss:' && parsed.protocol !== 'https:') return ''
    if (['localhost', '127.0.0.1', '::1', '[::1]'].includes(parsed.hostname)) return ''
    return `${parsed.protocol === 'wss:' ? 'https:' : parsed.protocol}//${parsed.host}/health`
  } catch {
    return ''
  }
}

/**
 * Render gibi uykuya geçen sunucularda WebSocket el sıkışması Cold-start
 * bitmeden zaman aşımına uğrayabiliyor. Soketten önce /health adresine
 * istek atarak sunucuyu uyandırır; sonuç ne olursa olsun devam edilir.
 */
async function wakeServer(url: string): Promise<void> {
  const wakeUrl = serverWakeUrl(url)
  if (!wakeUrl || typeof fetch !== 'function') return
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), WAKE_TIMEOUT_MS)
  emitDiagnostic('WAKE_START', { url: wakeUrl, timeoutMs: WAKE_TIMEOUT_MS })
  try {
    await fetch(wakeUrl, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    })
    emitDiagnostic('WAKE_OK', { url: wakeUrl, ms: Date.now() - startedAt })
  } catch (error) {
    const name = (error as { name?: string } | null)?.name ?? ''
    emitDiagnostic('WAKE_FAILED', {
      url: wakeUrl,
      ms: Date.now() - startedAt,
      error: name === 'AbortError' ? 'timeout' : String(error),
    })
  } finally {
    window.clearTimeout(timer)
  }
}

async function connect(): Promise<void> {
  if (!identity || !serverUrl || connectInFlight) return
  // Açık veya açılmakta olan bir soket varken ikinci bağlantı kurma.
  if (socket && socket.readyState <= WebSocket.OPEN) return
  stopped = false
  const generation = ++connectGeneration
  connectInFlight = true
  setStatus('connecting')
  inboundFrameCount = 0
  const shouldWake =
    Date.now() - lastReadyAt > WAKE_FRESH_MS && Date.now() - lastWakeAt > WAKE_RETRY_MS
  emitDiagnostic('connect', { server: serverUrl, attempt: reconnectAttempt, wake: shouldWake })
  try {
    if (shouldWake) {
      lastWakeAt = Date.now()
      await wakeServer(serverUrl)
    }
    if (stopped || generation !== connectGeneration) return

    const ws = new WebSocket(serverUrl)
    socket = ws
    let opened = false

    openTimer = window.setTimeout(() => {
      if (opened || socket !== ws) return
      emitDiagnostic('open_timeout', {
        server: serverUrl,
        timeoutMs: SOCKET_OPEN_TIMEOUT_MS,
        readyState: ws.readyState,
      })
      clearSocketTimers()
      if (socket === ws) socket = null
      try { ws.close() } catch { /* zaten kapalı */ }
      if (stopped) return
      setStatus('offline')
      scheduleReconnect()
    }, SOCKET_OPEN_TIMEOUT_MS)

    ws.onopen = () => {
      opened = true
      lastSocketOpenedAt = Date.now()
      if (openTimer !== null) window.clearTimeout(openTimer)
      openTimer = null
      emitDiagnostic('open', {
        server: serverUrl,
        readyState: ws.readyState,
        protocol: ws.protocol,
      })
      // Sunucu challenge gönderse bile auth/ready el sıkışması yarıda
      // kalabilir; 10 sn içinde online olunamazsa soketi kapatıp yeniden dene.
      readyTimer = window.setTimeout(() => {
        if (socket !== ws || status === 'online') return
        emitDiagnostic('ready_timeout', {
          server: serverUrl,
          timeoutMs: AUTH_READY_TIMEOUT_MS,
          state: status,
          frames: inboundFrameCount,
        })
        clearSocketTimers()
        try { ws.close(4001, 'ready_timeout') } catch { /* ignore */ }
      }, AUTH_READY_TIMEOUT_MS)
    }
    ws.onmessage = (event) => void onSocketMessage(event)
    ws.onclose = (event) => {
      clearSocketTimers()
      // Bilinçli olarak kapatılan eski soket yeniden bağlantı döngüsü başlatmasın.
      if (socket !== ws) return
      socket = null
      emitDiagnostic('close', {
        code: event.code,
        reason: event.reason || '',
        wasClean: event.wasClean,
        frames: inboundFrameCount,
        durationMs: lastSocketOpenedAt > 0 ? Date.now() - lastSocketOpenedAt : null,
        server: serverUrl,
      })
      pending.forEach((resolve) => resolve({ t: 'error', code: 'closed' }))
      pending.clear()
      if (stopped) return
      setStatus('offline')
      // Aynı kimlik başka bir sekme/cihaz tarafından devralındıysa hemen yeniden
      // bağlanmak iki tarafın birbirini sonsuza kadar değiştirmesine yol açar.
      // Bu sekme pasif kalır; ağ değişimi veya kullanıcı etkileşimi yeniden dener.
      if (event.reason !== 'replaced') scheduleReconnect()
    }
    ws.onerror = (event) => {
      const detail = event as ErrorEvent
      emitDiagnostic('error', {
        server: serverUrl,
        message: String(detail?.message ?? ''),
        readyState: ws.readyState,
      })
      try { ws.close() } catch { /* ignore */ }
    }
  } catch (error) {
    emitDiagnostic('connect_failed', { server: serverUrl, error: String(error) })
    if (generation === connectGeneration) {
      setStatus('offline')
      scheduleReconnect()
    }
  } finally {
    if (generation === connectGeneration) connectInFlight = false
  }
}

/** FCM sinyaliyle uygulama uyandığında geri çekilme süresini atlayıp bağlanır. */
export function wakeTomkay(): void {
  if (stopped || !identity || !serverUrl) return
  // Push, çevrimdışı alıcıya ulaşmak için gönderilir. Soket açık veya
  // açılmakta ise mesaj WebSocket üzerinden gelir; bağlantıyı kesip yeniden
  // kurmak gereksiz "connecting" titremesi ve zaman aşımı sıfırlaması yaratır.
  if (socket && socket.readyState <= WebSocket.OPEN) return
  // Zaten devam eden bir bağlantı denemesi varsa onu sıfırlama; kendi
  // 45 sn'lik açılış zaman aşımı ve yeniden deneme döngüsü var.
  if (connectInFlight) return
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  reconnectAttempt = 0
  connectGeneration += 1
  clearSocketTimers()
  const old = socket
  socket = null
  if (old) {
    try { old.close() } catch { /* zaten kapalı */ }
  }
  void connect()
}

/** Firebase token'ını Tomkay rölesine kaydeder; bağlantı gelince yeniden gönderilir. */
export function registerFcmToken(token: string): void {
  if (!token) return
  fcmToken = token
  send({ t: 'fcm', token })
}

function relayDeviceId(): string {
  try {
    return String(localStorage.getItem('kaytom_device_id_v1') || localStorage.getItem('kaytom_device_id') || '').trim()
  } catch {
    return ''
  }
}

/**
 * Bu cihazın telefon numarasını sunucuya bildirir; sunucu phone->kimlik
 * eşlemesini kurar (çağrı/mesaj adresleme buna dayanır). Soket her aşamada
 * (auth sonrası 'ready') otomatik yeniden gönderilir, böylece kurulum sırasında
 * soket hazır değilken kaybolan kayıt bir sonraki bağlantıda onarılır.
 */
export function registerPhoneNumber(phone: string, deviceId: string): Promise<boolean> {
  const normalized = canonicalPhone(phone) || phone
  if (!normalized) return Promise.resolve(false)
  selfRelayPhone = normalized
  pendingDeviceId = String(deviceId || '')
  if (socket?.readyState === WebSocket.OPEN && status === 'online') {
    return request({ t: 'phone-register', phone: normalized, deviceId: pendingDeviceId, platform: detectPlatform() }).then((response) => {
      const ok = response?.t === 'phone-registered'
      emitDiagnostic('phone_register', {
        response: ok ? 'ok' : String(response?.t ?? response?.code ?? 'no_response'),
      })
      return ok
    })
  }
  // Soket henüz 'ready' değil: 'ready' kolları sendRelayPhoneRegister ile tekrar dener.
  emitDiagnostic('phone_register', { response: 'queued_for_ready' })
  return Promise.resolve(false)
}

/** Kimliği doğrulanmış ve hazır sokette kendi telefonunu idempotent gönderir. */
function sendRelayPhoneRegister(): void {
  if (!selfRelayPhone || socket?.readyState !== WebSocket.OPEN || status !== 'online') return
  send({ t: 'phone-register', phone: selfRelayPhone, deviceId: pendingDeviceId || relayDeviceId(), platform: detectPlatform() })
}

export async function startTomkay(phone: string, nextHandlers: TomkayHandlers = {}): Promise<boolean> {
  const url = await resolveTomkayServerUrl()
  if (!url) return false
  const canonical = canonicalPhone(phone) || phone
  // FCM uyandırması veya React effect'i aynı kimlikle tekrar çağırabilir.
  // Bu durumda soketi kapatıp yeniden açmak yerine yalnızca handler'ları
  // tazele; bağlantı gerçekten koptuysa yeniden bağlan.
  if (!stopped && identity && serverUrl === url && startedPhone === canonical) {
    handlers = nextHandlers
    if (status === 'offline') void connect()
    return true
  }
  stopTomkay()
  serverUrl = url
  handlers = nextHandlers
  stopped = false
  identity = await loadTomkayIdentity(phone)
  startedPhone = canonical
  selfRelayPhone = canonical
  pendingDeviceId = pendingDeviceId || ''
  await connect()
  return true
}

export function stopTomkay(): void {
  stopped = true
  connectGeneration += 1
  connectInFlight = false
  clearSocketTimers()
  if (reconnectTimer !== null) {
    window.clearTimeout(reconnectTimer)
    reconnectTimer = null
  }
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer)
    retryTimer = null
  }
  if (socket) {
    const ws = socket
    socket = null
    try { ws.close() } catch { /* ignore */ }
  }
  pending.forEach((resolve) => resolve({ t: 'error', code: 'stopped' }))
  pending.clear()
  watchIds.clear()
  lastWatchSignature = ''
  stopPresenceHeartbeat()
  startedPhone = ''
  idTakenRecoveries = 0
  recoveringIdTaken = false
  setStatus('offline')
}

function isPhoneLike(value: string): boolean {
  const raw = String(value ?? '').trim()
  if (!raw) return false
  return raw.includes('+') || /^\d{7,}$/.test(raw.replace(/[\s().-]/g, ''))
}

function normalizeTomkayTarget(value: string): string {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  if (isPhoneLike(raw)) return canonicalPhone(raw) || raw
  return raw
}

export async function lookupTomkayPeer(idOrPhone: string): Promise<TomkayPeer | null> {
  const lookup = normalizeTomkayTarget(idOrPhone)
  if (!lookup) return null
  const cached = peers.get(lookup) ?? peers.get(idOrPhone)
  if (cached) return cached
  const response = await request({ t: 'lookup', id: lookup })
  if (response?.t === 'error' || !response?.xPub) return null
  const peer = cacheTomkayPeer({ ...(response as object), originalLookup: idOrPhone !== lookup ? idOrPhone : undefined })
  if (peer && idOrPhone !== lookup) peers.set(idOrPhone, peer)
  return peer
}

function mergePresenceFields(cached: TomkayPeer, item: Partial<TomkayPresenceEntry>): TomkayPeer {
  const next: TomkayPeer = { ...cached }
  if (typeof item.online === 'boolean') next.online = item.online
  if (typeof item.registered === 'boolean') next.registered = item.registered
  if (typeof item.pushReady === 'boolean') next.pushReady = item.pushReady
  if (typeof item.backgroundReady === 'boolean') next.backgroundReady = item.backgroundReady
  if (typeof item.lastSeen === 'number') next.lastSeen = item.lastSeen
  if (item.state === 'online' || item.state === 'background' || item.state === 'offline' || item.state === 'unregistered') {
    next.state = item.state
  }
  if (item.phone && !next.phone) next.phone = String(item.phone)
  return next
}

function cacheTomkayPeer(raw: Partial<TomkayPeer> & { id?: unknown; edPub?: unknown; xPub?: unknown; phone?: unknown; originalLookup?: unknown }): TomkayPeer | null {
  if (!raw?.id || !raw.xPub || !raw.edPub) return null
  const peer: TomkayPeer = {
    id: String(raw.id),
    edPub: String(raw.edPub),
    xPub: String(raw.xPub),
    phone: raw.phone ? String(raw.phone) : undefined,
    ...(typeof raw.online === 'boolean' ? { online: raw.online } : {}),
    ...(typeof raw.registered === 'boolean' ? { registered: raw.registered } : {}),
    ...(typeof raw.pushReady === 'boolean' ? { pushReady: raw.pushReady } : {}),
    ...(typeof raw.backgroundReady === 'boolean' ? { backgroundReady: raw.backgroundReady } : {}),
    ...(typeof raw.lastSeen === 'number' ? { lastSeen: raw.lastSeen } : {}),
    ...(raw.state ? { state: raw.state } : {}),
  }
  peers.set(peer.id, peer)
  if (peer.phone) peers.set(canonicalPhone(peer.phone) || peer.phone, peer)
  if (raw.originalLookup) peers.set(normalizeTomkayTarget(String(raw.originalLookup)), peer)
  return peer
}

export async function lookupTomkayPeers(ids: string[]): Promise<TomkayPeer[]> {
  const normalized = Array.from(new Set(ids.map((id) => normalizeTomkayTarget(id)).filter(Boolean))).slice(0, 500)
  const phoneLookups = normalized.filter((id) => isPhoneLike(id) && !peers.has(id))
  const idLookups = normalized.filter((id) => !isPhoneLike(id) && !peers.has(id))
  // Sunucunun telefon->kimlik eşlemesi boş/eksik olsa bile (henüz telefon
  // kaydedilmemişse) telefon numarasından DETERMINISTIK Tomkay kimliği
  // hesaplanır. Alıcı yalnızca bir 'users' kaydına sahipse (kimlik zaten
  // kurulmuşsa) hedef yine de bulunur; çağrı/mesaj senkron akışı çalışır.
  const computedCids = new Map<string, string>()
  await Promise.all(
    phoneLookups.map(async (phone) => {
      try {
        const cid = await tomkayIdFor(phone)
        if (cid && !peers.has(cid)) {
          idLookups.push(cid)
          computedCids.set(phone, cid)
        }
      } catch {
        /* hesaplanamadı */
      }
    }),
  )
  if (phoneLookups.length > 0 || idLookups.length > 0) {
    const response = await request({
      t: 'lookupMany',
      ...(idLookups.length > 0 ? { ids: idLookups } : {}),
      ...(phoneLookups.length > 0 ? { phones: phoneLookups } : {}),
    })
    if (Array.isArray(response?.users)) {
      response.users.forEach((peer: TomkayPeer & { originalLookup?: unknown }) => {
        const cached = cacheTomkayPeer(peer)
        if (cached) peers.set(peer.id, cached)
        if (cached?.phone) {
          const c = canonicalPhone(cached.phone)
          if (c) phoneLookups.filter((p) => canonicalPhone(p) === c).forEach((p) => peers.set(p, cached))
        }
      })
    }
  }
  const result: Array<TomkayPeer | null> = []
  for (const id of normalized) {
    let peer = peers.get(id) ?? null
    if (!peer && isPhoneLike(id)) {
      try {
        const cid = computedCids.get(id) ?? (await tomkayIdFor(id))
        peer = peers.get(cid) ?? null
      } catch {
        peer = null
      }
    }
    result.push(peer)
  }
  return result.filter((peer): peer is TomkayPeer => Boolean(peer))
}

export function watchTomkayPeers(ids: string[]): void {
  ids.forEach((id) => watchIds.add(id))
  if (status !== 'online' || watchIds.size === 0) return
  const signature = watchSignature()
  if (signature === lastWatchSignature) return
  lastWatchSignature = signature
  send({ t: 'watch', ids: [...watchIds].slice(0, 500) })
}

/**
 * Telefon numaralarının dört durumlu erişilebilirliğini HTTP üzerinden toplu
 * sorgular. WebSocket bağlı değilken de çalışır; kişi listesi açılınca çağrılır.
 */
export async function checkTomkayPresence(phones: string[], ids: string[] = []): Promise<TomkayPresenceEntry[]> {
  const phoneList = Array.from(new Set(phones.map((phone) => canonicalPhone(phone)).filter(Boolean))).slice(0, 500)
  const idList = Array.from(new Set(ids.map((id) => String(id || '').trim()).filter(Boolean))).slice(0, 500)
  if (phoneList.length === 0 && idList.length === 0) return []
  try {
    const base = await getActiveTomkayServerUrlHttps()
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10_000)
    try {
      const response = await fetch(`${base}/api/presence/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phones: phoneList, ids: idList }),
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      })
      if (!response.ok) return []
      const data = await response.json()
      const list: TomkayPresenceEntry[] = Array.isArray(data?.presence) ? data.presence : []
      list.forEach((item) => {
        if (!item?.id) return
        const cached = peers.get(String(item.id))
        if (!cached) return
        const next = mergePresenceFields(cached, item)
        peers.set(next.id, next)
        if (next.phone) peers.set(canonicalPhone(next.phone) || next.phone, next)
      })
      return list
    } finally {
      window.clearTimeout(timer)
    }
  } catch {
    return []
  }
}

export interface TomkayPushHint {
  kind: 'call' | 'message'
  callId?: string
  conversationId?: string
  callKind?: 'audio' | 'video'
  fromName?: string
}

function enqueueSend(entry: QueuedSend): void {
  if (outbound.length >= MAX_OUTBOUND) {
    const dropped = outbound.shift()
    emitDiagnostic('TOMKAY_SEND', {
      step: 'queue',
      targets: dropped?.toIds.join(',') ?? '',
      response: 'dropped',
      error: 'queue_full',
    })
  }
  outbound.push(entry)
}

function scheduleRetry(): void {
  if (retryTimer !== null || stopped || outbound.length === 0) return
  retryTimer = window.setTimeout(() => {
    retryTimer = null
    void flushOutbound()
  }, 3000)
}

async function dispatchTomkaySend(entry: QueuedSend): Promise<{ sent: number; retry: boolean }> {
  const ids = Array.from(new Set(entry.toIds.filter(Boolean)))
  const targets = await lookupTomkayPeers(ids)
  const found = new Set(targets.map((target) => target.id))
  ids.filter((id) => !found.has(id)).forEach((id) =>
    emitDiagnostic('TOMKAY_SEND', {
      step: 'lookup',
      to: id,
      response: 'no_user',
      error: 'peer_not_registered',
      hint: entry.hint?.kind ?? '',
    }),
  )
  if (targets.length === 0 || !identity) return { sent: 0, retry: true }

  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        const env = await sealTomkayEnvelope(identity!, target.id, target.xPub, entry.payload)
        const response = await request({ t: 'send', to: target.id, env, ...(entry.hint ? { hint: entry.hint } : {}) })
        const ok = response?.t === 'sent'
        const error = ok ? '' : String(response?.code || response?.t || 'no_response')
        emitDiagnostic('TOMKAY_SEND', {
          step: 'send',
          to: target.id,
          mid: String(response?.mid ?? ''),
          response: String(response?.t ?? 'none'),
          delivered: Boolean(response?.delivered),
          error,
          hint: entry.hint?.kind ?? '',
        })
        return { ok, error }
      } catch (error) {
        emitDiagnostic('TOMKAY_SEND', {
          step: 'send',
          to: target.id,
          response: 'none',
          error: String(error),
          hint: entry.hint?.kind ?? '',
        })
        return { ok: false, error: 'exception' }
      }
    }),
  )
  const sent = results.filter((item) => item.ok).length
  const retry = results.some((item) =>
    !item.ok && ['no_user', 'timeout', 'closed', 'stopped', 'exception'].includes(item.error),
  )
  return { sent, retry }
}

/** Bağlantı gelince bekleyen şifreli zarfları sunucuya iletir. */
async function flushOutbound(): Promise<void> {
  if (flushing || status !== 'online' || !identity || socket?.readyState !== WebSocket.OPEN || outbound.length === 0) return
  flushing = true
  try {
    const batch = outbound.splice(0, outbound.length)
    for (const entry of batch) {
      const result = await dispatchTomkaySend(entry)
      if (result.retry && entry.attempts < 5) enqueueSend({ ...entry, attempts: entry.attempts + 1 })
    }
  } finally {
    flushing = false
  }
  if (outbound.length > 0) scheduleRetry()
}

/**
 * Çevrimdışı algılana bile gönderimi engellemez: zarf kuyruğa alınır, bağlantı
 * ya da alıcı kaydı gelince FCM ipucuyla birlikte yeniden denenir.
 */
export async function sendTomkayPayload(toIds: string[], payload: unknown, hint?: TomkayPushHint): Promise<number> {
  const rawIds = Array.from(new Set((toIds ?? []).map((id) => normalizeTomkayTarget(id)).filter(Boolean)))
  // Güvenlik: sadece telefon benzeri hedefler veya 24+ hex karakterli Tomkay ID'leri geçir.
  // Supabase userId (user_...) gibi bilinmeyen formatlar sessizce atılır.
  const isTomkayId = (v: string) => /^[a-f0-9]{24,}$/i.test(v)
  const ids = rawIds.filter((id) => isPhoneLike(id) || isTomkayId(id))
  if (ids.length !== rawIds.length) {
    const dropped = rawIds.filter((id) => !isPhoneLike(id) && !isTomkayId(id))
    emitDiagnostic('TOMKAY_SEND', {
      step: 'filter',
      dropped: dropped.join(','),
      kept: ids.join(','),
      hint: hint?.kind ?? '',
    })
  }
  if (ids.length === 0) return 0
  const entry: QueuedSend = { toIds: ids, payload, hint, attempts: 0 }
  if (!identity || status !== 'online' || socket?.readyState !== WebSocket.OPEN) {
    const reason = !identity ? 'no_identity' : status !== 'online' ? 'offline' : 'socket_closed'
    emitDiagnostic('TOMKAY_SEND', {
      step: 'queue',
      targets: ids.join(','),
      response: 'queued',
      error: reason,
      hint: hint?.kind ?? '',
      server: serverUrl,
    })
    enqueueSend(entry)
    return 0
  }
  const result = await dispatchTomkaySend(entry)
  if (result.retry && entry.attempts < 5) {
    enqueueSend({ ...entry, attempts: 1 })
    scheduleRetry()
  }
  return result.sent
}

export async function tomkayIdFor(phone: string): Promise<string> {
  return tomkayIdForPhone(canonicalPhone(phone) || phone)
}
