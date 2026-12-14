import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { Capacitor } from '@capacitor/core'
import i18n, { getStoredLanguage, setLanguage } from '../i18n'
import { loadSettings, normalizeSettings, saveSettings } from './settings'
import {
  AVATARS_BUCKET,
  backendKind,
  supabase,
  uploadPrivateMedia,
  uploadToStorage,
} from './supabase'
import { initials, readFileAsDataUrl, uid, uuid, avatarDataUrl, fileKind } from './utils'
import { encryptBody, publishPublicKey } from './e2ee'
import { getSecurityPrefs } from './security'
import {
  deleteLocalMedia,
  ensureLocalContactUser,
  ensureLocalOwner,
  isLocalOwner,
  OWNER_EMAIL,
  storeIncomingMedia,
  storeTransferChunk,
  readAllTransferChunks,
  deleteTransferChunks,
} from './localBackend'
import { isStoredPath } from './mediaUrl'
import { kaytomFolderFor, saveMediaBlobToDevice } from './kaytomMedia'
import { getKxPrefs } from './kx/prefs'
import { effectiveDisappearing, getChatMeta, patchChatMeta } from './kx/chatMeta'
import { dispatchKxEnvelope, registerKxHandler, sendKx } from './kx/transport'
import { isCompanionMode, mirrorMessage, ownDeviceTargets } from './kx/devices'
import { allowsShareWith } from './kx/privacy'
import { signalIncomingMessage } from './kx/tones'
import { showMessageNotification } from './notifications'
import { startSignaling, stopSignaling, updateSignalingIdentity, type RelayPeer } from './signaling'
import {
  defaultTomkayServerUrl,
  checkTomkayPresence,
  getActiveTomkayIdentity,
  getStoredTomkayServerUrl,
  lookupTomkayPeers,
  registerPhoneNumber,
  sendTomkayPayload,
  setStoredTomkayServerUrl,
  startTomkay,
  stopTomkay,
  subscribeTomkayStatus,
  tomkayIdFor,
  watchTomkayPeers,
  type TomkayIncoming,
  type TomkayPresenceEntry,
  type TomkayStatus,
} from './tomkayRelay'
import { tomkaySecurityCode } from './tomkayCrypto'
import { sendInternetSignal, setInternetMessageHandler } from './internetSignaling'
import {
  canonicalPeerPhone,
  resolveConversationTargets,
  resolvePeerPhone,
  samePhone,
  type PeerTarget,
} from './peerTargets'
import { startDiagnosticsRecorder } from './diagnostics'
import { PUSH_EVENT, refreshPushRegistration, startPushNotifications, stopPushNotifications } from './pushNotifications'
import {
  contactIdentity,
  contactMatchesUser,
  ensureContactsPermission,
  importDeviceContacts as readDeviceContacts,
  normalizeEmail,
  phoneMatches,
} from './contacts'
import { getOwnPhone, setOwnPhone } from './ownPhone'
import { isAppOwnerPhone } from './adminApi'
import { canonicalPhone, dialCodeFromPhone, phoneDigits, toE164 } from './phone'
import { getCurrentLocation, watchLocation, type LocationWatchHandle } from './location'
import { CONTACTS_PERMISSION_EVENT } from './permissions'
import type {
  AppUser,
  Contact,
  Conversation,
  EventAnswer,
  LocationData,
  MemberRole,
  Message,
  MessageDraft,
  MessageMeta,
  PeerStatus,
  ReceiptStatus,
  AppSettings,
  ThemeMode,
  TypingEntry,
} from './types'

const THEME_KEY = 'kaytom_theme'
const SOUND_KEY = 'kaytom_sound'
const NOTIFICATIONS_KEY = 'kaytom_notifications'
const AUTO_CONTACTS_KEY = 'kaytom_auto_contacts_done'
const BLOCKED_KEY = 'kaytom_blocked'

type ContactIdentityInput = Pick<Contact, 'name' | 'phone' | 'email'>

/** Aynı kişinin farklı yazımlarını (E.164 / ulusal numara, büyük/küçük e-posta) tek sayar. */
function sameContactIdentity(a: ContactIdentityInput, b: ContactIdentityInput): boolean {
  if (contactIdentity(a) === contactIdentity(b)) return true
  if (a.email && b.email && normalizeEmail(a.email) === normalizeEmail(b.email)) return true
  if (a.phone && b.phone && phoneMatches(a.phone, b.phone)) return true
  return false
}

/**
 * Dosya aktarımı: küçük dosyalar mesajın içinde veri URL'si olarak gider
 * (çevrimdışı kuyrukta ve MQTT'de güvenle taşınır). Daha büyük dosyalar
 * Tomkay şifreli zarfı üzerinden parçalara bölünür; alıcı parçaları birleştirip
 * kendi IndexedDB medya deposuna yazar. Böylece gönderenin yerel `blob:` yolu
 * karşı cihazda erişilemez kalmanın önüne geçilir.
 */
/** Gönderilen mesaj bu süre içinde düzenlenebilir. */
export const EDIT_WINDOW_MS = 15 * 60_000

/**
 * KAYTOM kesin dosya gönderim/alım sınırı: 1 GB (1.073.741.824 bayt).
 * Büyük dosyalar `File.slice()` ile ~2 MB'lık parçalara bölünerek akışlı
 * şekilde gönderilir; alıcı parçaları tek tek IndexedDB'ye yazar ve dosya
 * RAM'de değil diske birleştirilir (OOM koruması).
 */
export const MAX_FILE_BYTES = 1024 * 1024 * 1024
export const MAX_INLINE_FILE_BYTES = 700_000
/** 40 KB altı dosyalar zarfa gömülür (çevrimdışı kuyrukta güvenle taşınır). */
const INLINE_FILE_LIMIT_BYTES = 40 * 1024
const FILE_CHUNK_BYTES = 2 * 1024 * 1024
/** `MAX_FILE_BYTES` üzerindeki hiçbir dosya gönderilmez; akış sınırı 1 GB'dır. */
export const MAX_TRANSFER_BYTES = MAX_FILE_BYTES
/** Parçaların sunucu istek-saniye eşiğini aşmaması için her parça arası bekleme. */
const FILE_CHUNK_DELAY_MS = 20

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let offset = 0; offset < bytes.length; offset += step) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + step))
  }
  return btoa(binary)
}

interface IncomingFileTransfer {
  messageId: string
  total: number
  received: number
  meta: { name: string; size: number; mime: string }
  updatedAt: number
}

export type Mode = 'supabase' | 'local'
export type ConnectionState = 'connecting' | 'connected' | 'disconnected'

interface AppState {
  initializing: boolean
  mode: Mode
  me: AppUser | null
  users: AppUser[]
  conversations: Conversation[]
  messages: Message[]
  unread: Record<string, number>
  contacts: Contact[]
  /** Tüm profiller — yönetici paneli için kullanılır. */
  directory: AppUser[]
  typing: TypingEntry[]
  connection: ConnectionState
  activeId: string | null
  /** Telefon (rakam), Tomkay kimliği veya kullanıcı kimliği ile aranabilen durum haritası. */
  peerStatus: Record<string, PeerStatus>
}

export interface AppContextValue extends AppState {
  theme: ThemeMode
  soundEnabled: boolean
  notificationsEnabled: boolean
  settings: AppSettings
  isAdmin: boolean
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>
  setUserRole: (userId: string, role: 'admin' | 'user') => Promise<void>
  setUserBanned: (userId: string, banned: boolean) => Promise<void>
  signIn: (email: string, password: string) => Promise<void>
  signUp: (name: string, email: string, password: string, phone?: string) => Promise<void>
  signOut: () => Promise<void>
  updateProfile: (patch: Partial<Pick<AppUser, 'displayName' | 'about' | 'phone'>>) => Promise<void>
  /** Cihaz sahibinin kendi numarasını kaydeder ve arama kanalını buna bağlar. */
  setOwnPhoneNumber: (phone: string) => Promise<void>
  updateAvatar: (file: File) => Promise<void>
  sendMessage: (conversationId: string, draft: MessageDraft) => Promise<string | null>
  sendLocation: (conversationId: string, live: boolean, durationMinutes?: number) => Promise<string | null>
  updateLocation: (messageId: string, location: LocationData) => Promise<void>
  stopLiveLocation: (messageId: string) => Promise<void>
  deleteMessage: (messageId: string, forEveryone: boolean) => Promise<void>
  /** Gönderilen mesajı ilk 15 dakika içinde düzenler. */
  editMessage: (messageId: string, body: string) => Promise<void>
  /** Mesaja emoji tepkisi ekler/kaldırır. */
  sendReaction: (messageId: string, emoji: string, add: boolean) => Promise<void>
  /** Anket oyu (boş liste = oyu geri çek). */
  votePoll: (messageId: string, optionIds: string[]) => Promise<void>
  /** Etkinlik katılım yanıtı. */
  answerEvent: (messageId: string, answer: EventAnswer | null) => Promise<void>
  /** Bir kez görüntülenen medya açıldı: medyayı sil ve göndericiye bildir. */
  consumeViewOnce: (messageId: string) => Promise<void>
  /** Sohbet için süreli mesaj süresini ayarlar ve karşı tarafa bildirir. */
  setDisappearing: (conversationId: string, durationMs: number) => Promise<void>
  markRead: (conversationId: string) => void
  setTyping: (conversationId: string, isTyping: boolean) => void
  startDirectChat: (userId: string) => Promise<string | null>
  createGroup: (name: string, about: string, memberIds: string[], avatar?: File) => Promise<string | null>
  updateConversation: (id: string, patch: Partial<Pick<Conversation, 'name' | 'avatarUrl'>>) => Promise<void>
  addMember: (conversationId: string, userId: string) => Promise<void>
  removeMember: (conversationId: string, userId: string) => Promise<void>
  toggleAdmin: (conversationId: string, userId: string) => Promise<void>
  leaveGroup: (conversationId: string) => Promise<void>
  toggleMute: (conversationId: string) => Promise<void>
  searchUsers: (query: string) => Promise<AppUser[]>
  addContact: (input: Pick<Contact, 'name' | 'phone' | 'email'> & { avatarUrl?: string; source?: Contact['source'] }) => Promise<Contact>
  updateContactUserId: (phone: string, newUserId: string) => Promise<Contact | undefined>
  importDeviceContacts: (defaultDialCode?: string, requestPermission?: boolean) => Promise<number>
  removeContact: (contactId: string) => Promise<void>
  /** Sohbet satırı uzun basma menüsü: yalnızca mesaj geçmişini siler. */
  clearChat: (conversationId: string) => Promise<void>
  /** Kişiyi rehberden siler, mesaj geçmişini korur. */
  deleteChatContact: (conversationId: string) => Promise<void>
  /** Mesaj geçmişini, rehber kaydını ve sohbeti birlikte siler. */
  deleteChatAndContact: (conversationId: string) => Promise<void>
  /** Engellenen kullanıcı/kişi kimlikleri. */
  blockedIds: string[]
  isBlocked: (id: string | undefined) => boolean
  toggleBlock: (id: string, blocked?: boolean) => Promise<void>
  startChatWithContact: (contact: Contact) => Promise<string | null>
  setActiveId: (id: string | null) => void
  setTheme: (theme: ThemeMode) => void
  setSoundEnabled: (enabled: boolean) => void
  setNotificationsEnabled: (enabled: boolean) => void
  contactsPermissionDenied: boolean
  retryContactsImport: (requestPermission?: boolean) => Promise<number>
  checkContactsPermission: () => Promise<boolean>
  refresh: () => Promise<void>
  mergeRemoteUsers: (peers: RelayPeer[]) => void
  /** Tomkay şifreli zarf rölesi. */
  tomkayStatus: TomkayStatus
  tomkayServerUrl: string
  tomkayIdentityId: string
  setTomkayServer: (url: string) => Promise<void>
  tomkaySecurityCodeFor: (phone: string) => Promise<string>
  getPeerStatus: (target: string) => PeerStatus
  /** Kişi listesi/sohbet açılışında toplu presence tazelemesi. */
  refreshPeerPresence: () => Promise<void>
}

const AppContext = createContext<AppContextValue | null>(null)

const initialState: AppState = {
  initializing: true,
  mode: backendKind,
  me: null,
  users: [],
  conversations: [],
  messages: [],
  unread: {},
  contacts: [],
  directory: [],
  typing: [],
  connection: 'connecting',
  activeId: null,
  peerStatus: {},
}

function readStored<T extends string>(key: string, fallback: T, allowed: T[]): T {
  try {
    const value = localStorage.getItem(key) as T | null
    return value && allowed.includes(value) ? value : fallback
  } catch {
    return fallback
  }
}

function boolStored(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : value === 'true'
  } catch {
    return fallback
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* ignore */
  }
}

function mapProfile(row: Record<string, any>): AppUser {
  return {
    id: String(row.id),
    email: String(row.email ?? ''),
    displayName: String(row.display_name ?? row.full_name ?? row.email ?? 'KAYTOM'),
    avatarUrl: String(row.avatar_url ?? ''),
    about: String(row.about ?? ''),
    phone: String(row.phone ?? ''),
    isOnline: Boolean(row.is_online),
    lastSeen: String(row.last_seen ?? new Date().toISOString()),
    role: row.role === 'admin' ? 'admin' : 'user',
    banned: Boolean(row.banned),
    publicKey: typeof row.public_key === 'string' ? row.public_key : undefined,
  }
}

function mapContact(row: Record<string, any>): Contact {
  const source = String(row.source ?? 'manual')
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    avatarUrl: String(row.avatar_url ?? ''),
    source: source === 'device' || source === 'app' ? source : 'manual',
    userId: row.user_ref ? String(row.user_ref) : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
  }
}

function mapConversation(row: Record<string, any>, members: Array<{ userId: string; role: MemberRole }>): Conversation {
  return {
    id: String(row.id),
    isGroup: Boolean(row.is_group),
    name: String(row.name ?? ''),
    avatarUrl: String(row.avatar_url ?? ''),
    createdBy: String(row.created_by ?? ''),
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? new Date().toISOString()),
    memberIds: members.map((member) => member.userId),
    admins: members.filter((member) => member.role === 'admin').map((member) => member.userId),
    mutedBy: Array.isArray(row.muted_by) ? row.muted_by.map(String) : [],
  }
}

function mapMessage(row: Record<string, any>, receipts: Record<string, ReceiptStatus> = {}): Message {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    senderId: String(row.sender_id),
    body: String(row.body ?? ''),
    kind: (row.kind ?? 'text') as Message['kind'],
    attachment: row.attachment
      ? {
          name: String(row.attachment.name ?? 'file'),
          size: Number(row.attachment.size ?? 0),
          mime: String(row.attachment.mime ?? 'application/octet-stream'),
          url: String(row.attachment.url ?? ''),
        }
      : undefined,
    duration: row.duration ? Number(row.duration) : undefined,
    location: row.location
      ? {
          lat: Number(row.location.lat ?? 0),
          lng: Number(row.location.lng ?? 0),
          label: String(row.location.label ?? ''),
          live: Boolean(row.location.live),
          expiresAt: row.location.expires_at
            ? String(row.location.expires_at)
            : row.location.expiresAt
              ? String(row.location.expiresAt)
              : undefined,
          updatedAt: row.location.updated_at
            ? String(row.location.updated_at)
            : row.location.updatedAt
              ? String(row.location.updatedAt)
              : undefined,
        }
      : undefined,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    deleted: Boolean(row.deleted),
    deletedFor: Array.isArray(row.deleted_for) ? row.deleted_for.map(String) : [],
    replyTo: row.reply_to ? String(row.reply_to) : undefined,
    receipts,
    meta: row.meta && typeof row.meta === 'object' ? (row.meta as MessageMeta) : undefined,
  }
}

