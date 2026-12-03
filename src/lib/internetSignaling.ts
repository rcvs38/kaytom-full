/**
 * İnternet sinyali: herkese açık MQTT üzerinden KAYTOM arama sinyalleri.
 *
 * - Mobil operatörler standart dışı WSS portlarını engelleyebildiği için tüm
 *   broker'lara aynı anda bağlanılır. Erişilebilen her broker havuza alınır,
 *   hepsine abone olunur ve yayınlar hepsine birden gönderilir; böylece iki
 *   cihaz farklı bir broker'da olsa bile ortak broker üzerinden buluşurlar.
 * - Wi-Fi/mobil veri geçişinde soket beklemeden yeniden kurulur, kuyruk
 *   korunur ve yeni ağ üzerinden hemen gönderilir.
 * - Sinyaller AES-GCM ile şifrelenir; broker yalnızca hash'lenmiş alıcı
 *   kanalını ve şifreli paketi görür.
 * - Medya (ses/görüntü) WebRTC ile uçtan uca kalır; TURN yalnızca gerekirse
 *   şifreli paketleri aktarır.
 * - Yerel röle aktifse sinyal iki kanaldan da gönderilir; alıcı taraf
 *   `id` alanına göre tekrar eden paketleri yok sayar.
 * - Alıcı kanalı E.164 telefon numarasından türetilir; eski oturumlar için
 *   kullanıcı kimliği kanalı da dinlenir.
 */

import {
  NETWORK_CHANGE_EVENT,
  getNetworkSignature,
  networkChangeSignature,
  startNetworkEvents,
  type NetworkChangeInfo,
} from './networkInfo'
import { phoneAliasKeys } from './peerTargets'

