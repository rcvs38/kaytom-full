/**
 * İnternet sinyali: herkese açık MQTT üzerinden KAYTOM arama sinyalleri.
 *
 * - Mobil operatörler standart dışı WSS portlarını engelleyebildiği için tüm
 *   broker'lara aynı anda bağlanılır; ilk CONNACK dönen aktif soket olur.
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
import { phoneChannel, phoneDigits } from './phone'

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
 * Diğer uç noktalar paralel denenir; biri başarılı olursa diğerleri kapatılır.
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

let socket: WebSocket | null = null
let activeBrokerUrl = ''
let identity: InternetIdentity | null = null
let deliver: ((row: any) => void) | null = null
let inboxTopics: string[] = []
let connected = false
let stopped = true
let connecting = false
let connectionGeneration = 0
let attempts: BrokerAttempt[] = []
let reconnectTimer: number | null = null
let subscribeTimer: number | null = null
let pingTimer: number | null = null
let incoming: Uint8Array = new Uint8Array(0)
let packetId = 1
let queue: QueuedPublish[] = []
let encryptionKey: CryptoKey | null = null
let networkListenerAttached = false
let pingSentAt: number | null = null
let lastNetworkSignature = ''
let networkLostTimer: number | null = null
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

/** Promise.any mantığı; hedef ES2020 olduğu için yerel uygulama kullanılır. */
function firstSuccessful<T>(promises: Promise<T>[]): Promise<T> {
  if (promises.length === 0) return Promise.reject(new Error('no broker'))
  return new Promise<T>((resolve, reject) => {
    let settled = false
    let failures = 0
    promises.forEach((promise) => {
      promise.then(
        (value) => {
          if (settled) return
          settled = true
          resolve(value)
        },
        () => {
          failures += 1
          if (failures === promises.length && !settled) {
            settled = true
            reject(new Error('all brokers failed'))
          }
        },
      )
    })
  })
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

/** Tam MQTT frame'lerini ayırır, eksik baytları bir sonraki parçaya bırakır. */
function parseFrames(chunk: Uint8Array, onFrame: (frame: Uint8Array) => void): Uint8Array {
  const merged = new Uint8Array(incoming.length + chunk.length)
  merged.set(incoming)
  merged.set(chunk, incoming.length)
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

function sendSubscribe(): void {
  if (!socket || socket.readyState !== WebSocket.OPEN || inboxTopics.length === 0) return
  const id = nextPacketId()
  const body: number[] = [id >> 8, id & 0xff]
  inboxTopics.forEach((topic) => body.push(...utf8(topic), 1))
  socket.send(buildPacket(0x82, body))
  debug('SUBSCRIBE', { broker: activeBrokerUrl, topics: inboxTopics.length, packetId: id })
}

function sendPublish(topic: string, payload: Uint8Array): void {
  if (!socket || socket.readyState !== WebSocket.OPEN) return
  const id = nextPacketId()
  const body = [...utf8(topic), id >> 8, id & 0xff, ...payload]
  socket.send(buildPacket(0x32, body))
}

function flushQueue(): void {
  if (!connected) return
  const now = Date.now()
  const pending = queue.filter((item) => now - item.createdAt <= QUEUE_TTL_MS)
  queue = []
  pending.forEach((item) => {
    signalLog('FLUSH', item.row, { broker: activeBrokerUrl })
    sendPublish(item.topic, item.payload)
  })
}

async function handlePublish(frame: Uint8Array): Promise<void> {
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
    socket?.send(buildPacket(0x40, [id >> 8, id & 0xff]))
  }
  const row = await decryptRow(frame.slice(offset))
  if (!row || !identity) return
  signalLog('RX', row, { broker: activeBrokerUrl, topic })
  // Kanal, numaranın hash'inden türetildiği için receiver_id farklı olsa bile
  // (örneğin tek tıkla açılan yerel hesap) bize gelen sinyal teslim edilir.
  if (row.sender_id === identity.id) return
  deliver?.(row)
}

function handleFrame(frame: Uint8Array): void {
  if (frame.length === 0) return
  const type = frame[0] >> 4
  // CONNACK, paralel bağlantı denemesi tarafından zaten doğrulandı.
  if (type === 2 || type === 4) return
  if (type === 9) {
    if (subscribeTimer !== null) window.clearTimeout(subscribeTimer)
    subscribeTimer = null
    if (!connected) debug('READY', { broker: activeBrokerUrl })
    connected = true
    flushQueue()
    return
  }
  if (type === 13) {
    if (pingSentAt !== null) {
      emitDiagnostic({
        event: 'PING',
        broker: activeBrokerUrl,
        latencyMs: Date.now() - pingSentAt,
      })
      pingSentAt = null
    }
    return
  }
  if (type === 3) void handlePublish(frame)
}

function onMessage(event: MessageEvent): void {
  readMessageData(event.data, (bytes) => {
    parseFrames(bytes, handleFrame)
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
  if (subscribeTimer !== null) window.clearTimeout(subscribeTimer)
  if (pingTimer !== null) window.clearInterval(pingTimer)
  reconnectTimer = null
  subscribeTimer = null
  pingTimer = null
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
        const previousIncoming = incoming
        incoming = new Uint8Array(0)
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
          debug('BROKER_CONNACK', { url })
          resolve(attempt)
        })
        incoming = previousIncoming
      })
    }
  })
}

