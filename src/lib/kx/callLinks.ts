import type { CallKind } from '../types'
import { uuid } from '../utils'
import { ownName, ownPhoneNow } from './env'
import { PersistedStore } from './store'

const LINK_PREFIX = 'kaytom://call/'
const LEGACY_PREFIX = 'KAYTOM:CALL:v1:'

/** Kendi oluşturduğum arama bağlantıları (harici katılım odası). */
export interface CallLinkRecord {
  /** Oda kimliği = arama kimliği. */
  id: string
  kind: CallKind
  title: string
  createdAt: string
  /** Bağlantıyla katılan kişi sayısı (bu cihazda sayılan). */
  joined: number
  revoked: boolean
}

export interface CallLinkInfo {
  id: string
  kind: CallKind
  hostPhone: string
  hostName: string
  title: string
}

export const callLinkStore = new PersistedStore<CallLinkRecord[]>('calllinks', () => [], (raw) =>
  Array.isArray(raw) ? (raw as CallLinkRecord[]) : [],
)

function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(value: string): string {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
  const binary = atob(padded)
  return new TextDecoder().decode(Uint8Array.from(binary, (character) => character.charCodeAt(0)))
}

export function createCallLink(kind: CallKind, title = ''): CallLinkRecord {
  const record: CallLinkRecord = {
    id: uuid(),
    kind,
    title: title.trim().slice(0, 60),
    createdAt: new Date().toISOString(),
    joined: 0,
    revoked: false,
  }
  callLinkStore.set((previous) => [record, ...previous].slice(0, 50))
  return record
}

export function revokeCallLink(id: string): void {
  callLinkStore.set((previous) => previous.map((item) => (item.id === id ? { ...item, revoked: true } : item)))
}

export function removeCallLink(id: string): void {
  callLinkStore.set((previous) => previous.filter((item) => item.id !== id))
}

export function isOwnActiveCallLink(id: string): boolean {
  return callLinkStore.get().some((item) => item.id === id && !item.revoked)
}

export function noteLinkJoin(id: string): void {
  callLinkStore.set((previous) => previous.map((item) => (item.id === id ? { ...item, joined: item.joined + 1 } : item)))
}

/** Paylaşılabilir bağlantı: `kaytom://call/<kodlanmış bilgi>`. */
export function buildCallLink(record: CallLinkRecord): string {
  const payload = JSON.stringify({ i: record.id, k: record.kind, p: ownPhoneNow(), n: ownName(), t: record.title })
  return `${LINK_PREFIX}${toBase64Url(payload)}`
}

export function parseCallLink(value: string): CallLinkInfo | null {
  try {
    const trimmed = value.trim()
    let encoded = trimmed
    if (trimmed.toLowerCase().startsWith(LINK_PREFIX)) encoded = trimmed.slice(LINK_PREFIX.length)
    else if (trimmed.startsWith(LEGACY_PREFIX)) encoded = trimmed.slice(LEGACY_PREFIX.length)
    else {
      const match = /\/call\/([A-Za-z0-9_-]+)/.exec(trimmed)
      if (match) encoded = match[1]
    }
    const parsed = JSON.parse(fromBase64Url(encoded.split(/[?#\s]/)[0])) as { i?: string; k?: string; p?: string; n?: string; t?: string }
    if (!parsed.i || !parsed.p) return null
    return {
      id: String(parsed.i),
      kind: parsed.k === 'video' ? 'video' : 'audio',
      hostPhone: String(parsed.p),
      hostName: String(parsed.n ?? ''),
      title: String(parsed.t ?? ''),
    }
  } catch {
    return null
  }
}
