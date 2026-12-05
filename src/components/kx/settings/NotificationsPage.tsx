import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, BellRing, Eye, MessageSquare, Music4, Pause, Phone, Play, RotateCcw, ShieldCheck, Smartphone, Upload, Users, Volume2 } from 'lucide-react'
import { Capacitor } from '@capacitor/core'
import { useApp } from '../../../lib/AppContext'
import { openAutoStartSettings } from '../../../lib/permissions'
import { requestNotificationPermission } from '../../../lib/notifications'
import { patchKxPrefs, useKxPrefs, type CallToneId, type CustomSoundRef, type MessageToneId } from '../../../lib/kx/prefs'
import { previewCallTone, previewMessageTone, vibrate, MESSAGE_VIBRATION, CALL_VIBRATION } from '../../../lib/kx/tones'
import {
  applyCallSound,
  applyMessageSound,
  pickCustomAudio,
  previewCustomSound,
  resetMessageSoundNative,
  stopCustomPreview,
} from '../../../lib/kaytomSounds'
import { cn } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { Card, PageHeader, ToggleRow } from '../ui'

const MESSAGE_TONES: MessageToneId[] = ['classic', 'chime', 'bubble', 'bell', 'drop', 'none']
const CALL_TONES: CallToneId[] = ['zerda', 'haydi_soyle', 'plevne', 'classic', 'modern', 'melody', 'business', 'digital']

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

/** Kullanıcının cihazından seçilen özel ses alanı (seç, önizle, kaldır). */
function CustomSoundArea({
  kind,
  soundRef,
  busy,
  playing,
  onPick,
  onRemove,
  onTogglePreview,
  pickLabel,
}: {
  kind: 'call' | 'message'
  soundRef: CustomSoundRef | null
  busy: boolean
  playing: boolean
  onPick: () => void
  onRemove: () => void
  onTogglePreview: () => void
  pickLabel: string
}) {
  const { t } = useTranslation()
  return (
    <div className="mb-4 rounded-xl border border-line p-3" data-testid={`custom-sound-${kind}`}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-muted">
          <Music4 className="h-3.5 w-3.5" /> {t('kx.notifications.customBadge')}
        </span>
        {soundRef && (
          <span className="rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-brand">
            {t('kx.notifications.customBadge')}
          </span>
        )}
      </div>

      {soundRef ? (
        <div className="mb-2 flex items-center gap-2 rounded-lg bg-hoverbg px-2 py-1.5">
          <span className="min-w-0 flex-1 truncate text-xs font-semibold">{t('kx.notifications.customSelected', { name: soundRef.name })}</span>
          <button
            type="button"
            className="icon-btn h-8 w-8"
            title={playing ? t('kx.notifications.stopPreview') : t('kx.notifications.playPreview')}
            onClick={onTogglePreview}
            data-testid={`custom-sound-${kind}-preview`}
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
          <button type="button" className="icon-btn h-8 w-8 text-rose-500" title={t('kx.notifications.removeCustom')} onClick={onRemove} data-testid={`custom-sound-${kind}-remove`}>
            <span aria-hidden="true" className="text-base leading-none">×</span>
          </button>
        </div>
      ) : (
        <p className="mb-2 text-[11px] text-muted">{t('kx.notifications.noCustomSound')}</p>
      )}

      <button type="button" disabled={busy} onClick={onPick} className="btn-ghost w-full border border-line text-xs" data-testid={`custom-sound-${kind}-pick`}>
        <Upload className="mr-1 h-3.5 w-3.5" />
        {busy ? t('common.loading') : pickLabel}
      </button>
    </div>
  )
}

