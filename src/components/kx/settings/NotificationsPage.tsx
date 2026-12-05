import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, BellRing, Eye, MessageSquare, Phone, Play, ShieldCheck, Smartphone, Users, Volume2 } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import { useApp } from '../../../lib/AppContext'
import { openAutoStartSettings } from '../../../lib/permissions'
import { requestNotificationPermission } from '../../../lib/notifications'
import { patchKxPrefs, useKxPrefs, type CallToneId, type MessageToneId } from '../../../lib/kx/prefs'
import { previewCallTone, previewMessageTone, vibrate, MESSAGE_VIBRATION, CALL_VIBRATION } from '../../../lib/kx/tones'
import { cn } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { Card, PageHeader, ToggleRow } from '../ui'

const MESSAGE_TONES: MessageToneId[] = ['classic', 'chime', 'bubble', 'bell', 'drop', 'none']
const CALL_TONES: CallToneId[] = ['classic', 'digital', 'melody']

function TonePicker<T extends string>({
  title,
  icon,
  value,
  options,
  onPick,
  onPreview,
  testId,
  labelKey,
}: {
  title: string
  icon: ReactNode
  value: T
  options: T[]
  onPick: (value: T) => void
  onPreview: (value: T) => void
  testId: string
  labelKey: string
}) {
  const { t } = useTranslation()
  return (
    <div className="mb-4" data-testid={testId}>
      <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
        {icon} {title}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <div
            key={option}
            className={cn('flex items-center gap-1 rounded-xl border px-2 py-1.5 transition', value === option ? 'border-brand bg-brand/10' : 'border-line')}
          >
            <button
              type="button"
              data-testid={`${testId}-${option}`}
              onClick={() => {
                onPick(option)
                onPreview(option)
              }}
              className={cn('min-w-0 flex-1 truncate py-1 text-left text-xs font-semibold', value === option ? 'text-brand' : '')}
            >
              {t(`${labelKey}.${option}`)}
            </button>
            {option !== ('none' as T) && (
              <button type="button" className="icon-btn h-7 w-7" onClick={() => onPreview(option)} aria-label="preview">
                <Play className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export function NotificationsPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { soundEnabled, setSoundEnabled, notificationsEnabled, setNotificationsEnabled, settings } = useApp()
  const prefs = useKxPrefs()
  const n = prefs.notifications

  const toggleSystem = async () => {
    if (notificationsEnabled) return setNotificationsEnabled(false)
    const granted = await requestNotificationPermission()
    if (granted) {
      setNotificationsEnabled(true)
      show(t('notifications.enableTitle'), 'success')
    } else {
      show(t('notifications.permissionDenied'), 'error')
    }
  }

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-notifications">
      <PageHeader title={t('kx.settings.notifications')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Card title={t('kx.notifications.generalTitle')}>
            <ToggleRow
              icon={<Bell className="h-4 w-4" />}
              label={t('settings.browserNotifications')}
              enabled={notificationsEnabled && settings.notificationsEnabled}
              disabled={!settings.notificationsEnabled}
              onToggle={() => void toggleSystem()}
            />
            <ToggleRow
              icon={<Volume2 className="h-4 w-4" />}
              label={t('settings.messageSound')}
              enabled={soundEnabled}
              onToggle={() => setSoundEnabled(!soundEnabled)}
            />
            <ToggleRow
              icon={<Eye className="h-4 w-4" />}
              label={t('kx.notifications.preview')}
              hint={t('kx.notifications.previewHint')}
              enabled={n.preview}
              onToggle={() => patchKxPrefs('notifications', { preview: !n.preview })}
            />
          </Card>

          {/* Android: üreticiye özel arka plan / derin uyku koruması (Samsung, Xiaomi, Huawei, OPPO, vivo) */}
          {Capacitor.isNativePlatform() && (
            <Card title={t('kx.notifications.backgroundProtection')}>
              <button
                type="button"
                onClick={() => void openAutoStartSettings()}
                data-testid="open-background-protection"
                className="flex w-full items-center gap-3 rounded-xl py-2.5 text-left transition hover:bg-hoverbg"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold">{t('kx.notifications.openBackgroundProtection')}</span>
                  <span className="mt-0.5 block text-[11px] leading-4 text-muted">{t('kx.notifications.backgroundProtectionHint')}</span>
                </span>
              </button>
            </Card>
          )}

          <Card title={t('kx.notifications.categories')}>
            <ToggleRow
              icon={<MessageSquare className="h-4 w-4" />}
              label={t('kx.notifications.messages')}
              enabled={n.messages}
              onToggle={() => patchKxPrefs('notifications', { messages: !n.messages })}
            />
            <ToggleRow
              icon={<Users className="h-4 w-4" />}
              label={t('kx.notifications.groups')}
              enabled={n.groups}
              onToggle={() => patchKxPrefs('notifications', { groups: !n.groups })}
            />
            <ToggleRow
              icon={<Phone className="h-4 w-4" />}
              label={t('kx.notifications.calls')}
              enabled={n.calls}
              onToggle={() => patchKxPrefs('notifications', { calls: !n.calls })}
            />
          </Card>

          <Card title={t('kx.notifications.tonesTitle')}>
            <TonePicker<MessageToneId>
              title={t('kx.notifications.messageTone')}
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              value={n.messageTone}
              options={MESSAGE_TONES}
              onPick={(value) => patchKxPrefs('notifications', { messageTone: value })}
              onPreview={previewMessageTone}
              testId="tone-message"
              labelKey="kx.notifications.tones"
            />
            <TonePicker<MessageToneId>
              title={t('kx.notifications.groupTone')}
              icon={<Users className="h-3.5 w-3.5" />}
              value={n.groupTone}
              options={MESSAGE_TONES}
              onPick={(value) => patchKxPrefs('notifications', { groupTone: value })}
              onPreview={previewMessageTone}
              testId="tone-group"
              labelKey="kx.notifications.tones"
            />
            <TonePicker<CallToneId>
              title={t('kx.notifications.callTone')}
              icon={<Phone className="h-3.5 w-3.5" />}
              value={n.callTone}
              options={CALL_TONES}
              onPick={(value) => patchKxPrefs('notifications', { callTone: value })}
              onPreview={previewCallTone}
              testId="tone-call"
              labelKey="kx.notifications.callTones"
            />
          </Card>

          <Card title={t('kx.notifications.vibrationTitle')}>
            <ToggleRow
              icon={<Smartphone className="h-4 w-4" />}
              label={t('kx.notifications.vibrateMessages')}
              enabled={n.vibrate}
              onToggle={() => {
                const next = !n.vibrate
                patchKxPrefs('notifications', { vibrate: next })
                if (next) vibrate(MESSAGE_VIBRATION)
              }}
            />
            <ToggleRow
              icon={<BellRing className="h-4 w-4" />}
              label={t('kx.notifications.vibrateCalls')}
              enabled={n.callVibrate}
              onToggle={() => {
                const next = !n.callVibrate
                patchKxPrefs('notifications', { callVibrate: next })
                if (next) vibrate(CALL_VIBRATION.slice(0, 2))
              }}
            />
          </Card>
        </div>
      </div>
    </div>
  )
}
