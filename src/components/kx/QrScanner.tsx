import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, X } from 'lucide-react'

interface DetectedBarcode {
  rawValue: string
}
interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>
}
type DetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike

export function qrScanSupported(): boolean {
  return Boolean((window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector) && Boolean(navigator.mediaDevices?.getUserMedia)
}

/** Kamerayla QR okur (BarcodeDetector destekleyen WebView/Electron sürümlerinde). */
export function QrScanner({ onResult, onClose }: { onResult: (value: string) => void; onClose: () => void }) {
  const { t } = useTranslation()
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: number | null = null
    let alive = true
    const Detector = (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setMessage(t('qr.scanUnavailable'))
      return () => undefined
    }
    void navigator.mediaDevices
      .getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then((media) => {
        if (!alive) {
          media.getTracks().forEach((track) => track.stop())
          return
        }
        stream = media
        const video = videoRef.current
        if (!video) return
        video.srcObject = media
        void video.play().catch(() => undefined)
        const detector = new Detector({ formats: ['qr_code'] })
        timer = window.setInterval(async () => {
          if (video.readyState < 2) return
          try {
            const [first] = await detector.detect(video)
            if (first?.rawValue) onResult(first.rawValue)
          } catch {
            /* geçici algılama hataları yoksayılır */
          }
        }, 400)
      })
      .catch(() => setMessage(t('qr.cameraDenied')))
    return () => {
      alive = false
      if (timer !== null) window.clearInterval(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [onResult, t])

  return (
    <div className="relative overflow-hidden rounded-2xl bg-black">
      {message ? (
        <p className="flex min-h-[160px] items-center justify-center px-4 text-center text-xs text-white/80">{message}</p>
      ) : (
        <video ref={videoRef} playsInline muted className="aspect-square w-full object-cover" />
      )}
      <button type="button" className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/60 text-white" onClick={onClose} aria-label={t('common.close')}>
        <X className="h-4 w-4" />
      </button>
      <span className="pointer-events-none absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-[10px] text-white">
        <Camera className="h-3 w-3" /> QR
      </span>
    </div>
  )
}
