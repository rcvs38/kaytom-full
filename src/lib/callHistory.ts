import type { CallKind } from './types'

export type CallLogDirection = 'incoming' | 'outgoing'
export type CallLogOutcome = 'answered' | 'missed' | 'declined' | 'cancelled'

/** Arama geçmişinde gösterilen tek bir arama kaydı. */
export interface CallLogEntry {
  /** Arama kimliği; aynı arama için tekrar kayıt oluşmasını engeller. */
  id: string
  /** Kaydı oluşturan cihaz sahibi. Farklı hesapların kayıtları karışmasın. */
  ownerId: string
  /** Tekrar aramada kullanılacak karşı taraf kimliği. */
  peerId: string
  peerName: string
  peerPhone: string
  conversationId: string
  direction: CallLogDirection
  outcome: CallLogOutcome
  kind: CallKind
  /** Aramanın başladığı (çalmaya başladığı) an. */
  startedAt: string
  /** Aramanın cevaplandığı an; süre hesabı için. */
  answeredAt?: string
  endedAt?: string
  durationSeconds: number
}

export const CALL_HISTORY_KEY = 'kaytom_call_history_v1'
const MAX_ENTRIES = 400

function isEntry(value: unknown): value is CallLogEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<CallLogEntry>
  return (
    typeof entry.id === 'string' &&
    typeof entry.ownerId === 'string' &&
    typeof entry.peerId === 'string' &&
    (entry.direction === 'incoming' || entry.direction === 'outgoing') &&
    (entry.kind === 'audio' || entry.kind === 'video') &&
    typeof entry.startedAt === 'string'
  )
}

function normalize(entry: CallLogEntry): CallLogEntry {
  return {
    ...entry,
    peerName: entry.peerName || entry.peerPhone || '',
    peerPhone: entry.peerPhone || '',
    conversationId: entry.conversationId || '',
    outcome: entry.outcome || 'cancelled',
    durationSeconds: Number.isFinite(entry.durationSeconds) ? Math.max(0, Math.round(entry.durationSeconds)) : 0,
  }
}

export function loadCallHistory(ownerId?: string): CallLogEntry[] {
  try {
    const raw = localStorage.getItem(CALL_HISTORY_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(isEntry)
      .map(normalize)
      .filter((entry) => !ownerId || entry.ownerId === ownerId)
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, MAX_ENTRIES)
  } catch {
    return []
  }
}

/** Tüm hesapların kayıtlarını koruyarak yalnızca verilen listeyi günceller. */
export function persistCallHistory(entries: CallLogEntry[], ownerId?: string) {
  try {
    const others = ownerId ? loadCallHistory().filter((entry) => entry.ownerId !== ownerId) : []
    const next = [...entries, ...others]
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
      .slice(0, MAX_ENTRIES)
    localStorage.setItem(CALL_HISTORY_KEY, JSON.stringify(next))
  } catch {
    /* depolama kullanılamıyorsa arama geçmişi yalnızca bellekte kalır */
  }
}