export function NotificationsPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { soundEnabled, setSoundEnabled, notificationsEnabled, setNotificationsEnabled, settings } = useApp()
  const prefs = useKxPrefs()
  const n = prefs.notifications
  const [busy, setBusy] = useState<'' | 'call' | 'message'>('')
  const [playing, setPlaying] = useState<'' | 'call' | 'message'>('')

  // Sayfa kapanınca döngü/önizleme sesini durdur.
  useEffect(() => () => stopCustomPreview(), [])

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

  /* ----------------------------- Arama zil sesi ----------------------------- */

  const pickCallTone = (tone: CallToneId) => {
    patchKxPrefs('notifications', { callTone: tone, callCustom: null })
    void applyCallSound(null, tone)
  }

  const pickCallSound = async () => {
    if (busy) return
    setBusy('call')
    try {
      const ref = await pickCustomAudio('call')
      if (!ref) return
      patchKxPrefs('notifications', { callCustom: ref })
      const ok = await applyCallSound(ref, n.callTone)
      show(ok ? t('kx.notifications.soundApplied') : t('kx.notifications.soundImportFailed'), ok ? 'success' : 'error')
    } catch {
      show(t('kx.notifications.soundPickFailed'), 'error')
    } finally {
      setBusy('')
    }
  }

  const resetCallSound = async () => {
    patchKxPrefs('notifications', { callCustom: null, callTone: 'zerda' })
    const ok = await applyCallSound(null, 'zerda')
    show(ok ? t('kx.notifications.soundReset') : t('kx.notifications.soundImportFailed'), ok ? 'success' : 'error')
  }

  const removeCallCustom = async () => {
    patchKxPrefs('notifications', { callCustom: null })
    void applyCallSound(null, n.callTone)
    stopCustomPreview()
    setPlaying('')
    show(t('kx.notifications.soundRemoved'), 'success')
  }

  /* --------------------------- Mesaj / bildirim sesi ------------------------ */

  const pickMessageTone = (tone: MessageToneId) => {
    patchKxPrefs('notifications', { messageTone: tone, messageCustom: null })
    void applyMessageSound(null, tone)
  }

  const pickGroupTone = (tone: MessageToneId) => {
    patchKxPrefs('notifications', { groupTone: tone })
  }

  const pickMessageSound = async () => {
    if (busy) return
    setBusy('message')
    try {
      const ref = await pickCustomAudio('message')
      if (!ref) return
      patchKxPrefs('notifications', { messageCustom: ref })
      const ok = await applyMessageSound(ref, n.messageTone)
      show(ok ? t('kx.notifications.soundApplied') : t('kx.notifications.soundImportFailed'), ok ? 'success' : 'error')
    } catch {
      show(t('kx.notifications.soundPickFailed'), 'error')
    } finally {
      setBusy('')
    }
  }

  const removeMessageCustom = async () => {
    patchKxPrefs('notifications', { messageCustom: null })
    void applyMessageSound(null, n.messageTone)
    stopCustomPreview()
    setPlaying('')
    show(t('kx.notifications.soundRemoved'), 'success')
  }

  /* --------------------------------- Önizleme ------------------------------- */

  const toggleCustomPreview = async (kind: 'call' | 'message', ref: CustomSoundRef) => {
    if (playing === kind) {
      stopCustomPreview()
      setPlaying('')
      return
    }
    const ok = await previewCustomSound(ref, false)
    if (ok) setPlaying(kind)
    else show(t('kx.notifications.soundPreviewFailed'), 'error')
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

          {/* Gelen Arama Zil Sesi */}
          <Card title={t('kx.notifications.callSoundTitle')} className="border-brand/30">
            <p className="mb-3 text-[11px] leading-4 text-muted">{t('kx.notifications.customHint')}</p>
            <TonePicker<CallToneId>
              title={t('kx.notifications.callTone')}
              icon={<Phone className="h-3.5 w-3.5" />}
              value={n.callTone}
              options={CALL_TONES}
              onPick={pickCallTone}
              onPreview={previewCallTone}
              testId="tone-call"
              labelKey="kx.notifications.callTones"
            />
            <CustomSoundArea
              kind="call"
              soundRef={n.callCustom}
              busy={busy === 'call'}
              playing={playing === 'call'}
              onPick={() => void pickCallSound()}
              onRemove={() => void removeCallCustom()}
              onTogglePreview={() => n.callCustom && void toggleCustomPreview('call', n.callCustom)}
              pickLabel={t('kx.notifications.pickCallSound')}
            />
            <button type="button" className="btn-ghost w-full border border-line text-xs" onClick={() => void resetCallSound()} data-testid="reset-call-sound">
              <RotateCcw className="mr-1 h-3.5 w-3.5" />
              {t('kx.notifications.resetDefault')}
            </button>
          </Card>

          {/* Mesaj / Bildirim Sesi */}
          <Card title={t('kx.notifications.messageSoundTitle')} className="border-brand/30">
            <TonePicker<MessageToneId>
              title={t('kx.notifications.messageTone')}
              icon={<MessageSquare className="h-3.5 w-3.5" />}
              value={n.messageTone}
              options={MESSAGE_TONES}
              onPick={pickMessageTone}
              onPreview={previewMessageTone}
              testId="tone-message"
              labelKey="kx.notifications.tones"
            />
            <TonePicker<MessageToneId>
              title={t('kx.notifications.groupTone')}
              icon={<Users className="h-3.5 w-3.5" />}
              value={n.groupTone}
              options={MESSAGE_TONES}
              onPick={pickGroupTone}
              onPreview={previewMessageTone}
              testId="tone-group"
              labelKey="kx.notifications.tones"
            />
            <CustomSoundArea
              kind="message"
              soundRef={n.messageCustom}
              busy={busy === 'message'}
              playing={playing === 'message'}
              onPick={() => void pickMessageSound()}
              onRemove={() => void removeMessageCustom()}
              onTogglePreview={() => n.messageCustom && void toggleCustomPreview('message', n.messageCustom)}
              pickLabel={t('kx.notifications.pickMessageSound')}
            />
            <button type="button" className="btn-ghost w-full border border-line text-xs" onClick={() => void resetMessageSoundNative().then((ok) => {
              patchKxPrefs('notifications', { messageCustom: null, messageTone: 'classic' })
              show(ok ? t('kx.notifications.soundReset') : t('kx.notifications.soundImportFailed'), ok ? 'success' : 'error')
            })} data-testid="reset-message-sound">
              <RotateCcw className="mr-1 h-3.5 w-3.5" />
              {t('kx.notifications.resetDefault')}
            </button>
          </Card>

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
