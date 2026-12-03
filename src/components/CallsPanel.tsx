import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDownLeft, ArrowUpRight, Link2, Phone, PhoneMissed, Trash2, Video } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { useCall } from '../lib/CallContext'
import type { CallLogEntry } from '../lib/callHistory'
import { cn, formatDateTime } from '../lib/utils'
import { CallLinkSheet } from './kx/CallLinkSheet'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  /** Alt sekme olarak gösterilirken geri okunu gizler. */
  embedded?: boolean
  /** Dışarıdan (derin bağlantı) gelen arama bağlantısı. */
  incomingLink?: string
  onLinkHandled?: () => void
}

function directionLabel(entry: CallLogEntry, t: (key: string) => string): string {
  if (entry.direction === 'outgoing') return t('calls.outgoing')
  if (entry.outcome === 'missed') return t('calls.missed')
  if (entry.outcome === 'declined') return t('calls.declined')
  if (entry.outcome === 'cancelled') return t('calls.cancelled')
  return t('calls.incoming')
}

function durationLabel(seconds: number): string {
  if (!seconds || seconds < 1) return '00:00'
  const mins = Math.floor(seconds / 60)
  const secs = seconds % 60
  const hours = Math.floor(mins / 60)
  const pad = (value: number) => value.toString().padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(mins % 60)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`
}

export function CallsPanel({ open, onClose, embedded = false, incomingLink, onLinkHandled }: Props) {
  const { t } = useTranslation()
  const { conversations, setActiveId } = useApp()
  const { callHistory, removeCallHistoryEntry, clearCallHistory, startCall, startDirectCall } = useCall()
  const { show } = useToast()
  const [linkOpen, setLinkOpen] = useState(false)
  const [filter, setFilter] = useState<'all' | 'missed'>('all')

  const rows = useMemo(
    () =>
      [...callHistory]
        .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime())
        .filter((entry) => filter === 'all' || (entry.direction === 'incoming' && (entry.outcome === 'missed' || entry.outcome === 'declined'))),
    [callHistory, filter],
  )

  if (!open) return null

  const redial = async (entry: CallLogEntry, kind = entry.kind) => {
    const conversation = conversations.find((item) => item.id === entry.conversationId)
    if (conversation) {
      setActiveId(conversation.id)
      onClose()
      await startCall(conversation.id, kind)
      return
    }
    if (entry.peerId && !entry.peerId.startsWith('link:')) {
      await startDirectCall(entry.peerId, kind, entry.peerName, entry.peerPhone)
    }
  }

  const remove = (entry: CallLogEntry) => {
    removeCallHistoryEntry(entry.id)
    show(t('calls.deleted'), 'success')
  }

  return (
    <div className="flex h-full flex-col bg-surface" data-testid="calls-panel">
      <div className="safe-top sticky top-0 z-10 border-b border-line bg-surface px-4 pb-3 pt-4">
        <div className="flex items-center gap-3">
          {!embedded && (
            <button type="button" className="icon-btn md:hidden" onClick={onClose} aria-label={t('common.close')}>
              ←
            </button>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-bold">{t('calls.title')}</h2>
            <p className="truncate text-xs text-muted">{t('calls.subtitle')}</p>
          </div>
          <button
            type="button"
            className="btn-primary shrink-0 px-3 py-2 text-xs"
            onClick={() => setLinkOpen(true)}
            data-testid="call-link-open"
          >
            <Link2 className="h-4 w-4" />
            {t('kx.callLink.button')}
          </button>
          {rows.length > 0 && filter === 'all' && (
            <button
              type="button"
              className="icon-btn shrink-0 text-rose-500 hover:text-rose-600"
              aria-label={t('calls.clear')}
              title={t('calls.clear')}
              onClick={() => {
                if (window.confirm(t('calls.confirmClear'))) {
                  clearCallHistory()
                  show(t('calls.cleared'), 'success')
                }
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="mt-3 flex gap-1.5">
          {(['all', 'missed'] as const).map((value) => (
            <button
              key={value}
              type="button"
              data-testid={`calls-filter-${value}`}
              onClick={() => setFilter(value)}
              className={cn(
                'rounded-full border px-3.5 py-1.5 text-xs font-semibold transition',
                filter === value ? 'border-brand bg-brand text-white' : 'border-line text-muted hover:bg-hoverbg',
              )}
            >
              {t(value === 'all' ? 'kx.filters.all' : 'calls.missed')}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl">
          {rows.length === 0 ? (
            <div className="flex flex-col items-center px-8 py-20 text-center">
              <Phone className="mb-4 h-12 w-12 text-brand/50" />
              <p className="text-sm font-semibold">{t('calls.emptyTitle')}</p>
              <p className="mt-2 max-w-xs text-xs leading-5 text-muted">{t('calls.emptyDesc')}</p>
            </div>
          ) : (
            rows.map((entry) => {
              const missed = entry.direction === 'incoming' && (entry.outcome === 'missed' || entry.outcome === 'declined')
              const DirectionIcon = missed ? PhoneMissed : entry.direction === 'incoming' ? ArrowDownLeft : ArrowUpRight
              const KindIcon = entry.kind === 'video' ? Video : Phone
              const callable = !entry.peerId.startsWith('link:')
              return (
                <div key={entry.id} className="group flex items-center gap-2 border-b border-line/70 px-4 py-3 transition hover:bg-hoverbg" data-testid="call-row">
                  <button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => void redial(entry)}>
                    <span
                      className={cn(
                        'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
                        missed ? 'bg-rose-500/10 text-rose-500' : 'bg-brand/10 text-brand',
                      )}
                    >
                      <DirectionIcon className="h-5 w-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className={cn('truncate text-sm font-semibold', missed && 'text-rose-500')}>{entry.peerName || entry.peerPhone || t('calls.unknown')}</span>
                        <KindIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                        <span>{directionLabel(entry, t)}</span>
                        <span>·</span>
                        <span>{t(entry.kind === 'video' ? 'calls.video' : 'calls.audio')}</span>
                        <span>·</span>
                        <span>{formatDateTime(entry.startedAt)}</span>
                        {entry.outcome === 'answered' && (
                          <>
                            <span>·</span>
                            <span>{durationLabel(entry.durationSeconds)}</span>
                          </>
                        )}
                      </span>
                      {entry.peerPhone && entry.peerName && entry.peerPhone !== entry.peerName && (
                        <span className="mt-0.5 block truncate text-[11px] text-muted">{entry.peerPhone}</span>
                      )}
                    </span>
                  </button>
                  {callable && (
                    <>
                      <button
                        type="button"
                        className="icon-btn shrink-0 text-emerald-500"
                        onClick={() => void redial(entry, 'audio')}
                        aria-label={t('call.startAudio')}
                        title={t('call.startAudio')}
                        data-testid="call-again-audio"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn shrink-0 text-brand"
                        onClick={() => void redial(entry, 'video')}
                        aria-label={t('call.startVideo')}
                        title={t('call.startVideo')}
                        data-testid="call-again-video"
                      >
                        <Video className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="icon-btn shrink-0 text-muted hover:text-rose-500"
                    onClick={() => remove(entry)}
                    aria-label={t('calls.delete')}
                    title={t('calls.delete')}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )
            })
          )}
        </div>
      </div>

      <CallLinkSheet
        open={linkOpen || Boolean(incomingLink)}
        initialLink={incomingLink}
        onClose={() => {
          setLinkOpen(false)
          onLinkHandled?.()
        }}
      />
    </div>
  )
}
