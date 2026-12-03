import { useEffect, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { deleteLocalMedia } from '../localBackend'
import { getLocalNetworkInfo, NETWORK_CHANGE_EVENT } from '../networkInfo'
import { isStoredPath } from '../mediaUrl'
import { supabase } from '../supabase'
import type { Message } from '../types'
import { conversationTitle } from '../utils'
import { getKxApp } from './env'
import { currentDownloadSet, type DownloadSet } from './prefs'

export type MediaGroup = 'image' | 'video' | 'audio' | 'file'

export interface ChatStorage {
  conversationId: string
  title: string
  bytes: number
  files: number
  byGroup: Record<MediaGroup, number>
}

export interface LargeFile {
  messageId: string
  conversationId: string
  title: string
  name: string
  group: MediaGroup
  bytes: number
  createdAt: string
}

export interface StorageReport {
  total: number
  chats: ChatStorage[]
  large: LargeFile[]
  textMessages: number
}

export const LARGE_FILE_BYTES = 5 * 1024 * 1024

function groupOf(kind: Message['kind']): MediaGroup {
  return kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'file'
}

export function analyzeStorage(): StorageReport {
  const app = getKxApp()
  const empty: StorageReport = { total: 0, chats: [], large: [], textMessages: 0 }
  if (!app?.me) return empty
  const meId = app.me.id
  const byConversation = new Map<string, ChatStorage>()
  const large: LargeFile[] = []
  let textMessages = 0
  app.messages.forEach((message) => {
    const conversation = app.conversations.find((item) => item.id === message.conversationId)
    if (!conversation) return
    if (!message.attachment || message.deleted) {
      textMessages += 1
      return
    }
    const title = conversationTitle(conversation, app.users, meId) || conversation.name || 'KAYTOM'
    const entry =
      byConversation.get(conversation.id) ??
      ({ conversationId: conversation.id, title, bytes: 0, files: 0, byGroup: { image: 0, video: 0, audio: 0, file: 0 } } as ChatStorage)
    const group = groupOf(message.kind)
    const size = Math.max(0, message.attachment.size || 0)
    entry.bytes += size
    entry.files += 1
    entry.byGroup[group] += size
    byConversation.set(conversation.id, entry)
    if (size >= LARGE_FILE_BYTES) {
      large.push({
        messageId: message.id,
        conversationId: conversation.id,
        title,
        name: message.attachment.name,
        group,
        bytes: size,
        createdAt: message.createdAt,
      })
    }
  })
  const chats = [...byConversation.values()].sort((a, b) => b.bytes - a.bytes)
  return {
    total: chats.reduce((sum, chat) => sum + chat.bytes, 0),
    chats,
    large: large.sort((a, b) => b.bytes - a.bytes),
    textMessages,
  }
}

/** Mesajın medyasını cihazdan siler; mesaj metni ve kaydı korunur. */
export async function removeMessageMedia(messageId: string): Promise<boolean> {
  const app = getKxApp()
  const message = app?.messages.find((item) => item.id === messageId)
  if (!app || !message?.attachment) return false
  const url = message.attachment.url
  if (isStoredPath(url)) await deleteLocalMedia(url)
  const meta = { ...(message.meta ?? {}), mediaRemoved: true }
  const { error } = await supabase.from('messages').update({ attachment: null, meta }).eq('id', messageId)
  if (error) return false
  return true
}

export async function clearConversationMedia(conversationId: string): Promise<number> {
  const app = getKxApp()
  if (!app) return 0
  const targets = app.messages.filter((message) => message.conversationId === conversationId && message.attachment)
  let removed = 0
  for (const message of targets) {
    if (await removeMessageMedia(message.id)) removed += 1
  }
  if (removed > 0) await app.refresh()
  return removed
}

export async function clearLargeFiles(minBytes = LARGE_FILE_BYTES): Promise<number> {
  const report = analyzeStorage()
  const app = getKxApp()
  let removed = 0
  for (const file of report.large.filter((item) => item.bytes >= minBytes)) {
    if (await removeMessageMedia(file.messageId)) removed += 1
  }
  if (removed > 0) await app?.refresh()
  return removed
}

/* -------------------------------------------------------------------------- */
/* Otomatik medya indirme                                                      */
/* -------------------------------------------------------------------------- */

export type NetworkMode = 'wifi' | 'mobile' | 'roaming'
let networkMode: NetworkMode = 'wifi'
const networkListeners = new Set<() => void>()

function setNetworkMode(next: NetworkMode): void {
  if (next === networkMode) return
  networkMode = next
  networkListeners.forEach((listener) => listener())
}

async function detectNetworkMode(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const info = await getLocalNetworkInfo()
    setNetworkMode(info.transport === 'cellular' ? 'mobile' : 'wifi')
    return
  }
  const connection = (navigator as unknown as { connection?: { type?: string } }).connection
  setNetworkMode(connection?.type === 'cellular' ? 'mobile' : 'wifi')
}

let networkWatchStarted = false

export function startNetworkModeWatch(): void {
  if (networkWatchStarted) return
  networkWatchStarted = true
  void detectNetworkMode()
  window.addEventListener(NETWORK_CHANGE_EVENT, () => void detectNetworkMode())
  window.addEventListener('online', () => void detectNetworkMode())
}

export function getNetworkMode(): NetworkMode {
  return networkMode
}

export function useNetworkMode(): NetworkMode {
  const [mode, setMode] = useState(networkMode)
  useEffect(() => {
    const listener = () => setMode(networkMode)
    networkListeners.add(listener)
    listener()
    return () => {
      networkListeners.delete(listener)
    }
  }, [])
  return mode
}

export function downloadGroupFor(kind: Message['kind']): keyof DownloadSet | null {
  if (kind === 'image') return 'photos'
  if (kind === 'audio') return 'audio'
  if (kind === 'video') return 'video'
  if (kind === 'file') return 'documents'
  return null
}

/** Geçerli ağ türü için bu mesaj türü otomatik yüklensin mi? */
export function shouldAutoDownload(kind: Message['kind'], mode: NetworkMode = networkMode): boolean {
  const key = downloadGroupFor(kind)
  if (!key) return true
  return currentDownloadSet(mode)[key]
}
