import { sendInternetSignal } from '../internetSignaling'
import { getOwnPhone } from '../ownPhone'
import { canonicalPeerPhone, samePhone } from '../peerTargets'
import { phoneDigits } from '../phone'
import { getTomkayStatus, sendTomkayPayload, tomkayIdFor } from '../tomkayRelay'
import { uuid } from '../utils'

/**
 * Yeni özelliklerin (durum, kanal, anket oyu, mesaj düzenleme...) cihazlar arası
 * paket taşıma katmanı. Mevcut sohbet taşıma yollarının AYNISINI kullanır:
 * Tomkay şifreli zarf rölesi + MQTT havuzu. Paketler `row.id` ile tekilleştirilir.
 */
export interface KxSender {
  id: string
  name: string
  phone: string
}

export interface KxEnvelope {
  id: string
  type: string
  at: string
  from: { id: string; name: string; phone: string; device?: string }
  data: any
}

export type KxHandler = (data: any, envelope: KxEnvelope) => void
export type KxBlobHandler = (blob: Blob, meta: Record<string, any>, envelope: KxEnvelope) => void

let sender: KxSender = { id: '', name: '', phone: '' }
let deviceId = ''
const handlers = new Map<string, Set<KxHandler>>()
const blobHandlers = new Map<string, Set<KxBlobHandler>>()
const seen = new Map<string, number>()
/** Aynı numaradan gelen (bağlı cihaz) paketlerin kabul edilen türleri. */
const SELF_ALLOWED = new Set([
  'link_req',
  'link_ok',
  'link_revoke',
  'link_ping',
  'link_unlink',
  'mirror',
  'msg_update',
  'blob_chunk',
])
let tomkayEnabled = true

export function setKxSender(next: KxSender): void {
  sender = next
}

/** Bağlı (yardımcı) cihazlar Tomkay kimliğini birincil cihazla paylaşamaz; yalnızca MQTT kullanır. */
export function setKxTomkayEnabled(enabled: boolean): void {
  tomkayEnabled = enabled
}

export function getKxSender(): KxSender {
  return sender
}

export function setKxDeviceId(value: string): void {
  deviceId = value
}

export function getKxDeviceId(): string {
  return deviceId
}

export function registerKxHandler(type: string, handler: KxHandler): () => void {
  const set = handlers.get(type) ?? new Set<KxHandler>()
  set.add(handler)
  handlers.set(type, set)
  return () => {
    set.delete(handler)
  }
}

export function registerKxBlobHandler(purpose: string, handler: KxBlobHandler): () => void {
  const set = blobHandlers.get(purpose) ?? new Set<KxBlobHandler>()
  set.add(handler)
  blobHandlers.set(purpose, set)
  return () => {
    set.delete(handler)
  }
}

function uniquePhones(phones: string[], allowSelf: boolean): string[] {
  const own = getOwnPhone()
  const result: string[] = []
  const keys = new Set<string>()
  phones.forEach((raw) => {
    const phone = canonicalPeerPhone(raw, own)
    if (!phone) return
    if (!allowSelf && own && samePhone(phone, own)) return
    const key = phoneDigits(phone)
    if (keys.has(key)) return
    keys.add(key)
    result.push(phone)
  })
  return result
}

export interface SendKxOptions {
  /** Aynı numaranın diğer cihazlarına da gönder (bağlı cihaz paketleri). */
  allowSelf?: boolean
  channel?: 'auto' | 'tomkay' | 'mqtt'
  /** MQTT için alıcı kanalı olarak kullanılacak ek anahtar (örn. cihaz kimliği). */
  extraChannels?: string[]
}

/** Paketi numaralara iletir; kuyruğa alınan/gönderilen alıcı sayısını döndürür. */
export async function sendKx(phones: string[], type: string, data: unknown, options: SendKxOptions = {}): Promise<number> {
  const targets = uniquePhones(phones, Boolean(options.allowSelf))
  if (targets.length === 0 && !(options.extraChannels?.length)) return 0
  const envelope: KxEnvelope = {
    id: uuid(),
    type,
    at: new Date().toISOString(),
    from: { id: sender.id, name: sender.name, phone: sender.phone || getOwnPhone(), ...(deviceId ? { device: deviceId } : {}) },
    data,
  }
  const channel = options.channel ?? 'auto'

  if (channel !== 'mqtt' && tomkayEnabled) {
    const ids = (await Promise.all(targets.map((phone) => tomkayIdFor(phone).catch(() => '')))).filter(Boolean)
    if (ids.length > 0) void sendTomkayPayload(ids, { type: 'kx', kx: envelope })
  }
  if (channel !== 'tomkay') {
    const senderId = deviceId ? `${sender.id}#${deviceId}` : sender.id
    const row = {
      id: envelope.id,
      call_id: '',
      sender_id: senderId || envelope.id,
      receiver_id: '',
      kind: 'kx_packet',
      payload: envelope,
      created_at: envelope.at,
    }
    targets.forEach((phone) => {
      void sendInternetSignal(phoneDigits(phone) || phone, { ...row, receiver_id: phone }, phone)
    })
    ;(options.extraChannels ?? []).forEach((extra) => {
      void sendInternetSignal(extra, { ...row, receiver_id: extra }, extra)
    })
  }
  return targets.length
}

