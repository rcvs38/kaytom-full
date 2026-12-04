import { useState } from 'react'
import { Download, FolderDown, Printer, Share2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { openDeviceMedia, kaytomFolderFor, kaytomMediaSupported, saveMediaBlobToDevice } from '../lib/kaytomMedia'
import { resolveMediaUrl, useMediaUrl } from '../lib/mediaUrl'
import { fileFromUrl, printFile, shareFile } from '../lib/share'
import type { Message } from '../lib/types'
import { downloadUrl, formatBytes, formatDate } from '../lib/utils'
import { useToast } from './Toast'

interface Props {
  message: Message | null
  onClose: () => void
}

export function MediaViewer({ message, onClose }: Props) {
  const { t, i18n } = useTranslation()
  const { show } = useToast()
  const [busy, setBusy] = useState(false)
  const [savedPath, setSavedPath] = useState('')
  const mediaUrlValue = useMediaUrl(message?.attachment?.url)
  if (!message?.attachment) return null
  const attachment = message.attachment
  const folder = kaytomFolderFor(message.kind, attachment.name, message.meta as { screenshot?: boolean } | undefined)

  const openWith = async (kind: 'share' | 'print') => {
    if (busy) return
    setBusy(true)
    try {
      const file = await fileFromUrl(await resolveMediaUrl(attachment.url), attachment.name, attachment.mime)
      if (kind === 'share') await shareFile(file)
      else await printFile(file)
    } catch {
      show(t('errors.generic'), 'error')
    } finally {
      setBusy(false)
    }
  }

  // Android: dosyayı türüne göre KAYTOM alt klasörüne kaydedip uygulamayla açar.
  // PC/web: tarayıcı indirmesi.
  const saveAttachment = async (openAfter = true) => {
    if (busy) return
    setBusy(true)
    try {
      const url = await resolveMediaUrl(attachment.url)
      const response = await fetch(url)
      if (!response.ok) throw new Error('fetch_failed')
      const blob = await response.blob()
      const saved = await saveMediaBlobToDevice(blob, attachment.name, attachment.mime || blob.type, folder)
      if (saved) {
        setSavedPath(saved.displayPath)
        show(`${t('media.savedTo')} ${saved.displayPath}`)
        if (openAfter && message.kind !== 'audio') {
          const opened = await openDeviceMedia(saved.uri, attachment.mime || blob.type)
          if (opened) return
        }
        return
      }
      downloadUrl(mediaUrlValue, attachment.name)
    } catch {
      show(t('errors.generic'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const iconButton = 'flex h-10 w-10 items-center justify-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40'

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-950/95 animate-fade-in" onMouseDown={onClose}>
      <div className="flex items-center gap-2 px-4 py-4 text-white" onMouseDown={(event) => event.stopPropagation()}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{attachment.name}</p>
          <p className="text-xs text-white/60">{formatBytes(attachment.size)} · {formatDate(message.createdAt, i18n.language)}</p>
          {savedPath && <p className="truncate text-[11px] text-emerald-300">{savedPath}</p>}
        </div>
        <button
          type="button"
          className={iconButton}
          disabled={busy}
          onClick={() => void saveAttachment(true)}
          aria-label={t('media.download')}
          title={kaytomMediaSupported() ? t('media.saveToDevice') : t('media.download')}
        >
          {kaytomMediaSupported() ? <FolderDown className="h-5 w-5" /> : <Download className="h-5 w-5" />}
        </button>
        <button
          type="button"
          className={iconButton}
          disabled={busy}
          onClick={() => void openWith('share')}
          aria-label={t('media.share')}
          title={t('media.share')}
        >
          <Share2 className="h-5 w-5" />
        </button>
        <button
          type="button"
          className={iconButton}
          disabled={busy}
          onClick={() => void openWith('print')}
          aria-label={t('media.print')}
          title={t('media.print')}
        >
          <Printer className="h-5 w-5" />
        </button>
        <button
          type="button"
          className={iconButton}
          onClick={onClose}
          aria-label={t('media.close')}
          title={t('media.close')}
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-auto p-4" onMouseDown={(event) => event.stopPropagation()}>
        {message.kind === 'image' && <img src={mediaUrlValue} alt={attachment.name} className="max-h-full max-w-full rounded-lg object-contain" />}
        {message.kind === 'video' && <video src={mediaUrlValue} controls autoPlay className="max-h-full max-w-full rounded-lg" />}
        {message.kind === 'audio' && <audio src={mediaUrlValue} controls className="w-full max-w-xl" />}
        {message.kind === 'file' && (
          <div className="rounded-2xl bg-white/10 px-8 py-10 text-center text-white">
            <p className="text-lg font-semibold">{attachment.name}</p>
            <p className="mt-2 text-sm text-white/60">{formatBytes(attachment.size)}</p>
            <p className="mt-1 text-xs text-emerald-300">{kaytomMediaSupported() && savedPath ? savedPath : ''}</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button type="button" disabled={busy} className="rounded-xl bg-brand px-5 py-2.5 text-sm font-semibold disabled:opacity-40" onClick={() => void saveAttachment(kaytomMediaSupported())}>
                {kaytomMediaSupported() ? t('media.saveToDevice') : t('media.download')}
              </button>
              <button type="button" disabled={busy} className="rounded-xl bg-white/15 px-5 py-2.5 text-sm font-semibold disabled:opacity-40" onClick={() => void openWith('share')}>
                {t('media.share')}
              </button>
              <button type="button" disabled={busy} className="rounded-xl bg-white/15 px-5 py-2.5 text-sm font-semibold disabled:opacity-40" onClick={() => void openWith('print')}>
                {t('media.print')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
