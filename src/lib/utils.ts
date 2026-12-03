import { stripCustomEmojiTokens } from './customEmojis'
import type { AppUser, Conversation, Message } from './types'

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16)
    const value = character === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase() ?? '')
    .join('')
}

const AVATAR_COLORS = ['#00B4D8', '#0096C7', '#0077B6', '#48CAE4', '#5E60CE', '#F77F00', '#2A9D8F']

export function avatarDataUrl(name: string, seed = name): string {
  const color = AVATAR_COLORS[Math.abs(hash(seed)) % AVATAR_COLORS.length]
  const text = initials(name)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="160" viewBox="0 0 160 160"><rect width="160" height="160" rx="80" fill="${color}"/><text x="80" y="80" fill="#ffffff" font-family="Arial,sans-serif" font-size="58" font-weight="700" text-anchor="middle" dominant-baseline="central">${text}</text></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

function hash(value: string): number {
  let result = 0
  for (let i = 0; i < value.length; i += 1) result = (result << 5) - result + value.charCodeAt(i)
  return result
}

export function formatTime(iso: string, lang = 'tr'): string {
  try {
    return new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
  } catch {
    return ''
  }
}

export function formatDate(iso: string, lang = 'tr'): string {
  try {
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso))
  } catch {
    return ''
  }
}

/** Arama kayıtlarında istenen `03.12.2026 02:35` biçimi. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => value.toString().padStart(2, '0')
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1)
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60)
  const secs = Math.floor(seconds % 60)
  return `${mins}:${secs.toString().padStart(2, '0')}`
}

/** Canlı kayıt sayacı için sıfır dolgulu süre (00:05). */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  return `${Math.floor(total / 60).toString().padStart(2, '0')}:${(total % 60).toString().padStart(2, '0')}`
}

export function conversationTitle(conversation: Conversation, users: AppUser[], currentUserId: string): string {
  if (conversation.isGroup) return conversation.name || 'KAYTOM'
  const otherId = conversation.memberIds.find((id) => id !== currentUserId)
  const other = users.find((user) => user.id === otherId)
  return other?.displayName ?? ''
}

export function conversationAvatar(conversation: Conversation, users: AppUser[], currentUserId: string): string {
  if (conversation.isGroup) return conversation.avatarUrl || avatarDataUrl(conversation.name || 'KAYTOM', conversation.id)
  const otherId = conversation.memberIds.find((id) => id !== currentUserId)
  const other = users.find((user) => user.id === otherId)
  return other?.avatarUrl || avatarDataUrl(other?.displayName ?? '?', otherId ?? '?')
}

export function lastMessagePreview(message: Message | undefined, mine: boolean, t: (key: string, options?: Record<string, unknown>) => string): string {
  if (!message) return ''
  if (message.deleted) return t('chat.messageDeleted')
  if (mine) return t('sidebar.lastMessageYou', { text: shortPreview(message, t) })
  return shortPreview(message, t)
}

function shortPreview(message: Message, t: (key: string) => string): string {
  if (message.meta?.viewOnce) return `1️⃣ ${t(message.meta.viewOnceOpened ? 'kx.viewOnce.opened' : 'kx.viewOnce.label')}`
  if (message.kind === 'contact') return `👤 ${message.meta?.contact?.name || t('kx.contactCard.title')}`
  if (message.kind === 'poll') return `📊 ${message.meta?.poll?.question || t('kx.poll.title')}`
  if (message.kind === 'event') return `📅 ${message.meta?.event?.title || t('kx.event.title')}`
  if (message.kind === 'video' && message.meta?.round) return `⭕ ${t('kx.videoNote.label')}`
  if (message.kind === 'image') return `📷 ${t('chat.image')}`
  if (message.kind === 'video') return `🎬 ${t('chat.video')}`
  if (message.kind === 'file') return `📎 ${t('chat.file')}`
  if (message.kind === 'audio') return `🎙️ ${t('chat.voiceNote')}`
  if (message.kind === 'location') return `📍 ${t(message.location?.live ? 'location.liveMessage' : 'location.message')}`
  const text = stripCustomEmojiTokens(message.body).trim()
  if (!text) return `😊 ${t('chat.emoji')}`
  return text.length > 60 ? `${text.slice(0, 60)}…` : text
}

export function fileKind(mime: string, name = ''): 'image' | 'video' | 'audio' | 'file' {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic'].includes(ext)) return 'image'
  if (['mp4', 'mov', 'webm', 'mkv'].includes(ext)) return 'video'
  if (['mp3', 'm4a', 'ogg', 'wav', 'aac'].includes(ext)) return 'audio'
  return 'file'
}

export function readFileAsDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('FileReader failed'))
    reader.readAsDataURL(file)
  })
}

export function downloadUrl(url: string, name: string) {
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export function platform(): 'android' | 'ios' | 'electron' | 'web' {
  const ua = navigator.userAgent.toLowerCase()
  if (ua.includes('android')) return 'android'
  if (ua.includes('iphone') || ua.includes('ipad')) return 'ios'
  if (ua.includes('electron')) return 'electron'
  return 'web'
}