/** Kendi WSS broker'ınız varsa (örn. 443) .env ile ekleyebilirsiniz; ilk denenir. */
function envBrokers(): string[] {
  try {
    const raw = String((import.meta.env as Record<string, unknown>).VITE_MQTT_BROKERS ?? '')
    return raw.split(/[\s,;]+/).map((item) => item.trim()).filter((item) => /^wss:\/\//i.test(item))
  } catch {
    return []
  }
}

/**
 * 443 numaralı port neredeyse tüm operatörlerde açık olduğu için ilk sıradadır.
 * Tüm uç noktalar paralel denenir; erişilebilen her broker açık tutulur,
 * hepsine abone olunur ve yayınlar hepsine gönderilir.
 */
const BROKERS = [
  ...envBrokers(),
  'wss://mqtt.eclipseprojects.io:443/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
]
const CONNECT_TIMEOUT_MS = 4_000
const SUBSCRIBE_TIMEOUT_MS = 4_000
const QUEUE_TTL_MS = 120_000
const TOPIC_PREFIX = 'kaytom/1.0/inbox'
const APP_SALT = 'kaytom-internet-signaling-v1'
const KEEPALIVE_SECONDS = 60

const LOG_PREFIX = '[KAYTOM][MQTT]'

export const MQTT_DIAGNOSTIC_EVENT = 'kaytom:mqtt-diagnostic'

type SignalDirection = 'TX' | 'RX' | 'QUEUE' | 'FLUSH'

interface InternetIdentity {
  id: string
  name: string
  phone: string
}

interface EncryptedEnvelope {
  v: 1
  iv: string
  ct: string
}

interface QueuedPublish {
  topic: string
  payload: Uint8Array
  row: any
  createdAt: number
}

interface BrokerAttempt {
  url: string
  ws: WebSocket
  buffer: Uint8Array
  timer: number | null
  settled: boolean
}

/**
 * Tek bir broker bağlantısı. Cihazlar farklı broker'lara düştüğünde
 * sinyaller birbirine ulaşmıyordu; bu yüzden her cihaz erişebildiği TÜM
 * broker'lara bağlanır, hepsine abone olur ve hepsine yayın yapar.
 */
interface BrokerLink {
  url: string
  ws: WebSocket
  incoming: Uint8Array
  connected: boolean
  subscribeTimer: number | null
  pingTimer: number | null
  pingSentAt: number | null
  retryTimer: number | null
}

let identity: InternetIdentity | null = null
let deliver: ((row: any) => void) | null = null
/** Yazılı mesaj paketleri (kind: 'chat_message') arama işleyicisine değil buraya gider. */
let messageHandler: ((row: any) => void) | null = null
/** Genel halka açık brokerlar için güvenli üst sınır; büyük paketler yalnızca Tomkay'dan gider. */
const MAX_PACKET_BYTES = 200_000
let inboxTopics: string[] = []
let stopped = true
let connecting = false
let connectionGeneration = 0
let attempts: BrokerAttempt[] = []
let links = new Map<string, BrokerLink>()
const reopenTimers = new Map<string, number>()
let reconnectTimer: number | null = null
let packetId = 1
let queue: QueuedPublish[] = []
let encryptionKey: CryptoKey | null = null
let networkListenerAttached = false
let lastNetworkSignature = ''
let networkLostTimer: number | null = null
/** Aynı sinyal birden çok broker'dan gelebilir; `row.id` ile tekilleştirilir. */
const seenRows = new Map<string, number>()
const SEEN_ROW_TTL_MS = 120_000
/** Ağ koptuğunda yeni ağın gelmesi için kısa bekleme; anında iki kez bağlanmayı önler. */
const NETWORK_LOST_GRACE_MS = 1_200

const encoder = new TextEncoder()
const decoder = new TextDecoder()

function emitDiagnostic(detail: Record<string, unknown>): void {
  try {
    window.dispatchEvent(new CustomEvent(MQTT_DIAGNOSTIC_EVENT, { detail: { at: Date.now(), ...detail } }))
  } catch {
    /* olay tahtası yok */
  }
}

function debug(event: string, detail: Record<string, unknown> = {}): void {
  emitDiagnostic({ event, ...detail })
  try {
    console.debug(LOG_PREFIX, event, JSON.stringify(detail))
  } catch {
    /* log unavailable */
  }
}

/** Her arama sinyalinin gönderim/alım yolunu izlenebilir kılar. */
function signalLog(direction: SignalDirection, row: any, detail: Record<string, unknown> = {}): void {
  if (!row?.kind) return
  emitDiagnostic({
    event: 'SIGNAL',
    direction,
    kind: row.kind,
    id: row.id,
    callId: row.payload?.callId,
    ...detail,
  })
  try {
    console.debug(
      LOG_PREFIX,
      'SIGNAL',
      JSON.stringify({
        dir: direction,
        kind: row.kind,
        id: row.id,
        callId: row.payload?.callId,
        from: row.sender_id,
        to: row.receiver_id,
        hasSdp: Boolean(row.payload?.sdp),
        candidate: row.payload?.candidate?.type ?? '',
        ...detail,
      }),
    )
  } catch {
    /* log unavailable */
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function remainingLength(length: number): number[] {
  const output: number[] = []
  let value = length
  do {
    let digit = value % 128
    value = Math.floor(value / 128)
    if (value > 0) digit |= 0x80
    output.push(digit)
  } while (value > 0)
  return output
}

function readRemainingLength(data: Uint8Array, offset: number): { value: number; next: number } {
  let multiplier = 1
  let value = 0
  let position = offset
  while (position < data.length) {
    const byte = data[position]
    position += 1
    value += (byte & 0x7f) * multiplier
    if ((byte & 0x80) === 0) return { value, next: position }
    multiplier *= 128
  }
  return { value: 0, next: position }
}

function utf8(value: string): number[] {
  const bytes = encoder.encode(value)
  return [bytes.length >> 8, bytes.length & 0xff, ...bytes]
}

function buildPacket(type: number, body: number[] | Uint8Array): Uint8Array {
  return new Uint8Array([type, ...remainingLength(body.length), ...body])
}

/** MQTT 3.1.1 packet ID'leri QoS>0 paketler arasında benzersiz olmalıdır. */
function nextPacketId(): number {
  const id = packetId
  packetId = packetId >= 65535 ? 1 : packetId + 1
  return id
}

/** Tam MQTT frame'lerini ayırır, eksik baytları bir sonraki parçaya bırakır. */
function parseFrames(
  chunk: Uint8Array,
  onFrame: (frame: Uint8Array) => void,
  previous: Uint8Array,
): Uint8Array {
  const merged = new Uint8Array(previous.length + chunk.length)
  merged.set(previous)
  merged.set(chunk, previous.length)
  let buffer = merged
  while (buffer.length >= 2) {
    const parsed = readRemainingLength(buffer, 1)
    const total = parsed.next + parsed.value
    if (buffer.length < total) break
    const frame = buffer.slice(0, total)
    buffer = buffer.slice(total)
    onFrame(frame)
  }
  return buffer
}

function readMessageData(data: unknown, onBytes: (bytes: Uint8Array) => void): void {
  if (data instanceof ArrayBuffer) {
    onBytes(new Uint8Array(data))
    return
  }
  if (data instanceof Uint8Array) {
    onBytes(data)
    return
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    void data.arrayBuffer().then((buffer) => onBytes(new Uint8Array(buffer)))
  }
}

async function hashText(value: string): Promise<string> {
  if (!globalThis.crypto?.subtle) {
    let hash = 0x811c9dc5
    for (let index = 0; index < value.length; index += 1) {
      hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0
    }
    return hash.toString(16).padStart(8, '0').repeat(2)
  }
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value))
  return Array.from(new Uint8Array(digest))
    .slice(0, 10)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

async function getKey(): Promise<CryptoKey | null> {
  if (encryptionKey) return encryptionKey
  if (!globalThis.crypto?.subtle) return null
  const material = await crypto.subtle.digest('SHA-256', encoder.encode(APP_SALT))
  encryptionKey = await crypto.subtle.importKey('raw', material, 'AES-GCM', false, ['encrypt', 'decrypt'])
  return encryptionKey
}

async function encryptRow(row: unknown): Promise<Uint8Array | null> {
  const key = await getKey()
  if (!key) return null
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(row)))
  const envelope: EncryptedEnvelope = { v: 1, iv: bytesToBase64(iv), ct: bytesToBase64(new Uint8Array(ciphertext)) }
  return encoder.encode(JSON.stringify(envelope))
}

