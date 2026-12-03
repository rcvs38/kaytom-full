import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Mic, RefreshCw, Send, X } from 'lucide-react'
import { ensureCallPermissions } from '../../../lib/permissions'
import { cn, formatClock } from '../../../lib/utils'
import { useToast } from '../../Toast'

export interface VideoNoteResult {
  blob: Blob
  duration: number
  extension: string
  viewOnce: boolean
}

const MAX_SECONDS = 60
const HOLD_MS = 450

function pickMime(): string {
  const candidates = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4']
  if (typeof MediaRecorder === 'undefined') return ''
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
}

/**
 * Yuvarlak video mesaj kaydı. Basılı tutup bırakınca gönderir; kısa dokunuşla kayıt
 * başlar, tekrar dokununca durur ve gönderilir.
 */
export function VideoNoteRecorder({ open, onClose, onSend }: { open: boolean; onClose: () => void; onSend: (result: VideoNoteResult) => Promise<void> }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const startedAt = useRef(0)
  const downAt = useRef(0)
  const holding = useRef(false)
  const cancelled = useRef(false)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [viewOnce, setViewOnce] = useState(false)
  const [sending, setSending] = useState(false)
  const [ready, setReady] = useState(false)
  const viewOnceRef = useRef(false)
  viewOnceRef.current = viewOnce

  const release = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setReady(false)
  }, [])

  const openCamera = useCallback(async () => {
    release()
    try {
      await ensureCallPermissions('video')
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: facing, width: { ideal: 480 }, height: { ideal: 480 } },
        audio: { echoCancellation: true, noiseSuppression: true },
      })
      streamRef.current = stream
      const video = videoRef.current
      if (video) {
        video.srcObject = stream
        void video.play().catch(() => undefined)
      }
      setReady(true)
    } catch {
      show(t('kx.videoNote.cameraDenied'), 'error')
      onClose()
    }
  }, [facing, onClose, release, show, t])

  useEffect(() => {
    if (!open) {
      release()
      setRecording(false)
      setElapsed(0)
      setViewOnce(false)
      setSending(false)
      return
    }
    void openCamera()
    return () => release()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facing])

  const finish = useCallback(
    (send: boolean) => {
      const recorder = recorderRef.current
      if (!recorder) return
      cancelled.current = !send
      recorderRef.current = null
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop()
        } catch {
          /* kayıt zaten durmuş */
        }
      }
    },
    [],
  )

  const begin = () => {
    const stream = streamRef.current
    if (!stream || recorderRef.current || sending) return
    if (typeof MediaRecorder === 'undefined') return show(t('errors.micUnsupported'), 'error')
    const mime = pickMime()
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 700_000, audioBitsPerSecond: 64_000 })
    } catch {
      return show(t('errors.micUnsupported'), 'error')
    }
    chunksRef.current = []
    cancelled.current = false
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onstop = () => {
      setRecording(false)
      const duration = Math.max(0.5, (Date.now() - startedAt.current) / 1000)
      const type = recorder.mimeType || mime || 'video/webm'
      const blob = new Blob(chunksRef.current, { type })
      chunksRef.current = []
      if (cancelled.current) return
      if (blob.size < 2048 || duration < 0.8) {
        show(t('kx.videoNote.tooShort'), 'error')
        return
      }
      setSending(true)
      void onSend({ blob, duration, extension: type.includes('mp4') ? 'mp4' : 'webm', viewOnce: viewOnceRef.current })
        .then(() => onClose())
        .catch(() => show(t('errors.generic'), 'error'))
        .finally(() => setSending(false))
    }
    recorderRef.current = recorder
    startedAt.current = Date.now()
    setElapsed(0)
    setRecording(true)
    recorder.start(200)
  }

  useEffect(() => {
    if (!recording) return
    const timer = window.setInterval(() => {
      const seconds = (Date.now() - startedAt.current) / 1000
      setElapsed(seconds)
      if (seconds >= MAX_SECONDS) finish(true)
    }, 200)
    return () => window.clearInterval(timer)
  }, [finish, recording])

  const close = () => {
    cancelled.current = true
    if (recorderRef.current) finish(false)
    onClose()
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center bg-slate-950/95 text-white" data-testid="video-note-recorder">
      <div className="safe-top flex w-full items-center gap-3 px-4 py-3">
        <button type="button" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10" onClick={close} aria-label={t('common.cancel')} data-testid="video-note-cancel">
          <X className="h-5 w-5" />
        </button>
        <p className="flex-1 text-center text-sm font-semibold">{t('kx.videoNote.title')}</p>
        <button
          type="button"
          data-testid="video-note-viewonce"
          onClick={() => setViewOnce((value) => !value)}
          className={cn('flex h-10 w-10 items-center justify-center rounded-full border-2 border-dashed text-sm font-bold', viewOnce ? 'border-brand bg-brand text-white' : 'border-white/60')}
          aria-pressed={viewOnce}
          title={t('kx.viewOnce.label')}
        >
          1
        </button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        <div
          className="video-note-ring flex h-[290px] w-[290px] items-center justify-center rounded-full p-1.5"
          style={{ ['--progress' as string]: `${Math.round((elapsed / MAX_SECONDS) * 100)}%` }}
        >
          <div className="h-full w-full overflow-hidden rounded-full bg-black">
            <video ref={videoRef} muted playsInline className={cn('h-full w-full object-cover', facing === 'user' && '-scale-x-100')} />
          </div>
        </div>
        <p className="text-lg font-semibold tabular-nums" data-testid="video-note-time">
          {recording ? <span className="text-rose-400">● {formatClock(elapsed)}</span> : formatClock(0)}
        </p>
        <p className="max-w-xs px-6 text-center text-xs text-white/60">{recording ? t('kx.videoNote.recordingHint') : t('kx.videoNote.hint')}</p>
      </div>

      <div className="safe-bottom flex w-full items-center justify-center gap-8 pb-8">
        <button
          type="button"
          disabled={recording || sending}
          onClick={() => setFacing((value) => (value === 'user' ? 'environment' : 'user'))}
          className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 disabled:opacity-30"
          aria-label={t('kx.videoNote.flip')}
        >
          <RefreshCw className="h-5 w-5" />
        </button>
        <button
          type="button"
          data-testid="video-note-record"
          disabled={!ready || sending}
          onPointerDown={(event) => {
            event.preventDefault()
            if (recorderRef.current) {
              finish(true)
              return
            }
            downAt.current = Date.now()
            holding.current = true
            begin()
          }}
          onPointerUp={() => {
            if (holding.current && recorderRef.current && Date.now() - downAt.current > HOLD_MS) finish(true)
            holding.current = false
          }}
          onPointerCancel={() => {
            holding.current = false
          }}
          className={cn(
            'flex h-[76px] w-[76px] touch-none items-center justify-center rounded-full border-4 border-white transition disabled:opacity-40',
            recording ? 'bg-rose-500' : 'bg-white/10',
          )}
          aria-label={recording ? t('kx.videoNote.send') : t('kx.videoNote.record')}
        >
          {recording ? <Send className="h-7 w-7" /> : <span className="h-8 w-8 rounded-full bg-rose-500" />}
        </button>
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-white/70">
          <Mic className="h-5 w-5" />
        </span>
      </div>
    </div>
  )
}
