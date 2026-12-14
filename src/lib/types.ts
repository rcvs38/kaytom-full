export type Lang = 'tr' | 'de' | 'en'
export type ThemeMode = 'light' | 'dark' | 'system'
export type MessageKind =
  | 'text'
  | 'image'
  | 'video'
  | 'file'
  | 'audio'
  | 'location'
  | 'system'
  | 'contact'
  | 'poll'
  | 'event'
export type ReceiptStatus = 'sent' | 'delivered' | 'read'
export type MemberRole = 'admin' | 'member'
export type CallKind = 'audio' | 'video'
export type CallStatus = 'incoming' | 'outgoing' | 'ringing' | 'active' | 'ended'

/** Bir kişinin gerçek zamanlı erişilebilirlik durumu (Tomkay presence). */
export type PeerState = 'online' | 'background' | 'offline' | 'unregistered'

export interface PeerStatus {
  /** Tomkay sunucusunda kayıtlı kullanıcı. */
  registered: boolean
  /** Uygulaması açık ve soket bağlı. */
  online: boolean
  /** FCM jetonu var: uygulama kapalıyken bile bildirimle ulaşılabilir. */
  pushReady: boolean
  /** Push ya da son 24 saatte görülme: arka planda hazır. */
  backgroundReady?: boolean
  /** Son görülme zamanı (epoch ms; 0 = bilinmiyor). */
  lastSeen?: number
  /** Dört durumlu özet; eski kayıtlarla uyum için opsiyonel. */
  state?: PeerState
  updatedAt: number
}

export interface AppUser {
  id: string
  email: string
  displayName: string
  avatarUrl: string
  about: string
  phone: string
  isOnline: boolean
  lastSeen: string
  role?: 'admin' | 'user'
  banned?: boolean
  /** X25519 ortak anahtarı (E2EE). Özel anahtar cihazda saklanır. */
  publicKey?: string
  /** Sunucuya kayıtlı bir KAYTOM kullanıcısı. */
  registered?: boolean
  /** FCM jetonu var; uygulama kapalıyken bile FCM push ile ulaşılabilir. */
  pushReady?: boolean
}

/** Yönetici panelinden yönetilen, tüm istemcilerde uygulanan ayarlar. */
export interface AppSettings {
  registrationEnabled: boolean
  maintenanceMode: boolean
  maintenanceMessage: string
  defaultLanguage: Lang
  allowGroupCreation: boolean
  maxGroupMembers: number
  maxFileSizeMb: number
  allowedFileTypes: string[]
  allowVoiceNotes: boolean
  allowLocation: boolean
  allowLiveLocation: boolean
  allowCalls: boolean
  allowGroupCalls: boolean
  allowVideoCalls: boolean
  maxCallMinutes: number
  notificationsEnabled: boolean
  messageSoundDefault: boolean
  requireEmailVerification: boolean
  minPasswordLength: number
  sessionTimeoutMinutes: number
  autoImportContacts: boolean
  allowContactSync: boolean
  allowMessageDelete: boolean
  maxMessageLength: number
}

export interface CallParticipant {
  id: string
  name: string
  avatarUrl: string
  muted: boolean
  videoEnabled: boolean
  screenSharing?: boolean
  /** Karşı taraf görüşmeyi duraklattığında gösterilir. */
  onHold?: boolean
  connection: 'calling' | 'connecting' | 'connected' | 'declined'
}

export interface ActiveCall {
  id: string
  conversationId: string
  kind: CallKind
  status: CallStatus
  isGroup: boolean
  initiatorId: string
  participants: CallParticipant[]
  startedAt?: string
}

export interface Conversation {
  id: string
  isGroup: boolean
  name: string
  avatarUrl: string
  createdBy: string
  createdAt: string
  updatedAt: string
  memberIds: string[]
  admins: string[]
  mutedBy: string[]
}

export interface Attachment {
  name: string
  size: number
  mime: string
  url: string
}

export interface LocationData {
  lat: number
  lng: number
  label: string
  live: boolean
  expiresAt?: string
  updatedAt?: string
}

export interface Contact {
  id: string
  name: string
  phone: string
  email: string
  avatarUrl: string
  source: 'app' | 'device' | 'manual'
  userId?: string
  createdAt: string
}

export interface PollOption {
  id: string
  text: string
}

export interface PollData {
  question: string
  options: PollOption[]
  multi: boolean
  /** Oy veren numara (yalnızca rakamlar) -> seçilen seçenek kimlikleri. */
  votes: Record<string, string[]>
  /** Oy veren numara -> görünen ad. */
  voters: Record<string, string>
}

export interface SharedContact {
  name: string
  phone: string
  email?: string
}

export type EventAnswer = 'going' | 'maybe' | 'no'

export interface EventData {
  title: string
  description: string
  /** Başlangıç zamanı (ISO). */
  start: string
  place: string
  /** Katılımcı numarası (yalnızca rakamlar) -> yanıt. */
  rsvp: Record<string, EventAnswer>
  names: Record<string, string>
}

/** Mesaja eklenen zengin içerik ve davranış bilgileri. */
export interface MessageMeta {
  viewOnce?: boolean
  /** Bir kez görüntülenen medya açıldıktan sonra true olur. */
  viewOnceOpened?: boolean
  /** Yuvarlak video mesajı (video notu). */
  round?: boolean
  /** Depolama temizliğiyle medya cihazdan silindi. */
  mediaRemoved?: boolean
  editedAt?: string
  /** Süreli mesaj: bu andan sonra her iki tarafta da silinir. */
  expiresAt?: string
  /** Emoji tepkileri: emoji -> Telefon numaraları (yalnızca rakamlar) dizisi. */
  reactions?: Record<string, string[]>
  poll?: PollData
  contact?: SharedContact
  event?: EventData
  /** Sistem mesajı: sohbetin süreli mesaj ayarı (ms, 0 = kapalı). */
  disappearing?: number
}

export interface Message {
  id: string
  conversationId: string
  senderId: string
  body: string
  kind: MessageKind
  attachment?: Attachment
  duration?: number
  location?: LocationData
  createdAt: string
  deleted: boolean
  deletedFor?: string[]
  replyTo?: string
  receipts: Record<string, ReceiptStatus>
  meta?: MessageMeta
}

export interface TypingEntry {
  conversationId: string
  userId: string
  updatedAt: number
}

export interface MessageDraft {
  body: string
  kind: MessageKind
  attachment?: Attachment
  duration?: number
  location?: LocationData
  replyTo?: string
  meta?: MessageMeta
}

