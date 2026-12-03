import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Check, CircleHelp, Clock, Download, EyeOff, MapPin, MessageCircle, Pause, Play, UserPlus, X } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { ownKey } from '../../../lib/kx/env'
import { useMediaUrl } from '../../../lib/mediaUrl'
import { shareFile } from '../../../lib/share'
import type { EventAnswer, Message } from '../../../lib/types'
import { cn, formatDuration } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { ViewOnceViewer } from './ViewOnceViewer'

/* -------------------------------------------------------------------------- */
/* Anket                                                                       */
/* -------------------------------------------------------------------------- */

export function PollMessage({ message, mine }: { message: Message; mine: boolean }) {
  const { t } = useTranslation()
  const { votePoll } = useApp()
  const [showVoters, setShowVoters] = useState(false)
  const poll = message.meta?.poll
  if (!poll) return null
  const key = ownKey()
  const mineVotes = poll.votes[key] ?? []
  const voterCount = Object.keys(poll.votes).length
  const counts = new Map<string, number>()
  Object.values(poll.votes).forEach((ids) => ids.forEach((id) => counts.set(id, (counts.get(id) ?? 0) + 1)))

  const toggle = (optionId: string) => {
    const has = mineVotes.includes(optionId)
    const next = poll.multi ? (has ? mineVotes.filter((id) => id !== optionId) : [...mineVotes, optionId]) : has ? [] : [optionId]
    void votePoll(message.id, next)
  }

  return (
    <div className="mb-1 min-w-[230px]" data-testid="poll-message">
      <p className="mb-0.5 flex items-center gap-1.5 text-[11px] font-semibold opacity-80">
        <span aria-hidden>📊</span> {t('kx.poll.title')} · {t(poll.multi ? 'kx.poll.multi' : 'kx.poll.single')}
      </p>
      <p className="message-text mb-2 text-[15px] font-semibold">{poll.question}</p>
      <div className="space-y-1.5">
        {poll.options.map((option) => {
          const count = counts.get(option.id) ?? 0
          const percent = voterCount > 0 ? Math.round((count / voterCount) * 100) : 0
          const selected = mineVotes.includes(option.id)
          return (
            <button
              key={option.id}
              type="button"
              data-testid="poll-option"
              onClick={() => toggle(option.id)}
              className={cn(
                'relative block w-full overflow-hidden rounded-xl border px-3 py-2 text-left text-sm transition',
                mine ? 'border-white/30 bg-white/10' : 'border-line bg-surface',
                selected && (mine ? 'border-white' : 'border-brand'),
              )}
            >
              <span
                className={cn('absolute inset-y-0 left-0 transition-all', mine ? 'bg-white/25' : 'bg-brand/20')}
                style={{ width: `${percent}%` }}
              />
              <span className="relative flex items-center gap-2">
                <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center border', poll.multi ? 'rounded' : 'rounded-full', selected ? (mine ? 'border-white bg-white text-brand' : 'border-brand bg-brand text-white') : 'border-current opacity-50')}>
                  {selected && <Check className="h-3 w-3" />}
                </span>
                <span className="min-w-0 flex-1 break-words">{option.text}</span>
                <span className="shrink-0 text-xs font-semibold tabular-nums" data-testid="poll-count">{count}</span>
              </span>
            </button>
          )
        })}
      </div>
      <button type="button" className="mt-2 text-[11px] underline opacity-80" onClick={() => setShowVoters((value) => !value)}>
        {t('kx.poll.totalVotes', { count: voterCount })}
      </button>
      {showVoters && (
        <div className="mt-1 space-y-1 rounded-lg bg-black/10 p-2 text-[11px]">
          {voterCount === 0 && <p>{t('kx.poll.noVotes')}</p>}
          {poll.options.map((option) => {
            const names = Object.entries(poll.votes)
              .filter(([, ids]) => ids.includes(option.id))
              .map(([voter]) => poll.voters[voter] ?? voter)
            if (names.length === 0) return null
            return (
              <p key={option.id}>
                <span className="font-semibold">{option.text}:</span> {names.join(', ')}
              </p>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Etkinlik                                                                    */
/* -------------------------------------------------------------------------- */

function toIcsDate(date: Date): string {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

function icsEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
}

export function eventIcs(message: Message): string {
  const event = message.meta?.event
  if (!event) return ''
  const start = new Date(event.start)
  const end = new Date(start.getTime() + 3_600_000)
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//KAYTOM//Event//TR',
    'BEGIN:VEVENT',
    `UID:${message.id}@kaytom`,
    `DTSTAMP:${toIcsDate(new Date())}`,
    `DTSTART:${toIcsDate(start)}`,
    `DTEND:${toIcsDate(end)}`,
    `SUMMARY:${icsEscape(event.title)}`,
    `LOCATION:${icsEscape(event.place)}`,
    `DESCRIPTION:${icsEscape(event.description)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n')
}

const ANSWERS: Array<{ id: EventAnswer; icon: typeof Check; key: string }> = [
  { id: 'going', icon: Check, key: 'kx.event.going' },
  { id: 'maybe', icon: CircleHelp, key: 'kx.event.maybe' },
  { id: 'no', icon: X, key: 'kx.event.no' },
]

export function EventMessage({ message, mine }: { message: Message; mine: boolean }) {
  const { t, i18n } = useTranslation()
  const { answerEvent } = useApp()
  const { show } = useToast()
  const [showList, setShowList] = useState(false)
  const event = message.meta?.event
  if (!event) return null
  const key = ownKey()
  const mineAnswer = event.rsvp[key]
  const start = new Date(event.start)
  const when = Number.isNaN(start.getTime())
    ? event.start
    : new Intl.DateTimeFormat(i18n.language, { dateStyle: 'full', timeStyle: 'short' }).format(start)
  const counts: Record<EventAnswer, number> = { going: 0, maybe: 0, no: 0 }
  Object.values(event.rsvp).forEach((answer) => {
    counts[answer] += 1
  })

  const addToCalendar = async () => {
    try {
      const file = new File([eventIcs(message)], `${event.title.replace(/[^\w-]+/g, '_').slice(0, 40) || 'event'}.ics`, { type: 'text/calendar' })
      await shareFile(file, event.title)
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  return (
    <div className="mb-1 min-w-[240px]" data-testid="event-message">
      <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold opacity-80">
        <CalendarDays className="h-3.5 w-3.5" /> {t('kx.event.title')}
      </p>
      <p className="message-text text-[15px] font-bold">{event.title}</p>
      <p className="mt-1 flex items-center gap-1.5 text-xs opacity-90">
        <Clock className="h-3.5 w-3.5 shrink-0" /> {when}
      </p>
      {event.place && (
        <p className="mt-0.5 flex items-center gap-1.5 text-xs opacity-90">
          <MapPin className="h-3.5 w-3.5 shrink-0" /> <span className="min-w-0 break-words">{event.place}</span>
        </p>
      )}
      {event.description && <p className="message-text mt-1.5 text-xs opacity-80">{event.description}</p>}
      <div className="mt-2.5 grid grid-cols-3 gap-1.5">
        {ANSWERS.map(({ id, icon: Icon, key: labelKey }) => (
          <button
            key={id}
            type="button"
            data-testid={`event-${id}`}
            onClick={() => void answerEvent(message.id, mineAnswer === id ? null : id)}
            className={cn(
              'flex flex-col items-center gap-0.5 rounded-xl border px-1 py-1.5 text-[11px] font-semibold transition',
              mine ? 'border-white/30 bg-white/10' : 'border-line bg-surface',
              mineAnswer === id && (mine ? 'border-white bg-white/30' : 'border-brand bg-brand/10 text-brand'),
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {t(labelKey)}
            <span className="tabular-nums opacity-80" data-testid={`event-count-${id}`}>{counts[id]}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-3">
        <button type="button" className="text-[11px] underline opacity-80" onClick={() => setShowList((value) => !value)}>
          {t('kx.event.attendees')}
        </button>
        <button type="button" className="flex items-center gap-1 text-[11px] underline opacity-80" onClick={() => void addToCalendar()} data-testid="event-calendar">
          <Download className="h-3 w-3" /> {t('kx.event.addCalendar')}
        </button>
      </div>
      {showList && (
        <div className="mt-1 space-y-1 rounded-lg bg-black/10 p-2 text-[11px]">
          {Object.keys(event.rsvp).length === 0 && <p>{t('kx.event.noResponses')}</p>}
          {ANSWERS.map(({ id, key: labelKey }) => {
            const names = Object.entries(event.rsvp)
              .filter(([, answer]) => answer === id)
              .map(([who]) => event.names[who] ?? who)
            if (names.length === 0) return null
            return (
              <p key={id}>
                <span className="font-semibold">{t(labelKey)}:</span> {names.join(', ')}
              </p>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Kişi kartı                                                                  */
/* -------------------------------------------------------------------------- */

export function ContactMessage({ message, mine }: { message: Message; mine: boolean }) {
  const { t } = useTranslation()
  const { addContact, startChatWithContact, setActiveId, contacts } = useApp()
  const { show } = useToast()
  const contact = message.meta?.contact
  if (!contact) return null
  const known = contacts.some((item) => item.phone && contact.phone && item.phone.replace(/\D/g, '') === contact.phone.replace(/\D/g, ''))

  const add = async () => {
    try {
      await addContact({ name: contact.name, phone: contact.phone, email: contact.email ?? '', source: 'manual' })
      show(t('kx.contactCard.added'), 'success')
    } catch {
      show(t('contacts.addFailed'), 'error')
    }
  }

  const chat = async () => {
    try {
      const saved = await addContact({ name: contact.name, phone: contact.phone, email: contact.email ?? '', source: 'manual' })
      const id = await startChatWithContact(saved)
      if (id) setActiveId(id)
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  return (
    <div className="mb-1 min-w-[220px]" data-testid="contact-message">
      <div className="flex items-center gap-3">
        <span className={cn('flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg font-bold', mine ? 'bg-white/20' : 'bg-brand/15 text-brand')}>
          {contact.name.slice(0, 1).toLocaleUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold">{contact.name}</span>
          <span className="block truncate text-xs opacity-80">{contact.phone}</span>
        </span>
      </div>
      <div className="mt-2.5 flex gap-2">
        <button type="button" className={cn('flex flex-1 items-center justify-center gap-1 rounded-xl border py-1.5 text-xs font-semibold', mine ? 'border-white/30 bg-white/10' : 'border-line bg-surface')} onClick={() => void chat()} data-testid="contact-chat">
          <MessageCircle className="h-3.5 w-3.5" /> {t('kx.contactCard.message')}
        </button>
        {!known && (
          <button type="button" className={cn('flex flex-1 items-center justify-center gap-1 rounded-xl border py-1.5 text-xs font-semibold', mine ? 'border-white/30 bg-white/10' : 'border-line bg-surface')} onClick={() => void add()} data-testid="contact-add">
            <UserPlus className="h-3.5 w-3.5" /> {t('kx.contactCard.add')}
          </button>
        )}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Video mesaj (yuvarlak)                                                      */
/* -------------------------------------------------------------------------- */

export function VideoNoteMessage({ message }: { message: Message }) {
  const { t } = useTranslation()
  const url = useMediaUrl(message.attachment?.url)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [progress, setProgress] = useState(0)

  const toggle = () => {
    const video = videoRef.current
    if (!video) return
    if (playing) {
      video.pause()
      return
    }
    video.muted = false
    void video.play().catch(() => undefined)
  }

  return (
    <div className="mb-2 flex flex-col items-center" data-testid="video-note">
      <div className="video-note-ring h-[212px] w-[212px] rounded-full p-1" style={{ ['--progress' as string]: `${Math.round(progress * 100)}%` }}>
        <button type="button" onClick={toggle} className="relative block h-full w-full overflow-hidden rounded-full bg-black" aria-label={playing ? t('chat.pause') : t('chat.play')}>
          <video
            ref={videoRef}
            src={url}
            playsInline
            preload="metadata"
            muted={!playing}
            className="h-full w-full object-cover"
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onEnded={() => {
              setPlaying(false)
              setProgress(0)
            }}
            onTimeUpdate={(event) => {
              const element = event.currentTarget
              if (element.duration) setProgress(element.currentTime / element.duration)
            }}
          />
          {!playing && (
            <span className="absolute inset-0 flex items-center justify-center bg-black/25">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white">
                <Play className="h-6 w-6 fill-current" />
              </span>
            </span>
          )}
          {playing && (
            <span className="absolute inset-0 flex items-end justify-center pb-4 opacity-0 transition hover:opacity-100">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white">
                <Pause className="h-4 w-4" />
              </span>
            </span>
          )}
        </button>
      </div>
      <span className="mt-1 text-[10px] opacity-70">{formatDuration(message.duration ?? 0)}</span>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Bir kez görüntüle                                                           */
/* -------------------------------------------------------------------------- */

export function ViewOnceMessage({ message, mine }: { message: Message; mine: boolean }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const opened = Boolean(message.meta?.viewOnceOpened) || (!mine && !message.attachment)
  const label = t(message.kind === 'image' ? 'chat.image' : message.kind === 'video' ? 'chat.video' : 'chat.voiceNote')
  const canOpen = !mine && !opened && Boolean(message.attachment)

  return (
    <>
      <button
        type="button"
        data-testid="view-once-message"
        disabled={!canOpen}
        onClick={() => setOpen(true)}
        className={cn(
          'mb-2 flex w-full min-w-[200px] items-center gap-3 rounded-xl border px-3 py-2.5 text-left',
          mine ? 'border-white/30 bg-white/10' : 'border-line bg-surface',
          canOpen ? 'hover:opacity-90' : 'opacity-70',
        )}
      >
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2 border-dashed text-sm font-bold', mine ? 'border-white/70' : 'border-brand text-brand')}>
          {opened ? <EyeOff className="h-4 w-4" /> : '1'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold">{label}</span>
          <span className="block text-[11px] opacity-80">
            {opened ? t('kx.viewOnce.opened') : mine ? t('kx.viewOnce.sent') : t('kx.viewOnce.tapToOpen')}
          </span>
        </span>
      </button>
      {open && <ViewOnceViewer message={message} onClose={() => setOpen(false)} />}
    </>
  )
}