function activateAttempt(attempt: BrokerAttempt, generation: number): void {
  if (stopped || generation !== connectionGeneration) {
    closeAttempt(attempt)
    return
  }
  closeAttempts(attempt)
  const ws = attempt.ws
  socket = ws
  activeBrokerUrl = attempt.url
  connected = false
  debug('BROKER_SELECTED', { broker: activeBrokerUrl, candidates: BROKERS.length })

  const leftover = attempt.buffer
  incoming = new Uint8Array(0)
  subscribeTimer = window.setTimeout(() => {
    if (!connected && socket === ws) {
      debug('SUBSCRIBE_TIMEOUT', { broker: activeBrokerUrl })
      ws.close()
    }
  }, SUBSCRIBE_TIMEOUT_MS)
  if (pingTimer !== null) window.clearInterval(pingTimer)
  pingTimer = window.setInterval(() => {
    if (socket?.readyState === WebSocket.OPEN && pingSentAt === null) {
      pingSentAt = Date.now()
      socket.send(buildPacket(0xc0, []))
    }
  }, (KEEPALIVE_SECONDS - 10) * 1000)

  ws.onmessage = onMessage
  ws.onerror = () => {
    debug('BROKER_ERROR', { broker: activeBrokerUrl })
    ws.close()
  }
  ws.onclose = () => {
    if (generation !== connectionGeneration) return
    if (socket === ws) socket = null
    connected = false
    activeBrokerUrl = ''
    pingSentAt = null
    clearTimers()
    if (stopped) return
    scheduleReconnect()
  }

  if (leftover.length > 0) consume(leftover)
  sendSubscribe()
}

function consume(chunk: Uint8Array): void {
  incoming = parseFrames(chunk, handleFrame)
}