async function decryptRow(payload: Uint8Array): Promise<any | null> {
  const key = await getKey()
  if (!key) return null
  try {
    const envelope = JSON.parse(decoder.decode(payload)) as EncryptedEnvelope
    if (envelope.v !== 1 || !envelope.iv || !envelope.ct) return null
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) as BufferSource },
      key,
      base64ToBytes(envelope.ct) as BufferSource,
    )
    return JSON.parse(decoder.decode(new Uint8Array(plain)))
  } catch {
    return null
  }
}

function sendConnectTo(target: WebSocket): void {
  if (target.readyState !== WebSocket.OPEN) return
  const clientId = `kaytom_${Math.random().toString(36).slice(2, 12)}`
  const body = [...utf8('MQTT'), 4, 0x02, 0, KEEPALIVE_SECONDS, ...utf8(clientId)]
  target.send(buildPacket(0x10, body))
}

function connectedLinks(): BrokerLink[] {
  return [...links.values()].filter((link) => link.connected && link.ws.readyState === WebSocket.OPEN)
}

function activeBrokerLabel(): string {
  const urls = connectedLinks().map((link) => link.url)
  return urls.length > 0 ? urls.join('|') : [...links.keys()].join('|')
}

/** Broker'lardan aynı sinyal birden çok kez gelebilir; `row.id` ile ayıklar. */
function isDuplicateRow(row: any): boolean {
  const key = String(row?.id ?? '')
  if (!key) return false
  const now = Date.now()
  for (const [id, at] of seenRows) {
    if (now - at <= SEEN_ROW_TTL_MS) break
    seenRows.delete(id)
  }
  if (seenRows.has(key)) return true
  seenRows.set(key, now)
  if (seenRows.size > 500) {
    const oldest = seenRows.keys().next().value
    if (oldest) seenRows.delete(oldest)
  }
  return false
}

