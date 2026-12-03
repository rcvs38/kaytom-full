import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Capacitor } from '@capacitor/core'
import { PrivacyScreen } from '@capacitor-community/privacy-screen'
import { EyeOff, X } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { useMediaUrl } from '../../../lib/mediaUrl'
import { applyPrivacySettings } from '../../../lib/security'
import type { Message } from '../../../lib/types'

interface SecureBridge {
  setContentProtection?: (value: boolean) => Promise<boolean>
}

/** Ekran görüntüsü/kayıt korumasını (Android FLAG_SECURE, masaüstü içerik koruması) zorla açar. */
async function forceProtection(enabled: boolean): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      if (enabled) await PrivacyScreen.enable()
    } catch {
      /* eklenti yok */
    }
  }
  const bridge = (window as unknown as { kaytomSecure?: SecureBridge }).kaytomSecure
  try {
    await bridge?.setContentProtection?.(enabled)
  } catch {
    /* masaüstü değil */
  }
}

/**
 * Bir kez görüntüle: medya açılırken ekran görüntüsü engeli zorla açılır, indirme/kopyalama
 * kapalıdır; kapatılınca (veya uygulama arka plana geçince) medya iki tarafta da silinir.
 */
export function ViewOnceViewer({ message, onClose }: { message: Message; onClose: () => void }) {
  const { t } = useTranslation()
  const { consumeViewOnce } = useApp()
  const url = useMediaUrl(message.attachment?.url)
  const closed = useRef(false)

  const finish = () => {
    if (closed.current) return
    closed.current = true
    void consumeViewOnce(message.id).finally(() => {
      void applyPrivacySettings()
      onClose()
    })
  }

  useEffect(() => {
    void forceProtection(true)
    const hidden = () => {
      if (document.visibilityState === 'hidden') finish()
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      if (!closed.current) {
        closed.current = true
        void consumeViewOnce(message.id).finally(() => void applyPrivacySettings())
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const block = (event: { preventDefault: () => void }) => event.preventDefault()

  return (
    <div
      className="view-once-guard fixed inset-0 z-[120] flex flex-col bg-black text-white"
      data-testid="view-once-viewer"
      onContextMenu={block}
      onDragStart={block}
    >
      <div className="safe-top flex items-center gap-3 px-4 py-3">
        <EyeOff className="h-5 w-5 text-brand" />
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{t('kx.viewOnce.viewing')}</p>
        <button type="button" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10" onClick={finish} aria-label={t('common.close')} data-testid="view-once-close">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-1 items-center justify-center overflow-hidden p-4">
        {!url && <p className="text-sm text-white/60">{t('common.loading')}</p>}
        {url && message.kind === 'image' && <img src={url} alt="" draggable={false} className="max-h-full max-w-full rounded-lg object-contain" />}
        {url && message.kind === 'video' && (
          <video
            src={url}
            autoPlay
            playsInline
            controls
            controlsList="nodownload noplaybackrate noremoteplayback"
            disablePictureInPicture
            disableRemotePlayback
            onContextMenu={block}
            className="max-h-full max-w-full rounded-lg"
            onEnded={() => undefined}
          />
        )}
        {url && message.kind === 'audio' && (
          <audio src={url} autoPlay controls controlsList="nodownload noplaybackrate" onContextMenu={block} className="w-full max-w-md" />
        )}
      </div>
      <p className="safe-bottom px-6 pb-4 text-center text-[11px] text-white/60">{t('kx.viewOnce.closeNote')}</p>
    </div>
  )
}
