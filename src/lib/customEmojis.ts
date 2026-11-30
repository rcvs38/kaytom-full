import { CUSTOM_EMOJI_DATA } from './customEmojiData'

export interface CustomEmoji {
  packId: string
  packLabel: string
  id: string
  file: string
  name: string
  token: string
  src: string
}

export interface CustomEmojiPack {
  id: string
  label: string
  emojis: CustomEmoji[]
}

const baseUrl = import.meta.env.BASE_URL || './'

function assetUrl(packId: string, file: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${base}emojis/${encodeURIComponent(packId)}/${encodeURIComponent(file)}`
}

function readableName(file: string): string {
  return file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim()
}

export const CUSTOM_EMOJI_PACKS: CustomEmojiPack[] = CUSTOM_EMOJI_DATA.map((pack) => ({
  id: pack.id,
  label: pack.label,
  emojis: pack.entries.map((entry) => ({
    packId: pack.id,
    packLabel: pack.label,
    id: entry.id,
    file: entry.file,
    name: readableName(entry.file),
    token: `:${pack.id}/${entry.id}:`,
    src: assetUrl(pack.id, entry.file),
  })),
}))

export const CUSTOM_EMOJI_ITEMS: CustomEmoji[] = CUSTOM_EMOJI_PACKS.flatMap((pack) => pack.emojis)

const byToken = new Map(CUSTOM_EMOJI_ITEMS.map((emoji) => [emoji.token.toLocaleLowerCase('en'), emoji]))

const TOKEN_PATTERN = ':([a-z0-9_-]+)/([a-z0-9_-]+):'

export type CustomEmojiPart =
  | { type: 'text'; value: string }
  | { type: 'emoji'; emoji: CustomEmoji }

export function customEmojiForToken(token: string): CustomEmoji | undefined {
  return byToken.get(token.toLocaleLowerCase('en'))
}

/** Metni normal parçalara ve bilinen özel emoji belirteçlerine ayırır. */
export function splitCustomEmojiText(value: string): CustomEmojiPart[] {
  if (!value) return [{ type: 'text', value: '' }]
  const parts: CustomEmojiPart[] = []
  const regex = new RegExp(TOKEN_PATTERN, 'gi')
  let lastIndex = 0
  for (const match of value.matchAll(regex)) {
    const emoji = customEmojiForToken(match[0])
    if (!emoji || match.index === undefined) continue
    if (match.index > lastIndex) parts.push({ type: 'text', value: value.slice(lastIndex, match.index) })
    parts.push({ type: 'emoji', emoji })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < value.length) parts.push({ type: 'text', value: value.slice(lastIndex) })
  return parts.length > 0 ? parts : [{ type: 'text', value }]
}

/** Sohbet listesi gibi düz metin alanlarında belirteçleri ayıklar. */
export function stripCustomEmojiTokens(value: string): string {
  return value.replace(new RegExp(TOKEN_PATTERN, 'gi'), '')
}

export function isOnlyCustomEmoji(value: string): boolean {
  const parts = splitCustomEmojiText(value)
  return parts.some((part) => part.type === 'emoji')
    && parts.every((part) => part.type === 'emoji' || part.value.trim() === '')
}