function sendSubscribe(): void {
  links.forEach(subscribeLink)
}

/** Tek bir broker'a abonelik gönderir; CONNACK sonrası çağrılır. */
function subscribeLink(link: BrokerLink): void {
  if (link.ws.readyState !== WebSocket.OPEN || inboxTopics.length === 0) return
  const id = nextPacketId()
  const body: number[] = [id >> 8, id & 0xff]
  inboxTopics.forEach((topic) => body.push(...utf8(topic), 1))
  link.ws.send(buildPacket(0x82, body))
  debug('SUBSCRIBE', { broker: link.url, topics: inboxTopics.length, packetId: id })
}

function sendPublish(topic: string, payload: Uint8Array): void {
  // Aynı paket erişilebilen HER broker'a gider. İki cihaz farklı bir broker'ı
  // aktif seçse bile ortak tek bir broker üzerinden buluşurlar.
  connectedLinks().forEach((link) => {
    const id = nextPacketId()
    const body = [...utf8(topic), id >> 8, id & 0xff, ...payload]
    try {
      link.ws.send(buildPacket(0x32, body))
    } catch {
      /* link kapanmakta */
    }
  })
}

function flushQueue(): void {
  if (connectedLinks().length === 0) return
  const now = Date.now()
  const pending = queue.filter((item) => now - item.createdAt <= QUEUE_TTL_MS)
  queue = []
  pending.forEach((item) => {
    signalLog('FLUSH', item.row, { broker: activeBrokerLabel() })
    sendPublish(item.topic, item.payload)
  })
}

async function handlePublish(frame: Uint8Array, link: BrokerLink): Promise<void> {
  const qos = (frame[0] >> 1) & 0x03
  // Remaining Length değişken uzunluklu olduğu için topic başlığı sabit 2.
  // bayttan okunamaz; şifreli yük 127 baytı geçtiğinde eski ayrıştırıcı
  // yanlış offset kullanıyor ve tüm ringing/answer paketlerini atıyordu.
  const header = readRemainingLength(frame, 1)
  let offset = header.next
  if (offset + 2 > frame.length) return
  const topicLength = (frame[offset] << 8) | frame[offset + 1]
  offset += 2
  if (offset + topicLength > frame.length) return
  const topic = decoder.decode(frame.slice(offset, offset + topicLength))
  offset += topicLength
  if (!topic.startsWith(`${TOPIC_PREFIX}/`)) return
  if (qos === 1 && offset + 2 <= frame.length) {
    const id = (frame[offset] << 8) | frame[offset + 1]
    offset += 2
    if (link.ws.readyState === WebSocket.OPEN) {
      link.ws.send(buildPacket(0x40, [id >> 8, id & 0xff]))
    }
  }
  const row = await decryptRow(frame.slice(offset))
  if (!row || !identity) {
    if (identity) {
      emitDiagnostic({ event: 'DECRYPT_FAILED', broker: link.url, topic, bytes: frame.length - offset })
    }
    return
  }
  // Aynı sinyal her broker'dan ayrı ayrı gelir; alıcıya bir kez teslim edilir.
  if (isDuplicateRow(row)) return
  signalLog('RX', row, { broker: link.url, topic })
  // Kanal, numaranın hash'inden türetildiği için receiver_id farklı olsa bile
  // (örneğin tek tıkla açılan yerel hesap) bize gelen sinyal teslim edilir.
  if (row.sender_id === identity.id) return
  if (row.kind === 'chat_message' || row.kind === 'chat_file_chunk' || String(row.kind ?? '').startsWith('kx_')) {
    messageHandler?.(row)
    return
  }
  deliver?.(row)
}

