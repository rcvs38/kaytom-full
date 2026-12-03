import { ensureLocalContactUser } from '../localBackend'
import { phoneDigits } from '../phone'
import { samePhone } from '../peerTargets'
import { uuid } from '../utils'
import { contactPhones, conversationPhones, getKxApp, nameForPhone, ownKey, ownName, ownPhoneNow } from './env'
import { deleteKxBlob, downscaleImage, putKxBlob } from './media'
import { PersistedStore } from './store'
import { registerKxBlobHandler, registerKxHandler, sendKx, sendKxBlob } from './transport'

const DAY_MS = 86_400_000

/* ========================================================================== */
/* Durum (Status) — 24 saat sonra otomatik silinir                             */
/* ========================================================================== */

export type StatusKind = 'text' | 'image' | 'video'

export interface StatusViewer {
  phone: string
  name: string
  at: string
}

export interface StatusItem {
  id: string
  ownerPhone: string
  ownerName: string
  mine: boolean
  kind: StatusKind
  text: string
  bg: string
  caption: string
  mime: string
  size: number
  mediaReady: boolean
  createdAt: string
  expiresAt: string
  viewers: StatusViewer[]
  viewed: boolean
  /** Kendi durumum için seçili alıcılar (boş = tüm kişilerim). */
  audience: string[]
}

export const STATUS_BACKGROUNDS = [
  'linear-gradient(135deg,#00b4d8,#0077b6)',
  'linear-gradient(135deg,#f77f00,#d62828)',
  'linear-gradient(135deg,#5e60ce,#7400b8)',
  'linear-gradient(135deg,#2a9d8f,#264653)',
  'linear-gradient(135deg,#ff758c,#ff7eb3)',
  'linear-gradient(135deg,#232526,#414345)',
]

export const MAX_STATUS_VIDEO_BYTES = 16 * 1024 * 1024

export const statusStore = new PersistedStore<StatusItem[]>('status', () => [], (raw) =>
  Array.isArray(raw) ? (raw as StatusItem[]) : [],
)

export function statusMediaKey(id: string): string {
  return `status:${id}`
}

function statusRecipients(audience: string[]): string[] {
  return audience.length > 0 ? audience : contactPhones()
}

export async function postTextStatus(text: string, bg: string, audience: string[] = []): Promise<StatusItem> {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('empty')
  const now = Date.now()
  const item: StatusItem = {
    id: uuid(),
    ownerPhone: ownPhoneNow(),
    ownerName: ownName(),
    mine: true,
    kind: 'text',
    text: trimmed.slice(0, 700),
    bg,
    caption: '',
    mime: '',
    size: 0,
    mediaReady: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DAY_MS).toISOString(),
    viewers: [],
    viewed: true,
    audience,
  }
  statusStore.set((previous) => [item, ...previous])
  void sendKx(statusRecipients(audience), 'status_post', packetFor(item))
  return item
}

export async function postMediaStatus(file: File, caption: string, audience: string[] = []): Promise<StatusItem> {
  const isImage = file.type.startsWith('image/')
  const isVideo = file.type.startsWith('video/')
  if (!isImage && !isVideo) throw new Error('unsupported')
  if (isVideo && file.size > MAX_STATUS_VIDEO_BYTES) throw new Error('too_large')
  const blob: Blob = isImage ? await downscaleImage(file, 1280, 0.78) : file
  const now = Date.now()
  const item: StatusItem = {
    id: uuid(),
    ownerPhone: ownPhoneNow(),
    ownerName: ownName(),
    mine: true,
    kind: isImage ? 'image' : 'video',
    text: '',
    bg: '',
    caption: caption.trim().slice(0, 300),
    mime: blob.type || file.type,
    size: blob.size,
    mediaReady: true,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + DAY_MS).toISOString(),
    viewers: [],
    viewed: true,
    audience,
  }
  await putKxBlob(statusMediaKey(item.id), blob)
  statusStore.set((previous) => [item, ...previous])
  const recipients = statusRecipients(audience)
  void sendKx(recipients, 'status_post', packetFor(item))
  void sendKxBlob(recipients, blob, { purpose: 'status', statusId: item.id }).catch(() => undefined)
  return item
}

