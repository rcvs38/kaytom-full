import { useEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Check, ChevronLeft, ChevronRight, Eye, Image as ImageIcon, Plus, Trash2, Type, X } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { useKxBlobUrl } from '../../../lib/kx/media'
import {
  deleteMyStatus,
  groupStatuses,
  markStatusViewed,
  MAX_STATUS_VIDEO_BYTES,
  postMediaStatus,
  postTextStatus,
  statusMediaKey,
  statusStore,
  STATUS_BACKGROUNDS,
  type StatusItem,
} from '../../../lib/kx/updates'
import { cn, formatBytes, formatTime } from '../../../lib/utils'
import { Avatar } from '../../Avatar'
import { useToast } from '../../Toast'
import { EmptyState, Field, Sheet } from '../ui'

const STORY_MS = 5000

function StatusMedia({ item, className }: { item: StatusItem; className?: string }) {
  const url = useKxBlobUrl(item.kind === 'text' ? undefined : statusMediaKey(item.id), item.mediaReady ? 1 : 0)
  if (!item.mediaReady || !url) return <div className={cn('flex items-center justify-center text-sm text-white/70', className)}>…</div>
  return item.kind === 'video' ? (
    <video src={url} className={className} autoPlay playsInline controls={false} />
  ) : (
    <img src={url} alt="" className={className} />
  )
}

function Ring({ children, unseen, count }: { children: ReactNode; unseen: boolean; count: number }) {
  const segments = Math.max(1, count)
  return (
    <span
      className={cn('flex h-14 w-14 shrink-0 items-center justify-center rounded-full p-[3px]', unseen ? 'bg-brand' : 'bg-line')}
      style={segments > 1 ? { background: `conic-gradient(${Array.from({ length: segments }, (_, index) => {
        const start = (index / segments) * 100
        const end = ((index + 1) / segments) * 100 - 2
        return `${unseen ? '#22C55E' : '#cbd5e1'} ${start}% ${end}%, transparent ${end}% ${end + 2}%`
      }).join(', ')})` } : undefined}
    >
      <span className="flex h-full w-full items-center justify-center rounded-full border-2 border-surface bg-surface">{children}</span>
    </span>
  )
}

export function StatusSection() {
  const { t, i18n } = useTranslation()
  const { me } = useApp()
  const items = statusStore.use()
  const [composerOpen, setComposerOpen] = useState(false)
  const [viewer, setViewer] = useState<{ items: StatusItem[]; start: number; mine: boolean; name: string; avatar: string } | null>(null)

  const mine = useMemo(
    () => items.filter((item) => item.mine).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [items],
  )
  const others = useMemo(() => groupStatuses(items), [items])

  return (
    <div data-testid="status-section">
      <div className="flex items-center gap-3 px-4 py-3">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
          data-testid="my-status"
          onClick={() => (mine.length > 0 ? setViewer({ items: mine, start: 0, mine: true, name: me?.displayName ?? '', avatar: me?.avatarUrl ?? '' }) : setComposerOpen(true))}
        >
          <span className="relative">
            <Ring unseen={mine.length > 0} count={mine.length}>
              <Avatar src={me?.avatarUrl} name={me?.displayName ?? 'K'} size="md" className="[&>*]:ring-0" />
            </Ring>
            {mine.length === 0 && (
              <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border-2 border-surface bg-brand text-white">
                <Plus className="h-3 w-3" />
              </span>
            )}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{t('kx.status.mine')}</span>
            <span className="block truncate text-xs text-muted">
              {mine.length > 0 ? t('kx.status.myCount', { count: mine.length }) : t('kx.status.tapToAdd')}
            </span>
          </span>
        </button>
        <button type="button" className="icon-btn border border-line" onClick={() => setComposerOpen(true)} aria-label={t('kx.status.add')} data-testid="status-add">
          <Camera className="h-4 w-4" />
        </button>
      </div>

      <p className="px-4 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-muted">{t('kx.status.recent')}</p>
      {others.length === 0 ? (
        <EmptyState icon={<Eye className="h-10 w-10" />} title={t('kx.status.emptyTitle')} desc={t('kx.status.emptyDesc')} />
      ) : (
        others.map((group) => (
          <button
            key={group.phone}
            type="button"
            data-testid="status-group"
            onClick={() => setViewer({ items: group.items, start: Math.max(0, group.items.findIndex((item) => !item.viewed)), mine: false, name: group.name, avatar: '' })}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-hoverbg"
          >
            <Ring unseen={group.unseen > 0} count={group.items.length}>
              <Avatar name={group.name} size="md" className="[&>*]:ring-0" />
            </Ring>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{group.name}</span>
              <span className="block text-xs text-muted">{formatTime(group.latest, i18n.language)}</span>
            </span>
          </button>
        ))
      )}

      <StatusComposer open={composerOpen} onClose={() => setComposerOpen(false)} />
      {viewer && <StatusViewer {...viewer} onClose={() => setViewer(null)} />}
    </div>
  )
}