function handleFrame(frame: Uint8Array, link: BrokerLink): void {
  if (frame.length === 0) return
  const type = frame[0] >> 4
  // CONNACK, bağlantı kurulurken zaten doğrulandı.
  if (type === 2 || type === 4) return
  if (type === 9) {
    if (link.subscribeTimer !== null) window.clearTimeout(link.subscribeTimer)
    link.subscribeTimer = null
    if (!link.connected) {
      link.connected = true
      debug('READY', { broker: link.url, brokers: connectedLinks().length })
      flushQueue()
    }
    return
  }
  if (type === 13) {
    if (link.pingSentAt !== null) {
      emitDiagnostic({
        event: 'PING',
        broker: link.url,
        latencyMs: Date.now() - link.pingSentAt,
      })
      link.pingSentAt = null
    }
    return
  }
  if (type === 3) void handlePublish(frame, link)
}

function onMessage(event: MessageEvent, link: BrokerLink): void {
  readMessageData(event.data, (bytes) => {
    link.incoming = parseFrames(bytes, (frame) => handleFrame(frame, link), link.incoming)
  })
}

function closeAttempt(attempt: BrokerAttempt): void {
  if (attempt.timer !== null) window.clearTimeout(attempt.timer)
  attempt.timer = null
  try {
    attempt.ws.close()
  } catch {
    /* already closed */
  }
}

function closeAttempts(except?: BrokerAttempt): void {
  attempts.forEach((attempt) => {
    if (attempt !== except) closeAttempt(attempt)
  })
  attempts = []
}

function clearTimers(): void {
  if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
  reconnectTimer = null
}

/** Bir broker bağlantısını ve kendi zamanlayıcılarını kapatır. */
function closeLink(link: BrokerLink): void {
  if (link.subscribeTimer !== null) window.clearTimeout(link.subscribeTimer)
  if (link.pingTimer !== null) window.clearInterval(link.pingTimer)
  if (link.retryTimer !== null) window.clearTimeout(link.retryTimer)
  link.subscribeTimer = null
  link.pingTimer = null
  link.retryTimer = null
  links.delete(link.url)
  try {
    link.ws.close()
  } catch {
    /* zaten kapalı */
  }
}

function closeLinks(): void {
  clearReopenTimers()
  Array.from(links.values()).forEach(closeLink)
  links = new Map()
}

function clearReopenTimers(): void {
  reopenTimers.forEach((timer) => window.clearTimeout(timer))
  reopenTimers.clear()
}

function scheduleReconnect(delay = 4_000 + Math.random() * 3_000): void {
  if (stopped || reconnectTimer !== null) return
  reconnectTimer = window.setTimeout(() => {
    reconnectTimer = null
    void connect()
  }, delay)
}

/** Tek bir broker'a bağlanıp CONNACK alınana kadar bekler. */
function openBroker(url: string, generation: number): Promise<BrokerAttempt> {
  return new Promise<BrokerAttempt>((resolve, reject) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(url, 'mqtt')
    } catch (error) {
      reject(error)
      return
    }
    ws.binaryType = 'arraybuffer'

    const attempt: BrokerAttempt = {
      url,
      ws,
      buffer: new Uint8Array(0),
      timer: window.setTimeout(() => fail('timeout'), CONNECT_TIMEOUT_MS),
      settled: false,
    }

    function fail(reason: string): void {
      if (attempt.settled) return
      attempt.settled = true
      if (attempt.timer !== null) window.clearTimeout(attempt.timer)
      attempt.timer = null
      const index = attempts.indexOf(attempt)
      if (index >= 0) attempts.splice(index, 1)
      debug('BROKER_FAILED', { url, reason })
      try {
        ws.close()
      } catch {
        /* ignore */
      }
      reject(new Error(reason))
    }

    attempts.push(attempt)

    ws.onopen = () => {
      if (generation !== connectionGeneration) {
        fail('stale')
        return
      }
      debug('BROKER_OPEN', { url })
      sendConnectTo(ws)
    }
    ws.onerror = () => fail('websocket_error')
    ws.onclose = () => fail('closed_before_connack')
    ws.onmessage = (event) => {
      readMessageData(event.data, (bytes) => {
        if (attempt.settled || generation !== connectionGeneration) return
        attempt.buffer = parseFrames(bytes, (frame) => {
          if (frame[0] >> 4 !== 2) return
          if (frame.length >= 4 && frame[3] !== 0) {
            fail(`connack_refused_${frame[3]}`)
            return
          }
          if (attempt.settled) return
          attempt.settled = true
          if (attempt.timer !== null) window.clearTimeout(attempt.timer)
          attempt.timer = null
          const index = attempts.indexOf(attempt)
          if (index >= 0) attempts.splice(index, 1)
          debug('BROKER_CONNACK', { url })
          resolve(attempt)
        }, attempt.buffer)
      })
    }
  })
}