/** Wi-Fi/mobil veri geçişinde eski soketi beklemeden yeni ağa geçer. */
function forceReconnect(reason: string): void {
  if (stopped) return
  clearNetworkLostTimer()
  debug('NETWORK_RECONNECT', { reason })
  pingSentAt = null
  connectionGeneration += 1
  connecting = false
  clearTimers()
  closeAttempts()
  const ws = socket
  socket = null
  connected = false
  activeBrokerUrl = ''
  if (ws) {
    try {
      ws.close()
    } catch {
      /* ignore */
    }
  }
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
    if (!socket && !connected && attempts.length === 0) {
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
  if (!socket && attempts.length === 0 && !connected) {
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
  if (stopped || !identity || socket || connecting) return
  connecting = true
  const generation = ++connectionGeneration
  debug('CONNECT_ALL', { brokers: BROKERS, timeoutMs: CONNECT_TIMEOUT_MS })
  try {
    const winner = await firstSuccessful(BROKERS.map((url) => openBroker(url, generation)))
    activateAttempt(winner, generation)
  } catch {
    if (!stopped && generation === connectionGeneration) {
      debug('CONNECT_FAILED', { brokers: BROKERS.length })
      scheduleReconnect()
    }
  } finally {
    if (generation === connectionGeneration) connecting = false
  }
}

export async function startInternetSignaling(
  nextIdentity: InternetIdentity,
  nextDeliver: (row: any) => void,
): Promise<void> {
  stopInternetSignaling()
  stopped = false
  identity = nextIdentity
  deliver = nextDeliver
  const channels = Array.from(new Set([phoneChannel(nextIdentity.phone), nextIdentity.id].filter(Boolean)))
  const hashes = await Promise.all(channels.map((channel) => hashText(channel)))
  inboxTopics = Array.from(new Set(hashes)).map((hash) => `${TOPIC_PREFIX}/${hash}/#`)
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
  const channels = Array.from(new Set([phoneChannel(nextIdentity.phone), nextIdentity.id].filter(Boolean)))
  const hashes = await Promise.all(channels.map((channel) => hashText(channel)))
  inboxTopics = Array.from(new Set(hashes)).map((hash) => `${TOPIC_PREFIX}/${hash}/#`)
  sendSubscribe()
}

export function stopInternetSignaling(): void {
  stopped = true
  connectionGeneration += 1
  connecting = false
  clearTimers()
  closeAttempts()
  const ws = socket
  socket = null
  connected = false
  activeBrokerUrl = ''
  identity = null
  deliver = null
  inboxTopics = []
  incoming = new Uint8Array(0)
  queue = []
  lastNetworkSignature = ''
  clearNetworkLostTimer()
  detachNetworkListener()
  if (ws) {
    try {
      ws.close()
    } catch {
      /* ignore */
    }
  }
}

export async function sendInternetSignal(receiverId: string, row: any, receiverPhone = ''): Promise<void> {
  if (!identity || !row?.sender_id || !receiverId || receiverId === identity.id) return
  const encrypted = await encryptRow(row)
  if (!encrypted) return
  const senderChannel = phoneChannel(identity.phone) || row.sender_id
  const senderHash = await hashText(senderChannel)
  const digits = phoneDigits(receiverPhone)
  // Rehber kaydı ulusal formatlı olabilir; alıcı E.164, ham rakam veya yerel
  // telefon kimliği kanalını dinliyor olabilir. Hepsine aynı şifreli paket
  // yayınlanır; alıcı `row.id` ile tekrarları ayıklar.
  const receiverKeys = Array.from(
    new Set(
      [
        phoneChannel(receiverPhone),
        digits,
        digits ? `${digits}@phone.kaytom.local` : '',
        receiverPhone,
        receiverId,
      ].filter(Boolean),
    ),
  )
  const topics: string[] = []
  for (const key of receiverKeys) {
    const topic = `${TOPIC_PREFIX}/${await hashText(key)}/${senderHash}`
    if (!topics.includes(topic)) topics.push(topic)
  }
  signalLog('TX', row, { broker: activeBrokerUrl || 'offline', topics: topics.length })
  if (!connected) {
    topics.forEach((topic) => queue.push({ topic, payload: encrypted, row, createdAt: Date.now() }))
    if (queue.length > 200) queue.splice(0, queue.length - 200)
    signalLog('QUEUE', row, { queued: queue.length })
    return
  }
  topics.forEach((topic) => sendPublish(topic, encrypted))
}

export function isInternetSignalingActive(): boolean {
  return connected
}

export { getIceServers, getRtcConfiguration, refreshIceServers } from './iceConfig'
