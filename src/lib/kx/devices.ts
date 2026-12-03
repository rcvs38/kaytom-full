import { useSyncExternalStore } from 'react'
import { phoneDigits } from '../phone'
import { setOwnPhone, clearOwnPhone } from '../ownPhone'
import { canonicalPeerPhone, samePhone } from '../peerTargets'
import { supabase } from '../supabase'
import { uuid } from '../utils'
import { getKxApp, ownName, ownPhoneNow } from './env'
import { logSecurity } from './accountSecurity'
import { PersistedStore } from './store'
import { getKxDeviceId, registerKxBlobHandler, registerKxHandler, sendKx, sendKxBlob, setKxDeviceId } from './transport'

export type DeviceType = 'desktop' | 'web' | 'tablet' | 'phone'
export const MAX_LINKED_DEVICES = 4
const PAIRING_TTL_MS = 10 * 60_000
const ACTIVE_WINDOW_MS = 3 * 60_000
const LINK_PREFIX = 'KAYTOM:LINK:v1:'
const DEVICE_ID_KEY = 'kaytom_device_id_v1'
const COMPANION_KEY = 'kaytom_companion_link_v1'

export interface LinkedDevice {
  id: string
  name: string
  type: DeviceType
  platform: string
  /** Eşleştirme sırasında cihazın kendi numarası (yanıt adresi). */
  phone: string
  linkedAt: string
  lastActive: string
}

interface Pairing {
  code: string
  type: DeviceType
  expiresAt: number
}

interface PrimaryState {
  linked: LinkedDevice[]
  pairing: Pairing | null
}

export const primaryStore = new PersistedStore<PrimaryState>('devices', () => ({ linked: [], pairing: null }), (raw) => ({
  linked: Array.isArray(raw?.linked) ? raw.linked : [],
  pairing: raw?.pairing && typeof raw.pairing.code === 'string' ? raw.pairing : null,
}))

/* -------------------------------------------------------------------------- */
/* Bu cihazın kimliği ve yardımcı (companion) durumu                           */
/* -------------------------------------------------------------------------- */

export function ensureDeviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY)
    if (!id) {
      id = uuid().slice(0, 12)
      localStorage.setItem(DEVICE_ID_KEY, id)
    }
    setKxDeviceId(id)
    return id
  } catch {
    const id = getKxDeviceId() || uuid().slice(0, 12)
    setKxDeviceId(id)
    return id
  }
}

export function detectPlatform(): { type: DeviceType; platform: string; name: string } {
  const ua = navigator.userAgent
  if (/electron/i.test(ua)) return { type: 'desktop', platform: 'Windows', name: 'KAYTOM Masaüstü' }
  if (/android/i.test(ua)) {
    const tablet = !/mobile/i.test(ua)
    return { type: tablet ? 'tablet' : 'phone', platform: 'Android', name: tablet ? 'Android Tablet' : 'Android Telefon' }
  }
  if (/ipad/i.test(ua)) return { type: 'tablet', platform: 'iPadOS', name: 'iPad' }
  if (/iphone/i.test(ua)) return { type: 'phone', platform: 'iOS', name: 'iPhone' }
  return { type: 'web', platform: 'Web', name: 'KAYTOM Web' }
}

export interface CompanionLink {
  primaryPhone: string
  primaryName: string
  deviceId: string
  linkedAt: string
  name: string
  type: DeviceType
}

const companionListeners = new Set<() => void>()
let companionCache: CompanionLink | null | undefined

export function getCompanionLink(): CompanionLink | null {
  if (companionCache !== undefined) return companionCache
  try {
    const raw = localStorage.getItem(COMPANION_KEY)
    companionCache = raw ? (JSON.parse(raw) as CompanionLink) : null
  } catch {
    companionCache = null
  }
  return companionCache
}

function setCompanionLink(value: CompanionLink | null): void {
  companionCache = value
  try {
    if (value) localStorage.setItem(COMPANION_KEY, JSON.stringify(value))
    else localStorage.removeItem(COMPANION_KEY)
  } catch {
    /* depolama kullanılamıyor */
  }
  companionListeners.forEach((listener) => listener())
}

export function isCompanionMode(): boolean {
  return getCompanionLink() !== null
}

export function useCompanionLink(): CompanionLink | null {
  return useSyncExternalStore(
    (listener) => {
      companionListeners.add(listener)
      return () => {
        companionListeners.delete(listener)
      }
    },
    getCompanionLink,
    getCompanionLink,
  )
}