/** CONNACK alınmış bir broker'ı havuza ekler ve aboneliği başlatır. */
function attachLink(attempt: BrokerAttempt, generation: number): void {
  if (stopped || generation !== connectionGeneration) {
    closeAttempt(attempt)
    return
  }
  if (links.has(attempt.url)) {
    closeAttempt(attempt)
    return
  }
  const ws = attempt.ws
  const link: BrokerLink = {
    url: attempt.url,
    ws,
    incoming: attempt.buffer,
    connected: false,
    subscribeTimer: null,
    pingTimer: null,
    pingSentAt: null,
    retryTimer: null,
  }
  links.set(link.url, link)
  debug('BROKER_SELECTED', { broker: link.url, candidates: BROKERS.length, open: links.size })

  link.subscribeTimer = window.setTimeout(() => {
    if (!link.connected && links.get(link.url) === link) {
      debug('SUBSCRIBE_TIMEOUT', { broker: link.url })
      try {
        ws.close()
      } catch {
        /* zaten kapalı */
      }
    }
  }, SUBSCRIBE_TIMEOUT_MS)

  link.pingTimer = window.setInterval(() => {
    if (link.connected && ws.readyState === WebSocket.OPEN && link.pingSentAt === null) {
      link.pingSentAt = Date.now()
      try {
        ws.send(buildPacket(0xc0, []))
      } catch {
        /* link kapanmakta */
      }
    }
  }, (KEEPALIVE_SECONDS - 10) * 1000)

  ws.onmessage = (event) => onMessage(event, link)
  ws.onerror = () => {
    debug('BROKER_ERROR', { broker: link.url })
    try {
      ws.close()
    } catch {
      /* ignore */
    }
  }
  ws.onclose = () => {
    if (links.get(link.url) === link) {
      closeLink(link)
      debug('BROKER_CLOSED', { broker: link.url, remaining: links.size })
    }
    if (stopped || generation !== connectionGeneration) return
    if (links.size === 0) scheduleReconnect()
    else reopenLink(link.url, generation)
  }

  if (link.incoming.length > 0) {
    const leftover = link.incoming
    link.incoming = new Uint8Array(0)
    link.incoming = parseFrames(new Uint8Array(0), (frame) => handleFrame(frame, link), leftover)
  }
  subscribeLink(link)
}

/** Tek bir broker koptuğunda yalnızca onu yeniden açar; diğerleri açık kalır. */
function reopenLink(url: string, generation: number): void {
  if (stopped || generation !== connectionGeneration || links.has(url) || reopenTimers.has(url)) return
  const timer = window.setTimeout(() => {
    reopenTimers.delete(url)
    if (stopped || generation !== connectionGeneration || links.has(url)) return
    openBroker(url, generation)
      .then((attempt) => attachLink(attempt, generation))
      .catch(() => reopenLink(url, generation))
  }, 3_000 + Math.random() * 2_000)
  reopenTimers.set(url, timer)
}

/** Wi-Fi/mobil veri geçişinde eski soketleri beklemeden yeni ağa geçer. */
function forceReconnect(reason: string): void {
  if (stopped) return
  clearNetworkLostTimer()
  debug('NETWORK_RECONNECT', { reason })
  connectionGeneration += 1
  connecting = false
  clearTimers()
  closeAttempts()
  closeLinks()
  void connect()
}