function packetFor(item: StatusItem) {
  return {
    id: item.id,
    kind: item.kind,
    text: item.text,
    bg: item.bg,
    caption: item.caption,
    mime: item.mime,
    size: item.size,
    createdAt: item.createdAt,
    expiresAt: item.expiresAt,
  }
}

export async function deleteMyStatus(id: string): Promise<void> {
  const item = statusStore.get().find((entry) => entry.id === id)
  if (!item) return
  statusStore.set((previous) => previous.filter((entry) => entry.id !== id))
  await deleteKxBlob(statusMediaKey(id))
  void sendKx(statusRecipients(item.audience), 'status_delete', { id })
}

/** Bir kişinin durumunu izledik: yerelde işaretle ve sahibine bildir. */
export function markStatusViewed(id: string): void {
  const item = statusStore.get().find((entry) => entry.id === id)
  if (!item || item.mine || item.viewed) return
  statusStore.set((previous) => previous.map((entry) => (entry.id === id ? { ...entry, viewed: true } : entry)))
  void import('./privacy').then(({ allowsShareWith }) => {
    if (allowsShareWith('readReceipts', item.ownerPhone)) {
      void sendKx([item.ownerPhone], 'status_view', { id })
    }
  })
}

/** Süresi dolan durumları ve medyalarını siler. */
export function sweepStatuses(): void {
  const now = Date.now()
  const expired = statusStore.get().filter((item) => Date.parse(item.expiresAt) <= now)
  if (expired.length === 0) return
  statusStore.set((previous) => previous.filter((item) => Date.parse(item.expiresAt) > now))
  expired.forEach((item) => void deleteKxBlob(statusMediaKey(item.id)))
}

/** Kişi başına gruplanmış (en yeni önce) başkalarının aktif durumları. */
export function groupStatuses(items: StatusItem[]): Array<{ phone: string; name: string; items: StatusItem[]; unseen: number; latest: string }> {
  const groups = new Map<string, StatusItem[]>()
  items
    .filter((item) => !item.mine)
    .forEach((item) => {
      const key = phoneDigits(item.ownerPhone) || item.ownerPhone
      groups.set(key, [...(groups.get(key) ?? []), item])
    })
  return [...groups.values()]
    .map((list) => {
      const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      return {
        phone: sorted[0].ownerPhone,
        name: nameForPhone(sorted[0].ownerPhone, sorted[0].ownerName),
        items: sorted,
        unseen: sorted.filter((item) => !item.viewed).length,
        latest: sorted[sorted.length - 1].createdAt,
      }
    })
    .sort((a, b) => (b.unseen > 0 ? 1 : 0) - (a.unseen > 0 ? 1 : 0) || b.latest.localeCompare(a.latest))
}

/* ========================================================================== */
/* Kanallar — tek yönlü duyuru                                                 */
/* ========================================================================== */

export interface ChannelPost {
  id: string
  text: string
  createdAt: string
  mime: string
  hasMedia: boolean
  mediaReady: boolean
}

export interface ChannelFollower {
  phone: string
  name: string
  at: string
}

export interface Channel {
  id: string
  name: string
  description: string
  ownerPhone: string
  ownerName: string
  mine: boolean
  following: boolean
  /** Kişilerden duyurulan; henüz takip edilmeyen kanal. */
  discovered: boolean
  followers: ChannelFollower[]
  createdAt: string
  posts: ChannelPost[]
  unread: number
}

export const channelStore = new PersistedStore<Channel[]>('channels', () => [], (raw) =>
  Array.isArray(raw) ? (raw as Channel[]) : [],
)

const CHANNEL_PREFIX = 'KAYTOM:CHANNEL:v1:'
const MAX_CHANNEL_POSTS = 200

export function channelMediaKey(postId: string): string {
  return `channel:${postId}`
}

function utf8ToBase64(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary)
}

