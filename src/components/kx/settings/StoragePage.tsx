import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Database, FileWarning, Globe, Smartphone, Trash2, Wifi } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { patchKxPrefs, useKxPrefs, type DownloadSet } from '../../../lib/kx/prefs'
import {
  analyzeStorage,
  clearConversationMedia,
  clearLargeFiles,
  LARGE_FILE_BYTES,
  removeMessageMedia,
  useNetworkMode,
  type NetworkMode,
} from '../../../lib/kx/storage'
import { cn, formatBytes } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { Card, PageHeader, Switch } from '../ui'

const NETWORKS: Array<{ id: NetworkMode; icon: typeof Wifi; key: string }> = [
  { id: 'mobile', icon: Smartphone, key: 'kx.storage.mobile' },
  { id: 'wifi', icon: Wifi, key: 'kx.storage.wifi' },
  { id: 'roaming', icon: Globe, key: 'kx.storage.roaming' },
]

const MEDIA_TYPES: Array<{ id: keyof DownloadSet; key: string }> = [
  { id: 'photos', key: 'kx.storage.photos' },
  { id: 'audio', key: 'kx.storage.audio' },
  { id: 'video', key: 'kx.storage.video' },
  { id: 'documents', key: 'kx.storage.documents' },
]

export function StoragePage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { messages, conversations, refresh } = useApp()
  const prefs = useKxPrefs()
  const mode = useNetworkMode()
  const [busy, setBusy] = useState(false)
  // Mesaj veya sohbet listesi değişince yeniden hesaplanır.
  const report = useMemo(() => analyzeStorage(), [messages, conversations])
  const maxBytes = Math.max(1, ...report.chats.map((chat) => chat.bytes))

  const run = async (task: () => Promise<number>, doneKey: string) => {
    setBusy(true)
    try {
      const count = await task()
      await refresh()
      show(t(doneKey, { count }), 'success')
    } catch {
      show(t('errors.generic'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-storage">
      <PageHeader title={t('kx.settings.storage')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Card>
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-brand/10 text-brand">
                <Database className="h-5 w-5" />
              </span>
              <div>
                <p className="text-lg font-bold" data-testid="storage-total">{formatBytes(report.total)}</p>
                <p className="text-xs text-muted">{t('kx.storage.summary', { chats: report.chats.length, messages: report.textMessages })}</p>
              </div>
            </div>
          </Card>

          <Card title={t('kx.storage.byChat')}>
            {report.chats.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted">{t('kx.storage.noMedia')}</p>
            ) : (
              <div className="space-y-3" data-testid="storage-chats">
                {report.chats.map((chat) => (
                  <div key={chat.conversationId}>
                    <div className="mb-1 flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{chat.title}</span>
                      <span className="text-xs text-muted">{formatBytes(chat.bytes)}</span>
                      <button
                        type="button"
                        className="icon-btn h-8 w-8 text-rose-500"
                        disabled={busy}
                        aria-label={t('kx.storage.clearChat')}
                        title={t('kx.storage.clearChat')}
                        onClick={() => {
                          if (window.confirm(t('kx.storage.clearChatConfirm', { name: chat.title }))) {
                            void run(() => clearConversationMedia(chat.conversationId), 'kx.storage.cleared')
                          }
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-hoverbg">
                      <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(3, (chat.bytes / maxBytes) * 100)}%` }} />
                    </div>
                    <p className="mt-1 text-[10px] text-muted">
                      {t('kx.storage.photos')} {formatBytes(chat.byGroup.image)} · {t('kx.storage.video')} {formatBytes(chat.byGroup.video)} · {t('kx.storage.audio')}{' '}
                      {formatBytes(chat.byGroup.audio)} · {t('kx.storage.documents')} {formatBytes(chat.byGroup.file)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={t('kx.storage.largeTitle', { size: formatBytes(LARGE_FILE_BYTES) })}>
            {report.large.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted">{t('kx.storage.noLarge')}</p>
            ) : (
              <>
                <div className="mb-3 space-y-1.5" data-testid="storage-large">
                  {report.large.slice(0, 30).map((file) => (
                    <div key={file.messageId} className="flex items-center gap-2 rounded-xl bg-hoverbg px-3 py-2">
                      <FileWarning className="h-4 w-4 shrink-0 text-amber-500" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold">{file.name}</span>
                        <span className="block truncate text-[10px] text-muted">{file.title}</span>
                      </span>
                      <span className="text-xs text-muted">{formatBytes(file.bytes)}</span>
                      <button
                        type="button"
                        className="icon-btn h-8 w-8 text-rose-500"
                        disabled={busy}
                        aria-label={t('common.delete')}
                        onClick={() => void run(async () => ((await removeMessageMedia(file.messageId)) ? 1 : 0), 'kx.storage.cleared')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  className="btn-primary w-full bg-rose-500 hover:bg-rose-600"
                  disabled={busy}
                  data-testid="storage-clear-large"
                  onClick={() => {
                    if (window.confirm(t('kx.storage.clearLargeConfirm', { count: report.large.length }))) {
                      void run(() => clearLargeFiles(), 'kx.storage.cleared')
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" /> {t('kx.storage.clearLarge')}
                </button>
              </>
            )}
          </Card>

          <Card title={t('kx.storage.autoTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.storage.autoHint', { network: t(`kx.storage.${mode}`) })}</p>
            <div className="overflow-hidden rounded-xl border border-line" data-testid="auto-download">
              <div className="grid grid-cols-[1.3fr_repeat(4,1fr)] bg-hoverbg px-2 py-2 text-[10px] font-bold uppercase text-muted">
                <span />
                {MEDIA_TYPES.map((type) => (
                  <span key={type.id} className="text-center">{t(type.key)}</span>
                ))}
              </div>
              {NETWORKS.map(({ id, icon: Icon, key }) => (
                <div key={id} className={cn('grid grid-cols-[1.3fr_repeat(4,1fr)] items-center border-t border-line px-2 py-2', mode === id && 'bg-brand/5')}>
                  <span className="flex items-center gap-1.5 text-xs font-semibold">
                    <Icon className="h-3.5 w-3.5 text-brand" /> {t(key)}
                  </span>
                  {MEDIA_TYPES.map((type) => {
                    const enabled = prefs.data[id][type.id]
                    return (
                      <button
                        key={type.id}
                        type="button"
                        role="switch"
                        aria-checked={enabled}
                        data-testid={`auto-${id}-${type.id}`}
                        onClick={() => patchKxPrefs('data', { [id]: { ...prefs.data[id], [type.id]: !enabled } })}
                        className="flex justify-center"
                      >
                        <Switch enabled={enabled} />
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
