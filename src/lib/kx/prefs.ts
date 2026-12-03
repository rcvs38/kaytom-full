import { PersistedStore } from './store'

export type Visibility = 'everyone' | 'contacts' | 'nobody'
export type FontSize = 'sm' | 'md' | 'lg'
export type WallpaperKind = 'default' | 'color' | 'gradient' | 'custom'
export type MessageToneId = 'classic' | 'chime' | 'bubble' | 'bell' | 'drop' | 'none'
export type CallToneId = 'classic' | 'digital' | 'melody'

export interface DownloadSet {
  photos: boolean
  audio: boolean
  video: boolean
  documents: boolean
}

export interface KxPrefs {
  privacy: {
    lastSeen: Visibility
    online: Visibility
    photo: Visibility
    readReceipts: Visibility
    /** Yeni sohbetler için varsayılan süreli mesaj (ms, 0 = kapalı). */
    defaultDisappearing: number
    silenceUnknownCallers: boolean
  }
  account: {
    securityNotifications: boolean
    twoStepEnabled: boolean
    twoStepEmail: string
    twoStepResetRequestedAt: number
    chatLockSecretSet: boolean
  }
  chats: {
    fontSize: FontSize
    wallpaper: { kind: WallpaperKind; value: string }
    enterToSend: boolean
  }
  notifications: {
    messageTone: MessageToneId
    groupTone: MessageToneId
    callTone: CallToneId
    vibrate: boolean
    callVibrate: boolean
    preview: boolean
    messages: boolean
    groups: boolean
    calls: boolean
  }
  data: {
    mobile: DownloadSet
    wifi: DownloadSet
    roaming: DownloadSet
  }
}

export const HOUR_MS = 3_600_000
export const DISAPPEARING_OPTIONS = [0, 24 * HOUR_MS, 7 * 24 * HOUR_MS, 90 * 24 * HOUR_MS] as const

function defaults(): KxPrefs {
  return {
    privacy: {
      lastSeen: 'everyone',
      online: 'everyone',
      photo: 'everyone',
      readReceipts: 'everyone',
      defaultDisappearing: 0,
      silenceUnknownCallers: false,
    },
    account: {
      securityNotifications: true,
      twoStepEnabled: false,
      twoStepEmail: '',
      twoStepResetRequestedAt: 0,
      chatLockSecretSet: false,
    },
    chats: {
      fontSize: 'md',
      wallpaper: { kind: 'default', value: '' },
      enterToSend: true,
    },
    notifications: {
      messageTone: 'classic',
      groupTone: 'chime',
      callTone: 'classic',
      vibrate: true,
      callVibrate: true,
      preview: true,
      messages: true,
      groups: true,
      calls: true,
    },
    data: {
      mobile: { photos: true, audio: true, video: false, documents: false },
      wifi: { photos: true, audio: true, video: true, documents: true },
      roaming: { photos: false, audio: false, video: false, documents: false },
    },
  }
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function merge<T>(base: T, raw: unknown): T {
  if (!isPlain(base) || !isPlain(raw)) return base
  const result: Record<string, unknown> = { ...base }
  Object.keys(base).forEach((key) => {
    const baseValue = (base as Record<string, unknown>)[key]
    const rawValue = raw[key]
    if (rawValue === undefined) return
    if (isPlain(baseValue)) result[key] = merge(baseValue, rawValue)
    else if (typeof rawValue === typeof baseValue) result[key] = rawValue
  })
  return result as T
}

export const prefsStore = new PersistedStore<KxPrefs>('prefs', defaults, (raw) => merge(defaults(), raw))

export function useKxPrefs(): KxPrefs {
  return prefsStore.use()
}

export function getKxPrefs(): KxPrefs {
  return prefsStore.get()
}

type Section = keyof KxPrefs

export function patchKxPrefs<K extends Section>(section: K, patch: Partial<KxPrefs[K]>): void {
  prefsStore.set((previous) => ({ ...previous, [section]: { ...previous[section], ...patch } }))
}

/** Şu anki bağlantı türüne göre geçerli otomatik indirme kümesi. */
export function currentDownloadSet(kind: 'wifi' | 'mobile' | 'roaming'): DownloadSet {
  return getKxPrefs().data[kind]
}
