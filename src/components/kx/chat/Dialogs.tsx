import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, Search, Trash2 } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import type { EventData, PollData, SharedContact } from '../../../lib/types'
import { uuid } from '../../../lib/utils'
import { Avatar } from '../../Avatar'
import { Field, Sheet } from '../ui'

const MAX_OPTIONS = 12

export function PollDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (poll: PollData) => void }) {
  const { t } = useTranslation()
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [multi, setMulti] = useState(false)

  useEffect(() => {
    if (open) {
      setQuestion('')
      setOptions(['', ''])
      setMulti(false)
    }
  }, [open])

  const filled = options.map((option) => option.trim()).filter(Boolean)
  const valid = question.trim().length > 0 && filled.length >= 2

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.poll.create')}
      footer={
        <button
          type="button"
          className="btn-primary w-full"
          disabled={!valid}
          data-testid="poll-submit"
          onClick={() =>
            onCreate({
              question: question.trim(),
              options: filled.map((text) => ({ id: uuid().slice(0, 8), text: text.slice(0, 100) })),
              multi,
              votes: {},
              voters: {},
            })
          }
        >
          {t('common.send')}
        </button>
      }
    >
      <Field label={t('kx.poll.question')}>
        <input className="input" value={question} maxLength={200} onChange={(event) => setQuestion(event.target.value)} data-testid="poll-question" />
      </Field>
      <p className="mb-1 text-xs font-semibold text-muted">{t('kx.poll.options')}</p>
      <div className="mb-2 space-y-2">
        {options.map((option, index) => (
          <div key={index} className="flex items-center gap-2">
            <input
              className="input"
              value={option}
              maxLength={100}
              placeholder={t('kx.poll.optionN', { n: index + 1 })}
              data-testid={`poll-option-${index}`}
              onChange={(event) => setOptions((previous) => previous.map((item, position) => (position === index ? event.target.value : item)))}
            />
            {options.length > 2 && (
              <button type="button" className="icon-btn shrink-0 text-rose-500" onClick={() => setOptions((previous) => previous.filter((_, position) => position !== index))} aria-label={t('common.remove')}>
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>
      {options.length < MAX_OPTIONS && (
        <button type="button" className="btn-ghost mb-3 w-full border border-dashed border-line" onClick={() => setOptions((previous) => [...previous, ''])} data-testid="poll-add-option">
          <Plus className="h-4 w-4" /> {t('kx.poll.addOption')}
        </button>
      )}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={multi} onChange={(event) => setMulti(event.target.checked)} data-testid="poll-multi" />
        {t('kx.poll.allowMultiple')}
      </label>
    </Sheet>
  )
}

function toLocalInput(date: Date): { date: string; time: string } {
  const pad = (value: number) => String(value).padStart(2, '0')
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  }
}

export function EventDialog({ open, onClose, onCreate }: { open: boolean; onClose: () => void; onCreate: (event: EventData) => void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [place, setPlace] = useState('')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('')

  useEffect(() => {
    if (!open) return
    const soon = new Date(Date.now() + 24 * 3_600_000)
    soon.setMinutes(0, 0, 0)
    const parts = toLocalInput(soon)
    setTitle('')
    setDescription('')
    setPlace('')
    setDate(parts.date)
    setTime(parts.time)
  }, [open])

  const start = date && time ? new Date(`${date}T${time}`) : null
  const valid = title.trim().length > 0 && start !== null && !Number.isNaN(start.getTime())

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.event.create')}
      footer={
        <button
          type="button"
          className="btn-primary w-full"
          disabled={!valid}
          data-testid="event-submit"
          onClick={() =>
            start &&
            onCreate({
              title: title.trim(),
              description: description.trim(),
              place: place.trim(),
              start: start.toISOString(),
              rsvp: {},
              names: {},
            })
          }
        >
          {t('common.send')}
        </button>
      }
    >
      <Field label={t('kx.event.name')}>
        <input className="input" value={title} maxLength={100} onChange={(event) => setTitle(event.target.value)} data-testid="event-title" />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t('kx.event.date')}>
          <input className="input" type="date" value={date} onChange={(event) => setDate(event.target.value)} data-testid="event-date" />
        </Field>
        <Field label={t('kx.event.time')}>
          <input className="input" type="time" value={time} onChange={(event) => setTime(event.target.value)} data-testid="event-time" />
        </Field>
      </div>
      <Field label={t('kx.event.place')}>
        <input className="input" value={place} maxLength={160} onChange={(event) => setPlace(event.target.value)} data-testid="event-place" />
      </Field>
      <Field label={t('kx.event.description')}>
        <textarea className="input min-h-[72px] resize-none" value={description} maxLength={500} onChange={(event) => setDescription(event.target.value)} />
      </Field>
    </Sheet>
  )
}

/** Rehberden kişi seçip kişi kartı olarak paylaşır. */
export function ContactPickerDialog({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (contact: SharedContact) => void }) {
  const { t } = useTranslation()
  const { contacts } = useApp()
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!open) setQuery('')
  }, [open])

  const list = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    return contacts
      .filter((contact) => contact.phone || contact.email)
      .filter((contact) => !needle || [contact.name, contact.phone, contact.email].some((value) => value?.toLocaleLowerCase().includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [contacts, query])

  return (
    <Sheet open={open} onClose={onClose} title={t('kx.contactCard.pick')}>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input className="input pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('common.search')} data-testid="contact-pick-search" />
      </div>
      {list.length === 0 && <p className="py-8 text-center text-sm text-muted">{t('contacts.emptyTitle')}</p>}
      <div className="-mx-2">
        {list.map((contact) => (
          <button
            key={contact.id}
            type="button"
            data-testid="contact-pick-row"
            onClick={() => onPick({ name: contact.name || contact.phone, phone: contact.phone, email: contact.email || undefined })}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-hoverbg"
          >
            <Avatar src={contact.avatarUrl} name={contact.name || '?'} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{contact.name || contact.phone}</span>
              <span className="block truncate text-xs text-muted">{contact.phone || contact.email}</span>
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}