/* -------------------------------------------------------------------------- */
/* Birincil cihaz: eşleştirme kodu / QR                                        */
/* -------------------------------------------------------------------------- */

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const chars = Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`
}

function normalizeCode(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function encodeLinkQr(phone: string, code: string, name: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify({ p: phone, c: code, n: name }))
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return `${LINK_PREFIX}${btoa(binary)}`
}

export function parseLinkQr(value: string): { phone: string; code: string; name: string } | null {
  try {
    const trimmed = value.trim()
    if (!trimmed.startsWith(LINK_PREFIX)) return null
    const binary = atob(trimmed.slice(LINK_PREFIX.length))
    const parsed = JSON.parse(new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)))) as {
      p?: string
      c?: string
      n?: string
    }
    if (!parsed.p || !parsed.c) return null
    return { phone: String(parsed.p), code: String(parsed.c), name: String(parsed.n ?? '') }
  } catch {
    return null
  }
}

export function startPairing(type: DeviceType): { code: string; qr: string; expiresAt: number } {
  const pairing: Pairing = { code: randomCode(), type, expiresAt: Date.now() + PAIRING_TTL_MS }
  primaryStore.set((previous) => ({ ...previous, pairing }))
  return { code: pairing.code, qr: encodeLinkQr(ownPhoneNow(), pairing.code, ownName()), expiresAt: pairing.expiresAt }
}

export function cancelPairing(): void {
  primaryStore.set((previous) => ({ ...previous, pairing: null }))
}

export function isDeviceActive(device: LinkedDevice): boolean {
  return Date.now() - Date.parse(device.lastActive) < ACTIVE_WINDOW_MS
}

export function removeLinkedDevice(id: string): void {
  const device = primaryStore.get().linked.find((item) => item.id === id)
  if (!device) return
  primaryStore.set((previous) => ({ ...previous, linked: previous.linked.filter((item) => item.id !== id) }))
  void sendKx([ownPhoneNow(), device.phone], 'link_revoke', { deviceId: id }, { allowSelf: true })
  logSecurity('device_removed', device.name)
}

/* -------------------------------------------------------------------------- */
/* Anlık görüntü (snapshot) — profil, kişiler, sohbetler, son mesajlar         */
/* -------------------------------------------------------------------------- */

const MAX_SNAPSHOT_MESSAGES = 200
const MAX_AVATAR_CHARS = 40_000

function slimAvatar(value: string): string {
  return value && value.length <= MAX_AVATAR_CHARS ? value : ''
}

function mediaPlaceholder(kind: string, name: string): string {
  const label = kind === 'image' ? '📷' : kind === 'video' ? '🎬' : kind === 'audio' ? '🎙️' : '📎'
  return `${label} ${name || ''}`.trim()
}

export function snapshotMessageRow(message: any): Record<string, unknown> {
  const isMedia = Boolean(message.attachment)
  return {
    id: message.id,
    conversation_id: message.conversationId,
    sender_id: message.senderId,
    body: isMedia ? mediaPlaceholder(message.kind, message.attachment?.name ?? '') : message.body,
    kind: isMedia ? 'text' : message.kind,
    attachment: null,
    duration: null,
    location: message.location ?? null,
    reply_to: message.replyTo ?? null,
    created_at: message.createdAt,
    deleted: Boolean(message.deleted),
    deleted_for: message.deletedFor ?? [],
    meta: isMedia ? null : message.meta ?? null,
  }
}

function buildSnapshot() {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  const memberUsers = new Set<string>([app.me.id])
  app.conversations.forEach((conversation) => conversation.memberIds.forEach((id) => memberUsers.add(id)))
  const messages: Record<string, unknown>[] = []
  app.conversations.forEach((conversation) => {
    app.messages
      .filter((message) => message.conversationId === conversation.id)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .slice(-MAX_SNAPSHOT_MESSAGES)
      .forEach((message) => messages.push(snapshotMessageRow(message)))
  })
  return {
    version: 1,
    me: { id: app.me.id, name: app.me.displayName, about: app.me.about, phone: ownPhoneNow(), avatar: slimAvatar(app.me.avatarUrl) },
    profiles: app.users
      .filter((user) => memberUsers.has(user.id))
      .map((user) => ({
        id: user.id,
        email: user.email,
        display_name: user.displayName,
        avatar_url: slimAvatar(user.avatarUrl),
        about: user.about,
        phone: user.phone,
        is_online: false,
        last_seen: user.lastSeen,
        role: 'user',
        banned: false,
        public_key: user.publicKey ?? null,
      })),
    conversations: app.conversations.map((conversation) => ({
      id: conversation.id,
      is_group: conversation.isGroup,
      name: conversation.name,
      avatar_url: slimAvatar(conversation.avatarUrl),
      created_by: conversation.createdBy,
      created_at: conversation.createdAt,
      updated_at: conversation.updatedAt,
      muted_by: conversation.mutedBy,
    })),
    members: app.conversations.flatMap((conversation) =>
      conversation.memberIds.map((userId) => ({
        conversation_id: conversation.id,
        user_id: userId,
        role: conversation.admins.includes(userId) ? 'admin' : 'member',
      })),
    ),
    contacts: app.contacts.map((contact) => ({
      id: contact.id,
      user_id: app.me!.id,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      avatar_url: slimAvatar(contact.avatarUrl),
      source: contact.source,
      user_ref: contact.userId ?? null,
      created_at: contact.createdAt,
    })),
    messages,
  }
}

async function gzip(text: string): Promise<{ blob: Blob; gz: boolean }> {
  const Compression = (globalThis as unknown as { CompressionStream?: new (format: string) => TransformStream }).CompressionStream
  if (!Compression) return { blob: new Blob([text], { type: 'application/json' }), gz: false }
  const stream = new Blob([text]).stream().pipeThrough(new Compression('gzip'))
  const blob = await new Response(stream).blob()
  return { blob: new Blob([blob], { type: 'application/octet-stream' }), gz: true }
}

async function gunzip(blob: Blob, gz: boolean): Promise<string> {
  if (!gz) return blob.text()
  const Decompression = (globalThis as unknown as { DecompressionStream?: new (format: string) => TransformStream }).DecompressionStream
  if (!Decompression) throw new Error('gzip_unsupported')
  return new Response(blob.stream().pipeThrough(new Decompression('gzip'))).text()
}

async function importSnapshot(snapshot: any): Promise<void> {
  const rows = (table: string, items: unknown[], onConflict?: string) =>
    items.length > 0 ? supabase.from(table as never).upsert(items, onConflict ? { onConflict } : undefined) : Promise.resolve()
  await rows('profiles', snapshot.profiles ?? [])
  await rows('conversations', snapshot.conversations ?? [])
  await rows('conversation_members', snapshot.members ?? [], 'conversation_id,user_id')
  await rows('contacts', snapshot.contacts ?? [])
  await rows('messages', snapshot.messages ?? [])
}

/** Bu cihazı birincil hesabın telefon kimliğine geçirir (yerel kimlik numaradan türetilir). */
async function adoptPrimaryAccount(phone: string, name: string): Promise<void> {
  const digits = phoneDigits(phone)
  const email = `${digits}@phone.kaytom.local`
  const password = `kt${digits}`
  const created = await supabase.auth.signUp({ email, password, options: { data: { display_name: name, phone } } })
  const message = String(created.error?.message ?? '')
  if (created.error && !/already|zaten/i.test(message)) throw created.error
  const signedIn = await supabase.auth.signInWithPassword({ email, password })
  if (signedIn.error) throw signedIn.error
  setOwnPhone(phone)
}

/* -------------------------------------------------------------------------- */
/* Yardımcı cihaz: bağlanma isteği                                             */
/* -------------------------------------------------------------------------- */

interface PendingLink {
  primaryPhone: string
  name: string
  type: DeviceType
  resolve: () => void
  reject: (error: Error) => void
  timer: number
}

let pendingLink: PendingLink | null = null

export async function requestLink(input: { phone: string; code: string; type: DeviceType; name: string }): Promise<void> {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  const primaryPhone = canonicalPeerPhone(input.phone, ownPhoneNow())
  if (!primaryPhone) throw new Error('invalid_phone')
  if (samePhone(primaryPhone, ownPhoneNow())) throw new Error('same_phone')
  if (isCompanionMode()) throw new Error('already_linked')
  const deviceId = ensureDeviceId()
  const platform = detectPlatform()
  return new Promise<void>((resolve, reject) => {
    if (pendingLink) window.clearTimeout(pendingLink.timer)
    const timer = window.setTimeout(() => {
      pendingLink = null
      reject(new Error('timeout'))
    }, 60_000)
    pendingLink = { primaryPhone, name: input.name, type: input.type, resolve, reject, timer }
    void sendKx(
      [primaryPhone],
      'link_req',
      { code: normalizeCode(input.code), device: { id: deviceId, name: input.name, type: input.type, platform: platform.platform } },
      { allowSelf: false },
    )
  })
}

/** Yardımcı cihaz bağlantısını kendi tarafında sonlandırır ve oturumu kapatır. */
export async function unlinkThisDevice(notify = true): Promise<void> {
  const link = getCompanionLink()
  if (!link) return
  if (notify) await sendKx([link.primaryPhone], 'link_unlink', { deviceId: link.deviceId }, { allowSelf: true })
  setCompanionLink(null)
  clearOwnPhone()
  try {
    await getKxApp()?.signOut()
  } catch {
    /* oturum zaten kapalı */
  }
  window.setTimeout(() => window.location.reload(), 300)
}

/* -------------------------------------------------------------------------- */
/* Mesaj yansıtma                                                              */
/* -------------------------------------------------------------------------- */

export function hasLinkedPeers(): boolean {
  return isCompanionMode() || primaryStore.get().linked.length > 0
}

function mirrorTargets(): string[] {
  const link = getCompanionLink()
  if (link) return [link.primaryPhone]
  return primaryStore.get().linked.length > 0 ? [ownPhoneNow()] : []
}

/** Yeni/güncellenen mesajı bağlı cihazlara iletir (medya taşınmaz). Veri yerel veritabanından okunur. */
export async function mirrorMessage(conversationId: string, messageId: string): Promise<void> {
  if (!hasLinkedPeers()) return
  const targets = mirrorTargets()
  if (targets.length === 0) return
  const { data: row } = await supabase.from('messages').select('*').eq('id', messageId).maybeSingle()
  const { data: conversation } = await supabase.from('conversations').select('*').eq('id', conversationId).maybeSingle()
  if (!row || !conversation) return
  const { data: memberRows } = await supabase.from('conversation_members').select('*').eq('conversation_id', conversationId)
  const members = (memberRows ?? []) as Array<Record<string, any>>
  const { data: profileRows } = await supabase
    .from('profiles')
    .select('*')
    .in('id', members.map((member) => String(member.user_id)))
  const media = Boolean(row.attachment)
  const message = {
    ...row,
    body: media ? mediaPlaceholder(String(row.kind), String(row.attachment?.name ?? '')) : row.body,
    kind: media ? 'text' : row.kind,
    attachment: null,
    meta: media ? null : row.meta ?? null,
  }
  void sendKx(
    targets,
    'mirror',
    {
      conversation: { ...conversation, avatar_url: slimAvatar(String(conversation.avatar_url ?? '')) },
      members: members.map((member) => ({ conversation_id: member.conversation_id, user_id: member.user_id, role: member.role })),
      profiles: ((profileRows ?? []) as Array<Record<string, any>>).map((profile) => ({
        ...profile,
        avatar_url: slimAvatar(String(profile.avatar_url ?? '')),
        is_online: false,
      })),
      message,
    },
    { allowSelf: true },
  )
}

/** Diğer cihazlarımıza gönderilmesi gereken paketler için hedef numaralar (msg_update vb.). */
export function ownDeviceTargets(): string[] {
  return mirrorTargets()
}

/* -------------------------------------------------------------------------- */
/* Paket işleyicileri                                                          */
/* -------------------------------------------------------------------------- */

export function registerDeviceHandlers(): () => void {
  ensureDeviceId()
  const offs: Array<() => void> = []

  // --- Birincil cihaz: bağlanma isteği
  offs.push(
    registerKxHandler('link_req', (data, envelope) => {
      const app = getKxApp()
      if (!app?.me || isCompanionMode()) return
      const requesterPhone = envelope.from.phone
      const reply = (ok: boolean, reason = '') =>
        void sendKx([requesterPhone], 'link_ok', { ok, reason, primary: { phone: ownPhoneNow(), name: ownName() } })
      const state = primaryStore.get()
      const pairing = state.pairing
      const device = data?.device
      if (!pairing || pairing.expiresAt < Date.now()) {
        logSecurity('link_request_rejected', 'expired')
        return reply(false, 'expired')
      }
      if (normalizeCode(String(data?.code ?? '')) !== normalizeCode(pairing.code)) {
        logSecurity('link_request_rejected', 'code')
        return reply(false, 'code')
      }
      if (!device?.id) return reply(false, 'invalid')
      const existing = state.linked.find((item) => item.id === String(device.id))
      if (!existing && state.linked.length >= MAX_LINKED_DEVICES) return reply(false, 'limit')
      const now = new Date().toISOString()
      const linked: LinkedDevice = {
        id: String(device.id),
        name: String(device.name ?? 'KAYTOM').slice(0, 40),
        type: ['desktop', 'web', 'tablet', 'phone'].includes(String(device.type)) ? (device.type as DeviceType) : pairing.type,
        platform: String(device.platform ?? ''),
        phone: requesterPhone,
        linkedAt: now,
        lastActive: now,
      }
      primaryStore.set((previous) => ({
        pairing: null,
        linked: [...previous.linked.filter((item) => item.id !== linked.id), linked],
      }))
      logSecurity('device_linked', linked.name)
      reply(true)
      void (async () => {
        try {
          const { blob, gz } = await gzip(JSON.stringify(buildSnapshot()))
          await sendKxBlob([requesterPhone], blob, { purpose: 'link_snapshot', deviceId: linked.id, gz })
        } catch {
          /* anlık görüntü gönderilemezse cihaz yine bağlı kalır; canlı yansıtma sürer */
        }
      })()
    }),
    registerKxHandler('link_ping', (data) => {
      const id = String(data?.deviceId ?? '')
      primaryStore.set((previous) => ({
        ...previous,
        linked: previous.linked.map((item) => (item.id === id ? { ...item, lastActive: new Date().toISOString() } : item)),
      }))
    }),
    registerKxHandler('link_unlink', (data) => {
      const id = String(data?.deviceId ?? '')
      const device = primaryStore.get().linked.find((item) => item.id === id)
      if (!device) return
      primaryStore.set((previous) => ({ ...previous, linked: previous.linked.filter((item) => item.id !== id) }))
      logSecurity('device_removed', device.name)
    }),
  )

  // --- Yardımcı cihaz: yanıt, anlık görüntü ve iptal
  offs.push(
    registerKxHandler('link_ok', (data, envelope) => {
      if (!pendingLink || !samePhone(envelope.from.phone, pendingLink.primaryPhone)) return
      if (!data?.ok) {
        const pending = pendingLink
        window.clearTimeout(pending.timer)
        pendingLink = null
        pending.reject(new Error(String(data?.reason || 'rejected')))
      }
    }),
    registerKxBlobHandler('link_snapshot', (blob, meta, envelope) => {
      const pending = pendingLink
      if (!pending || !samePhone(envelope.from.phone, pending.primaryPhone)) return
      void (async () => {
        try {
          const snapshot = JSON.parse(await gunzip(blob, Boolean(meta.gz)))
          const app = getKxApp()
          const primaryName = String(snapshot.me?.name ?? pending.name)
          await adoptPrimaryAccount(pending.primaryPhone, primaryName)
          await importSnapshot(snapshot)
          await app?.refresh()
          setCompanionLink({
            primaryPhone: pending.primaryPhone,
            primaryName,
            deviceId: ensureDeviceId(),
            linkedAt: new Date().toISOString(),
            name: pending.name,
            type: pending.type,
          })
          window.clearTimeout(pending.timer)
          pendingLink = null
          pending.resolve()
        } catch (error) {
          window.clearTimeout(pending.timer)
          pendingLink = null
          pending.reject(error instanceof Error ? error : new Error('snapshot_failed'))
        }
      })()
    }),
    registerKxHandler('link_revoke', (data) => {
      const link = getCompanionLink()
      if (!link || String(data?.deviceId ?? '') !== link.deviceId) return
      void unlinkThisDevice(false)
    }),
  )

  // --- Her iki taraf: mesaj yansıtma
  offs.push(
    registerKxHandler('mirror', (data) => {
      if (!hasLinkedPeers() || !data?.message) return
      void (async () => {
        const upsert = (table: string, items: unknown[], onConflict?: string) =>
          items.length > 0 ? supabase.from(table as never).upsert(items, onConflict ? { onConflict } : undefined) : Promise.resolve()
        await upsert('profiles', data.profiles ?? [])
        if (data.conversation) await upsert('conversations', [data.conversation])
        await upsert('conversation_members', data.members ?? [], 'conversation_id,user_id')
        await upsert('messages', [data.message])
        await getKxApp()?.refresh()
      })()
    }),
  )

  // --- Yardımcı cihaz: canlılık sinyali
  const timer = window.setInterval(() => {
    const link = getCompanionLink()
    if (link) void sendKx([link.primaryPhone], 'link_ping', { deviceId: link.deviceId }, { allowSelf: true })
  }, 60_000)

  return () => {
    offs.forEach((off) => off())
    window.clearInterval(timer)
  }
}