function clearNetworkLostTimer(): void {
  if (networkLostTimer !== null) window.clearTimeout(networkLostTimer)
  networkLostTimer = null
}

function handleNetworkEvent(event: Event): void {
  const detail = ((event as CustomEvent).detail ?? {}) as Record<string, unknown>
  debug('NETWORK_EVENT', detail)
  const info = detail as NetworkChangeInfo
  if (info.event === 'lost') {
    // Wi-Fi -> mobil veri geçişinde önce eski ağ "lost", hemen ardından yeni
    // ağ "available" gelir. Hemen bağlanmak soketi iki kez kurar; kısa bir
    // bekleme yeni ağın imzasıyla tek bir yeniden bağlanma sağlar.
    lastNetworkSignature = ''
    if (links.size === 0 && attempts.length === 0) {
      debug('NETWORK_LOST_IDLE', {})
      return
    }
    if (networkLostTimer !== null) return
    networkLostTimer = window.setTimeout(() => {
      networkLostTimer = null
      forceReconnect('network_lost')
    }, NETWORK_LOST_GRACE_MS)
    return
  }
  if (networkLostTimer !== null) {
    clearNetworkLostTimer()
    debug('NETWORK_LOST_CANCELLED', { event: info.event ?? '' })
  }
  const signature = networkChangeSignature(info)
  if (signature === lastNetworkSignature) {
    // Android'in periyodik onCapabilitiesChanged çağrıları aynı IP/gateway
    // bilgisiyle gelir. Bunlar bağlantıyı sıfırlamamalı.
    debug('NETWORK_EVENT_IGNORED', { reason: 'unchanged', signature })
    return
  }
  // Henüz soket kurulmamış ve deneme yoksa mevcut connect zaten güncel ağı
  // hedefliyordur; sadece imzayı kaydet.
  if (links.size === 0 && attempts.length === 0) {
    lastNetworkSignature = signature
    debug('NETWORK_EVENT_NOTED', { signature })
    return
  }
  lastNetworkSignature = signature
  forceReconnect('network_changed')
}

function attachNetworkListener(): void {
  if (networkListenerAttached) return
  startNetworkEvents()
  window.addEventListener(NETWORK_CHANGE_EVENT, handleNetworkEvent)
  networkListenerAttached = true
}

function detachNetworkListener(): void {
  if (!networkListenerAttached) return
  window.removeEventListener(NETWORK_CHANGE_EVENT, handleNetworkEvent)
  networkListenerAttached = false
}

async function connect(): Promise<void> {
  if (stopped || !identity || links.size > 0 || connecting) return
  connecting = true
  const generation = ++connectionGeneration
  debug('CONNECT_ALL', { brokers: BROKERS, timeoutMs: CONNECT_TIMEOUT_MS })
  let opened = 0
  let settled = 0
  try {
    // Tüm broker'lara paralel bağlanılır; ilk değil, erişilebilen her broker
    // havuza alınır. Böylece cihazlar farklı broker seçse bile ortak olan
    // üzerinden haberleşirler.
    await Promise.all(
      BROKERS.map(async (url) => {
        try {
          const attempt = await openBroker(url, generation)
          opened += 1
          if (stopped || generation !== connectionGeneration) closeAttempt(attempt)
          else attachLink(attempt, generation)
        } catch {
          /* bu broker'a ulaşılamadı; diğerleri yeterli */
        } finally {
          settled += 1
          if (
            settled === BROKERS.length &&
            opened === 0 &&
            !stopped &&
            generation === connectionGeneration
          ) {
            debug('CONNECT_FAILED', { brokers: BROKERS.length })
            scheduleReconnect()
          }
        }
      }),
    )
  } finally {
    if (generation === connectionGeneration) connecting = false
  }
}


