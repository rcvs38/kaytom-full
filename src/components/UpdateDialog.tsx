import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, Download, Rocket, ShieldAlert, XCircle } from 'lucide-react'
import {
  canInstallApk,
  dismissPendingUpdate,
  installUpdate,
  markUpdateSeen,
  onUpdateProgress,
  openInstallSettings,
  subscribeUpdateDialogs,
  type AppUpdateInfo,
} from '../lib/appUpdate'
import { cn } from '../lib/utils'

type Stage = 'idle' | 'downloading' | 'installing' | 'launched' | 'opened' | 'failed' | 'needs_permission'

/**
 * "Yeni Güncelleme Mevcut" penceresi.
 * - Zorunlu güncelleme: kapatılamaz, yalnızca "Şimdi Güncelle" sunulur.
 * - Zorunlu olmayan: "Daha Sonra" ile kapatılır (bir kez gösterilir).
 * - İndirme ilerlemesi Android'de native olayla, PC'de Electron köprüsüyle gelir.
 */
export function UpdateDialog() {
  const { t } = useTranslation()
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null)
  const [stage, setStage] = useState<Stage>('idle')
  const [received, setReceived] = useState(0)
  const [total, setTotal] = useState(0)

  useEffect(() => {
    const off = subscribeUpdateDialogs((info) => {
      setUpdate(info)
      // Her yeni bildirimde (yeni yayın / yeniden tetikleme) akışı temizle:
      // "installing" durumunda asılı kalan buton yeniden aktif olur.
      setStage('idle')
      setReceived(0)
      setTotal(0)
    })
    return off
  }, [])

  const startNow = async () => {
    if (!update || stage === 'downloading') return
    // Güncelleme başlatıldı: bu sürüm "görüldü" işaretlenir; kurulum askıda kalırsa
    // aynı sürüm tekrar kaşıtmaz (zorunlu güncellemeler yine de yeniden çıkar).
    markUpdateSeen(update)
    setStage('downloading')
    setReceived(0)
    setTotal(0)
    const off = onUpdateProgress((receivedBytes, totalBytes) => {
      setReceived(receivedBytes)
      setTotal(totalBytes)
    })
    try {
      const result = await installUpdate(update)
      setStage(result === 'installing' ? 'installing' : result)
      if (result === 'failed') setReceived(0)
    } catch {
      setStage('failed')
    } finally {
      off()
    }
  }

  // "Bilinmeyen kaynaklardan kurulum" izni verilip dönüldüğünde otomatik yeniden dene.
  const retryFromPermission = async () => {
    if (!update) return
    const allowed = await canInstallApk()
    if (allowed) void startNow()
  }

  const dismiss = () => {
    dismissPendingUpdate()
  }

  if (!update) return null

  const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0
  const busy = stage === 'downloading' || stage === 'installing'
  const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1)

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md animate-slide-up rounded-3xl border border-brand/30 bg-surface shadow-2xl">
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-center gap-2">
            <Rocket className="h-5 w-5 text-brand" />
            <h2 className="text-base font-bold">{t('kx.update.title')}</h2>
          </div>
          {update.mandatory && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-500">
              <AlertTriangle className="h-3.5 w-3.5" />
              {t('kx.update.mandatory')}
            </p>
          )}
        </div>

        <div className="px-5 py-4">
          <p className="mb-2 text-xs leading-5 text-muted">{t('kx.update.subtitle')}</p>
          <div className="mb-3 flex items-center gap-2 rounded-xl bg-brand/5 p-3">
            <span className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white">{t('kx.update.version', { version: update.version })}</span>
            {update.buildCode > 0 && <span className="text-[10px] text-muted">build {update.buildCode}</span>}
          </div>

          {update.notes && (
            <div className="mb-3 rounded-xl bg-hoverbg p-3">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">{t('kx.update.notesLabel')}</p>
              <p className="text-xs leading-5">{update.notes}</p>
            </div>
          )}

          {(stage === 'downloading' || stage === 'installing') && (
            <div className="mb-3 rounded-xl border border-line p-3">
              <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold">
                <Download className="h-4 w-4 text-brand" />
                {stage === 'installing' ? t('kx.update.installing') : t('kx.update.downloading')}
              </div>
              {stage === 'downloading' && (
                <>
                  <div className="h-2 overflow-hidden rounded-full bg-line">
                    <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${percent}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-muted">
                    {total > 0 ? t('kx.update.mb', { received: mb(received), total: mb(total) }) : `${percent}%`}
                  </p>
                </>
              )}
            </div>
          )}

          {stage === 'launched' && (
            <div className="mb-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
              {t('kx.update.launched')}
            </div>
          )}

          {stage === 'opened' && (
            <div className="mb-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 p-3 text-xs font-semibold text-emerald-600">
              <CheckCircle2 className="h-4 w-4" />
              {t('kx.update.opened')}
            </div>
          )}

          {stage === 'failed' && (
            <div className="mb-3 flex items-center gap-2 rounded-xl bg-rose-500/10 p-3 text-xs font-semibold text-rose-500">
              <XCircle className="h-4 w-4" />
              {t('kx.update.failed')}
            </div>
          )}

          {stage === 'needs_permission' && (
            <div className="mb-3 flex items-start gap-2 rounded-xl bg-amber-500/10 p-3 text-xs font-medium text-amber-600">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{t('kx.update.installPermission')}</span>
            </div>
          )}
        </div>

        <div className="border-t border-line px-5 py-4">
          {stage === 'needs_permission' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  void openInstallSettings()
                  window.setTimeout(() => void retryFromPermission(), 600)
                }}
                className="btn-primary w-full"
              >
                <ShieldAlert className="h-4 w-4" />
                {t('kx.update.grantPermission')}
              </button>
              <button
                type="button"
                onClick={retryFromPermission}
                className="mt-2 w-full rounded-xl border border-line py-2.5 text-sm font-medium text-muted hover:bg-hoverbg"
              >
                {t('kx.update.tryAgain')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void startNow()}
                className={cn('btn-primary w-full', busy && 'opacity-60')}
              >
                <Download className="h-4 w-4" />
                {busy ? t('kx.update.downloading') : t('kx.update.now')}
              </button>
              {!update.mandatory && stage !== 'launched' && stage !== 'opened' && (
                <button type="button" className="mt-2 w-full rounded-xl border border-line py-2.5 text-sm font-medium text-muted hover:bg-hoverbg" onClick={dismiss}>
                  {t('kx.update.later')}
                </button>
              )}
              {update.mandatory && stage === 'failed' && (
                <p className="mt-2 text-center text-[11px] text-rose-500">{t('kx.update.mandatory')}</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}