function ContactAudience({ selected, onChange }: { selected: string[]; onChange: (phones: string[]) => void }) {
  const { t } = useTranslation()
  const { contacts } = useApp()
  const list = contacts.filter((contact) => contact.phone)
  return (
    <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
      {list.length === 0 && <p className="py-3 text-center text-xs text-muted">{t('privacy.noContacts')}</p>}
      {list.map((contact) => {
        const active = selected.includes(contact.phone)
        return (
          <button
            key={contact.id}
            type="button"
            onClick={() => onChange(active ? selected.filter((phone) => phone !== contact.phone) : [...selected, contact.phone])}
            className="flex w-full items-center gap-2 rounded-lg bg-surface px-2 py-1.5 text-left"
          >
            <Avatar src={contact.avatarUrl} name={contact.name} size="sm" />
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{contact.name || contact.phone}</span>
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', active ? 'border-brand bg-brand text-white' : 'border-line')}>
              {active && <Check className="h-3 w-3" />}
            </span>
          </button>
        )
      })}
    </div>
  )
}

function StatusComposer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const [mode, setMode] = useState<'text' | 'media'>('text')
  const [text, setText] = useState('')
  const [bg, setBg] = useState(STATUS_BACKGROUNDS[0])
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [caption, setCaption] = useState('')
  const [audienceMode, setAudienceMode] = useState<'all' | 'selected'>('all')
  const [audience, setAudience] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) return
    setText('')
    setCaption('')
    setFile(null)
    setMode('text')
    setAudienceMode('all')
    setAudience([])
    setBusy(false)
  }, [open])

  useEffect(() => {
    if (!file) {
      setPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const submit = async () => {
    const recipients = audienceMode === 'selected' ? audience : []
    if (audienceMode === 'selected' && recipients.length === 0) return show(t('kx.status.pickAudience'), 'error')
    setBusy(true)
    try {
      if (mode === 'text') await postTextStatus(text, bg, recipients)
      else if (file) await postMediaStatus(file, caption, recipients)
      else return show(t('kx.status.pickFile'), 'error')
      show(t('kx.status.posted'), 'success')
      onClose()
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      show(code === 'too_large' ? t('kx.status.videoTooLarge', { size: formatBytes(MAX_STATUS_VIDEO_BYTES) }) : t('kx.status.postFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.status.new')}
      footer={
        <button type="button" className="btn-primary w-full" disabled={busy || (mode === 'text' ? !text.trim() : !file)} onClick={() => void submit()} data-testid="status-post">
          {busy ? t('common.loading') : t('kx.status.post')}
        </button>
      }
    >
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-hoverbg p-1">
        <button type="button" onClick={() => setMode('text')} className={cn('flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold', mode === 'text' ? 'bg-surface text-brand shadow-sm' : 'text-muted')}>
          <Type className="h-4 w-4" /> {t('kx.status.text')}
        </button>
        <button type="button" onClick={() => setMode('media')} className={cn('flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold', mode === 'media' ? 'bg-surface text-brand shadow-sm' : 'text-muted')}>
          <ImageIcon className="h-4 w-4" /> {t('kx.status.photoVideo')}
        </button>
      </div>

      {mode === 'text' ? (
        <>
          <div className="mb-3 flex min-h-[180px] items-center justify-center rounded-2xl p-5 text-center text-white" style={{ background: bg }}>
            <textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={700}
              placeholder={t('kx.status.textPlaceholder')}
              data-testid="status-text"
              className="h-32 w-full resize-none bg-transparent text-center text-xl font-semibold text-white outline-none placeholder:text-white/60"
            />
          </div>
          <div className="mb-4 flex gap-2">
            {STATUS_BACKGROUNDS.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setBg(value)}
                aria-label="background"
                className={cn('h-8 w-8 rounded-full border-2', bg === value ? 'border-ink' : 'border-transparent')}
                style={{ background: value }}
              />
            ))}
          </div>
        </>
      ) : (
        <>
          <input
            ref={fileRef}
            type="file"
            accept="image/*,video/*"
            className="hidden"
            data-testid="status-file"
            onChange={(event) => {
              const picked = event.target.files?.[0]
              event.target.value = ''
              if (picked) setFile(picked)
            }}
          />
          <button type="button" className="mb-3 flex min-h-[160px] w-full items-center justify-center overflow-hidden rounded-2xl border border-dashed border-line bg-hoverbg" onClick={() => fileRef.current?.click()}>
            {file && preview ? (
              file.type.startsWith('video/') ? <video src={preview} className="max-h-64 w-full" muted /> : <img src={preview} alt="" className="max-h-64 w-full object-contain" />
            ) : (
              <span className="flex flex-col items-center gap-2 text-sm text-muted">
                <ImageIcon className="h-8 w-8" />
                {t('kx.status.pickFile')}
              </span>
            )}
          </button>
          <Field label={t('kx.status.caption')}>
            <input className="input" value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={300} />
          </Field>
        </>
      )}

      <Field label={t('kx.status.audience')}>
        <div className="mb-2 grid grid-cols-2 gap-1 rounded-xl bg-hoverbg p-1">
          {(['all', 'selected'] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setAudienceMode(value)}
              className={cn('rounded-lg py-2 text-xs font-semibold', audienceMode === value ? 'bg-surface text-brand shadow-sm' : 'text-muted')}
            >
              {t(value === 'all' ? 'kx.status.audienceAll' : 'kx.status.audienceSelected')}
            </button>
          ))}
        </div>
        {audienceMode === 'selected' && <ContactAudience selected={audience} onChange={setAudience} />}
      </Field>
      <p className="text-[11px] leading-4 text-muted">{t('kx.status.expiryNote')}</p>
    </Sheet>
  )
}

