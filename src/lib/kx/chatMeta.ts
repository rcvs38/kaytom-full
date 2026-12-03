import { useSyncExternalStore } from 'react'
import { PersistedStore } from './store'
import { getKxPrefs } from './prefs'

/** Sohbet satırı eylemleri: sabitle, arşivle, favori, kilit ve süreli mesaj. */
export interface ChatMetaEntry {
  /** Sabitlenme zamanı (ms); 0/yok = sabit değil. */
  pinned?: number
  archived?: boolean
  favorite?: boolean
  locked?: boolean
  /** Süreli mesaj (ms). Yoksa varsayılan gizlilik ayarı kullanılır. */
  disappearing?: number
}

export type ChatMetaMap = Record<string, ChatMetaEntry>

export const MAX_PINNED = 3

export const chatMetaStore = new PersistedStore<ChatMetaMap>('chatmeta', () => ({}), (raw) =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as ChatMetaMap) : {},
)

export function useChatMeta(): ChatMetaMap {
  return chatMetaStore.use()
}

export function getChatMeta(conversationId: string): ChatMetaEntry {
  return chatMetaStore.get()[conversationId] ?? {}
}

export function patchChatMeta(conversationId: string, patch: Partial<ChatMetaEntry>): void {
  chatMetaStore.set((previous) => {
    const merged: ChatMetaEntry = { ...(previous[conversationId] ?? {}), ...patch }
    if (!merged.pinned) delete merged.pinned
    if (!merged.archived) delete merged.archived
    if (!merged.favorite) delete merged.favorite
    if (!merged.locked) delete merged.locked
    const next = { ...previous }
    if (Object.keys(merged).length === 0) delete next[conversationId]
    else next[conversationId] = merged
    return next
  })
}

export function pinnedCount(): number {
  return Object.values(chatMetaStore.get()).filter((entry) => entry.pinned).length
}

/** Sohbette geçerli süreli mesaj süresi (ms). */
export function effectiveDisappearing(conversationId: string): number {
  const entry = getChatMeta(conversationId)
  if (typeof entry.disappearing === 'number') return entry.disappearing
  return getKxPrefs().privacy.defaultDisappearing
}

export function removeChatMeta(conversationId: string): void {
  chatMetaStore.set((previous) => {
    if (!(conversationId in previous)) return previous
    const next = { ...previous }
    delete next[conversationId]
    return next
  })
}

/* -------------------------------------------------------------------------- */
/* Kilitli sohbetler için oturum içi kilit açma                                */
/* -------------------------------------------------------------------------- */

const UNLOCK_WINDOW_MS = 2 * 60_000
let unlockedUntil = 0
let unlockTimer: number | null = null
const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((listener) => listener())
}

export function unlockChats(): void {
  unlockedUntil = Date.now() + UNLOCK_WINDOW_MS
  if (unlockTimer !== null) window.clearTimeout(unlockTimer)
  unlockTimer = window.setTimeout(() => {
    unlockTimer = null
    emit()
  }, UNLOCK_WINDOW_MS + 50)
  emit()
}

export function lockChats(): void {
  unlockedUntil = 0
  if (unlockTimer !== null) window.clearTimeout(unlockTimer)
  unlockTimer = null
  emit()
}

export function refreshChatUnlock(): void {
  if (unlockedUntil > Date.now()) unlockedUntil = Date.now() + UNLOCK_WINDOW_MS
}

export function chatsUnlocked(): boolean {
  return unlockedUntil > Date.now()
}

export function useChatsUnlocked(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    chatsUnlocked,
    chatsUnlocked,
  )
}
