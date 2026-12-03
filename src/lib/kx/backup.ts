import { storeIncomingMedia } from '../localBackend'
import { isStoredPath, resolveMediaUrl } from '../mediaUrl'
import { supabase } from '../supabase'
import { uuid } from '../utils'
import { chatMetaStore } from './chatMeta'
import { getKxApp, ownPhoneNow } from './env'
import { prefsStore } from './prefs'

export const BACKUP_FORMAT = 'kaytom-chat-backup'
const MAX_MEDIA_BYTES = 2 * 1024 * 1024
const MAX_TOTAL_MEDIA_BYTES = 40 * 1024 * 1024

interface BackupFile {
  format: typeof BACKUP_FORMAT
  version: 1
  createdAt: string
  owner: { id: string; phone: string; name: string }
  tables: {
    profiles: Record<string, unknown>[]
    conversations: Record<string, unknown>[]
    members: Record<string, unknown>[]
    messages: Record<string, unknown>[]
    contacts: Record<string, unknown>[]
  }
  chatMeta: unknown
  prefs: unknown
  /** Mesaj kimliği -> veri URL'si (yalnızca "medya dahil" yedeğinde). */
  media: Record<string, { name: string; mime: string; dataUrl: string }>
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('read_failed'))
    reader.readAsDataURL(blob)
  })
}

export async function createBackup(includeMedia: boolean): Promise<{ file: File; messages: number; media: number }> {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  const me = app.me
  const memberIds = new Set<string>([me.id])
  app.conversations.forEach((conversation) => conversation.memberIds.forEach((id) => memberIds.add(id)))
  const media: BackupFile['media'] = {}
  let totalMedia = 0
  if (includeMedia) {
    for (const message of app.messages) {
      const attachment = message.attachment
      if (!attachment || message.deleted || attachment.size > MAX_MEDIA_BYTES || totalMedia > MAX_TOTAL_MEDIA_BYTES) continue
      try {
        const url = isStoredPath(attachment.url) ? await resolveMediaUrl(attachment.url) : attachment.url
        if (!url) continue
        const blob = await (await fetch(url)).blob()
        media[message.id] = { name: attachment.name, mime: attachment.mime, dataUrl: await blobToDataUrl(blob) }
        totalMedia += blob.size
      } catch {
        /* erişilemeyen medya yedeğe eklenmez */
      }
    }
  }
  const backup: BackupFile = {
    format: BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    owner: { id: me.id, phone: ownPhoneNow(), name: me.displayName },
    tables: {
      profiles: app.users
        .filter((user) => memberIds.has(user.id))
        .map((user) => ({
          id: user.id,
          email: user.email,
          display_name: user.displayName,
          avatar_url: user.avatarUrl.length < 60_000 ? user.avatarUrl : '',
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
        avatar_url: conversation.avatarUrl.length < 60_000 ? conversation.avatarUrl : '',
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
      messages: app.messages
        .filter((message) => !message.deletedFor?.includes(me.id))
        .map((message) => ({
          id: message.id,
          conversation_id: message.conversationId,
          sender_id: message.senderId,
          body: message.body,
          kind: message.kind,
          attachment: message.attachment ? { ...message.attachment, url: media[message.id] ? '' : message.attachment.url } : null,
          duration: message.duration ?? null,
          location: message.location ?? null,
          reply_to: message.replyTo ?? null,
          created_at: message.createdAt,
          deleted: message.deleted,
          deleted_for: message.deletedFor ?? [],
          meta: message.meta ?? null,
        })),
      contacts: app.contacts.map((contact) => ({
        id: contact.id,
        user_id: me.id,
        name: contact.name,
        phone: contact.phone,
        email: contact.email,
        avatar_url: contact.avatarUrl.length < 60_000 ? contact.avatarUrl : '',
        source: contact.source,
        user_ref: contact.userId ?? null,
        created_at: contact.createdAt,
      })),
    },
    chatMeta: chatMetaStore.get(),
    prefs: { chats: prefsStore.get().chats, notifications: prefsStore.get().notifications },
    media,
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const file = new File([JSON.stringify(backup)], `kaytom-yedek-${stamp}.json`, { type: 'application/json' })
  return { file, messages: backup.tables.messages.length, media: Object.keys(media).length }
}

function swapId(value: unknown, from: string, to: string): unknown {
  return value === from ? to : value
}

export async function restoreBackup(file: File): Promise<{ conversations: number; messages: number; contacts: number }> {
  const app = getKxApp()
  if (!app?.me) throw new Error('auth_required')
  let parsed: BackupFile
  try {
    parsed = JSON.parse(await file.text()) as BackupFile
  } catch {
    throw new Error('invalid_backup')
  }
  if (parsed?.format !== BACKUP_FORMAT || parsed.version !== 1 || !parsed.tables) throw new Error('invalid_backup')
  const oldMe = String(parsed.owner?.id ?? '')
  const newMe = app.me.id
  const remap = (row: Record<string, unknown>, keys: string[]) => {
    if (!oldMe || oldMe === newMe) return row
    const next = { ...row }
    keys.forEach((key) => {
      next[key] = swapId(next[key], oldMe, newMe)
    })
    return next
  }
  const tables = parsed.tables
  const upsert = async (table: string, rows: Record<string, unknown>[], onConflict?: string) => {
    if (rows.length === 0) return
    const { error } = await supabase.from(table as never).upsert(rows, onConflict ? { onConflict } : undefined)
    if (error) throw new Error('restore_failed')
  }
  await upsert('profiles', tables.profiles.filter((row) => row.id !== oldMe || oldMe === newMe))
  await upsert('conversations', tables.conversations.map((row) => remap(row, ['created_by'])))
  await upsert('conversation_members', tables.members.map((row) => remap(row, ['user_id'])), 'conversation_id,user_id')
  await upsert('contacts', tables.contacts.map((row) => remap(row, ['user_id'])))

  const media = parsed.media ?? {}
  const messages: Record<string, unknown>[] = []
  for (const row of tables.messages) {
    const next = remap(row, ['sender_id']) as Record<string, any>
    const stored = media[String(next.id)]
    if (stored && next.attachment) {
      try {
        const blob = await (await fetch(stored.dataUrl)).blob()
        const safe = stored.name.replace(/[^\w.\-]+/g, '_').slice(0, 100) || 'file'
        const path = await storeIncomingMedia(`restored/${uuid()}/${safe}`, blob)
        next.attachment = { ...next.attachment, url: path }
      } catch {
        next.attachment = null
      }
    }
    messages.push(next)
  }
  await upsert('messages', messages)

  if (parsed.chatMeta && typeof parsed.chatMeta === 'object') {
    chatMetaStore.set((previous) => ({ ...(parsed.chatMeta as Record<string, never>), ...previous }))
  }
  await app.refresh()
  return { conversations: tables.conversations.length, messages: messages.length, contacts: tables.contacts.length }
}