function base64ToUtf8(value: string): string {
  const binary = atob(value)
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export function channelLink(channel: Channel): string {
  return `${CHANNEL_PREFIX}${utf8ToBase64(JSON.stringify({ i: channel.id, n: channel.name, d: channel.description, p: channel.ownerPhone, o: channel.ownerName }))}`
}

export function parseChannelLink(value: string): { id: string; name: string; description: string; phone: string; owner: string } | null {
  try {
    const trimmed = value.trim()
    const encoded = trimmed.startsWith(CHANNEL_PREFIX)
      ? trimmed.slice(CHANNEL_PREFIX.length)
      : trimmed.replace(/^kaytom:\/\/channel\//i, '')
    const parsed = JSON.parse(base64ToUtf8(encoded)) as { i?: string; n?: string; d?: string; p?: string; o?: string }
    if (!parsed.i || !parsed.n || !parsed.p) return null
    return { id: String(parsed.i), name: String(parsed.n), description: String(parsed.d ?? ''), phone: String(parsed.p), owner: String(parsed.o ?? '') }
  } catch {
    return null
  }
}

function patchChannel(id: string, updater: (channel: Channel) => Channel): void {
  channelStore.set((previous) => previous.map((channel) => (channel.id === id ? updater(channel) : channel)))
}

export function createChannel(name: string, description: string): Channel {
  const trimmed = name.trim()
  if (!trimmed) throw new Error('empty')
  const channel: Channel = {
    id: uuid(),
    name: trimmed.slice(0, 60),
    description: description.trim().slice(0, 300),
    ownerPhone: ownPhoneNow(),
    ownerName: ownName(),
    mine: true,
    following: true,
    discovered: false,
    followers: [],
    createdAt: new Date().toISOString(),
    posts: [],
    unread: 0,
  }
  channelStore.set((previous) => [channel, ...previous])
  return channel
}

/** Kişilerime kanalı duyur: onların "keşfet" listesinde görünür. */
export function announceChannel(id: string): void {
  const channel = channelStore.get().find((item) => item.id === id && item.mine)
  if (!channel) return
  void sendKx(contactPhones(), 'channel_announce', {
    id: channel.id,
    name: channel.name,
    description: channel.description,
    ownerName: channel.ownerName,
    ownerPhone: channel.ownerPhone,
  })
}

export function deleteChannel(id: string): void {
  const channel = channelStore.get().find((item) => item.id === id)
  if (!channel) return
  channelStore.set((previous) => previous.filter((item) => item.id !== id))
  channel.posts.forEach((post) => void deleteKxBlob(channelMediaKey(post.id)))
  if (channel.mine) void sendKx(channel.followers.map((follower) => follower.phone), 'channel_deleted', { id })
  else void sendKx([channel.ownerPhone], 'channel_unfollow', { id })
}

export function followChannel(link: { id: string; name: string; description: string; phone: string; owner: string }): Channel {
  const existing = channelStore.get().find((item) => item.id === link.id)
  if (existing?.mine) return existing
  if (existing) {
    patchChannel(link.id, (channel) => ({ ...channel, following: true, discovered: false }))
  } else {
    channelStore.set((previous) => [
      {
        id: link.id,
        name: link.name,
        description: link.description,
        ownerPhone: link.phone,
        ownerName: link.owner,
        mine: false,
        following: true,
        discovered: false,
        followers: [],
        createdAt: new Date().toISOString(),
        posts: [],
        unread: 0,
      },
      ...previous,
    ])
  }
  void sendKx([link.phone], 'channel_follow', { id: link.id, name: ownName() })
  return channelStore.get().find((item) => item.id === link.id)!
}

export function unfollowChannel(id: string): void {
  const channel = channelStore.get().find((item) => item.id === id)
  if (!channel || channel.mine) return
  channelStore.set((previous) => previous.filter((item) => item.id !== id))
  channel.posts.forEach((post) => void deleteKxBlob(channelMediaKey(post.id)))
  void sendKx([channel.ownerPhone], 'channel_unfollow', { id })
}

export function markChannelRead(id: string): void {
  patchChannel(id, (channel) => (channel.unread === 0 ? channel : { ...channel, unread: 0 }))
}

export async function postToChannel(id: string, text: string, file?: File | null): Promise<void> {
  const channel = channelStore.get().find((item) => item.id === id && item.mine)
  if (!channel) throw new Error('not_owner')
  const trimmed = text.trim()
  if (!trimmed && !file) throw new Error('empty')
  let blob: Blob | null = null
  if (file) {
    if (!file.type.startsWith('image/')) throw new Error('unsupported')
    blob = await downscaleImage(file, 1280, 0.78)
  }
  const post: ChannelPost = {
    id: uuid(),
    text: trimmed.slice(0, 2000),
    createdAt: new Date().toISOString(),
    mime: blob?.type ?? '',
    hasMedia: Boolean(blob),
    mediaReady: true,
  }
  if (blob) await putKxBlob(channelMediaKey(post.id), blob)
  patchChannel(id, (item) => ({ ...item, posts: [...item.posts, post].slice(-MAX_CHANNEL_POSTS) }))
  const phones = channel.followers.map((follower) => follower.phone)
  void sendKx(phones, 'channel_post', { channelId: id, post: { ...post, mediaReady: false } })
  if (blob) void sendKxBlob(phones, blob, { purpose: 'channel', channelId: id, postId: post.id }).catch(() => undefined)
}

/* ========================================================================== */
/* Topluluklar — birden fazla sohbet grubunu tek çatı altında toplar           */
/* ========================================================================== */

export interface CommunityGroup {
  id: string
  name: string
}

export interface Community {
  id: string
  name: string
  description: string
  ownerPhone: string
  ownerName: string
  mine: boolean
  groups: CommunityGroup[]
  createdAt: string
  updatedAt: string
}

export const communityStore = new PersistedStore<Community[]>('communities', () => [], (raw) =>
  Array.isArray(raw) ? (raw as Community[]) : [],
)

function communityPhones(community: Community): string[] {
  const phones = new Set<string>()
  community.groups.forEach((group) => conversationPhones(group.id).forEach((phone) => phones.add(phone)))
  return [...phones]
}

export function communityMemberPhones(community: Community): string[] {
  return communityPhones(community)
}

function broadcastCommunity(community: Community): void {
  void sendKx(communityPhones(community), 'community_sync', {
    id: community.id,
    name: community.name,
    description: community.description,
    ownerPhone: community.ownerPhone,
    ownerName: community.ownerName,
    groups: community.groups,
    createdAt: community.createdAt,
    updatedAt: community.updatedAt,
  })
}

export async function createCommunity(input: {
  name: string
  description: string
  groupIds: string[]
  announcementMembers: string[]
}): Promise<Community> {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  const name = input.name.trim()
  if (!name) throw new Error('empty')
  const groups: CommunityGroup[] = []
  input.groupIds.forEach((id) => {
    const conversation = app.conversations.find((item) => item.id === id && item.isGroup)
    if (conversation) groups.push({ id: conversation.id, name: conversation.name })
  })
  if (input.announcementMembers.length > 0) {
    const created = await app.createGroup(`${name} · Duyurular`, '', input.announcementMembers)
    if (created) groups.unshift({ id: created, name: `${name} · Duyurular` })
  }
  if (groups.length === 0) throw new Error('no_groups')
  const now = new Date().toISOString()
  const community: Community = {
    id: uuid(),
    name,
    description: input.description.trim().slice(0, 300),
    ownerPhone: ownPhoneNow(),
    ownerName: ownName(),
    mine: true,
    groups,
    createdAt: now,
    updatedAt: now,
  }
  communityStore.set((previous) => [community, ...previous])
  broadcastCommunity(community)
  return community
}

export async function addSubGroup(communityId: string, name: string, memberIds: string[]): Promise<void> {
  const app = getKxApp()
  const community = communityStore.get().find((item) => item.id === communityId && item.mine)
  if (!app || !community) throw new Error('not_owner')
  const trimmed = name.trim()
  if (!trimmed) throw new Error('empty')
  const id = await app.createGroup(trimmed, '', memberIds)
  if (!id) throw new Error('create_failed')
  attachGroup(communityId, { id, name: trimmed })
}

export function attachGroup(communityId: string, group: CommunityGroup): void {
  const community = communityStore.get().find((item) => item.id === communityId && item.mine)
  if (!community || community.groups.some((item) => item.id === group.id)) return
  const updated: Community = { ...community, groups: [...community.groups, group], updatedAt: new Date().toISOString() }
  communityStore.set((previous) => previous.map((item) => (item.id === communityId ? updated : item)))
  broadcastCommunity(updated)
}

export function detachGroup(communityId: string, groupId: string): void {
  const community = communityStore.get().find((item) => item.id === communityId && item.mine)
  if (!community) return
  const updated: Community = {
    ...community,
    groups: community.groups.filter((item) => item.id !== groupId),
    updatedAt: new Date().toISOString(),
  }
  communityStore.set((previous) => previous.map((item) => (item.id === communityId ? updated : item)))
  broadcastCommunity(updated)
}

export function leaveCommunity(communityId: string): void {
  const community = communityStore.get().find((item) => item.id === communityId)
  if (!community) return
  communityStore.set((previous) => previous.filter((item) => item.id !== communityId))
  if (community.mine) void sendKx(communityPhones(community), 'community_deleted', { id: communityId })
}

/** Topluluktaki bir alt gruba katılma isteği; topluluk sahibi onaylar. */
export function requestJoinGroup(communityId: string, groupId: string): void {
  const community = communityStore.get().find((item) => item.id === communityId)
  if (!community) return
  void sendKx([community.ownerPhone], 'community_join', { communityId, groupId, name: ownName() })
}

/* ========================================================================== */
/* Paket işleyicileri                                                          */
/* ========================================================================== */

function ownerOk(envelopePhone: string, claimedPhone: string): boolean {
  return Boolean(envelopePhone) && samePhone(envelopePhone, claimedPhone)
}

export function registerUpdateHandlers(): () => void {
  const offs: Array<() => void> = []

  offs.push(
    registerKxHandler('status_post', (data, envelope) => {
      if (!data?.id) return
      const expiresAt = String(data.expiresAt ?? '')
      if (!expiresAt || Date.parse(expiresAt) <= Date.now() || Date.parse(expiresAt) > Date.now() + DAY_MS + 60_000) return
      if (statusStore.get().some((item) => item.id === String(data.id))) return
      const kind: StatusKind = data.kind === 'image' || data.kind === 'video' ? data.kind : 'text'
      const item: StatusItem = {
        id: String(data.id),
        ownerPhone: envelope.from.phone,
        ownerName: envelope.from.name || envelope.from.phone,
        mine: false,
        kind,
        text: String(data.text ?? '').slice(0, 700),
        bg: String(data.bg ?? ''),
        caption: String(data.caption ?? '').slice(0, 300),
        mime: String(data.mime ?? ''),
        size: Number(data.size ?? 0),
        mediaReady: kind === 'text',
        createdAt: String(data.createdAt ?? new Date().toISOString()),
        expiresAt,
        viewers: [],
        viewed: false,
        audience: [],
      }
      statusStore.set((previous) => [item, ...previous])
    }),
    registerKxHandler('status_view', (data, envelope) => {
      const id = String(data?.id ?? '')
      if (!id) return
      statusStore.set((previous) =>
        previous.map((item) => {
          if (item.id !== id || !item.mine) return item
          if (item.viewers.some((viewer) => samePhone(viewer.phone, envelope.from.phone))) return item
          const viewer: StatusViewer = {
            phone: envelope.from.phone,
            name: nameForPhone(envelope.from.phone, envelope.from.name),
            at: new Date().toISOString(),
          }
          return { ...item, viewers: [...item.viewers, viewer] }
        }),
      )
    }),
    registerKxHandler('status_delete', (data, envelope) => {
      const id = String(data?.id ?? '')
      const target = statusStore.get().find((item) => item.id === id && !item.mine && samePhone(item.ownerPhone, envelope.from.phone))
      if (!target) return
      statusStore.set((previous) => previous.filter((item) => item.id !== id))
      void deleteKxBlob(statusMediaKey(id))
    }),
    registerKxBlobHandler('status', (blob, meta, envelope) => {
      const id = String(meta.statusId ?? '')
      const target = statusStore.get().find((item) => item.id === id && !item.mine && samePhone(item.ownerPhone, envelope.from.phone))
      if (!target) return
      void putKxBlob(statusMediaKey(id), blob).then(() => {
        statusStore.set((previous) => previous.map((item) => (item.id === id ? { ...item, mediaReady: true } : item)))
      })
    }),

    registerKxHandler('channel_follow', (data, envelope) => {
      const id = String(data?.id ?? '')
      const channel = channelStore.get().find((item) => item.id === id && item.mine)
      if (!channel) return
      const follower: ChannelFollower = {
        phone: envelope.from.phone,
        name: nameForPhone(envelope.from.phone, String(data?.name ?? envelope.from.name)),
        at: new Date().toISOString(),
      }
      patchChannel(id, (item) =>
        item.followers.some((entry) => samePhone(entry.phone, follower.phone))
          ? item
          : { ...item, followers: [...item.followers, follower] },
      )
      void sendKx([follower.phone], 'channel_state', {
        id,
        name: channel.name,
        description: channel.description,
        ownerName: channel.ownerName,
        posts: channel.posts.slice(-15).map((post) => ({ ...post, hasMedia: false, mediaReady: true })),
      })
    }),
    registerKxHandler('channel_state', (data, envelope) => {
      const id = String(data?.id ?? '')
      const channel = channelStore.get().find((item) => item.id === id && !item.mine)
      if (!channel || !samePhone(channel.ownerPhone, envelope.from.phone)) return
      const incoming: ChannelPost[] = Array.isArray(data.posts)
        ? data.posts.map((post: any) => ({
            id: String(post.id),
            text: String(post.text ?? ''),
            createdAt: String(post.createdAt ?? new Date().toISOString()),
            mime: '',
            hasMedia: false,
            mediaReady: true,
          }))
        : []
      patchChannel(id, (item) => {
        const known = new Set(item.posts.map((post) => post.id))
        const merged = [...item.posts, ...incoming.filter((post) => !known.has(post.id))]
          .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
          .slice(-MAX_CHANNEL_POSTS)
        return {
          ...item,
          name: String(data.name ?? item.name),
          description: String(data.description ?? item.description),
          ownerName: String(data.ownerName ?? item.ownerName),
          posts: merged,
        }
      })
    }),
    registerKxHandler('channel_post', (data, envelope) => {
      const id = String(data?.channelId ?? '')
      const channel = channelStore.get().find((item) => item.id === id && !item.mine && item.following)
      if (!channel || !samePhone(channel.ownerPhone, envelope.from.phone) || !data?.post?.id) return
      const post: ChannelPost = {
        id: String(data.post.id),
        text: String(data.post.text ?? ''),
        createdAt: String(data.post.createdAt ?? new Date().toISOString()),
        mime: String(data.post.mime ?? ''),
        hasMedia: Boolean(data.post.hasMedia),
        mediaReady: !data.post.hasMedia,
      }
      patchChannel(id, (item) =>
        item.posts.some((entry) => entry.id === post.id)
          ? item
          : { ...item, posts: [...item.posts, post].slice(-MAX_CHANNEL_POSTS), unread: item.unread + 1 },
      )
    }),
    registerKxBlobHandler('channel', (blob, meta, envelope) => {
      const channelId = String(meta.channelId ?? '')
      const postId = String(meta.postId ?? '')
      const channel = channelStore.get().find((item) => item.id === channelId && !item.mine)
      if (!channel || !samePhone(channel.ownerPhone, envelope.from.phone)) return
      void putKxBlob(channelMediaKey(postId), blob).then(() => {
        patchChannel(channelId, (item) => ({
          ...item,
          posts: item.posts.map((post) => (post.id === postId ? { ...post, mediaReady: true } : post)),
        }))
      })
    }),
    registerKxHandler('channel_unfollow', (data, envelope) => {
      const id = String(data?.id ?? '')
      patchChannel(id, (item) =>
        item.mine ? { ...item, followers: item.followers.filter((entry) => !samePhone(entry.phone, envelope.from.phone)) } : item,
      )
    }),
    registerKxHandler('channel_deleted', (data, envelope) => {
      const id = String(data?.id ?? '')
      const channel = channelStore.get().find((item) => item.id === id && !item.mine)
      if (!channel || !samePhone(channel.ownerPhone, envelope.from.phone)) return
      channelStore.set((previous) => previous.filter((item) => item.id !== id))
      channel.posts.forEach((post) => void deleteKxBlob(channelMediaKey(post.id)))
    }),
    registerKxHandler('channel_announce', (data, envelope) => {
      const id = String(data?.id ?? '')
      if (!id || !ownerOk(envelope.from.phone, String(data?.ownerPhone ?? envelope.from.phone))) return
      if (channelStore.get().some((item) => item.id === id)) return
      channelStore.set((previous) => [
        {
          id,
          name: String(data.name ?? ''),
          description: String(data.description ?? ''),
          ownerPhone: envelope.from.phone,
          ownerName: String(data.ownerName ?? envelope.from.name),
          mine: false,
          following: false,
          discovered: true,
          followers: [],
          createdAt: new Date().toISOString(),
          posts: [],
          unread: 0,
        },
        ...previous,
      ])
    }),

    registerKxHandler('community_sync', (data, envelope) => {
      const id = String(data?.id ?? '')
      if (!id || !ownerOk(envelope.from.phone, String(data?.ownerPhone ?? ''))) return
      const groups: CommunityGroup[] = Array.isArray(data.groups)
        ? data.groups.map((group: any) => ({ id: String(group.id), name: String(group.name ?? '') }))
        : []
      const next: Community = {
        id,
        name: String(data.name ?? ''),
        description: String(data.description ?? ''),
        ownerPhone: envelope.from.phone,
        ownerName: String(data.ownerName ?? envelope.from.name),
        mine: false,
        groups,
        createdAt: String(data.createdAt ?? new Date().toISOString()),
        updatedAt: String(data.updatedAt ?? new Date().toISOString()),
      }
      communityStore.set((previous) =>
        previous.some((item) => item.id === id)
          ? previous.map((item) => (item.id === id && !item.mine ? next : item))
          : [next, ...previous],
      )
    }),
    registerKxHandler('community_deleted', (data, envelope) => {
      const id = String(data?.id ?? '')
      const community = communityStore.get().find((item) => item.id === id && !item.mine)
      if (!community || !samePhone(community.ownerPhone, envelope.from.phone)) return
      communityStore.set((previous) => previous.filter((item) => item.id !== id))
    }),
    registerKxHandler('community_join', (data, envelope) => {
      const app = getKxApp()
      const community = communityStore.get().find((item) => item.id === String(data?.communityId ?? '') && item.mine)
      const group = community?.groups.find((item) => item.id === String(data?.groupId ?? ''))
      if (!app?.me || !community || !group) return
      // Yalnızca zaten topluluğun bir grubunda olan kişiler diğer gruplara katılabilir.
      const requester = envelope.from.phone
      const allowed = communityPhones(community).some((phone) => samePhone(phone, requester))
      if (!allowed) return
      const name = nameForPhone(requester, String(data?.name ?? envelope.from.name))
      void (async () => {
        const userId = ensureLocalContactUser({ name, phone: requester })
        await app.addMember(group.id, userId).catch(() => undefined)
        await app.refresh()
        await app.sendMessage(group.id, { body: `${name} · ${community.name}`, kind: 'system' }).catch(() => undefined)
        broadcastCommunity(community)
      })()
    }),
  )

  return () => offs.forEach((off) => off())
}

/** Güncellemeler sekmesindeki okunmamış sayısı (izlenmemiş durum + okunmamış kanal gönderisi). */
export function updatesBadgeCount(statuses: StatusItem[], channels: Channel[]): number {
  const unseen = statuses.filter((item) => !item.mine && !item.viewed).length
  const unread = channels.reduce((sum, channel) => sum + channel.unread, 0)
  return unseen + unread
}

/** Kendi anahtarım için yardımcı: izleyici/oy gibi listelerde "ben" kontrolü. */
export function isOwnKey(key: string): boolean {
  return Boolean(key) && key === ownKey()
}
