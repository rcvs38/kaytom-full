import { useTranslation } from 'react-i18next'
import { CircleDashed, Grid3x3, MessageCircle, Phone, Settings, Users } from 'lucide-react'
import { cn } from '../../lib/utils'

export type MainTab = 'chats' | 'updates' | 'calls' | 'settings' | 'keypad' | 'contacts'

const TABS: Array<{ id: MainTab; icon: typeof MessageCircle; key: string }> = [
  { id: 'calls', icon: Phone, key: 'kx.nav.calls' },
  { id: 'keypad', icon: Grid3x3, key: 'kx.nav.keypad' },
  { id: 'contacts', icon: Users, key: 'kx.nav.contacts' },
  { id: 'chats', icon: MessageCircle, key: 'kx.nav.chats' },
  { id: 'settings', icon: Settings, key: 'kx.nav.settings' },
  { id: 'updates', icon: CircleDashed, key: 'kx.nav.updates' },
]

/** Masaüstü kenar panelinde görünen tüm sekmeler (güncellemeler dahil). */
const RAIL_TABS: Array<{ id: MainTab; icon: typeof MessageCircle; key: string }> = TABS

interface Props {
  tab: MainTab
  onTab: (tab: MainTab) => void
  badges: Partial<Record<MainTab, number>>
  variant: 'bottom' | 'rail'
}

/** Alt gezinme çubuğu (mobil) veya sol panel (masaüstü). */
export function MainNav({ tab, onTab, badges, variant }: Props) {
  const { t } = useTranslation()
  const bottom = variant === 'bottom'
  return (
    <nav
      aria-label="main"
      data-testid={bottom ? 'nav-bottom' : 'nav-rail'}
      className={cn(
        'shrink-0 border-line bg-surface',
        bottom
          ? 'safe-bottom grid grid-cols-6 border-t px-1 pt-1.5 md:hidden'
          : 'hidden w-[76px] flex-col items-center gap-2 border-r px-1.5 py-4 md:flex',
      )}
    >
      {!bottom && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-brand-gradient text-lg font-black text-white shadow-soft">K</div>
      )}
      {(bottom ? TABS : RAIL_TABS).map(({ id, icon: Icon, key }) => {
        const active = tab === id
        const badge = badges[id] ?? 0
        return (
          <button
            key={id}
            type="button"
            data-testid={`nav-${id}`}
            onClick={() => onTab(id)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'relative flex flex-col items-center justify-center gap-0.5 rounded-2xl text-[10px] font-semibold transition',
              bottom ? 'py-1.5' : 'w-full py-2.5',
              active ? 'text-brand' : 'text-muted hover:text-ink',
            )}
          >
            <span className={cn('relative flex h-7 w-12 items-center justify-center rounded-full transition', active && 'bg-brand/15')}>
              <Icon className="h-[22px] w-[22px]" />
              {badge > 0 && (
                <span className="absolute -right-0.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand px-1 text-[9px] font-bold text-white">
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </span>
            <span className="max-w-full truncate px-0.5">{t(key)}</span>
          </button>
        )
      })}
    </nav>
  )
}
