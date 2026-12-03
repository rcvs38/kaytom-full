import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Download, ImagePlus, Moon, Monitor, RotateCcw, Sun, Upload } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { createBackup, restoreBackup } from '../../../lib/kx/backup'
import { deleteKxBlob, downscaleImage, putKxBlob } from '../../../lib/kx/media'
import { patchKxPrefs, useKxPrefs, type FontSize } from '../../../lib/kx/prefs'
import { shareFile } from '../../../lib/share'
import type { ThemeMode } from '../../../lib/types'
import { cn } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { Card, PageHeader, Segmented, ToggleRow } from '../ui'

export const WALLPAPER_PRESETS: Array<{ id: string; kind: 'color' | 'gradient'; value: string }> = [
  { id: 'sky', kind: 'color', value: '#e0f2fe' },
  { id: 'mint', kind: 'color', value: '#dcfce7' },
  { id: 'rose', kind: 'color', value: '#fce7f3' },
  { id: 'sand', kind: 'color', value: '#fef3c7' },
  { id: 'night', kind: 'color', value: '#0b1220' },
  { id: 'ocean', kind: 'gradient', value: 'linear-gradient(160deg,#caf0f8,#90e0ef 55%,#48cae4)' },
  { id: 'dusk', kind: 'gradient', value: 'linear-gradient(160deg,#c7d2fe,#a78bfa 60%,#7c3aed)' },
  { id: 'forest', kind: 'gradient', value: 'linear-gradient(160deg,#134e4a,#0f766e 60%,#14b8a6)' },
]

export function ChatsPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { theme, setTheme } = useApp()
  const prefs = useKxPrefs()
  const wallpaperRef = useRef<HTMLInputElement>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const [includeMedia, setIncludeMedia] = useState(false)
  const [busy, setBusy] = useState<'' | 'export' | 'import'>('')
  const wallpaper = prefs.chats.wallpaper

  const themes: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
    { value: 'light', label: t('common.light'), icon: Sun },
    { value: 'dark', label: t('common.dark'), icon: Moon },
    { value: 'system', label: t('common.system'), icon: Monitor },
  ]

  const pickWallpaper = async (file: File) => {
    try {
      const blob = await downscaleImage(file, 1280, 0.72)
      await putKxBlob('wallpaper', blob)
      patchKxPrefs('chats', { wallpaper: { kind: 'custom', value: String(Date.now()) } })
      show(t('kx.chats.wallpaperSaved'), 'success')
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  const exportBackup = async () => {
    setBusy('export')
    try {
      const { file, messages, media } = await createBackup(includeMedia)
      await shareFile(file, t('kx.chats.backupShareTitle'))
      show(t('kx.chats.backupDone', { messages, media }), 'success')
    } catch {
      show(t('kx.chats.backupFailed'), 'error')
    } finally {
      setBusy('')
    }
  }

  const importBackup = async (file: File) => {
    setBusy('import')
    try {
      const result = await restoreBackup(file)
      show(t('kx.chats.restoreDone', { conversations: result.conversations, messages: result.messages }), 'success')
    } catch (error) {
      show(error instanceof Error && error.message === 'invalid_backup' ? t('kx.chats.restoreInvalid') : t('kx.chats.restoreFailed'), 'error')
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-chats">
      <PageHeader title={t('kx.settings.chats')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Card title={t('settings.theme')}>
            <div className="grid grid-cols-3 gap-2" data-testid="theme-options">
              {themes.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`theme-${value}`}
                  onClick={() => setTheme(value)}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-medium transition',
                    theme === value ? 'border-brand bg-brand/10 text-brand' : 'border-line hover:bg-hoverbg',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
          </Card>

          <Card title={t('kx.chats.wallpaperTitle')}>
            <div className="grid grid-cols-4 gap-2" data-testid="wallpaper-options">
              <button
                type="button"
                data-testid="wallpaper-default"
                onClick={() => patchKxPrefs('chats', { wallpaper: { kind: 'default', value: '' } })}
                className={cn(
                  'chat-wallpaper flex h-16 items-end justify-center rounded-xl border-2 pb-1 text-[10px] font-semibold',
                  wallpaper.kind === 'default' ? 'border-brand' : 'border-line',
                )}
              >
                {t('kx.chats.wallpaperDefault')}
              </button>
              {WALLPAPER_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`wallpaper-${preset.id}`}
                  aria-label={preset.id}
                  onClick={() => patchKxPrefs('chats', { wallpaper: { kind: preset.kind, value: preset.value } })}
                  className={cn('h-16 rounded-xl border-2', wallpaper.value === preset.value ? 'border-brand' : 'border-line')}
                  style={{ background: preset.value }}
                />
              ))}
              <button
                type="button"
                data-testid="wallpaper-custom"
                onClick={() => wallpaperRef.current?.click()}
                className={cn(
                  'flex h-16 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-[10px] font-semibold text-muted',
                  wallpaper.kind === 'custom' ? 'border-brand text-brand' : 'border-line',
                )}
              >
                <ImagePlus className="h-4 w-4" />
                {t('kx.chats.wallpaperCustom')}
              </button>
            </div>
            <input
              ref={wallpaperRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void pickWallpaper(file)
              }}
            />
            {wallpaper.kind === 'custom' && (
              <button
                type="button"
                className="btn-ghost mt-3 w-full border border-line text-xs"
                onClick={() => {
                  void deleteKxBlob('wallpaper')
                  patchKxPrefs('chats', { wallpaper: { kind: 'default', value: '' } })
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" /> {t('kx.chats.wallpaperReset')}
              </button>
            )}
          </Card>

          <Card title={t('kx.chats.fontTitle')}>
            <div data-testid="font-size-options">
              <Segmented<FontSize>
                value={prefs.chats.fontSize}
                options={[
                  { value: 'sm', label: t('kx.chats.fontSmall') },
                  { value: 'md', label: t('kx.chats.fontMedium') },
                  { value: 'lg', label: t('kx.chats.fontLarge') },
                ]}
                onChange={(value) => patchKxPrefs('chats', { fontSize: value })}
              />
            </div>
            <div className="mt-3 rounded-2xl rounded-bl-md border border-line bg-bubble px-3.5 py-2.5 text-sm">
              <p className="message-text" data-testid="font-preview">{t('kx.chats.fontPreview')}</p>
            </div>
            <div className="mt-2">
              <ToggleRow
                label={t('kx.chats.enterToSend')}
                hint={t('kx.chats.enterToSendHint')}
                enabled={prefs.chats.enterToSend}
                onToggle={() => patchKxPrefs('chats', { enterToSend: !prefs.chats.enterToSend })}
              />
            </div>
          </Card>

          <Card title={t('kx.chats.backupTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.chats.backupHint')}</p>
            <ToggleRow label={t('kx.chats.includeMedia')} hint={t('kx.chats.includeMediaHint')} enabled={includeMedia} onToggle={() => setIncludeMedia((value) => !value)} />
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className="btn-primary flex-1" disabled={busy !== ''} onClick={() => void exportBackup()} data-testid="backup-export">
                <Download className="h-4 w-4" /> {busy === 'export' ? t('common.loading') : t('kx.chats.export')}
              </button>
              <button type="button" className="btn-ghost flex-1 border border-line" disabled={busy !== ''} onClick={() => importRef.current?.click()} data-testid="backup-import">
                <Upload className="h-4 w-4" /> {busy === 'import' ? t('common.loading') : t('kx.chats.import')}
              </button>
            </div>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              data-testid="backup-import-input"
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) void importBackup(file)
              }}
            />
          </Card>
        </div>
      </div>
    </div>
  )
}