function StatusViewer({
  items,
  start,
  mine,
  name,
  avatar,
  onClose,
}: {
  items: StatusItem[]
  start: number
  mine: boolean
  name: string
  avatar: string
  onClose: () => void
}) {
  const { t, i18n } = useTranslation()
  const { show } = useToast()
  const [index, setIndex] = useState(start)
  const [progress, setProgress] = useState(0)
  const [paused, setPaused] = useState(false)
  const [viewersOpen, setViewersOpen] = useState(false)
  const live = statusStore.use()
  const list = items.map((item) => live.find((entry) => entry.id === item.id) ?? item).filter((item) => live.some((entry) => entry.id === item.id))
  const current = list[Math.min(index, list.length - 1)]
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (list.length === 0) onClose()
  }, [list.length, onClose])

  useEffect(() => {
    if (!current) return
    if (!mine) markStatusViewed(current.id)
    setProgress(0)
  }, [current?.id, mine])

  const next = () => {
    if (index >= list.length - 1) onClose()
    else setIndex(index + 1)
  }
  const previous = () => setIndex(Math.max(0, index - 1))

  useEffect(() => {
    if (!current || paused || viewersOpen || current.kind === 'video' || !current.mediaReady) return
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      const value = Math.min(1, (Date.now() - startedAt) / STORY_MS)
      setProgress(value)
      if (value >= 1) {
        window.clearInterval(timer)
        next()
      }
    }, 80)
    return () => window.clearInterval(timer)
  }, [current?.id, current?.mediaReady, paused, viewersOpen, index])

  if (!current) return null

  const removeCurrent = async () => {
    if (!window.confirm(t('kx.status.deleteConfirm'))) return
    await deleteMyStatus(current.id)
    show(t('kx.status.deleted'), 'success')
  }

  return (
    <div className="fixed inset-0 z-[90] flex flex-col bg-black text-white" data-testid="status-viewer">
      <div className="safe-top absolute inset-x-0 top-0 z-10 bg-gradient-to-b from-black/70 to-transparent px-3 pb-6 pt-3">
        <div className="mb-2 flex gap-1">
          {list.map((item, position) => (
            <span key={item.id} className="h-0.5 flex-1 overflow-hidden rounded-full bg-white/30">
              <span
                className="block h-full bg-white"
                style={{ width: position < index ? '100%' : position === index ? `${Math.round(progress * 100)}%` : '0%' }}
              />
            </span>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <Avatar src={avatar} name={name || 'K'} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{mine ? t('kx.status.mine') : name}</p>
            <p className="text-[11px] text-white/70">{formatTime(current.createdAt, i18n.language)}</p>
          </div>
          {mine && (
            <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10" onClick={() => void removeCurrent()} aria-label={t('common.delete')} data-testid="status-delete">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          <button type="button" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/10" onClick={onClose} aria-label={t('common.close')} data-testid="status-close">
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        className="relative flex flex-1 items-center justify-center"
        onPointerDown={() => setPaused(true)}
        onPointerUp={() => setPaused(false)}
        onPointerLeave={() => setPaused(false)}
      >
        {current.kind === 'text' ? (
          <div className="flex h-full w-full items-center justify-center p-8 text-center" style={{ background: current.bg || STATUS_BACKGROUNDS[0] }}>
            <p className="message-text text-2xl font-semibold leading-snug">{current.text}</p>
          </div>
        ) : current.kind === 'video' ? (
          <StatusVideo item={current} videoRef={videoRef} onProgress={setProgress} onEnded={next} paused={paused || viewersOpen} />
        ) : (
          <StatusMedia item={current} className="max-h-full max-w-full object-contain" />
        )}
        <button type="button" className="absolute inset-y-0 left-0 w-1/3" onClick={previous} aria-label="previous" />
        <button type="button" className="absolute inset-y-0 right-0 w-1/3" onClick={next} aria-label="next" />
        {index > 0 && <ChevronLeft className="pointer-events-none absolute left-2 hidden h-8 w-8 text-white/60 md:block" />}
        <ChevronRight className="pointer-events-none absolute right-2 hidden h-8 w-8 text-white/60 md:block" />
      </div>

      {current.caption && <p className="absolute inset-x-0 bottom-16 px-6 text-center text-sm drop-shadow">{current.caption}</p>}

      {mine && (
        <button
          type="button"
          data-testid="status-viewers"
          onClick={() => setViewersOpen(true)}
          className="safe-bottom flex items-center justify-center gap-2 bg-gradient-to-t from-black/80 to-transparent py-4 text-sm font-semibold"
        >
          <Eye className="h-4 w-4" />
          {t('kx.status.viewedBy', { count: current.viewers.length })}
        </button>
      )}

      <Sheet open={viewersOpen} onClose={() => setViewersOpen(false)} title={t('kx.status.viewers')} z={100}>
        {current.viewers.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('kx.status.noViewers')}</p>
        ) : (
          current.viewers.map((viewer) => (
            <div key={viewer.phone} className="flex items-center gap-3 py-2">
              <Avatar name={viewer.name} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{viewer.name}</span>
              <span className="text-xs text-muted">{formatTime(viewer.at, i18n.language)}</span>
            </div>
          ))
        )}
      </Sheet>
    </div>
  )
}

function StatusVideo({
  item,
  videoRef,
  onProgress,
  onEnded,
  paused,
}: {
  item: StatusItem
  videoRef: MutableRefObject<HTMLVideoElement | null>
  onProgress: (value: number) => void
  onEnded: () => void
  paused: boolean
}) {
  const url = useKxBlobUrl(statusMediaKey(item.id), item.mediaReady ? 1 : 0)
  useEffect(() => {
    const element = videoRef.current
    if (!element) return
    if (paused) element.pause()
    else void element.play().catch(() => undefined)
  }, [paused, url, videoRef])
  if (!item.mediaReady || !url) return <div className="text-sm text-white/70">…</div>
  return (
    <video
      ref={videoRef}
      src={url}
      autoPlay
      playsInline
      className="max-h-full max-w-full object-contain"
      onTimeUpdate={(event) => {
        const element = event.currentTarget
        if (element.duration) onProgress(element.currentTime / element.duration)
      }}
      onEnded={onEnded}
    />
  )
}
