import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { channelStore } from '../../../lib/kx/updates'
import { cn } from '../../../lib/utils'
import { ChannelsSection } from './ChannelsSection'
import { CommunitiesSection } from './CommunitiesSection'
import { StatusSection } from './StatusSection'

type Section = 'status' | 'channels' | 'communities'

/** Güncellemeler sekmesi: Durum, Kanallar ve Topluluklar. */
export function UpdatesPanel({ onOpenChat }: { onOpenChat: (conversationId: string) => void }) {
  const { t } = useTranslation()
  const [section, setSection] = useState<Section>('status')
  const [detail, setDetail] = useState(false)
  const channels = channelStore.use()
  const unreadChannels = channels.reduce((sum, channel) => sum + channel.unread, 0)

  const tabs: Array<{ id: Section; label: string; badge?: number }> = [
    { id: 'status', label: t('kx.updates.status') },
    { id: 'channels', label: t('kx.updates.channels'), badge: unreadChannels },
    { id: 'communities', label: t('kx.updates.communities') },
  ]

  return (
    <div className="flex h-full flex-col bg-surface" data-testid="updates-panel">
      {!detail && (
        <div className="safe-top border-b border-line px-4 pb-3 pt-4">
          <h2 className="mb-3 text-lg font-bold">{t('kx.nav.updates')}</h2>
          <div className="grid grid-cols-3 gap-1 rounded-2xl bg-hoverbg p-1" role="tablist">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={section === tab.id}
                data-testid={`updates-tab-${tab.id}`}
                onClick={() => setSection(tab.id)}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-xs font-semibold transition',
                  section === tab.id ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink',
                )}
              >
                {tab.label}
                {Boolean(tab.badge) && <span className="rounded-full bg-brand px-1.5 text-[10px] text-white">{tab.badge}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn('mx-auto w-full max-w-2xl', detail && 'h-full')}>
          {section === 'status' && <StatusSection />}
          {section === 'channels' && <ChannelsSection onDetail={setDetail} />}
          {section === 'communities' && <CommunitiesSection onOpenChat={onOpenChat} onDetail={setDetail} />}
        </div>
      </div>
    </div>
  )
}
