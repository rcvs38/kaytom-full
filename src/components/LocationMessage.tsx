import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, ExternalLink, MapPin, Navigation, Radio, Square } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { embedMapUrl, mapUrl } from '../lib/location'
import type { Message } from '../lib/types'
import { cn, formatTime } from '../lib/utils'

interface Props {
  message: Message
  mine: boolean
}

function remainingLabel(milliseconds: number, t: (key: string, options?: Record<string, unknown>) => string): string {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000))
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60
    return rest ? `${hours}h ${t('location.minutes', { count: rest })}` : `${hours}h`
  }
  return t('location.minutes', { count: minutes })
}

export function LocationMessage({ message, mine }: Props) {
  const { t, i18n } = useTranslation()
  const { stopLiveLocation } = useApp()
  const [now, setNow] = useState(() => Date.now())
  const location = message.location
  const expiresAt = location?.expiresAt ? Date.parse(location.expiresAt) : Number.NaN
  const liveActive = Boolean(location?.live) && (!Number.isFinite(expiresAt) || expiresAt > now)

  useEffect(() => {
    if (!location?.live) return
    const timer = window.setInterval(() => setNow(Date.now()), 10_000)
    return () => window.clearInterval(timer)
  }, [location?.live])

  if (!location) return null

  const detail = liveActive
    ? Number.isFinite(expiresAt)
      ? `${t('location.live')} · ${t('location.liveRemaining', { time: remainingLabel(expiresAt - now, t) })}`
      : t('location.live')
    : location.live
      ? t('location.expired')
      : location.updatedAt
        ? t('location.updatedAt', { time: formatTime(location.updatedAt, i18n.language) })
        : t('location.message')

  return (
    <div className={cn('mb-2 overflow-hidden rounded-xl border', mine ? 'border-white/20 bg-white/10' : 'border-line bg-surface')}>
      <div className="relative h-32 w-full overflow-hidden bg-[#e8eef2]">
        <iframe
          title={t('location.title')}
          src={embedMapUrl(location)}
          loading="lazy"
          referrerPolicy="no-referrer-when-downgrade"
          className="pointer-events-none absolute inset-0 h-full w-full border-0"
        />
        <a
          href={mapUrl(location)}
          target="_blank"
          rel="noopener noreferrer"
          className="absolute inset-0"
          aria-label={t('location.openInMaps')}
        />
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-brand px-2 py-1 text-[10px] font-bold text-white shadow-sm">
          {liveActive ? <Radio className="h-3 w-3" /> : <MapPin className="h-3 w-3" />}
          {liveActive ? t('location.live') : t('location.title')}
        </span>
      </div>
      <div className="p-2.5">
        <div className="flex items-start gap-2">
          <Navigation className={cn('mt-0.5 h-4 w-4 shrink-0', mine ? 'text-white' : 'text-brand')} />
          <div className="min-w-0 flex-1">
            <p className={cn('truncate text-xs font-semibold', mine ? 'text-white' : 'text-ink')}>{location.label}</p>
            <p className={cn('mt-0.5 flex items-center gap-1 text-[10px]', mine ? 'text-white/75' : 'text-muted')}>
              <Clock className="h-3 w-3" />
              {detail}
            </p>
          </div>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <a
            href={mapUrl(location)}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              'inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-semibold transition',
              mine ? 'bg-white/20 text-white hover:bg-white/30' : 'bg-brand/10 text-brand hover:bg-brand/20',
            )}
          >
            <ExternalLink className="h-3 w-3" />
            {t('location.openInMaps')}
          </a>
          {mine && liveActive && (
            <button
              type="button"
              onClick={() => void stopLiveLocation(message.id)}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-[10px] font-semibold text-rose-500 transition hover:bg-rose-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              {t('location.stop')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