/** Gelen kutusu kanalları: numaranın tüm takma adları + kullanıcı kimliği. */
async function computeInboxTopics(own: InternetIdentity): Promise<string[]> {
  const channels = Array.from(new Set([...phoneAliasKeys(own.phone), own.id].filter(Boolean)))
  const hashes = await Promise.all(channels.map((channel) => hashText(channel)))
  return Array.from(new Set(hashes)).map((hash) => `${TOPIC_PREFIX}/${hash}/#`)
}

export async function startInternetSignaling(
  nextIdentity: InternetIdentity,
  nextDeliver: (row: any) => void,
): Promise<void> {
  stopInternetSignaling()
  stopped = false
  identity = nextIdentity
  deliver = nextDeliver
  inboxTopics = await computeInboxTopics(nextIdentity)
  // Android callback kaydedilir kaydedilmez mevcut ağ için bir olay üretir.
  // O olayın "değişim" sayılmaması için imzayı önceden doldur.
  lastNetworkSignature = await getNetworkSignature()
  attachNetworkListener()
  await connect()
}

/**
 * Kendi numara kaydedildiğinde/güncellendiğinde soketi kapatmadan abonelikleri
 * yeniler. Bekleyen yayın kuyruğu korunur; telefon girişi sırasında arama
 * davetinin kaybolması önlenir.
 */
export async function updateInternetIdentity(nextIdentity: InternetIdentity): Promise<void> {
  if (!identity) {
    await startInternetSignaling(nextIdentity, deliver ?? (() => undefined))
    return
  }
  identity = nextIdentity
  inboxTopics = await computeInboxTopics(nextIdentity)
  sendSubscribe()
}

export function stopInternetSignaling(): void {
  stopped = true
  connectionGeneration += 1
  connecting = false
  clearTimers()
  closeAttempts()
  closeLinks()
  identity = null
  deliver = null
  inboxTopics = []
  queue = []
  seenRows.clear()
  lastNetworkSignature = ''
  clearNetworkLostTimer()
  detachNetworkListener()
}

export async function sendInternetSignal(receiverId: string, row: any, receiverPhone = ''): Promise<void> {
  if (!identity || !row?.sender_id || !receiverId || receiverId === identity.id) return
  const encrypted = await encryptRow(row)
  if (!encrypted) return
  if (encrypted.length > MAX_PACKET_BYTES) {
    debug('PACKET_TOO_LARGE', { kind: row.kind, id: row.id, bytes: encrypted.length })
    return
  }
  const senderChannel = phoneAliasKeys(identity.phone)[0] || row.sender_id
  const senderHash = await hashText(senderChannel)
  // Alıcı numarası hangi biçimde kayıtlı olursa olsun (+49 / 0049 / ham rakam /
  // yerel e-posta kimliği) tüm takma adlara aynı şifreli paket yayınlanır;
  // alıcı `row.id` ile tekrarları ayıklar.
  const receiverKeys = Array.from(
    new Set([...phoneAliasKeys(receiverPhone), receiverPhone, receiverId].filter(Boolean)),
  )
  const topics: string[] = []
  for (const key of receiverKeys) {
    const topic = `${TOPIC_PREFIX}/${await hashText(key)}/${senderHash}`
    if (!topics.includes(topic)) topics.push(topic)
  }
  signalLog('TX', row, { broker: activeBrokerLabel() || 'offline', topics: topics.length })
  if (connectedLinks().length === 0) {
    topics.forEach((topic) => queue.push({ topic, payload: encrypted, row, createdAt: Date.now() }))
    if (queue.length > 200) queue.splice(0, queue.length - 200)
    signalLog('QUEUE', row, { queued: queue.length })
    return
  }
  topics.forEach((topic) => sendPublish(topic, encrypted))
}

/** Yazılı mesaj paketlerini alacak işleyici (AppContext kaydeder). */
export function setInternetMessageHandler(handler: ((row: any) => void) | null): void {
  messageHandler = handler
}

export function isInternetSignalingActive(): boolean {
  return connectedLinks().length > 0
}

export { getIceServers, getRtcConfiguration, refreshIceServers } from './iceConfig'