/** Tomkay ve MQTT'den gelen paketlerin ortak giriş noktası. */
export function dispatchKxEnvelope(envelope: KxEnvelope | undefined | null): void {
  if (!envelope || typeof envelope !== 'object' || !envelope.id || !envelope.type) return
  const now = Date.now()
  if (seen.has(envelope.id)) return
  seen.set(envelope.id, now)
  if (seen.size > 800) {
    const oldest = seen.keys().next().value
    if (oldest) seen.delete(oldest)
  }
  const own = getOwnPhone()
  const fromPhone = envelope.from?.phone ?? ''
  const fromSelf = Boolean(own && fromPhone && samePhone(fromPhone, own))
  if (fromSelf) {
    // Kendi cihazımızdan geri dönen paket veya bağlı cihaz dışı türler yok sayılır.
    if (envelope.from.device && envelope.from.device === deviceId) return
    if (!SELF_ALLOWED.has(envelope.type)) return
  }
  if (envelope.type === 'blob_chunk') {
    handleBlobChunk(envelope)
    return
  }
  const set = handlers.get(envelope.type)
  if (!set) return
  set.forEach((handler) => {
    try {
      handler(envelope.data, envelope)
    } catch {
      /* tek bir işleyicinin hatası diğerlerini durdurmaz */
    }
  })
}

/* -------------------------------------------------------------------------- */
/* Parçalı medya aktarımı                                                      */
/* -------------------------------------------------------------------------- */

interface IncomingBlob {
  total: number
  received: number
  chunks: Array<string | undefined>
  meta: Record<string, any>
  updatedAt: number
}

const incomingBlobs = new Map<string, IncomingBlob>()
const MAX_BLOB_BYTES = 24 * 1024 * 1024

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + step))
  }
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function handleBlobChunk(envelope: KxEnvelope): void {
  const data = envelope.data
  const transferId = String(data?.transferId ?? '')
  const total = Number(data?.total)
  const index = Number(data?.index)
  if (!transferId || !Number.isInteger(total) || total <= 0 || total > 2000) return
  if (!Number.isInteger(index) || index < 0 || index >= total) return
  let transfer = incomingBlobs.get(transferId)
  if (!transfer) {
    const cutoff = Date.now() - 10 * 60 * 1000
    incomingBlobs.forEach((item, key) => {
      if (item.updatedAt < cutoff) incomingBlobs.delete(key)
    })
    if (incomingBlobs.size > 24) return
    transfer = { total, received: 0, chunks: new Array(total), meta: data.meta ?? {}, updatedAt: Date.now() }
    incomingBlobs.set(transferId, transfer)
  }
  if (transfer.total !== total || transfer.chunks[index]) return
  transfer.chunks[index] = String(data.data ?? '')
  transfer.received += 1
  transfer.updatedAt = Date.now()
  if (transfer.received < transfer.total) return
  incomingBlobs.delete(transferId)
  try {
    const mime = String(transfer.meta.mime ?? 'application/octet-stream')
    const blob = new Blob(
      transfer.chunks.map((chunk) => base64ToBytes(chunk ?? '')),
      { type: mime },
    )
    const set = blobHandlers.get(String(transfer.meta.purpose ?? ''))
    set?.forEach((handler) => {
      try {
        handler(blob, transfer!.meta, envelope)
      } catch {
        /* işleyici hatası yoksayılır */
      }
    })
  } catch {
    /* bozuk aktarım atılır */
  }
}

/**
 * Büyük medyayı parçalara bölüp gönderir. Tomkay çevrimiçiyse 192 KB'lık
 * parçalarla Tomkay'dan, değilse 40 KB'lık parçalarla MQTT'den iletilir.
 */
export async function sendKxBlob(phones: string[], blob: Blob, meta: Record<string, unknown>): Promise<void> {
  if (blob.size > MAX_BLOB_BYTES) throw new Error('too_large')
  const targets = uniquePhones(phones, false)
  if (targets.length === 0) return
  const viaTomkay = getTomkayStatus() === 'online'
  const chunkSize = viaTomkay ? 192 * 1024 : 40 * 1024
  const total = Math.max(1, Math.ceil(blob.size / chunkSize))
  const transferId = uuid()
  for (let index = 0; index < total; index += 1) {
    const slice = blob.slice(index * chunkSize, (index + 1) * chunkSize)
    const data = bytesToBase64(new Uint8Array(await slice.arrayBuffer()))
    await sendKx(
      targets,
      'blob_chunk',
      { transferId, index, total, meta: { ...meta, mime: blob.type || meta.mime || 'application/octet-stream', size: blob.size }, data },
      { channel: viaTomkay ? 'tomkay' : 'mqtt' },
    )
  }
}
