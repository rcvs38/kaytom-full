import { useTranslation } from 'react-i18next'
import { BarChart3, CalendarPlus, Camera, FileText, FileType2, Image as ImageIcon, MapPin, Radio, UserRound, Video } from 'lucide-react'
import { cn } from '../../../lib/utils'

export type PlusAction = 'gallery' | 'camera' | 'cameraVideo' | 'document' | 'pdf' | 'location' | 'liveLocation' | 'contact' | 'poll' | 'event'

interface Props {
  open: boolean
  onClose: () => void
  onAction: (action: PlusAction) => void
  disabled: Partial<Record<PlusAction, boolean>>
  liveMinutes: number
  onLiveMinutes: (minutes: number) => void
}

/** Eklenti (+) menüsü: medya, belge, konum, kişi, anket ve etkinlik. */
export function PlusMenu({ open, onClose, onAction, disabled, liveMinutes, onLiveMinutes }: Props) {
  const { t } = useTranslation()
  if (!open) return null

  const items: Array<{ id: PlusAction; icon: typeof Camera; label: string; color: string }> = [
    { id: 'gallery', icon: ImageIcon, label: t('kx.plus.gallery'), color: 'bg-violet-500' },
    { id: 'camera', icon: Camera, label: t('kx.plus.camera'), color: 'bg-rose-500' },
    { id: 'cameraVideo', icon: Video, label: t('kx.plus.cameraVideo'), color: 'bg-pink-500' },
    { id: 'document', icon: FileText, label: t('kx.plus.document'), color: 'bg-indigo-500' },
    { id: 'pdf', icon: FileType2, label: t('kx.plus.pdf'), color: 'bg-red-500' },
    { id: 'location', icon: MapPin, label: t('kx.plus.location'), color: 'bg-emerald-500' },
    { id: 'liveLocation', icon: Radio, label: t('kx.plus.liveLocation'), color: 'bg-teal-500' },
    { id: 'contact', icon: UserRound, label: t('kx.plus.contact'), color: 'bg-sky-500' },
    { id: 'poll', icon: BarChart3, label: t('kx.plus.poll'), color: 'bg-amber-500' },
    { id: 'event', icon: CalendarPlus, label: t('kx.plus.event'), color: 'bg-orange-500' },
  ]

  return (
    <>
      <button type="button" className="fixed inset-0 z-10 cursor-default" onClick={onClose} aria-label={t('common.close')} />
      <div
        className="absolute bottom-14 left-0 z-20 w-[min(21rem,calc(100vw-1.5rem))] rounded-3xl border border-line bg-surface p-4 shadow-card animate-slide-up"
        data-testid="plus-menu"
      >
        <div className="grid grid-cols-4 gap-x-2 gap-y-4">
          {items.map(({ id, icon: Icon, label, color }) => (
            <button
              key={id}
              type="button"
              data-testid={`plus-${id}`}
              disabled={disabled[id]}
              onClick={() => onAction(id)}
              className="flex flex-col items-center gap-1.5 text-center disabled:opacity-40"
            >
              <span className={cn('flex h-12 w-12 items-center justify-center rounded-full text-white shadow-sm', color)}>
                <Icon className="h-5 w-5" />
              </span>
              <span className="text-[11px] font-medium leading-tight">{label}</span>
            </button>
          ))}
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl bg-hoverbg px-3 py-2">
          <span className="text-[11px] font-semibold text-muted">{t('location.duration')}</span>
          <select
            className="rounded-lg border border-line bg-surface px-2 py-1 text-[11px]"
            value={liveMinutes}
            onChange={(event) => onLiveMinutes(Number(event.target.value))}
            aria-label={t('location.duration')}
          >
            {[15, 60, 120].map((minutes) => (
              <option key={minutes} value={minutes}>
                {t('location.minutes', { count: minutes })}
              </option>
            ))}
          </select>
        </div>
      </div>
    </>
  )
}