/** Bildirimlerde gösterilecek kısa, ayarlara duyarlı mesaj özeti. */
function incomingPreview(row: Record<string, any>): string {
  const kind = String(row.kind ?? 'text')
  if (row.meta?.viewOnce) return i18n.t('kx.viewOnce.notice')
  if (kind === 'image') return `📷 ${i18n.t('chat.image')}`
  if (kind === 'video') return `🎬 ${i18n.t('chat.video')}`
  if (kind === 'audio') return `🎙️ ${i18n.t('chat.voiceNote')}`
  if (kind === 'file') return `📎 ${i18n.t('chat.file')}`
  if (kind === 'location') return `📍 ${i18n.t('location.message')}`
  if (kind === 'contact') return `👤 ${i18n.t('kx.contactCard.title')}`
  if (kind === 'poll') return `📊 ${String(row.meta?.poll?.question ?? i18n.t('kx.poll.title'))}`
  if (kind === 'event') return `📅 ${String(row.meta?.event?.title ?? i18n.t('kx.event.title'))}`
  return String(row.body ?? '').slice(0, 120)
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(initialState)
  const [networkGeneration, setNetworkGeneration] = useState(0)
  const [settings, setSettingsState] = useState<AppSettings>(() => loadSettings())
  const [theme, setThemeState] = useState<ThemeMode>(() => readStored<ThemeMode>(THEME_KEY, 'system', ['light', 'dark', 'system']))
  const [soundEnabled, setSoundState] = useState(() => boolStored(SOUND_KEY, loadSettings().messageSoundDefault))
  const [notificationsEnabled, setNotificationsState] = useState(() => boolStored(NOTIFICATIONS_KEY, false))
  const [blockedIds, setBlockedIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(BLOCKED_KEY)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []
    } catch {
      return []
    }
  })
  const [contactsPermissionDenied, setContactsPermissionDenied] = useState(false)
  const [tomkayStatus, setTomkayStatus] = useState<TomkayStatus>('offline')
  const [tomkayServerUrl, setTomkayServerUrlState] = useState(() => getStoredTomkayServerUrl() || defaultTomkayServerUrl())
  const [tomkayIdentityId, setTomkayIdentityId] = useState('')

  const stateRef = useRef(state)
  stateRef.current = state
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const channelRef = useRef<RealtimeChannel | null>(null)
  const refreshTimer = useRef<number | null>(null)
  const typingTimer = useRef<Record<string, number>>({})
  const liveWatchers = useRef<Record<string, { handle: LocationWatchHandle; timer: number; lastAt: number; lastLat: number; lastLng: number }>>({})
  const pendingWatchers = useRef<Set<string>>(new Set())
  const soundRef = useRef(soundEnabled)
  const notificationsRef = useRef(notificationsEnabled)
  soundRef.current = soundEnabled
  notificationsRef.current = notificationsEnabled
  const blockedRef = useRef(blockedIds)
  blockedRef.current = blockedIds
  const tomkayIdToUserRef = useRef(new Map<string, string>())
  /** Aynı mesaj hem Tomkay hem MQTT'den gelir; `row.id` ile tek kez işlenir. */
  const seenRemoteMessagesRef = useRef(new Set<string>())
  /** Parçalı dosya aktarımlarının alıcı tarafındaki birleştirme tamponu. */
  const incomingTransfersRef = useRef(new Map<string, IncomingFileTransfer>())
  /** Parçalar mesajdan önce gelirse ekin mesaj kaydına sonradan eklenmesi. */
  const pendingAttachmentsRef = useRef(new Map<string, Message['attachment']>())

  const patch = useCallback((partial: Partial<AppState>) => {
    setState((previous) => ({ ...previous, ...partial }))
  }, [])

  const applySupabaseData = useCallback(async () => {
    const client = supabase
    if (!client) return
    const { data: sessionData } = await client.auth.getSession()
    const authUser = sessionData.session?.user
    if (!authUser) {
      patch({ me: null, users: [], directory: [], conversations: [], messages: [], unread: {}, contacts: [], connection: 'connected' })
      return
    }

    let { data: profileRow } = await client.from('profiles').select('*').eq('id', authUser.id).maybeSingle()
    if (!profileRow) {
      const meta = authUser.user_metadata ?? {}
      const fallbackName = String(meta.display_name ?? 'KAYTOM')
      const { data: created } = await client
        .from('profiles')
        .upsert({
          id: authUser.id,
          email: authUser.email ?? '',
          display_name: fallbackName,
          avatar_url: '',
          about: '',
          phone: String(meta.phone ?? ''),
          is_online: true,
          last_seen: new Date().toISOString(),
          role: isLocalOwner(authUser.id) ? 'admin' : 'user',
          banned: false,
        })
        .select()
        .maybeSingle()
      profileRow = created ?? {
        id: authUser.id,
        email: authUser.email ?? '',
        display_name: fallbackName,
        avatar_url: '',
        about: '',
        phone: '',
        is_online: true,
        last_seen: new Date().toISOString(),
        role: isLocalOwner(authUser.id) ? 'admin' : 'user',
        banned: false,
      }
    }
    const me = mapProfile(profileRow as Record<string, any>)
    if (me.banned) {
      await client.auth.signOut()
      patch({ me: null, users: [], directory: [], conversations: [], messages: [], unread: {}, contacts: [], connection: 'connected' })
      return
    }
    // Uygulama Sahibi numarası girilip kaydedildiyse rol 'user' kalsa bile admin
    // yetkisi otomatik açılır ve profile rolü kalıcı olarak 'admin'e yükseltilir.
    if ((isAppOwnerPhone(me.phone) || isAppOwnerPhone(getOwnPhone())) && me.role !== 'admin') {
      me.role = 'admin'
      await client.from('profiles').update({ role: 'admin' }).eq('id', authUser.id)
      if (profileRow && 'role' in profileRow) profileRow.role = 'admin'
    }
    await client.from('profiles').update({ is_online: true, last_seen: new Date().toISOString() }).eq('id', authUser.id)

    const { data: memberRows } = await client
      .from('conversation_members')
      .select('conversation_id, user_id, role, conversations(*)')
      .eq('user_id', authUser.id)

    const rows = (memberRows ?? []) as Array<Record<string, any>>
    const conversationsRaw = rows.map((row) => row.conversations).filter(Boolean) as Array<Record<string, any>>
    const conversationIds = conversationsRaw.map((row) => String(row.id))

    const membersByConversation: Record<string, Array<{ userId: string; role: MemberRole }>> = {}
    const userRows: Record<string, any>[] = []
    if (conversationIds.length > 0) {
      const { data: allMembers } = await client
        .from('conversation_members')
        .select('conversation_id, user_id, role, profiles(*)')
        .in('conversation_id', conversationIds)
      ;(allMembers ?? []).forEach((row: any) => {
        const conversationId = String(row.conversation_id)
        membersByConversation[conversationId] ??= []
        membersByConversation[conversationId].push({
          userId: String(row.user_id),
          role: row.role === 'admin' ? 'admin' : 'member',
        })
        if (row.profiles) userRows.push(row.profiles)
      })
    }

    let messageRows: Array<Record<string, any>> = []
    if (conversationIds.length > 0) {
      const { data } = await client
        .from('messages')
        .select('*')
        .in('conversation_id', conversationIds)
        .order('created_at', { ascending: true })
      messageRows = (data ?? []) as Array<Record<string, any>>
    }

    const receiptsByMessage: Record<string, Record<string, ReceiptStatus>> = {}
    const messageIds = messageRows.map((row) => String(row.id))
    for (let index = 0; index < messageIds.length; index += 200) {
      const chunk = messageIds.slice(index, index + 200)
      const { data: receiptRows } = await client
        .from('message_receipts')
        .select('message_id, user_id, status')
        .in('message_id', chunk)
      ;(receiptRows ?? []).forEach((receipt: any) => {
        const messageId = String(receipt.message_id)
        receiptsByMessage[messageId] ??= {}
        receiptsByMessage[messageId][String(receipt.user_id)] = receipt.status === 'read' ? 'read' : 'delivered'
      })
    }

    // Mark received messages as delivered as soon as they are visible to this device.
    const pendingDelivered = messageRows
      .filter((row) => String(row.sender_id) !== authUser.id && !receiptsByMessage[String(row.id)]?.[authUser.id])
      .map((row) => ({
        message_id: String(row.id),
        user_id: authUser.id,
        status: 'delivered' as const,
      }))
    if (pendingDelivered.length > 0) {
      await client.from('message_receipts').upsert(pendingDelivered, { onConflict: 'message_id,user_id' })
      pendingDelivered.forEach((receipt) => {
        receiptsByMessage[receipt.message_id] ??= {}
        receiptsByMessage[receipt.message_id][receipt.user_id] = 'delivered'
      })
    }

    const { data: typingRows } = await client.from('typing').select('conversation_id, user_id, updated_at')
    const now = Date.now()
    const typing = (typingRows ?? [])
      .filter((row: any) => now - new Date(row.updated_at).getTime() < 8000 && String(row.user_id) !== authUser.id)
      .map((row: any) => ({
        conversationId: String(row.conversation_id),
        userId: String(row.user_id),
        updatedAt: new Date(row.updated_at).getTime(),
      }))

    const { data: contactRows } = await client
      .from('contacts')
      .select('*')
      .eq('user_id', authUser.id)
      .order('name', { ascending: true })

    const { data: directoryRows } = await client
      .from('profiles')
      .select('*')
      .order('display_name', { ascending: true })
      .limit(500)

    const { data: settingsRow } = await client
      .from('app_settings')
      .select('settings')
      .eq('id', true)
      .maybeSingle()
    if (settingsRow?.settings) {
      const next = normalizeSettings(settingsRow.settings as Partial<AppSettings>)
      setSettingsState(next)
      saveSettings(next)
      if (!getStoredLanguage()) setLanguage(next.defaultLanguage)
    }

    const { data: blockedRows } = await client
      .from('blocked_users')
      .select('blocked_id')
      .eq('user_id', authUser.id)
    const remoteBlocked = (blockedRows ?? []).map((row: Record<string, any>) => String(row.blocked_id))
    if (remoteBlocked.length > 0) {
      const merged = Array.from(new Set([...blockedRef.current, ...remoteBlocked]))
      blockedRef.current = merged
      setBlockedIds(merged)
      try {
        localStorage.setItem(BLOCKED_KEY, JSON.stringify(merged))
      } catch {
        /* storage unavailable */
      }
    }

    const directory = (directoryRows ?? []).map((row: Record<string, any>) => mapProfile(row))
    if (!directory.some((user: AppUser) => user.id === me.id)) directory.unshift(me)

    const users = new Map<string, AppUser>()
    users.set(authUser.id, me)
    directory.forEach((user: AppUser) => users.set(user.id, user))
    userRows.forEach((row) => users.set(String(row.id), mapProfile(row)))

    const conversations = conversationsRaw.map((row) =>
      mapConversation(row, membersByConversation[String(row.id)] ?? []),
    )

    const unread: Record<string, number> = {}
    conversations.forEach((conversation) => {
      unread[conversation.id] = messageRows.filter((row) => {
        const messageId = String(row.id)
        return (
          String(row.conversation_id) === conversation.id &&
          String(row.sender_id) !== authUser.id &&
          receiptsByMessage[messageId]?.[authUser.id] !== 'read'
        )
      }).length
    })

    patch({
      me,
      users: Array.from(users.values()),
      directory,
      conversations,
      messages: messageRows.map((row) => mapMessage(row, receiptsByMessage[String(row.id)])),
      unread,
      contacts: (contactRows ?? []).map((row: Record<string, any>) => mapContact(row)),
      typing,
      connection: 'connected',
    })
  }, [patch])

  const refresh = useCallback(async () => {
    if (supabase) {
      try {
        await applySupabaseData()
      } catch {
        patch({ connection: 'disconnected' })
      }
    }
  }, [applySupabaseData, patch])

  const scheduleRefresh = useCallback(() => {
    if (refreshTimer.current) window.clearTimeout(refreshTimer.current)
    refreshTimer.current = window.setTimeout(() => {
      void refresh()
    }, 220)
  }, [refresh])

  const ownPhone = useCallback(() => getOwnPhone() || stateRef.current.me?.phone || '', [])

  /** Sohbet üyelerinin (ben hariç) kullanıcı kimliği + telefon çiftleri; her iki yönde aynı çözümleme. */
  const resolveMessageTargets = useCallback(
    (conversationId: string): PeerTarget[] => {
      const current = stateRef.current
      if (!current.me) return []
      const conversation = current.conversations.find((item) => item.id === conversationId)
      if (!conversation) return []
      return resolveConversationTargets(conversation.memberIds, current.me.id, {
        users: current.users,
        contacts: current.contacts,
        ownPhone: ownPhone(),
      })
    },
    [ownPhone],
  )

  /** Konuşmadaki diğer üyelerin Tomkay kimliklerini telefon numaralarından türetir. */
  const resolveTomkayRecipients = useCallback(
    async (conversationId: string): Promise<string[]> => {
      const targets = resolveMessageTargets(conversationId).filter((target) => target.phone)
      const ids = await Promise.all(targets.map((target) => tomkayIdFor(target.phone).catch(() => '')))
      return Array.from(new Set(ids.filter((id) => id.length > 0)))
    },
    [resolveMessageTargets],
  )

  /**
   * Tomkay üzerinden parça parça gelen dosyayı birleştirir. Parçalar bellekte
   * tutulmaz: her parça geldiği an `index` satırı olarak IndexedDB'ye yazılır
   * (diske akışlı yazım, OOM koruması). Tüm parçalar tamamlanınca dosya tek
   * seferde okunup yerel medya deposuna yazılır ve mesaj kaydının eki güncellenir.
   * Parçalar mesajdan önce gelirse ek, mesaj geldiğinde eklenir.
   */
  const applyIncomingFileChunk = useCallback(
    async (payload: any) => {
      const client = supabase
      if (!client || !payload?.transferId || !payload?.messageId) return
      const transferId = String(payload.transferId)
      const total = Number(payload.total)
      const index = Number(payload.index)
      if (!Number.isFinite(total) || total <= 0 || total > 1200) return
      if (!Number.isInteger(index) || index < 0 || index >= total) return

      let transfer = incomingTransfersRef.current.get(transferId)
      if (!transfer) {
        // Bellek şişmesini önle: yarım kalan eski aktarımları at.
        const cutoff = Date.now() - 30 * 60 * 1000
        incomingTransfersRef.current.forEach((item, key) => {
          if (item.updatedAt < cutoff) {
            incomingTransfersRef.current.delete(key)
            void deleteTransferChunks(key)
          }
        })
        if (incomingTransfersRef.current.size > 24) return
        transfer = {
          messageId: String(payload.messageId),
          total,
          received: 0,
          meta: {
            name: String(payload.meta?.name ?? 'file'),
            size: Number(payload.meta?.size ?? 0),
            mime: String(payload.meta?.mime ?? 'application/octet-stream'),
          },
          updatedAt: Date.now(),
        }
        incomingTransfersRef.current.set(transferId, transfer)
      }
      if (transfer.total !== total) return
      transfer.updatedAt = Date.now()

      // Parça bellekte saklanmaz; olduğu gibi diske (IndexedDB) yazılır.
      try {
        await storeTransferChunk(transferId, index, String(payload.data ?? ''))
      } catch {
        /* disk yazılamazsa aktarım tamamlanamaz */
        return
      }
      transfer.received += 1
      if (transfer.received < transfer.total) return
      incomingTransfersRef.current.delete(transferId)

      try {
        const parts = await readAllTransferChunks(transferId, transfer.total)
        if (parts.length !== transfer.total) {
          void deleteTransferChunks(transferId)
          return
        }
        const blob = new Blob(parts as BlobPart[], { type: transfer.meta.mime || 'application/octet-stream' })
        void deleteTransferChunks(transferId)
        const safeName = transfer.meta.name.replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'file'
        const path = `incoming/${transfer.messageId}/${safeName}`
        await storeIncomingMedia(path, blob)
        const attachment: Message['attachment'] = {
          name: transfer.meta.name,
          size: blob.size || transfer.meta.size,
          mime: transfer.meta.mime || 'application/octet-stream',
          url: path,
        }
        const { data } = await client
          .from('messages')
          .update({ attachment })
          .eq('id', transfer.messageId)
          .select('id')
          .maybeSingle()
        if (!data?.id) pendingAttachmentsRef.current.set(transfer.messageId, attachment)
        scheduleRefresh()

        // Android: medyayı türüne göre KAYTOM alt klasörüne otomatik kaydet.
        if (Capacitor.isNativePlatform()) {
          void saveMediaBlobToDevice(
            blob,
            transfer.meta.name,
            transfer.meta.mime || 'application/octet-stream',
            kaytomFolderFor(fileKind(transfer.meta.mime || '', transfer.meta.name), transfer.meta.name),
          )
        }
      } catch {
        /* bozuk aktarım sessizce atılır */
      }
    },
    [scheduleRefresh],
  )

  /**
   * Uzaktan gelen yazılı mesaj (Tomkay zarfı VEYA MQTT `chat_message` paketi).
   * Gönderici ve sohbet üyeleri GÖNDERENİN yerel `user_...` kimliklerine göre
   * değil, TELEFON NUMARASINA göre bu cihazdaki kimliklere eşlenir.
   */
  const ingestRemoteMessage = useCallback(
    async (payload: any) => {
      if (!supabase || !payload || typeof payload !== 'object') return
      const row = payload.message
      if (!row?.id) return
      const messageId = String(row.id)
      if (seenRemoteMessagesRef.current.has(messageId)) return

      const current = stateRef.current
      const meId = current.me?.id ?? ''
      const myPhone = ownPhone()
      const senderPhone = canonicalPeerPhone(String(payload.sender?.phone ?? ''), myPhone)
      if (!senderPhone || samePhone(senderPhone, myPhone)) return
      const senderId = ensureLocalContactUser({
        name: String(payload.sender?.name ?? 'KAYTOM'),
        phone: senderPhone,
      })
      if (senderId === meId) return

      const remote = payload.conversation
      const remoteMembers: Array<{ userId?: string; role?: string; phone?: string; name?: string }> = Array.isArray(
        remote?.members,
      )
        ? remote.members
        : []
      const mapMember = (member: { userId?: string; phone?: string; name?: string }): string => {
        const phone = canonicalPeerPhone(String(member.phone ?? ''), myPhone)
        if (phone) {
          if (samePhone(phone, myPhone)) return meId
          if (samePhone(phone, senderPhone)) return senderId
          return ensureLocalContactUser({ name: String(member.name ?? '') || phone, phone })
        }
        return String(member.userId ?? '')
      }

      const isGroup = Boolean(remote?.isGroup)
      // Birebir sohbette aynı iki kişi arasında zaten yerel bir sohbet varsa mesaj oraya düşer.
      const existingDirect = isGroup
        ? undefined
        : current.conversations.find(
            (item) =>
              !item.isGroup &&
              item.memberIds.length === 2 &&
              item.memberIds.includes(meId) &&
              item.memberIds.includes(senderId),
          )
      const conversationId = existingDirect?.id ?? String(remote?.id ?? row.conversationId ?? '')
      if (!conversationId) return

      if (!existingDirect && remote?.id) {
        await supabase.from('conversations').upsert({
          id: conversationId,
          is_group: isGroup,
          name: String(remote.name ?? ''),
          avatar_url: String(remote.avatarUrl ?? ''),
          created_by: senderId,
          created_at: String(remote.createdAt ?? new Date().toISOString()),
          updated_at: String(remote.updatedAt ?? new Date().toISOString()),
        })
        const mapped = new Map<string, string>()
        mapped.set(meId, 'member')
        mapped.set(senderId, 'member')
        if (isGroup) {
          remoteMembers.forEach((member) => {
            const id = mapMember(member)
            if (id) mapped.set(id, member.role === 'admin' ? 'admin' : mapped.get(id) ?? 'member')
          })
        }
        await supabase.from('conversation_members').upsert(
          Array.from(mapped, ([userId, role]) => ({
            conversation_id: conversationId,
            user_id: userId,
            role: role === 'admin' ? 'admin' : 'member',
          })),
          { onConflict: 'conversation_id,user_id' },
        )
      }

      // Dosya parçaları mesaj paketinden önce ulaştıysa birleştirilen eki kullan.
      const pendingAttachment = pendingAttachmentsRef.current.get(messageId)
      if (pendingAttachment) pendingAttachmentsRef.current.delete(messageId)
      await supabase.from('messages').upsert(
        {
          id: messageId,
          conversation_id: conversationId,
          sender_id: senderId,
          body: String(row.body ?? ''),
          kind: row.kind ?? 'text',
          attachment: pendingAttachment ?? row.attachment ?? null,
          duration: row.duration ?? null,
          location: row.location ?? null,
          reply_to: row.replyTo ?? null,
          created_at: String(row.createdAt ?? new Date().toISOString()),
          meta: row.meta ?? null,
        },
        { onConflict: 'id' },
      )
      seenRemoteMessagesRef.current.add(messageId)
      if (seenRemoteMessagesRef.current.size > 500) seenRemoteMessagesRef.current.clear()

      // Android: inline (data URL) gelen küçük medyayı da türüne göre KAYTOM klasörüne kaydet.
      if (Capacitor.isNativePlatform()) {
        const inlineAttachment = (pendingAttachment ?? row.attachment) as Message['attachment'] | null | undefined
        if (inlineAttachment?.url && inlineAttachment.url.startsWith('data:')) {
          void (async () => {
            try {
              const response = await fetch(inlineAttachment.url)
              const blob = await response.blob()
              if (blob.size > 0 && blob.size <= MAX_INLINE_FILE_BYTES) {
                void saveMediaBlobToDevice(
                  blob,
                  inlineAttachment.name,
                  inlineAttachment.mime || blob.type || 'application/octet-stream',
                  kaytomFolderFor(String(row.kind ?? ''), inlineAttachment.name),
                )
              }
            } catch {
              /* inline kayıt isteğe bağlıdır */
            }
          })()
        }
      }

      if (String(row.kind) === 'system' && typeof row.meta?.disappearing === 'number') {
        patchChatMeta(conversationId, { disappearing: Number(row.meta.disappearing) })
      }
      void mirrorMessage(conversationId, messageId)

      // Gelen mesaj için ses, titreşim ve (uygulama arka plandaysa) bildirim.
      if (String(row.kind) !== 'system') {
        const conversation = stateRef.current.conversations.find((item) => item.id === conversationId)
        const muted = Boolean(conversation?.mutedBy.includes(meId))
        const viewing =
          stateRef.current.activeId === conversationId && typeof document !== 'undefined' && document.visibilityState === 'visible'
        if (!muted && !blockedRef.current.includes(senderId)) {
          if (soundRef.current || getKxPrefs().notifications.vibrate) signalIncomingMessage(isGroup, soundRef.current)
          if (!viewing && notificationsRef.current) {
            const locked = Boolean(getChatMeta(conversationId).locked)
            const showPreview = getKxPrefs().notifications.preview && !locked
            const title = isGroup ? String(remote?.name ?? '') || 'KAYTOM' : String(payload.sender?.name ?? 'KAYTOM')
            void showMessageNotification(title, showPreview ? incomingPreview(row) : i18n.t('kx.notifications.newMessage'), conversationId)
          }
        }
      }
      scheduleRefresh()
    },
    [ownPhone, scheduleRefresh],
  )

  /**
   * Sunucudan gelen dört durumlu presence kayıtlarını kullanıcı, kişi ve
   * peerStatus haritalarına uygular. Eşleşen rehber kişisi kayıtlıysa
   * `userId` güncellenir; böylece sohbette yanlış "Kayıtlı değil" görünmez.
   */
  const applyPresenceEntries = useCallback(
    (entries: TomkayPresenceEntry[]) => {
      if (!Array.isArray(entries) || entries.length === 0) return
      const current = stateRef.current
      const digits = (value: string) => phoneDigits(String(value ?? ''))
      const normalized = entries
        .map((entry) => {
          const registered = Boolean(entry.registered)
          const online = typeof entry.online === 'boolean' ? entry.online : entry.state === 'online'
          const pushReady = Boolean(entry.pushReady)
          const backgroundReady =
            typeof entry.backgroundReady === 'boolean' ? entry.backgroundReady : entry.state === 'background'
          const state =
            entry.state ??
            (!registered ? 'unregistered' : online ? 'online' : backgroundReady ? 'background' : 'offline')
          return {
            id: entry.id ? String(entry.id) : '',
            phone: entry.phone ? String(entry.phone) : '',
            registered,
            online,
            pushReady,
            backgroundReady,
            lastSeen: typeof entry.lastSeen === 'number' ? entry.lastSeen : 0,
            state,
          }
        })
        .filter((entry) => entry.id || entry.phone)

      const entryById = new Map<string, (typeof normalized)[number]>()
      const entryByPhone = new Map<string, (typeof normalized)[number]>()
      normalized.forEach((entry) => {
        if (entry.id) {
          entryById.set(entry.id, entry)
          const mappedUserId = tomkayIdToUserRef.current.get(entry.id)
          if (mappedUserId) entryById.set(mappedUserId, entry)
        }
        if (entry.phone) {
          entryByPhone.set(digits(entry.phone), entry)
          const canonical = canonicalPeerPhone(entry.phone)
          if (canonical) entryByPhone.set(digits(canonical), entry)
        }
      })
      const findEntry = (userId?: string, phone?: string) => {
        if (userId && entryById.has(userId)) return entryById.get(userId)
        if (phone && digits(phone)) {
          const byPhone = entryByPhone.get(digits(phone))
          if (byPhone) return byPhone
        }
        return undefined
      }

      let changed = false
      const applyUser = (user: AppUser): AppUser => {
        const entry = findEntry(user.id, user.phone)
        if (!entry) return user
        const nextLastSeen = entry.lastSeen > 0 ? new Date(entry.lastSeen).toISOString() : user.lastSeen
        const next: AppUser = {
          ...user,
          isOnline: entry.online,
          registered: entry.registered,
          pushReady: entry.pushReady,
          lastSeen: nextLastSeen,
        }
        if (
          next.isOnline !== user.isOnline ||
          next.registered !== user.registered ||
          next.pushReady !== user.pushReady ||
          next.lastSeen !== user.lastSeen
        ) {
          changed = true
        }
        return next
      }
      const users = current.users.map(applyUser)
      const directory = current.directory.map(applyUser)

      const linkedContacts: Array<{ id: string; userId: string }> = []
      const contacts = current.contacts.map((contact) => {
        const matchedUser =
          (contact.userId ? current.users.find((user) => user.id === contact.userId) : undefined) ??
          (contact.phone
            ? current.users.find((user) => user.phone && phoneMatches(contact.phone, user.phone))
            : undefined)
        const entry = findEntry(matchedUser?.id ?? contact.userId, contact.phone)
        if (!entry) return contact
        let userId = matchedUser?.id ?? contact.userId
        if (!userId && entry.registered && entry.id) {
          userId = tomkayIdToUserRef.current.get(entry.id)
        }
        if (userId && userId !== contact.userId) {
          linkedContacts.push({ id: contact.id, userId })
          changed = true
          return { ...contact, userId }
        }
        return contact
      })

      const peerStatus = { ...current.peerStatus }
      const writeStatus = (key: string, entry: (typeof normalized)[number]) => {
        if (!key) return
        const previous = peerStatus[key]
        const next: PeerStatus = {
          registered: entry.registered,
          online: entry.online,
          pushReady: entry.pushReady,
          backgroundReady: entry.backgroundReady,
          lastSeen: entry.lastSeen,
          state: entry.state,
          updatedAt: Date.now(),
        }
        if (
          !previous ||
          previous.registered !== next.registered ||
          previous.online !== next.online ||
          previous.pushReady !== next.pushReady ||
          previous.backgroundReady !== next.backgroundReady ||
          previous.lastSeen !== next.lastSeen ||
          previous.state !== next.state
        ) {
          changed = true
        }
        peerStatus[key] = next
      }
      normalized.forEach((entry) => {
        writeStatus(entry.id, entry)
        const mappedUserId = entry.id ? tomkayIdToUserRef.current.get(entry.id) : ''
        if (mappedUserId) writeStatus(mappedUserId, entry)
        if (entry.phone) {
          writeStatus(entry.phone, entry)
          writeStatus(digits(entry.phone), entry)
          const canonical = canonicalPeerPhone(entry.phone)
          if (canonical) writeStatus(canonical, entry)
        }
      })

      if (changed) patch({ users, directory, contacts, peerStatus })
      // Supabase modunda eşleşen kişinin kimliğini arka planda kalıcılaştır.
      if (supabase && linkedContacts.length > 0) {
        void Promise.all(
          linkedContacts.map((link) =>
            supabase!
              .from('contacts')
              .update({ user_ref: link.userId })
              .eq('id', link.id)
              .then(({ error }) => {
                if (error) console.warn('[presence] contact link failed', error.message)
              }),
          ),
        )
      }
    },
    [patch],
  )

  /** Kişi listesi/sohbet açılışında toplu presence tazelemesi yapar. */
  const refreshPeerPresence = useCallback(async () => {
    const current = stateRef.current
    const phones = Array.from(
      new Set(
        [...current.contacts.map((contact) => contact.phone), ...current.users.map((user) => user.phone), current.me?.phone ?? '']
          .map((phone) => String(phone ?? '').trim())
          .filter((phone) => phoneDigits(phone).length >= 7),
      ),
    ).slice(0, 500)
    const ids = Array.from(
      new Set([...current.contacts.map((contact) => contact.userId ?? ''), ...current.users.map((user) => user.id)].filter(Boolean)),
    ).slice(0, 500)
    if (phones.length === 0 && ids.length === 0) return
    const entries = await checkTomkayPresence(phones, ids)
    if (entries.length > 0) applyPresenceEntries(entries)
  }, [applyPresenceEntries])

  /** Şifreli Tomkay zarflarından gelen mesaj/teslim/yazıma/arama paketleri. */
  const handleTomkayIncoming = useCallback(
    async (incoming: TomkayIncoming) => {
      const payload = incoming.payload
      if (!payload || typeof payload !== 'object' || !supabase) return
      if (payload.type === 'kx') {
        dispatchKxEnvelope(payload.kx)
        return
      }
      if (payload.type === 'call') {
        window.dispatchEvent(new CustomEvent('kaytom:tomkay-signal', { detail: payload.row }))
        return
      }
      if (payload.type === 'receipt' && Array.isArray(payload.receipts)) {
        await supabase.from('message_receipts').upsert(payload.receipts, { onConflict: 'message_id,user_id' })
        scheduleRefresh()
        return
      }
      if (payload.type === 'typing' && payload.entry) {
        await supabase.from('typing').upsert(payload.entry, { onConflict: 'conversation_id,user_id' })
        scheduleRefresh()
        return
      }
      if (payload.type === 'file_chunk') {
        await applyIncomingFileChunk(payload)
        return
      }
      if (payload.type !== 'message') return
      await ingestRemoteMessage(payload)
    },
    [applyIncomingFileChunk, ingestRemoteMessage, scheduleRefresh],
  )

  const connectTomkay = useCallback(async () => {
    const phone = ownPhone()
    console.log('[tomkay-debug] connectTomkay called, phone:', phone)
    if (!phone) {
      console.warn('[tomkay-debug] No phone number, cannot start Tomkay')
      return false
    }
    // Bağlı (yardımcı) cihaz, birincil cihazla aynı numarayı paylaşır; Tomkay kimliği
    // numaradan türediği için ikinci bir anahtar kaydı birincil cihazı düşürürdü.
    if (isCompanionMode()) {
      console.log('[tomkay-debug] Companion mode, skipping Tomkay')
      return false
    }
    // Her durumda tomkay'ı başlat (hem local hem supabase backend'lerinde)
    // Çoklu cihaz mesajlaşması için tomkay gerekli
    console.log('[tomkay-debug] Starting Tomkay with phone:', phone)
    const started = await startTomkay(phone, {
      onReady: (tomkayIdentity) => {
        console.log('[tomkay-debug] Tomkay READY, identity:', tomkayIdentity.id)
        setTomkayIdentityId(tomkayIdentity.id)
      },
      onMessage: (incoming) => {
        console.log('[tomkay-debug] Tomkay message received:', incoming)
        void handleTomkayIncoming(incoming)
      },
      onPresence: (list) => {
        console.log('[tomkay-debug] Tomkay presence update:', list)
        applyPresenceEntries(list)
      },
    })
    if (!started) {
      setTomkayIdentityId('')
      setTomkayStatus('offline')
    }
    return started
  }, [applyPresenceEntries, handleTomkayIncoming, ownPhone])

  const setTomkayServer = useCallback(
    async (url: string) => {
      setStoredTomkayServerUrl(url)
      setTomkayServerUrlState(getStoredTomkayServerUrl() || defaultTomkayServerUrl())
      if (stateRef.current.me && backendKind === 'local') await connectTomkay()
    },
    [connectTomkay],
  )

  const tomkaySecurityCodeFor = useCallback(async (phone: string) => {
    const meIdentity = await getActiveTomkayIdentity()
    if (!meIdentity) throw new Error('tomkay_not_connected')
    const peerId = await tomkayIdFor(phone)
    const peer = (await lookupTomkayPeers([peerId]))[0]
    if (!peer) throw new Error('tomkay_peer_unavailable')
    return tomkaySecurityCode(meIdentity, peer)
  }, [])

  useEffect(() => subscribeTomkayStatus(setTomkayStatus), [])

  /** MQTT yedek kanalından gelen yazılı mesajlar (arama sinyalleriyle aynı havuz). */
  useEffect(() => {
    if (backendKind !== 'local') return
    setInternetMessageHandler((row) => {
      if (!row?.payload) return
      if (row.kind === 'kx_packet') {
        dispatchKxEnvelope(row.payload)
        return
      }
      if (row.kind === 'chat_file_chunk') {
        void applyIncomingFileChunk(row.payload)
        return
      }
      if (row.kind !== 'chat_message') return
      void ingestRemoteMessage(row.payload)
    })
    return () => setInternetMessageHandler(null)
  }, [applyIncomingFileChunk, ingestRemoteMessage])

  useEffect(() => startDiagnosticsRecorder(), [])

  useEffect(() => {
    void startPushNotifications()
    return () => stopPushNotifications()
  }, [])

  useEffect(() => {
    const handler = () => {
      void connectTomkay()
    }
    window.addEventListener(PUSH_EVENT, handler)
    return () => window.removeEventListener(PUSH_EVENT, handler)
  }, [connectTomkay])

  useEffect(() => {
    // Her durumda tomkay'ı başlat (hem local hem supabase backend'lerinde)
    // Çoklu cihaz mesajlaşması için tomkay gerekli
    if (!state.me) return
    void connectTomkay()
    return () => stopTomkay()
  }, [state.me?.id, connectTomkay])

  // Presence tazeleme: açılışta, kişi listesi değişince ve 5 dakikada bir.
  // Böylece "Kayıtlı değil" yalnızca sunucu kesin olarak kayıtsız dediğinde görünür.
  useEffect(() => {
    if (!state.me) return
    void refreshPeerPresence()
    const timer = window.setInterval(() => void refreshPeerPresence(), 5 * 60_000)
    return () => window.clearInterval(timer)
  }, [state.me?.id, state.contacts.length, state.users.length, tomkayStatus, refreshPeerPresence])

  useEffect(() => {
    if (tomkayStatus !== 'online') return
    const current = stateRef.current
    const entries = [
      ...current.contacts.map((contact) => ({ id: contact.userId ?? '', phone: contact.phone })),
      ...current.users.map((user) => ({ id: user.id, phone: user.phone })),
    ].filter((entry) => entry.id && entry.phone)
    void (async () => {
      const ids = await Promise.all(
        entries.map(async (entry) => ({ id: await tomkayIdFor(entry.phone).catch(() => ''), userId: entry.id })),
      )
      const valid = ids.filter((entry) => entry.id.length > 0)
      tomkayIdToUserRef.current = new Map(valid.map((entry) => [entry.id, entry.userId]))
      watchTomkayPeers(valid.map((entry) => entry.id))
    })()
  }, [tomkayStatus, state.contacts, state.users])

  useEffect(() => {
    let mounted = true
    const bootstrap = async () => {
      if (!supabase) {
        patch({ initializing: false, connection: 'disconnected' })
        return
      }
      try {
        const { data } = await supabase.auth.getSession()
        if (!data.session && backendKind === 'local') ensureLocalOwner()
        const { data: resolved } = await supabase.auth.getSession()
        if (!resolved.session) {
          patch({ me: null, initializing: false, connection: 'connected' })
          return
        }
        await applySupabaseData()
      } catch {
        patch({ connection: 'disconnected' })
      } finally {
        if (mounted) patch({ initializing: false })
      }
    }
    void bootstrap()

    const { data: authListener } = supabase
      ? supabase.auth.onAuthStateChange((event) => {
          if (event === 'SIGNED_OUT') {
            patch({ me: null, users: [], directory: [], conversations: [], messages: [], unread: {}, contacts: [] })
          } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
            scheduleRefresh()
          }
        })
      : { data: { subscription: { unsubscribe: () => undefined } } }

    return () => {
      mounted = false
      authListener.subscription.unsubscribe()
    }
  }, [applySupabaseData, patch, scheduleRefresh])

  // E2EE: oturum açılır açılmaz cihaz kimliğini oluştur ve ortak anahtarı yayınla.
  useEffect(() => {
    if (!state.me) return
    void publishPublicKey(state.me.id)
  }, [state.mode, state.me?.id])

  useEffect(() => {
    const client = supabase
    if (!client || !state.me) return
    channelRef.current?.unsubscribe()
    const channel = client
      .channel('kaytom-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_receipts' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'typing' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversations' }, scheduleRefresh)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, scheduleRefresh)
      .subscribe((status) => {
        patch({ connection: status === 'SUBSCRIBED' ? 'connected' : status === 'CHANNEL_ERROR' ? 'disconnected' : 'connecting' })
      })
    channelRef.current = channel as unknown as RealtimeChannel
    return () => {
      channel.unsubscribe()
    }
  }, [networkGeneration, patch, scheduleRefresh, state.me?.id, state.mode])

  // Wi-Fi ↔ mobil veri geçişinde (veya bağlantı geri geldiğinde) realtime
  // kanalını yeniden kur ve verileri tazele. Android WebView 'online'/'offline'
  // olaylarını her iki ağ türünde de yayınlar.
  useEffect(() => {
    const handleOnline = () => {
      patch({ connection: 'connecting' })
      setNetworkGeneration((value) => value + 1)
      void refresh()
      // İnternet bağlantısı geri geldiğinde tomkay'ı otomatik başlat
      // (çoklu cihaz mesajlaşması için)
      if (state.me) {
        console.log('[tomkay] İnternet bağlantısı geri geldi, tomkay yeniden başlatılıyor')
        void connectTomkay()
        // Ağ değişiminde FCM jetonunu da sessizce yeniden kaydet.
        void refreshPushRegistration()
      }
    }
    const handleOffline = () => {
      patch({ connection: 'disconnected' })
      console.log('[tomkay] İnternet bağlantısı kesildi')
    }
    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [patch, refresh, connectTomkay, state.me])

  useEffect(() => {
    const root = document.documentElement
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      root.classList.toggle('dark', dark)
    }
    apply()
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])

  useEffect(() => {
    const handler = (event: Event) => {
      const id = (event as CustomEvent<string>).detail
      if (id) patch({ activeId: id })
    }
    window.addEventListener('kaytom:open-chat', handler)
    return () => window.removeEventListener('kaytom:open-chat', handler)
  }, [patch])

  useEffect(() => {
    const markOffline = () => {
      if (supabase && stateRef.current.me) {
        void supabase
          .from('profiles')
          .update({ is_online: false, last_seen: new Date().toISOString() })
          .eq('id', stateRef.current.me.id)
      }
    }
    window.addEventListener('beforeunload', markOffline)
    return () => window.removeEventListener('beforeunload', markOffline)
  }, [])

  const signIn = useCallback(
    async (email: string, password: string) => {
      if (!supabase) throw new Error('Supabase is not configured')
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) throw error
      await applySupabaseData()
    },
    [applySupabaseData, patch],
  )

  const signUp = useCallback(
    async (name: string, email: string, password: string, phone?: string) => {
      if (!supabase) throw new Error('Supabase is not configured')
      if (!settingsRef.current.registrationEnabled) throw new Error('registration_disabled')
      if (password.length < settingsRef.current.minPasswordLength) throw new Error('password_short')
      const normalizedPhone = phone ? toE164(phone, dialCodeFromPhone(phone)) : undefined
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { display_name: name, ...(normalizedPhone ? { phone: normalizedPhone } : {}) } },
      })
      if (error) throw error
      if (!data.session) throw new Error('Confirm your email before signing in')
      await applySupabaseData()
    },
    [applySupabaseData, patch],
  )

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut()
    patch({ me: null, users: [], directory: [], conversations: [], messages: [], unread: {}, contacts: [], activeId: null, typing: [] })
  }, [patch])

  const updateProfile = useCallback(
    async (profilePatch: Partial<Pick<AppUser, 'displayName' | 'about' | 'phone'>>) => {
      const me = stateRef.current.me
      if (!me) return
      const phone =
        profilePatch.phone === undefined
          ? me.phone
          : toE164(profilePatch.phone, dialCodeFromPhone(me.phone) || dialCodeFromPhone(getOwnPhone()))
      const updated: AppUser = { ...me, ...profilePatch, phone }
      if (!supabase) return
      const { error } = await supabase
        .from('profiles')
        .update({
          display_name: updated.displayName,
          about: updated.about,
          phone: updated.phone,
        })
        .eq('id', me.id)
      if (error) throw error
      patch({ me: updated })
      await supabase.auth.updateUser({ data: { display_name: updated.displayName, phone: updated.phone } })
    },
    [patch],
  )

  const setOwnPhoneNumber = useCallback(
    async (value: string) => {
      const full = toE164(value, dialCodeFromPhone(getOwnPhone()) || dialCodeFromPhone(value))
      if (phoneDigits(full).length < 7) throw new Error('invalid_phone')
      
      // 1. ÖNEMLİ: Telefon numarasını YEREL olarak hemen kaydet
      setOwnPhone(full)
      
      const me = stateRef.current.me
      
      // 2. Arka planda sunucuya kaydetmeyi dene
      const syncToServer = async () => {
        try {
          if (!supabase) return
          
          const digits = phoneDigits(full)
          if (backendKind === 'local' && me?.email === OWNER_EMAIL && digits.length >= 7) {
            const previousId = me.id
            const email = `${digits}@phone.kaytom.local`
            const password = `kt${digits}`
            
            // Yerel moddaki special case
            const signUpResult = await supabase.auth.signUp({
              email,
              password,
              options: { data: { display_name: me.displayName, phone: full } },
            })
            const signUpMessage = String(signUpResult.error?.message ?? '')
            if (signUpResult.error && !/already|zaten/i.test(signUpMessage)) {
              console.warn('Phone sync (local mode) failed:', signUpResult.error)
              return
            }
            
            const { error: signInError } = await supabase.auth.signInWithPassword({ email, password })
            if (signInError) {
              console.warn('Phone sync sign-in failed:', signInError)
              return
            }
            
            await applySupabaseData()
            const updated = stateRef.current.me
            if (!updated) return
            
            const { error } = await supabase.from('profiles').update({ phone: full }).eq('id', updated.id)
            if (error) {
              console.warn('Phone sync profile update failed:', error)
              return
            }
            
            // Kimlik transfer işlemleri
            if (updated.id !== previousId) {
              const ownership = [
                { table: 'contacts', column: 'user_id' },
                { table: 'conversation_members', column: 'user_id' },
                { table: 'messages', column: 'sender_id' },
                { table: 'message_receipts', column: 'user_id' },
                { table: 'typing', column: 'user_id' },
                { table: 'blocked_users', column: 'user_id' },
              ] as const
              
              for (const item of ownership) {
                const result = await supabase
                  .from(item.table)
                  .update({ [item.column]: updated.id })
                  .eq(item.column, previousId)
                if (result.error) {
                  console.warn(`Phone sync ownership transfer failed for ${item.table}:`, result.error)
                  // Hata olsa bile devam et
                }
              }
              
              await Promise.all([
                supabase.from('blocked_users').update({ blocked_id: updated.id }).eq('blocked_id', previousId),
                supabase.from('call_signals').update({ sender_id: updated.id }).eq('sender_id', previousId),
                supabase.from('call_signals').update({ receiver_id: updated.id }).eq('receiver_id', previousId),
              ]).catch(err => console.warn('Phone sync ownership batch failed:', err))
              
              await applySupabaseData()
            }
            
            const refreshed = stateRef.current.me ?? updated
            patch({ me: { ...refreshed, phone: full } })
            return
          }

          // Standart supabase güncellemesi
          const { data: sessionData } = await supabase.auth.getSession()
          const userId = me?.id ?? sessionData.session?.user?.id
          if (!userId) return
          
          const { error } = await supabase.from('profiles').update({ phone: full }).eq('id', userId)
          if (error) {
            console.warn('Phone sync to profiles failed:', error)
            return
          }
          
          await supabase.auth.updateUser({ data: { phone: full } }).catch(err => 
            console.warn('Phone sync auth update failed:', err)
          )
          
          if (!me) return
          const patchUser = (list: AppUser[]) => list.map((user) => (user.id === me.id ? { ...user, phone: full } : user))
          patch({
            me: { ...me, phone: full },
            users: patchUser(stateRef.current.users),
            directory: patchUser(stateRef.current.directory),
          })
          
        } catch (serverError) {
          console.warn('Phone number server sync failed (will retry later):', serverError)
          // Hata olsa bile sessizce devam et, kullanıcıyı rahatsız etme
        }
      }
      
      // 3. Sunucu senkronizasyonunu arka planda başlat
      setTimeout(() => {
        syncToServer().catch(() => {
          // Zaten syncToServer içinde hata yakalanıyor
        })
      }, 100)
      
      // 4. State'i güncelle ve hemen başarı döndür
      if (me) {
        const patchUser = (list: AppUser[]) => list.map((user) => (user.id === me.id ? { ...user, phone: full } : user))
        patch({
          me: { ...me, phone: full },
          users: patchUser(stateRef.current.users),
          directory: patchUser(stateRef.current.directory),
        })
      }
      
      // 5. TOMKAY relay'e de telefon numarasını bildir (arka planda)
      const notifyTomkay = async () => {
        try {
          // Tomkay'a telefon numarasını bildir
          const deviceId = localStorage.getItem('kaytom_device_id') || ''
          await registerPhoneNumber(full, deviceId)
        } catch (tomkayError) {
          console.warn('Tomkay phone notification failed:', tomkayError)
          // Hata önemsiz, kullanıcı hala çalışabilir
        }
      }
      
      setTimeout(() => {
        notifyTomkay().catch(() => {})
      }, 500)
    },
    [applySupabaseData, backendKind, patch],
  )

  const updateAvatar = useCallback(
    async (file: File) => {
      const me = stateRef.current.me
      if (!me) return
      let avatarUrl: string
      if (!supabase) {
        avatarUrl = await readFileAsDataUrl(file)
      } else {
        avatarUrl = await uploadToStorage(AVATARS_BUCKET, `${me.id}/avatar-${Date.now()}`, file, file.type)
      }
      const updated = { ...me, avatarUrl }
      if (supabase) {
        const { error } = await supabase.from('profiles').update({ avatar_url: avatarUrl }).eq('id', me.id)
        if (error) throw error
      }
      patch({ me: updated })
    },
    [patch],
  )

  const sendMessage = useCallback(
    async (conversationId: string, draft: MessageDraft) => {
      const me = stateRef.current.me
      if (!me) return null
      const target = stateRef.current.conversations.find((item) => item.id === conversationId)
      if (target && !target.isGroup) {
        const otherId = target.memberIds.find((id) => id !== me.id)
        if (otherId && blockedRef.current.includes(otherId)) throw new Error('blocked')
      }
      if (draft.body.length > settingsRef.current.maxMessageLength) throw new Error('message_too_long')

      // Uçtan uca şifreleme etkinse uygulanır; anahtarı olmayan alıcılar için düz metin yedeği korunur.
      let storedBody = draft.body
      if (getSecurityPrefs().e2ee && draft.body) {
        const recipients = (target?.memberIds ?? [])
          .filter((id) => id !== me.id)
          .map((id) => stateRef.current.users.find((user) => user.id === id))
          .filter((user): user is AppUser => Boolean(user))
        try {
          storedBody = await encryptBody(draft.body, me, recipients)
        } catch {
          /* migration / ortak anahtar yoksa düz metin yedeği */
        }
      }

      const now = new Date().toISOString()
      // Süreli mesaj: sohbetin (veya varsayılan gizlilik ayarının) süresi dolunca iki tarafta da silinir.
      const disappearingMs = draft.kind === 'system' ? 0 : effectiveDisappearing(conversationId)
      const meta: MessageMeta | undefined =
        draft.meta || disappearingMs > 0
          ? {
              ...(draft.meta ?? {}),
              ...(disappearingMs > 0 ? { expiresAt: new Date(Date.now() + disappearingMs).toISOString() } : {}),
            }
          : undefined
      let message: Message = {
        id: uid('msg'),
        conversationId,
        senderId: me.id,
        body: storedBody,
        kind: draft.kind,
        attachment: draft.attachment,
        duration: draft.duration,
        location: draft.location,
        createdAt: now,
        deleted: false,
        replyTo: draft.replyTo,
        receipts: {},
        meta,
      }


      const client = supabase
      if (!client) return null
      let attachment = draft.attachment
      let outgoingBlob: Blob | null = null
      if (draft.attachment?.url.startsWith('blob:') || (draft.attachment && !draft.attachment.url.startsWith('http'))) {
        const response = await fetch(draft.attachment.url)
        const blob = await response.blob()
        outgoingBlob = blob
        const extension = draft.attachment.name.split('.').pop() ?? 'bin'
        const safeExtension = extension.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'bin'
        const path = `${conversationId}/${me.id}/${Date.now()}-${uid('f')}.${safeExtension}`
        const url = await uploadPrivateMedia(path, blob, draft.attachment.mime)
        attachment = { ...draft.attachment, url }
      }
      const { data, error } = await client
        .from('messages')
        .insert({
          id: message.id,
          conversation_id: conversationId,
          sender_id: me.id,
          body: storedBody,
          kind: draft.kind,
          attachment: attachment ?? null,
          duration: draft.duration ?? null,
          location: draft.location ?? null,
          reply_to: draft.replyTo ?? null,
          created_at: now,
          meta: meta ?? null,
        })
        .select()
        .maybeSingle()
      if (error) throw error
      if (data) message = mapMessage(data as Record<string, any>, { [me.id]: 'sent' })
      patch({
        messages: [...stateRef.current.messages.filter((item) => item.id !== message.id), message],
      })
      void mirrorMessage(conversationId, message.id)

      // Yazılı mesaj, arama sinyalleri gibi HER İKİ kanaldan yayınlanır:
      // Tomkay şifreli zarf rölesi + MQTT havuzu. Alıcı `row.id` ile tekilleştirir.
      void (async () => {
        try {
          const targets = resolveMessageTargets(conversationId)
          if (targets.length === 0) return
          const lookup = {
            users: stateRef.current.users,
            contacts: stateRef.current.contacts,
            ownPhone: ownPhone(),
          }
          const senderPhone = canonicalPeerPhone(ownPhone() || me.phone)
          // Ek, alıcının erişemeyeceği yerel `row_...` yolu yerine veri URL'si
          // (küçük dosya) ya da parçalı aktarım (büyük dosya) ile taşınır.
          let payloadAttachment = attachment
          let fileTotal = 0
          // Medya içeriği her zaman taşınmalı: küçük dosyalar inline veri URL'si,
          // büyük dosyalar parçalı `file_chunk` aktarımı ile gider. `backendKind`
          // ayrımı kaldırıldı çünkü hem supabase hem local backend'de alıcının
          // içeriğe erişebilmesi için gerçek baytların zarfın içinde gitmesi gerekir.
          if (attachment && outgoingBlob) {
            if (outgoingBlob.size <= INLINE_FILE_LIMIT_BYTES) {
              try {
                const dataUrl = await readFileAsDataUrl(outgoingBlob)
                if (dataUrl.length < MAX_INLINE_FILE_BYTES) payloadAttachment = { ...attachment, url: dataUrl }
              } catch {
                /* veri URL'si üretilemezse parçalı yola düşülür */
              }
            }
            // Kesin sınır 1 GB; üzerindeki dosyalar gönderilmez. Bu sınırın altındaki
            // her dosya `file_chunk` akışı ile (File.slice → 2 MB parçalar) taşınır.
            if (payloadAttachment === attachment && outgoingBlob.size <= MAX_TRANSFER_BYTES) {
              payloadAttachment = { ...attachment, url: '' }
              fileTotal = Math.ceil(outgoingBlob.size / FILE_CHUNK_BYTES)
            }
          }
          const payload = {
            type: 'message',
            sender: { id: me.id, name: me.displayName, phone: senderPhone },
            conversation: target
              ? {
                  id: target.id,
                  isGroup: target.isGroup,
                  name: target.name,
                  avatarUrl: target.avatarUrl,
                  createdBy: target.createdBy,
                  createdAt: target.createdAt,
                  updatedAt: target.updatedAt,
                  members: target.memberIds.map((id) => ({
                    userId: id,
                    role: target.admins.includes(id) ? 'admin' : 'member',
                    name: stateRef.current.users.find((user) => user.id === id)?.displayName ?? '',
                    phone: id === me.id ? senderPhone : resolvePeerPhone(id, lookup),
                  })),
                }
              : null,
            message: {
              id: message.id,
              conversationId,
              body: draft.body,
              kind: message.kind,
              attachment: payloadAttachment,
              transfer: fileTotal > 0 ? { id: message.id, total: fileTotal } : undefined,
              duration: message.duration,
              location: message.location,
              replyTo: message.replyTo,
              createdAt: message.createdAt,
              meta: message.meta,
            },
          }

          // 1) Tomkay şifreli zarf rölesi: yalnızca geçerli telefon numaralı hedefler için Tomkay ID çöz.
          // Supabase userId (user_...) Tomkay'de anlamlı değildir; telefon numarasından deterministik
          // Tomkay kimliği türetilir. Telefonu olmayan hedefler Tomkay üzerinden GİDERMEZ (MQTT/local kalır).
          const tomkayTargets = Array.from(
            new Set(
              targets
                .map((item) => {
                  const canonical = canonicalPhone(item.phone)
                  return phoneDigits(canonical).length >= 7 ? canonical : ''
                })
                .filter((id): id is string => Boolean(id)),
            ),
          )
          const resolvedPeers = tomkayTargets.length > 0 ? await lookupTomkayPeers(tomkayTargets).catch(() => []) : []
          // Kimlik telefon numarasından deterministik türetilir; sunucunun telefon
          // eşleştirmesi eksik olsa bile aynı kimlik iki tarafta da hesaplanır.
          // Bu yüzden gönderim hedeflerine türetilmiş kimlikler de eklenir; büyük
          // dosyaların `file_chunk` parçaları telefon eşleştirmesine bağımlı kalmaz.
          const derivedTargetIds = (
            await Promise.all(
              tomkayTargets.map((target) => {
                const cleaned = String(target ?? '').replace(/\s/g, '')
                const looksPhone = cleaned.startsWith('+') || /^\d{7,}$/.test(cleaned.replace(/[\s().-]/g, ''))
                return looksPhone ? tomkayIdFor(target).catch(() => '') : Promise.resolve('')
              }),
            )
          ).filter(Boolean)
          const tomkayIds = Array.from(
            new Set([...derivedTargetIds, ...resolvedPeers.map((peer) => peer.id), ...tomkayTargets].filter(Boolean)),
          )
          if (tomkayIds.length > 0) {
            void sendTomkayPayload(tomkayIds, payload, {
              kind: 'message',
              conversationId,
              fromName: me.displayName,
            })
          }

          // 2) MQTT havuzu: numaranın tüm takma ad kanallarına, aynı `row.id` ile.
          if (backendKind === 'local') {
            const publish = () =>
              targets.forEach((item) => {
                if (!item.phone) return
                const packet = {
                  id: message.id,
                  call_id: '',
                  sender_id: me.id,
                  receiver_id: item.userId,
                  kind: 'chat_message',
                  payload,
                  created_at: message.createdAt,
                }
                void sendInternetSignal(item.userId, packet, item.phone)
              })
            publish()
            // Alıcı o an abone değilse QoS1 paketi kaybolabilir; aynı `row.id` ile bir kez
            // daha yayınlanır, alıcı tekrarı yok sayar.
            window.setTimeout(publish, 5000)
          }

          // 3) Büyük ek: alıcının okuyabileceği yolla parça parça akışlı gönderilir.
          // Her parça `File.slice()` ile 2 MB alınır (dosyanın tamamı RAM'e alınmaz)
          // ve parçalar arası kısa bir bekleme sunucu istek-saniye eşiğini aşmaz.
          if (outgoingBlob && fileTotal > 0 && attachment) {
            const transferId = message.id
            const meta = { name: attachment.name, size: attachment.size, mime: attachment.mime }
            const sendOne = async (index: number, fileTotalForIndex: number, data: string): Promise<boolean> => {
              const sent = await sendTomkayPayload(
                tomkayIds,
                { type: 'file_chunk', transferId, messageId: message.id, conversationId, index, total: fileTotalForIndex, meta, data },
                { kind: 'message', conversationId, fromName: me.displayName },
              )
              // 0 dönerse alıcı/sunucu o an ulaşılabilir değildir; kalan parçaları
              // boşuna kuyruğa atmak yerine akışı durdururuz (büyük dosyalar alıcı
              // çevrimiçiyken aktarılmalıdır).
              if (sent === 0) return false
              if (FILE_CHUNK_DELAY_MS > 0) await new Promise((resolve) => window.setTimeout(resolve, FILE_CHUNK_DELAY_MS))
              return true
            }
            if (tomkayIds.length > 0) {
              let failed = false
              for (let index = 0; index < fileTotal; index += 1) {
                if (failed) break
                const slice = outgoingBlob.slice(index * FILE_CHUNK_BYTES, (index + 1) * FILE_CHUNK_BYTES)
                const data = bytesToBase64(new Uint8Array(await slice.arrayBuffer()))
                failed = !(await sendOne(index, fileTotal, data))
              }
            } else if (backendKind === 'local') {
              // Tomkay kimliği yoksa MQTT'nin 200 KB paket sınırına uygun parçala.
              // 48 KB'lık parçalar yalnızca makul boyutlu dosyalar için kullanılır;
              // büyük dosyalar Tomkay üzerinden gider (MQTT binlerce paketle
              // broker'ı boğar).
              const mqttChunk = 48 * 1024
              const mqttTotal = Math.ceil(outgoingBlob.size / mqttChunk)
              if (mqttTotal <= 1500 && outgoingBlob.size <= 60 * 1024 * 1024) {
                for (let index = 0; index < mqttTotal; index += 1) {
                  const slice = outgoingBlob.slice(index * mqttChunk, (index + 1) * mqttChunk)
                  const data = bytesToBase64(new Uint8Array(await slice.arrayBuffer()))
                  const chunkPayload = {
                    type: 'file_chunk',
                    transferId,
                    messageId: message.id,
                    conversationId,
                    index,
                    total: mqttTotal,
                    meta,
                    data,
                  }
                  targets.forEach((item) => {
                    if (!item.phone) return
                    void sendInternetSignal(
                      item.userId,
                      {
                        id: `${message.id}:${index}`,
                        call_id: '',
                        sender_id: me.id,
                        receiver_id: item.userId,
                        kind: 'chat_file_chunk',
                        payload: chunkPayload,
                        created_at: message.createdAt,
                      },
                      item.phone,
                    )
                  })
                  if (FILE_CHUNK_DELAY_MS > 0) await new Promise((resolve) => window.setTimeout(resolve, FILE_CHUNK_DELAY_MS))
                }
              }
            }
          }
        } catch {
          /* teslim denemesi sessizce atlanır; mesaj yerelde kayıtlı */
        }
      })()

      scheduleRefresh()
      return message.id
    },
    [ownPhone, patch, resolveMessageTargets, scheduleRefresh],
  )

  const updateLocation = useCallback(
    async (messageId: string, location: LocationData) => {
      const current = stateRef.current
      const target = current.messages.find((message) => message.id === messageId)
      if (!target || target.senderId !== current.me?.id || !target.location?.live) return

      const now = Date.now()
      const watcher = liveWatchers.current[messageId]
      if (watcher && now - watcher.lastAt < 5000) return
      if (watcher && watcher.lastAt > 0) {
        const latitudeDistance = (location.lat - watcher.lastLat) * 111_000
        const longitudeDistance = (location.lng - watcher.lastLng) * 111_000 * Math.cos((location.lat * Math.PI) / 180)
        if (Math.hypot(latitudeDistance, longitudeDistance) < 8 && now - watcher.lastAt < 20_000) return
      }
      if (watcher) {
        watcher.lastAt = now
        watcher.lastLat = location.lat
        watcher.lastLng = location.lng
      }

      const updatedLocation: LocationData = {
        ...location,
        live: target.location.live,
        expiresAt: target.location.expiresAt,
        updatedAt: new Date().toISOString(),
      }
      const updated = { ...target, location: updatedLocation }
      patch({ messages: current.messages.map((message) => (message.id === messageId ? updated : message)) })

      if (current.me) {
        await supabase
          .from('messages')
          .update({ location: updatedLocation })
          .eq('id', messageId)
          .eq('sender_id', current.me.id)
        // Canlı konum karşı tarafta da güncellensin (en fazla 5 sn'de bir).
        const phones = resolveMessageTargets(target.conversationId)
          .map((item) => item.phone)
          .filter(Boolean)
        if (phones.length > 0) {
          void sendKx(phones, 'msg_update', {
            op: 'location',
            messageId,
            conversationId: target.conversationId,
            location: { lat: updatedLocation.lat, lng: updatedLocation.lng, updatedAt: updatedLocation.updatedAt, live: updatedLocation.live },
          })
        }
      }
    },
    [patch, resolveMessageTargets],
  )

  const stopLiveLocation = useCallback(
    async (messageId: string) => {
      const watcher = liveWatchers.current[messageId]
      if (watcher) {
        watcher.handle.stop()
        window.clearInterval(watcher.timer)
        delete liveWatchers.current[messageId]
      }

      const current = stateRef.current
      const target = current.messages.find((message) => message.id === messageId)
      if (!target || target.senderId !== current.me?.id || !target.location?.live) return
      const now = new Date().toISOString()
      const updatedLocation: LocationData = { ...target.location, live: false, expiresAt: now, updatedAt: now }
      const updated = { ...target, location: updatedLocation }
      patch({ messages: current.messages.map((message) => (message.id === messageId ? updated : message)) })

      if (current.me) {
        await supabase
          .from('messages')
          .update({ location: updatedLocation })
          .eq('id', messageId)
          .eq('sender_id', current.me.id)
        const phones = resolveMessageTargets(target.conversationId)
          .map((item) => item.phone)
          .filter(Boolean)
        if (phones.length > 0) {
          void sendKx(phones, 'msg_update', {
            op: 'location',
            messageId,
            conversationId: target.conversationId,
            location: { live: false, expiresAt: now, updatedAt: now },
          })
        }
      }
    },
    [patch, resolveMessageTargets],
  )

  const sendLocation = useCallback(
    async (conversationId: string, live: boolean, durationMinutes = 60) => {
      const label = i18n.t(live ? 'location.liveLabel' : 'location.currentLabel')
      const location = await getCurrentLocation(label, {
        live,
        durationMinutes,
          })
      return sendMessage(conversationId, { body: '', kind: 'location', location })
    },
    [sendMessage],
  )

  useEffect(() => {
    const meId = state.me?.id
    if (!meId) return
    const now = Date.now()
    const active = new Set<string>()

    state.messages.forEach((message) => {
      if (message.senderId !== meId || message.kind !== 'location' || !message.location?.live) return
      const expiresAt = message.location.expiresAt ? Date.parse(message.location.expiresAt) : Number.POSITIVE_INFINITY
      if (!Number.isFinite(expiresAt) || expiresAt <= now) {
        if (liveWatchers.current[message.id]) void stopLiveLocation(message.id)
        return
      }

      active.add(message.id)
      if (liveWatchers.current[message.id] || pendingWatchers.current.has(message.id)) return
      pendingWatchers.current.add(message.id)

      void watchLocation(
        (position) => {
          void updateLocation(message.id, position)
        },
        { label: message.location.label },
      )
        .then((handle) => {
          pendingWatchers.current.delete(message.id)
          const stillActive = stateRef.current.messages.some((item) => {
            if (item.id !== message.id || item.senderId !== meId || item.kind !== 'location' || !item.location?.live) return false
            const expiry = item.location.expiresAt ? Date.parse(item.location.expiresAt) : Number.POSITIVE_INFINITY
            return Number.isFinite(expiry) && expiry > Date.now()
          })
          if (!stillActive) {
            handle.stop()
            return
          }
          const timer = window.setInterval(() => {
            const current = stateRef.current.messages.find((item) => item.id === message.id)
            const expiry = current?.location?.expiresAt ? Date.parse(current.location.expiresAt) : Number.POSITIVE_INFINITY
            if (!current?.location?.live || !Number.isFinite(expiry) || expiry <= Date.now()) void stopLiveLocation(message.id)
          }, 10_000)
          liveWatchers.current[message.id] = { handle, timer, lastAt: 0, lastLat: 0, lastLng: 0 }
        })
        .catch(() => {
          pendingWatchers.current.delete(message.id)
        })
    })

    Object.keys(liveWatchers.current).forEach((messageId) => {
      if (active.has(messageId)) return
      const watcher = liveWatchers.current[messageId]
      watcher.handle.stop()
      window.clearInterval(watcher.timer)
      delete liveWatchers.current[messageId]
    })
  }, [state.me?.id, state.messages, state.mode, stopLiveLocation, updateLocation])

  useEffect(
    () => () => {
      Object.values(liveWatchers.current).forEach((watcher) => {
        watcher.handle.stop()
        window.clearInterval(watcher.timer)
      })
      liveWatchers.current = {}
    },
    [],
  )

  /** Mesaj değişikliğini (düzenle/sil/oy/yanıt/görüntülendi) sohbetin diğer üyelerine ve bağlı cihazlara iletir. */
  const broadcastUpdate = useCallback(
    (conversationId: string, op: string, messageId: string, extra: Record<string, unknown> = {}) => {
      const phones = [
        ...resolveMessageTargets(conversationId)
          .map((target) => target.phone)
          .filter(Boolean),
        ...ownDeviceTargets(),
      ]
      if (phones.length === 0) return
      void sendKx(phones, 'msg_update', { op, messageId, conversationId, ...extra }, { allowSelf: true })
    },
    [resolveMessageTargets],
  )

  const deleteMessage = useCallback(
    async (messageId: string, forEveryone: boolean) => {
      const me = stateRef.current.me
      if (!me) return
      if (!settingsRef.current.allowMessageDelete) throw new Error('delete_disabled')
      if (!supabase) return
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      if (forEveryone) {
        if (!target || target.senderId !== me.id) return
        if (target.attachment && isStoredPath(target.attachment.url)) void deleteLocalMedia(target.attachment.url)
        await supabase
          .from('messages')
          .update({ deleted: true, body: '', attachment: null, location: null, meta: null })
          .eq('id', messageId)
          .eq('sender_id', me.id)
        broadcastUpdate(target.conversationId, 'delete', messageId)
      } else {
        const next = Array.from(new Set([...(target?.deletedFor ?? []), me.id]))
        await supabase.from('messages').update({ deleted_for: next }).eq('id', messageId)
      }
      scheduleRefresh()
    },
    [broadcastUpdate, scheduleRefresh],
  )

  const editMessage = useCallback(
    async (messageId: string, nextBody: string) => {
      const me = stateRef.current.me
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      if (!me || !target || target.senderId !== me.id || target.deleted) throw new Error('not_editable')
      if (['system', 'poll', 'event', 'contact', 'location'].includes(target.kind)) throw new Error('not_editable')
      if (Date.now() - Date.parse(target.createdAt) > EDIT_WINDOW_MS) throw new Error('edit_expired')
      const body = nextBody.trim()
      if (!body && !target.attachment) throw new Error('empty')
      if (body.length > settingsRef.current.maxMessageLength) throw new Error('message_too_long')
      const conversation = stateRef.current.conversations.find((item) => item.id === target.conversationId)
      let storedBody = body
      if (getSecurityPrefs().e2ee && body) {
        const recipients = (conversation?.memberIds ?? [])
          .filter((id) => id !== me.id)
          .map((id) => stateRef.current.users.find((user) => user.id === id))
          .filter((user): user is AppUser => Boolean(user))
        try {
          storedBody = await encryptBody(body, me, recipients)
        } catch {
          /* ortak anahtar yoksa düz metin yedeği */
        }
      }
      const editedAt = new Date().toISOString()
      const meta: MessageMeta = { ...(target.meta ?? {}), editedAt }
      await supabase.from('messages').update({ body: storedBody, meta }).eq('id', messageId).eq('sender_id', me.id)
      broadcastUpdate(target.conversationId, 'edit', messageId, { body, editedAt })
      scheduleRefresh()
    },
    [broadcastUpdate, scheduleRefresh],
  )

  const sendReaction = useCallback(
    async (messageId: string, emoji: string, add: boolean) => {
      const me = stateRef.current.me
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      if (!me || !target) return
      const meta: MessageMeta = { ...(target.meta ?? {}), reactions: { ...(target.meta?.reactions ?? {}) } }
      const phones = meta.reactions?.[emoji] ?? []
      const voterPhone = phoneDigits(ownPhone())
      const idx = phones.indexOf(voterPhone)
      if (!add) {
        if (idx >= 0) phones.splice(idx, 1)
      } else if (idx < 0) {
        phones.push(voterPhone)
      }
      if (phones.length === 0) delete meta.reactions![emoji]
      else meta.reactions![emoji] = phones
      await supabase.from('messages').update({ meta }).eq('id', messageId)
      broadcastUpdate(target.conversationId, 'reaction', messageId, { emoji, add })
      scheduleRefresh()
    },
    [broadcastUpdate, scheduleRefresh],
  )

  const ownVoterKey = useCallback(() => phoneDigits(ownPhone()), [ownPhone])

  const votePoll = useCallback(
    async (messageId: string, optionIds: string[]) => {
      const me = stateRef.current.me
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      const poll = target?.meta?.poll
      if (!me || !target || !poll) return
      const valid = optionIds.filter((id) => poll.options.some((option) => option.id === id))
      const chosen = poll.multi ? valid : valid.slice(0, 1)
      const key = ownVoterKey()
      const votes = { ...poll.votes }
      const voters = { ...poll.voters }
      if (chosen.length === 0) {
        delete votes[key]
        delete voters[key]
      } else {
        votes[key] = chosen
        voters[key] = me.displayName
      }
      const meta: MessageMeta = { ...(target.meta ?? {}), poll: { ...poll, votes, voters } }
      patch({ messages: stateRef.current.messages.map((message) => (message.id === messageId ? { ...message, meta } : message)) })
      await supabase.from('messages').update({ meta }).eq('id', messageId)
      broadcastUpdate(target.conversationId, 'vote', messageId, { optionIds: chosen, name: me.displayName })
    },
    [broadcastUpdate, ownVoterKey, patch],
  )

  const answerEvent = useCallback(
    async (messageId: string, answer: EventAnswer | null) => {
      const me = stateRef.current.me
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      const event = target?.meta?.event
      if (!me || !target || !event) return
      const key = ownVoterKey()
      const rsvp = { ...event.rsvp }
      const names = { ...event.names }
      if (answer) {
        rsvp[key] = answer
        names[key] = me.displayName
      } else {
        delete rsvp[key]
        delete names[key]
      }
      const meta: MessageMeta = { ...(target.meta ?? {}), event: { ...event, rsvp, names } }
      patch({ messages: stateRef.current.messages.map((message) => (message.id === messageId ? { ...message, meta } : message)) })
      await supabase.from('messages').update({ meta }).eq('id', messageId)
      broadcastUpdate(target.conversationId, 'rsvp', messageId, { answer, name: me.displayName })
    },
    [broadcastUpdate, ownVoterKey, patch],
  )

  const consumeViewOnce = useCallback(
    async (messageId: string) => {
      const me = stateRef.current.me
      const target = stateRef.current.messages.find((message) => message.id === messageId)
      if (!me || !target || !target.meta?.viewOnce || target.meta.viewOnceOpened) return
      if (target.attachment && isStoredPath(target.attachment.url)) await deleteLocalMedia(target.attachment.url)
      const meta: MessageMeta = { ...target.meta, viewOnceOpened: true }
      patch({
        messages: stateRef.current.messages.map((message) =>
          message.id === messageId ? { ...message, meta, attachment: undefined } : message,
        ),
      })
      await supabase.from('messages').update({ meta, attachment: null }).eq('id', messageId)
      if (target.senderId !== me.id) broadcastUpdate(target.conversationId, 'viewed', messageId)
    },
    [broadcastUpdate, patch],
  )

  const setDisappearing = useCallback(
    async (conversationId: string, durationMs: number) => {
      patchChatMeta(conversationId, { disappearing: durationMs })
      await sendMessage(conversationId, {
        body: i18n.t(durationMs > 0 ? 'kx.disappear.systemOn' : 'kx.disappear.systemOff', {
          duration: i18n.t(`kx.disappear.d${Math.round(durationMs / 3_600_000)}`, { defaultValue: '' }),
        }),
        kind: 'system',
        meta: { disappearing: durationMs },
      })
    },
    [sendMessage],
  )

  /** Başka bir cihazdan gelen mesaj güncellemesini (düzenle/sil/oy/yanıt/görüntülendi/canlı konum) uygular. */
  const applyMessageUpdate = useCallback(
    async (data: any, envelope: { from: { phone: string; name: string }; at: string }) => {
      const current = stateRef.current
      const me = current.me
      const id = String(data?.messageId ?? '')
      const op = String(data?.op ?? '')
      if (!me || !id || !op) return
      const { data: row } = await supabase.from('messages').select('*').eq('id', id).maybeSingle()
      if (!row) return
      const lookup = { users: current.users, contacts: current.contacts, ownPhone: ownPhone() }
      const senderPhone = String(row.sender_id) === me.id ? ownPhone() : resolvePeerPhone(String(row.sender_id), lookup)
      const fromSender = Boolean(senderPhone) && samePhone(senderPhone, envelope.from.phone)
      const voterKey = phoneDigits(envelope.from.phone)
      const meta: MessageMeta = { ...(row.meta ?? {}) }
      let changes: Record<string, unknown> | null = null

      if (op === 'edit' && fromSender) {
        const sentAt = Date.parse(String(row.created_at))
        const editedAt = Date.parse(String(data.editedAt ?? envelope.at))
        if (Number.isFinite(sentAt) && Number.isFinite(editedAt) && editedAt - sentAt <= EDIT_WINDOW_MS + 60_000) {
          meta.editedAt = String(data.editedAt ?? envelope.at)
          changes = { body: String(data.body ?? ''), meta }
        }
      } else if (op === 'delete' && fromSender) {
        const attachment = row.attachment as { url?: string } | null
        if (attachment?.url && isStoredPath(attachment.url)) void deleteLocalMedia(attachment.url)
        changes = { deleted: true, body: '', attachment: null, location: null, meta: null }
      } else if (op === 'vote' && meta.poll) {
        const poll = meta.poll
        const chosen: string[] = (Array.isArray(data.optionIds) ? data.optionIds : [])
          .map(String)
          .filter((optionId: string) => poll.options.some((option) => option.id === optionId))
        const votes = { ...poll.votes }
        const voters = { ...poll.voters }
        if (chosen.length === 0) {
          delete votes[voterKey]
          delete voters[voterKey]
        } else {
          votes[voterKey] = poll.multi ? chosen : chosen.slice(0, 1)
          voters[voterKey] = String(data.name ?? envelope.from.name ?? voterKey)
        }
        meta.poll = { ...poll, votes, voters }
        changes = { meta }
      } else if (op === 'rsvp' && meta.event) {
        const event = meta.event
        const rsvp = { ...event.rsvp }
        const names = { ...event.names }
        const answer = data.answer
        if (answer === 'going' || answer === 'maybe' || answer === 'no') {
          rsvp[voterKey] = answer
          names[voterKey] = String(data.name ?? envelope.from.name ?? voterKey)
        } else {
          delete rsvp[voterKey]
          delete names[voterKey]
        }
        meta.event = { ...event, rsvp, names }
        changes = { meta }
      } else if (op === 'viewed' && meta.viewOnce && String(row.sender_id) === me.id) {
        const attachment = row.attachment as { url?: string } | null
        if (attachment?.url && isStoredPath(attachment.url)) void deleteLocalMedia(attachment.url)
        meta.viewOnceOpened = true
        changes = { meta, attachment: null }
      } else if (op === 'location' && fromSender && data.location && row.location?.live) {
        changes = { location: { ...row.location, ...data.location } }
      } else if (op === 'reaction' && meta.reactions) {
        // Tepki ekle/kaldır: emoji -> telefon numaraları
        const emoji = String(data.emoji ?? '')
        if (emoji) {
          const reactions = { ...meta.reactions }
          const phones = reactions[emoji] ?? []
          const voterPhone = phoneDigits(envelope.from.phone)
          const idx = phones.indexOf(voterPhone)
          if (data.add === false || (data.add !== true && idx >= 0)) {
            // Tepkiyi kaldır
            if (idx >= 0) phones.splice(idx, 1)
          } else if (idx < 0) {
            // Tepkiyi ekle
            phones.push(voterPhone)
          }
          if (phones.length === 0) delete reactions[emoji]
          else reactions[emoji] = phones
          meta.reactions = reactions
          changes = { meta }
        }
      }
      if (!changes) return
      await supabase.from('messages').update(changes).eq('id', id)
      scheduleRefresh()
    },
    [ownPhone, scheduleRefresh],
  )

  useEffect(() => registerKxHandler('msg_update', (data, envelope) => void applyMessageUpdate(data, envelope)), [applyMessageUpdate])

  /** Süresi dolan (süreli) mesajları iki tarafta da temizler. */
  useEffect(() => {
    if (!state.me) return
    const sweep = () => {
      const now = Date.now()
      const expired = stateRef.current.messages.filter(
        (message) => message.meta?.expiresAt && Date.parse(message.meta.expiresAt) <= now,
      )
      if (expired.length === 0) return
      const ids = expired.map((message) => message.id)
      expired.forEach((message) => {
        if (message.attachment && isStoredPath(message.attachment.url)) void deleteLocalMedia(message.attachment.url)
      })
      void (async () => {
        await supabase.from('message_receipts').delete().in('message_id', ids)
        await supabase.from('messages').delete().in('id', ids)
        scheduleRefresh()
      })()
    }
    sweep()
    const timer = window.setInterval(sweep, 20_000)
    return () => window.clearInterval(timer)
  }, [scheduleRefresh, state.me?.id, state.messages.length])

  const markRead = useCallback(
    (conversationId: string) => {
      const current = stateRef.current
      const me = current.me
      if (!me) return
      patch({ unread: { ...current.unread, [conversationId]: 0 } })
      const client = supabase
      if (!client) return
      const pending = stateRef.current.messages
        .filter(
          (message) =>
            message.conversationId === conversationId &&
            message.senderId !== me.id &&
            message.receipts[me.id] !== 'read',
        )
        .map((message) => ({
          message_id: message.id,
          user_id: me.id,
          status: 'read' as const,
        }))
      if (pending.length === 0) return
      void client.from('message_receipts').upsert(pending, { onConflict: 'message_id,user_id' }).then(scheduleRefresh)
      void (async () => {
        const senderIds = Array.from(
          new Set(
            current.messages
              .filter((message) => pending.some((receipt) => receipt.message_id === message.id))
              .map((message) => message.senderId),
          ),
        )
        if (senderIds.length === 0) return
        // Okundu bilgisi gizlilik ayarına uyar: izin yoksa gönderene yalnızca "iletildi" bildirilir.
        for (const senderId of senderIds) {
          const phone = resolvePeerPhone(senderId, {
            users: current.users,
            contacts: current.contacts,
            ownPhone: getOwnPhone(),
          })
          if (!phone) continue
          const recipient = await tomkayIdFor(phone).catch(() => '')
          if (!recipient) continue
          const allowRead = allowsShareWith('readReceipts', phone)
          const receipts = pending
            .filter((receipt) => current.messages.find((message) => message.id === receipt.message_id)?.senderId === senderId)
            .map((receipt) => (allowRead ? receipt : { ...receipt, status: 'delivered' as const }))
          if (receipts.length === 0) continue
          await sendTomkayPayload([recipient], { type: 'receipt', receipts })
        }
      })()
    },
    [patch, scheduleRefresh],
  )

  const setTyping = useCallback(
    (conversationId: string, isTyping: boolean) => {
      const me = stateRef.current.me
      if (!me) return
      const previous = typingTimer.current[conversationId]
      if (previous) window.clearTimeout(previous)
      typingTimer.current[conversationId] = window.setTimeout(() => {
        const entry = {
          conversation_id: conversationId,
          user_id: me.id,
          is_typing: isTyping,
          updated_at: new Date().toISOString(),
        }
        if (supabase) void supabase.from('typing').upsert(entry, { onConflict: 'conversation_id,user_id' })
        void (async () => {
          const recipients = await resolveTomkayRecipients(conversationId)
          if (recipients.length === 0) return
          await sendTomkayPayload(recipients, { type: 'typing', entry })
        })()
        delete typingTimer.current[conversationId]
      }, isTyping ? 350 : 100)
    },
    [resolveTomkayRecipients],
  )

  const startDirectChat = useCallback(
    async (userId: string) => {
      const me = stateRef.current.me
      if (!me) return null
      const existing = stateRef.current.conversations.find(
        (conversation) => !conversation.isGroup && conversation.memberIds.includes(userId),
      )
      if (existing) return existing.id


      if (!supabase) return null
      const { data, error } = await supabase
        .from('conversations')
        .insert({ is_group: false, created_by: me.id })
        .select()
        .maybeSingle()
      if (error || !data) return null
      const timestamp = new Date().toISOString()
      const created: Conversation = {
        id: String(data.id),
        isGroup: false,
        name: String(data.name ?? ''),
        avatarUrl: String(data.avatar_url ?? ''),
        createdBy: String(data.created_by ?? me.id),
        createdAt: String(data.created_at ?? timestamp),
        updatedAt: String(data.updated_at ?? timestamp),
        memberIds: [me.id, userId],
        admins: [me.id],
        mutedBy: [],
      }
      patch({ conversations: [created, ...stateRef.current.conversations.filter((item) => item.id !== created.id)] })
      await supabase.from('conversation_members').insert({ conversation_id: data.id, user_id: me.id, role: 'admin' })
      await supabase.from('conversation_members').insert({ conversation_id: data.id, user_id: userId, role: 'member' })
      await refresh()
      return String(data.id)
    },
    [patch, refresh],
  )

  const createGroup = useCallback(
    async (name: string, about: string, memberIds: string[], avatar?: File) => {
      const me = stateRef.current.me
      if (!me) return null
      if (!settingsRef.current.allowGroupCreation) throw new Error('groups_disabled')
      const total = new Set([me.id, ...memberIds]).size
      if (total > settingsRef.current.maxGroupMembers) throw new Error('group_full')
      const id = uid('conv')
      let avatarUrl = ''
      if (avatar) {
        avatarUrl = !supabase
          ? await readFileAsDataUrl(avatar)
          : await uploadToStorage(AVATARS_BUCKET, `groups/${id}/avatar-${Date.now()}`, avatar, avatar.type)
      }
      if (!avatarUrl) avatarUrl = avatarDataUrl(name || 'KAYTOM', id)


      const client = supabase
      if (!client) return null
      const { error } = await client.from('conversations').insert({
        id,
        is_group: true,
        name,
        about,
        avatar_url: avatarUrl,
        created_by: me.id,
      })
      if (error) return null
      await client.from('conversation_members').insert({ conversation_id: id, user_id: me.id, role: 'admin' })
      const otherMembers = memberIds
        .filter((memberId) => memberId !== me.id)
        .map((userId) => ({ conversation_id: id, user_id: userId, role: 'member' }))
      if (otherMembers.length > 0) await client.from('conversation_members').insert(otherMembers)
      await refresh()
      return id
    },
    [patch, refresh],
  )

  const updateConversation = useCallback(
    async (id: string, conversationPatch: Partial<Pick<Conversation, 'name' | 'avatarUrl'>>) => {
      const conversation = stateRef.current.conversations.find((item) => item.id === id)
      if (!conversation) return
      const updated = { ...conversation, ...conversationPatch }
      if (!supabase) return
      await supabase
        .from('conversations')
        .update({ name: updated.name, avatar_url: updated.avatarUrl })
        .eq('id', id)
      scheduleRefresh()
    },
    [patch, scheduleRefresh],
  )

  const addMember = useCallback(
    async (conversationId: string, userId: string) => {
      const conversation = stateRef.current.conversations.find((item) => item.id === conversationId)
      if (!conversation || conversation.memberIds.includes(userId)) return
      if (conversation.memberIds.length >= settingsRef.current.maxGroupMembers) throw new Error('group_full')
      if (!supabase) return
      await supabase.from('conversation_members').insert({ conversation_id: conversationId, user_id: userId, role: 'member' })
      scheduleRefresh()
    },
    [patch, scheduleRefresh],
  )

  const removeMember = useCallback(
    async (conversationId: string, userId: string) => {
      const conversation = stateRef.current.conversations.find((item) => item.id === conversationId)
      if (!conversation) return
      if (!supabase) return
      await supabase.from('conversation_members').delete().eq('conversation_id', conversationId).eq('user_id', userId)
      scheduleRefresh()
    },
    [patch, scheduleRefresh],
  )

  const toggleAdmin = useCallback(
    async (conversationId: string, userId: string) => {
      const conversation = stateRef.current.conversations.find((item) => item.id === conversationId)
      if (!conversation) return
      const isAdmin = conversation.admins.includes(userId)
      const role: MemberRole = isAdmin ? 'member' : 'admin'
      if (!supabase) return
      await supabase
        .from('conversation_members')
        .update({ role })
        .eq('conversation_id', conversationId)
        .eq('user_id', userId)
      scheduleRefresh()
    },
    [patch, scheduleRefresh],
  )

  const leaveGroup = useCallback(
    async (conversationId: string) => {
      await removeMember(conversationId, stateRef.current.me?.id ?? '')
      patch({ activeId: null })
    },
    [patch, removeMember],
  )

  const toggleMute = useCallback(
    async (conversationId: string) => {
      const me = stateRef.current.me
      const conversation = stateRef.current.conversations.find((item) => item.id === conversationId)
      if (!me || !conversation) return
      const muted = conversation.mutedBy.includes(me.id)
      const mutedBy = muted ? conversation.mutedBy.filter((id) => id !== me.id) : [...conversation.mutedBy, me.id]
      if (!supabase) return
      await supabase.from('conversations').update({ muted_by: mutedBy }).eq('id', conversationId)
      scheduleRefresh()
    },
    [patch, scheduleRefresh],
  )

  const searchUsers = useCallback(
    async (query: string) => {
      const trimmed = query.trim()
      if (!supabase || trimmed.length < 2) return []
      const { data } = await supabase
        .from('profiles')
        .select('*')
        .or(`display_name.ilike.%${trimmed}%,email.ilike.%${trimmed}%,phone.ilike.%${trimmed}%`)
        .limit(20)
      return (data ?? []).map((row: Record<string, any>) => mapProfile(row))
    },
    [],
  )

  /** Kişinin userId'sini telefon numarasına göre günceller (eski ID yenilenince). */
  const updateContactUserId = useCallback(
    async (phone: string, newUserId: string) => {
      const me = stateRef.current.me
      if (!me || !newUserId) return
      const normalizedPhone = toE164(phone, dialCodeFromPhone(me.phone || getOwnPhone()))
      const digitsOnly = phoneDigits(normalizedPhone)
      if (digitsOnly.length < 7) return
      const contact = stateRef.current.contacts.find((c) => phoneDigits(c.phone).endsWith(digitsOnly) || phoneDigits(c.phone) === digitsOnly)
      if (!contact || contact.userId === newUserId) return
      const merged: Contact = { ...contact, userId: newUserId }
      if (supabase) {
        const { error } = await supabase
          .from('contacts')
          .update({ user_ref: newUserId })
          .eq('id', contact.id)
          .eq('user_id', me.id)
        if (error) throw error
      }
      patch({ contacts: stateRef.current.contacts.map((c) => (c.id === contact.id ? merged : c)) })
      if (backendKind === 'local') await refresh()
      return merged
    },
    [patch, refresh],
  )

  const addContact = useCallback(
    async (input: Pick<Contact, 'name' | 'phone' | 'email'> & { avatarUrl?: string; source?: Contact['source'] }) => {
      const me = stateRef.current.me
      if (!me) throw new Error('auth_required')
      const name = input.name.trim()
      const defaultDialCode = dialCodeFromPhone(me.phone || getOwnPhone())
      const phone = toE164(input.phone, defaultDialCode)
      const email = input.email.trim()
      const matched = stateRef.current.users.find((user) => contactMatchesUser({ ...input, name, phone, email }, user))
      const existing = stateRef.current.contacts.find((contact) => sameContactIdentity(contact, { name, phone, email }))
      if (existing) {
        const merged: Contact = {
          ...existing,
          name: name || existing.name,
          phone: phone || existing.phone,
          email: email || existing.email,
          avatarUrl: input.avatarUrl || existing.avatarUrl,
          userId: matched?.id ?? existing.userId,
        }
        if (supabase) {
          const { error } = await supabase
            .from('contacts')
            .update({
              name: merged.name,
              phone: merged.phone,
              email: merged.email,
              avatar_url: merged.avatarUrl,
              user_ref: merged.userId ?? null,
            })
            .eq('id', existing.id)
            .eq('user_id', me.id)
          if (error) throw error
        }
        patch({ contacts: stateRef.current.contacts.map((contact) => (contact.id === existing.id ? merged : contact)) })
        if (backendKind === 'local') await refresh()
        return merged
      }
      const id = uuid()
      let userId = matched?.id
      // Yerel modda eklenen her kişi gerçek bir KAYTOM kullanıcısına dönüşür.
      if (!userId && backendKind === 'local') {
        userId = ensureLocalContactUser({ name, phone, email })
      }
      const contact: Contact = {
        id,
        name,
        phone,
        email,
        avatarUrl: input.avatarUrl || avatarDataUrl(name, id),
        source: input.source ?? 'manual',
        userId,
        createdAt: new Date().toISOString(),
      }


      if (supabase) {
        const { error } = await supabase.from('contacts').insert({
          id: contact.id,
          user_id: me.id,
          name: contact.name,
          phone: contact.phone,
          email: contact.email,
          avatar_url: contact.avatarUrl,
          source: contact.source,
          user_ref: contact.userId ?? null,
          created_at: contact.createdAt,
        })
        if (error) throw error
      }
      patch({ contacts: [contact, ...stateRef.current.contacts] })
      if (backendKind === 'local') await refresh()
      return contact
    },
    [patch, refresh],
  )

  const importDeviceContacts = useCallback(async (defaultDialCode = '', requestPermission = false) => {
    const me = stateRef.current.me
    if (!me) throw new Error('auth_required')
    const rawContacts = await readDeviceContacts(defaultDialCode, requestPermission)
    if (rawContacts.length === 0) return 0

    const current = stateRef.current.contacts
    const byIdentity = new Map<string, Contact>()
    current.forEach((contact) => byIdentity.set(contactIdentity(contact), contact))
    const fresh: Contact[] = []
    const updated: Contact[] = []
    rawContacts.forEach((raw) => {
      let existing = byIdentity.get(contactIdentity(raw))
      if (!existing) existing = current.find((contact) => sameContactIdentity(contact, raw))
      if (existing) {
        // Aynı numara yeniden okunduğunda yeni satır oluşturma; ad/avatar güncellenir.
        updated.push({
          ...existing,
          name: raw.name || existing.name,
          phone: raw.phone || existing.phone,
          email: raw.email || existing.email,
          avatarUrl: raw.avatarUrl || existing.avatarUrl,
          source: existing.source === 'device' ? 'device' : existing.source,
        })
        return
      }
      const matched = stateRef.current.users.find((user) => contactMatchesUser(raw, user))
      const userId = matched?.id ?? (backendKind === 'local'
        ? ensureLocalContactUser({ name: raw.name, phone: raw.phone, email: raw.email })
        : undefined)
      const contact = { ...raw, id: uuid(), userId }
      fresh.push(contact)
      byIdentity.set(contactIdentity(contact), contact)
    })
    if (fresh.length === 0 && updated.length === 0) return 0

    const toRow = (contact: Contact) => ({
      id: contact.id,
      user_id: me.id,
      name: contact.name,
      phone: contact.phone,
      email: contact.email,
      avatar_url: contact.avatarUrl,
      source: contact.source,
      user_ref: contact.userId ?? null,
      created_at: contact.createdAt,
    })

    if (supabase) {
      if (fresh.length > 0) {
        const { error } = await supabase.from('contacts').insert(fresh.map(toRow))
        if (error) throw error
      }
      if (updated.length > 0) {
        const { error } = await supabase.from('contacts').upsert(updated.map(toRow))
        if (error) throw error
      }
    }
    // Hem ID hem de identity (telefon/e-posta) bazlı birleştirme yap.
    // Bu, aynı kişinin farklı ID ile tekrar eklenmesini engeller.
    const mergedById = new Map(updated.map((contact) => [contact.id, contact]))
    const mergedByIdentity = new Map(updated.map((contact) => [contactIdentity(contact), contact]))
    const nextContacts = current.map((contact) => {
      const byId = mergedById.get(contact.id)
      if (byId) return byId
      const byIdentity = mergedByIdentity.get(contactIdentity(contact))
      return byIdentity ?? contact
    })
    // fresh contacts'leri de ekle (duplicate identity kontrolü zaten yukarıda yapıldı)
    patch({ contacts: [...fresh, ...nextContacts] })
    if (backendKind === 'local') await refresh()
    return fresh.length + updated.length
  }, [patch, refresh])

  const checkContactsPermission = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return true
    const status = await ensureContactsPermission()
    setContactsPermissionDenied(status === 'denied')
    return status === 'granted'
  }, [])

  const retryContactsImport = useCallback(async (requestPermission = true) => {
    const me = stateRef.current.me
    if (!me) return 0
    try {
      const defaultDialCode = dialCodeFromPhone(me.phone || getOwnPhone())
      const count = await importDeviceContacts(defaultDialCode, requestPermission)
      try {
        localStorage.setItem(`${AUTO_CONTACTS_KEY}_${me.id}`, 'true')
      } catch {
        /* storage unavailable */
      }
      setContactsPermissionDenied(false)
      return count
    } catch (error) {
      setContactsPermissionDenied(error instanceof Error && error.message === 'contacts_denied')
      throw error
    }
  }, [importDeviceContacts])

  const removeContact = useCallback(
    async (contactId: string) => {
      const me = stateRef.current.me
      if (!me) return
      if (supabase) {
        const { error } = await supabase.from('contacts').delete().eq('id', contactId).eq('user_id', me.id)
        if (error) throw error
      }
      patch({ contacts: stateRef.current.contacts.filter((contact) => contact.id !== contactId) })
    },
    [patch],
  )

  const purgeMessages = useCallback(
    async (conversationId: string) => {
      const ids = stateRef.current.messages.filter((item) => item.conversationId === conversationId).map((item) => item.id)
      if (supabase && ids.length > 0) {
        const receipts = await supabase.from('message_receipts').delete().in('message_id', ids)
        if (receipts.error) throw receipts.error
      }
      if (supabase) {
        const result = await supabase.from('messages').delete().eq('conversation_id', conversationId)
        if (result.error) throw result.error
      }
      const current = stateRef.current
      patch({
        messages: current.messages.filter((item) => item.conversationId !== conversationId),
        unread: { ...current.unread, [conversationId]: 0 },
      })
    },
    [patch],
  )

  /** Sohbetin karşı tarafına ait tüm rehber kayıtlarını siler. */
  const purgeContactOf = useCallback(
    async (conversationId: string) => {
      const current = stateRef.current
      const me = current.me
      const conversation = current.conversations.find((item) => item.id === conversationId)
      if (!me || !conversation || conversation.isGroup) return
      const otherId = conversation.memberIds.find((id) => id !== me.id)
      if (!otherId) return
      const other = current.users.find((user) => user.id === otherId)
      const targets = current.contacts.filter(
        (contact) => contact.userId === otherId || (other ? contactMatchesUser(contact, other) : false),
      )
      if (supabase) {
        for (const contact of targets) {
          const { error } = await supabase.from('contacts').delete().eq('id', contact.id).eq('user_id', me.id)
          if (error) throw error
        }
      }
      const removed = new Set(targets.map((contact) => contact.id))
      patch({ contacts: stateRef.current.contacts.filter((contact) => !removed.has(contact.id)) })
    },
    [patch],
  )

  const clearChat = useCallback(
    async (conversationId: string) => {
      await purgeMessages(conversationId)
      scheduleRefresh()
    },
    [purgeMessages, scheduleRefresh],
  )

  const deleteChatContact = useCallback(
    async (conversationId: string) => {
      await purgeContactOf(conversationId)
      scheduleRefresh()
    },
    [purgeContactOf, scheduleRefresh],
  )

  const deleteChatAndContact = useCallback(
    async (conversationId: string) => {
      await purgeMessages(conversationId)
      await purgeContactOf(conversationId)
      if (supabase) {
        const members = await supabase.from('conversation_members').delete().eq('conversation_id', conversationId)
        if (members.error) throw members.error
        const conversation = await supabase.from('conversations').delete().eq('id', conversationId)
        if (conversation.error) throw conversation.error
      }
      const current = stateRef.current
      const { [conversationId]: _removed, ...unread } = current.unread
      patch({
        conversations: current.conversations.filter((item) => item.id !== conversationId),
        unread,
        activeId: current.activeId === conversationId ? null : current.activeId,
      })
      scheduleRefresh()
    },
    [patch, purgeContactOf, purgeMessages, scheduleRefresh],
  )

  const isBlocked = useCallback((id: string | undefined): boolean => {
    return Boolean(id && blockedRef.current.includes(id))
  }, [])

  const toggleBlock = useCallback(async (id: string, blocked?: boolean) => {
    const already = blockedRef.current.includes(id)
    const nextBlocked = blocked ?? !already
    const next = nextBlocked
      ? already
        ? blockedRef.current
        : [...blockedRef.current, id]
      : blockedRef.current.filter((item) => item !== id)
    blockedRef.current = next
    setBlockedIds(next)
    try {
      localStorage.setItem(BLOCKED_KEY, JSON.stringify(next))
    } catch {
      /* storage unavailable */
    }
    if (supabase && stateRef.current.me) {
      void (async () => {
        if (nextBlocked) {
          await supabase!.from('blocked_users').upsert({
            user_id: stateRef.current.me!.id,
            blocked_id: id,
            created_at: new Date().toISOString(),
          })
        } else {
          await supabase!.from('blocked_users').delete().eq('user_id', stateRef.current.me!.id).eq('blocked_id', id)
        }
      })()
    }
  }, [])

  const startChatWithContact = useCallback(
    async (contact: Contact) => {
      const me = stateRef.current.me
      if (!me) return null
      const matched =
        (contact.userId ? stateRef.current.users.find((user) => user.id === contact.userId) : undefined) ??
        stateRef.current.users.find((user) => contactMatchesUser(contact, user))
      if (matched) return startDirectChat(matched.id)

      return null
    },
    [startDirectChat],
  )

  const setActiveId = useCallback(
    (id: string | null) => {
      patch({ activeId: id })
      if (id) markRead(id)
    },
    [markRead, patch],
  )

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next)
    store(THEME_KEY, next)
  }, [])

  const setSoundEnabled = useCallback((enabled: boolean) => {
    setSoundState(enabled)
    store(SOUND_KEY, String(enabled))
  }, [])

  const setNotificationsEnabled = useCallback((enabled: boolean) => {
    setNotificationsState(enabled)
    store(NOTIFICATIONS_KEY, String(enabled))
  }, [])

  const updateSettings = useCallback(
    async (patchSettings: Partial<AppSettings>) => {
      const next = normalizeSettings({ ...settingsRef.current, ...patchSettings })
      settingsRef.current = next
      setSettingsState(next)
      saveSettings(next)
      if (supabase) {
        const { error } = await supabase.from('app_settings').upsert({ id: true, settings: next, updated_at: new Date().toISOString() })
        if (error) throw error
      }
    },
    [],
  )

  const setUserRole = useCallback(
    async (userId: string, role: 'admin' | 'user') => {
      if (!supabase) return
      if (backendKind === 'local' && isLocalOwner(userId)) return
      const { error } = await supabase.from('profiles').update({ role }).eq('id', userId)
      if (error) throw error
      const update = (list: AppUser[]) => list.map((user) => (user.id === userId ? { ...user, role } : user))
      patch({ users: update(stateRef.current.users), directory: update(stateRef.current.directory) })
    },
    [patch],
  )

  const setUserBanned = useCallback(
    async (userId: string, banned: boolean) => {
      if (!supabase) return
      if (backendKind === 'local' && isLocalOwner(userId)) return
      const { error } = await supabase.from('profiles').update({ banned }).eq('id', userId)
      if (error) throw error
      const update = (list: AppUser[]) => list.map((user) => (user.id === userId ? { ...user, banned } : user))
      patch({ users: update(stateRef.current.users), directory: update(stateRef.current.directory) })
    },
    [patch],
  )

  // Rol 'user' kalsa bile Uygulama Sahibi numarasıyla girişte otomatik admin yetkisi.
  const isAdmin = state.me?.role === 'admin' || isAppOwnerPhone(getOwnPhone()) || isAppOwnerPhone(state.me?.phone)

  /** Aynı ağdaki diğer KAYTOM cihazlarından gelen profilleri yerel listeye ekler. */
  const mergeRemoteUsers = useCallback((peers: RelayPeer[]) => {
    if (peers.length === 0) return
    const remote: AppUser[] = peers
      .filter((peer) => peer.id !== stateRef.current.me?.id)
      .map((peer) => ({
        id: peer.id,
        email: '',
        displayName: peer.name || peer.id,
        avatarUrl: '',
        about: '',
        phone: String(peer.phone ?? ''),
        isOnline: true,
        lastSeen: new Date().toISOString(),
        role: 'user',
        banned: false,
      }))
    if (remote.length === 0) return
    const digits = (value: string) => String(value ?? '').replace(/\D/g, '').replace(/^00/, '')
    const peerByPhone = new Map(
      remote.filter((user) => digits(user.phone).length >= 7).map((user) => [digits(user.phone), user.id]),
    )
    const linkedContacts: Contact[] = []
    stateRef.current.contacts.forEach((contact) => {
      const peerId = peerByPhone.get(digits(contact.phone))
      if (peerId && contact.userId !== peerId) linkedContacts.push({ ...contact, userId: peerId })
    })
    if (linkedContacts.length > 0 && supabase) {
      void Promise.all(
        linkedContacts.map((contact) =>
          supabase.from('contacts').update({ user_ref: contact.userId }).eq('id', contact.id),
        ),
      )
    }
    setState((previous) => {
      const users = new Map(previous.users.map((user) => [user.id, user]))
      const directory = new Map(previous.directory.map((user) => [user.id, user]))
      remote.forEach((user) => {
        if (!users.has(user.id)) users.set(user.id, user)
        if (!directory.has(user.id)) directory.set(user.id, user)
      })
      const contacts = previous.contacts.map((contact) => {
        const linked = linkedContacts.find((item) => item.id === contact.id)
        return linked ? { ...contact, userId: linked.userId } : contact
      })
      return { ...previous, users: [...users.values()], directory: [...directory.values()], contacts }
    })
  }, [])

  // Yerel modda aynı ağdaki cihazlarla arama sinyali ve kullanıcı keşfi.
  useEffect(() => {
    if (!state.me || backendKind !== 'local') return
    void startSignaling(
      { id: state.me.id, name: state.me.displayName, phone: getOwnPhone() || state.me.phone },
      {
        onPeers: mergeRemoteUsers,
        onSignal: (row) => window.dispatchEvent(new CustomEvent('kaytom:relay-signal', { detail: row })),
      },
    )
    return () => stopSignaling()
    // Telefon/ad değişimi aşağıda soket kapatılmadan uygulanır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.me?.id, mergeRemoteUsers])

  useEffect(() => {
    if (!state.me || backendKind !== 'local') return
    void updateSignalingIdentity({
      id: state.me.id,
      name: state.me.displayName,
      phone: getOwnPhone() || state.me.phone,
    })
  }, [state.me?.id, state.me?.displayName, state.me?.phone, backendKind])

  // Android'de uygulama açılır açılmaz rehber izni durumunu kontrol et/iste.
  useEffect(() => {
    if (!state.me || !Capacitor.isNativePlatform()) return
    void checkContactsPermission().catch(() => {
      setContactsPermissionDenied(true)
    })
  }, [state.me?.id, checkContactsPermission])

  // OTOMATİK REHBER TARAMA & KAYTOM KULLANICILARINI OTOMATİK LİSTELEME
  // Uygulama açıldığında/kurulduğunda otomatik rehber taraması yapar ve KAYTOM kullanıcılarını listeler
  useEffect(() => {
    const meId = state.me?.id
    if (!meId || !Capacitor.isNativePlatform()) return

    const autoMatchKAYTOMUsers = async () => {
      try {
        // 1. Rehber iznini otomatik iste (dialog açmaz)
        const permission = await ensureContactsPermission(true)
        if (permission !== 'granted') {
          console.log('Rehber izni verilmedi veya reddedildi')
          return
        }

        // 2. Rehberdeki tüm kişileri oku
        const deviceContacts = await readDeviceContacts('', false)
        
        // 3. Mevcut KAYTOM kullanıcılarını al
        const kaytomUsers = state.users.filter(user => user.id !== meId)
        
        // 4. Eşleşen kişileri bul ve otomatik olarak Kişiler listesine ekle
        const matchedContacts: Contact[] = []
        const now = new Date().toISOString()
        
        deviceContacts.forEach(deviceContact => {
          // Telefon numarası normalleştirme
          const normalizedPhone = deviceContact.phone ? toE164(deviceContact.phone, dialCodeFromPhone(deviceContact.phone)) : ''
          
          // KAYTOM kullanıcıları ile eşleştir
          const matchedUser = kaytomUsers.find(user => {
            if (user.phone && normalizedPhone) {
              return phoneMatches(user.phone, normalizedPhone)
            }
            if (user.email && deviceContact.email) {
              return normalizeEmail(user.email) === normalizeEmail(deviceContact.email)
            }
            return false
          })
          
          if (matchedUser && !state.contacts.some(c => c.userId === matchedUser.id)) {
            matchedContacts.push({
              id: uid('contact'),
              name: deviceContact.name || matchedUser.displayName,
              phone: normalizedPhone || deviceContact.phone,
              email: deviceContact.email || matchedUser.email,
              avatarUrl: deviceContact.avatarUrl || matchedUser.avatarUrl,
              source: 'device' as const,
              userId: matchedUser.id,
              createdAt: now
            })
          }
        })
        
        // 5. Eşleşen kişileri veritabanına ekle
        if (matchedContacts.length > 0 && supabase) {
          for (const contact of matchedContacts) {
            const { data: existing } = await supabase
              .from('contacts')
              .select('id')
              .eq('user_ref', contact.userId)
              .eq('created_by', meId)
              .maybeSingle()
            
            if (!existing) {
              await supabase.from('contacts').insert({
                id: contact.id,
                name: contact.name,
                phone: contact.phone,
                email: contact.email,
                avatar_url: contact.avatarUrl,
                source: contact.source,
                user_ref: contact.userId,
                created_by: meId,
                created_at: now
              })
            }
          }
          
          // 6. Kişiler listesini yenile
          scheduleRefresh()
          console.log(`Otomatik eşleştirme tamamlandı: ${matchedContacts.length} KAYTOM kullanıcısı bulundu`)
        }
        
        // 7. İşlem tamamlandı işaretini kaydet (6 saatte bir tekrar)
        localStorage.setItem(`${AUTO_CONTACTS_KEY}_${meId}`, Date.now().toString())
        
      } catch (error) {
        console.error('Otomatik rehber tarama hatası:', error)
      }
    }

    // İlk açılışta veya her 6 saatte bir otomatik tarama yap
    const checkAndRun = async () => {
      try {
        const lastRun = parseInt(localStorage.getItem(`${AUTO_CONTACTS_KEY}_${meId}`) || '0')
        const sixHours = 6 * 60 * 60 * 1000
        
        if (Date.now() - lastRun > sixHours || lastRun === 0) {
          await autoMatchKAYTOMUsers()
        }
      } catch (error) {
        console.error('Otomatik tarama zamanlama hatası:', error)
      }
    }
    
    // 3 saniye gecikmeyle başlat (kullanıcı deneyimini bozmamak için)
    const timer = setTimeout(() => {
      void checkAndRun()
    }, 3000)
    
    return () => clearTimeout(timer)
  }, [state.me?.id, state.users, state.contacts, supabase, scheduleRefresh])

  // Cihaza kurulum sonrası kişiler otomatik içe aktarılır. İzin ilk açılış akışında
  // verildiğinde içe aktarma yeniden tetiklenir; arka planda izin dialogu açılmaz.
  useEffect(() => {
    const meId = state.me?.id
    if (!meId || !settings.autoImportContacts || !Capacitor.isNativePlatform()) return
    let running = false
    const tryImport = async () => {
      if (running) return
      let alreadyDone = false
      try {
        alreadyDone = localStorage.getItem(`${AUTO_CONTACTS_KEY}_${meId}`) === 'true'
      } catch {
        alreadyDone = false
      }
      if (alreadyDone) return
      running = true
      try {
        await retryContactsImport(false)
      } catch {
        // Hata durumu retryContactsImport içinde contactsPermissionDenied olarak işaretlenir.
      } finally {
        running = false
      }
    }
    void tryImport()
    const onContactsReady = (event: Event) => {
      const granted = Boolean((event as CustomEvent<{ granted?: boolean }>).detail?.granted)
      if (granted) void tryImport()
    }
    window.addEventListener(CONTACTS_PERMISSION_EVENT, onContactsReady)
    return () => window.removeEventListener(CONTACTS_PERMISSION_EVENT, onContactsReady)
  }, [state.me?.id, settings.autoImportContacts, retryContactsImport])

  // Kullanıcı/id/telefon ile PeerStatus çözümü: önce peerStatus map'i,
  // sonra AppUser'den derlenmiş (registered/pushReady varsa onları dahil et).
  function getPeerStatus(target: string): PeerStatus {
    const raw = String(target ?? '')
    const ps = state.peerStatus[raw]
    if (ps) return ps
    const digits = (value: string) => phoneDigits(String(value ?? ''))
    const d = digits(raw)
    // Telefon biçimi farklı yazılmış olabilir: peerStatus anahtarlarını tara.
    if (d.length >= 7) {
      for (const [key, status] of Object.entries(state.peerStatus)) {
        if (digits(key) === d) return status
      }
    }
    // users listesinden eşleştir
    const user = state.users.find(
      (u) => (u.phone ? digits(u.phone) === d : false) || u.id === raw,
    )
    if (user) {
      const online = user.isOnline ?? false
      const pushReady = user.pushReady ?? false
      const stateValue =
        user.registered === undefined
          ? undefined
          : !user.registered
            ? 'unregistered'
            : online
              ? 'online'
              : pushReady
                ? 'background'
                : 'offline'
      return {
        registered: user.registered ?? false,
        online,
        pushReady,
        backgroundReady: Boolean(stateValue === 'background'),
        lastSeen: user.lastSeen ? new Date(user.lastSeen).getTime() : 0,
        state: stateValue,
        updatedAt: 0,
      }
    }
    return { registered: false, online: false, pushReady: false, backgroundReady: false, lastSeen: 0, updatedAt: 0 }
  }

  // Yönetici tarafından belirlenen oturum süresi dolunca otomatik çıkış.
  useEffect(() => {
    const minutes = settings.sessionTimeoutMinutes
    if (!state.me || minutes <= 0 || !supabase) return
    const timer = window.setTimeout(() => {
      void supabase!.auth.signOut()
      patch({ me: null, users: [], directory: [], conversations: [], messages: [], unread: {}, contacts: [], activeId: null })
    }, minutes * 60_000)
    return () => window.clearTimeout(timer)
  }, [patch, settings.sessionTimeoutMinutes, state.me, state.mode])

  const value = useMemo<AppContextValue>(
    () => ({
      ...state,
      theme,
      soundEnabled,
      notificationsEnabled,
      settings,
      isAdmin,
      updateSettings,
      setUserRole,
      setUserBanned,
      signIn,
      signUp,
      signOut,
      updateProfile,
      setOwnPhoneNumber,
      updateAvatar,
      sendMessage,
      sendLocation,
      updateLocation,
      stopLiveLocation,
      deleteMessage,
      editMessage,
      sendReaction,
      votePoll,
      answerEvent,
      consumeViewOnce,
      setDisappearing,
      markRead,
      setTyping,
      startDirectChat,
      createGroup,
      updateConversation,
      addMember,
      removeMember,
      toggleAdmin,
      leaveGroup,
      toggleMute,
      searchUsers,
      addContact,
      updateContactUserId,
      importDeviceContacts,
      contactsPermissionDenied,
      retryContactsImport,
      checkContactsPermission,
      removeContact,
      clearChat,
      deleteChatContact,
      deleteChatAndContact,
      blockedIds,
      isBlocked,
      toggleBlock,
      startChatWithContact,
      setActiveId,
      setTheme,
      setSoundEnabled,
      setNotificationsEnabled,
      refresh,
      mergeRemoteUsers,
      tomkayStatus,
      tomkayServerUrl,
      tomkayIdentityId,
      setTomkayServer: setTomkayServer,
      tomkaySecurityCodeFor,
      getPeerStatus,
      refreshPeerPresence,
    }),
    [
      state,
      theme,
      soundEnabled,
      notificationsEnabled,
      settings,
      isAdmin,
      updateSettings,
      setUserRole,
      setUserBanned,
      signIn,
      signUp,
      signOut,
      updateProfile,
      setOwnPhoneNumber,
      updateAvatar,
      sendMessage,
      sendLocation,
      updateLocation,
      stopLiveLocation,
      deleteMessage,
      editMessage,
      sendReaction,
      votePoll,
      answerEvent,
      consumeViewOnce,
      setDisappearing,
      markRead,
      setTyping,
      startDirectChat,
      createGroup,
      updateConversation,
      addMember,
      removeMember,
      toggleAdmin,
      leaveGroup,
      toggleMute,
      searchUsers,
      addContact,
      importDeviceContacts,
      contactsPermissionDenied,
      retryContactsImport,
      checkContactsPermission,
      removeContact,
      clearChat,
      deleteChatContact,
      deleteChatAndContact,
      blockedIds,
      isBlocked,
      toggleBlock,
      startChatWithContact,
      setActiveId,
      setTheme,
      setSoundEnabled,
      setNotificationsEnabled,
      refresh,
      mergeRemoteUsers,
      tomkayStatus,
      tomkayServerUrl,
      tomkayIdentityId,
      setTomkayServer,
      tomkaySecurityCodeFor,
      refreshPeerPresence,
    ],
  )

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}

export function useApp(): AppContextValue {
  const context = useContext(AppContext)
  if (!context) throw new Error('useApp must be used inside AppProvider')
  return context
}

export function useMessages(conversationId: string | null): Message[] {
  const { messages } = useApp()
  return useMemo(
    () =>
      conversationId
        ? messages
            .filter((message) => message.conversationId === conversationId)
            .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        : [],
    [conversationId, messages],
  )
}

export function useTypingUsers(conversationId: string | null, meId?: string): AppUser[] {
  const { typing, users } = useApp()
  return useMemo(
    () =>
      typing
        .filter((entry) => entry.conversationId === conversationId && entry.userId !== meId)
        .map((entry) => users.find((user) => user.id === entry.userId))
        .filter((user): user is AppUser => Boolean(user)),
    [conversationId, meId, typing, users],
  )
}

export function messageStatus(message: Message, conversation: Conversation | undefined, meId: string): ReceiptStatus {
  if (!conversation) return 'sent'
  const others = conversation.memberIds.filter((id) => id !== meId)
  if (others.length === 0) return 'sent'
  const statuses = others.map((id) => message.receipts[id])
  // Okundu bilgisi kapalıysa karşılıklılık gereği mavi tik de gösterilmez.
  const readVisible = getKxPrefs().privacy.readReceipts !== 'nobody'
  if (readVisible && statuses.every((status) => status === 'read')) return 'read'
  if (statuses.some((status) => status === 'read' || status === 'delivered')) return 'delivered'
  return 'sent'
}

export function isMember(conversation: Conversation | undefined, userId: string | undefined): boolean {
  return Boolean(conversation && userId && conversation.memberIds.includes(userId))
}

export function memberRole(conversation: Conversation | undefined, userId: string | undefined): MemberRole {
  return conversation?.admins.includes(userId ?? '') ? 'admin' : 'member'
}

export { initials }
