import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { useTranslation } from 'react-i18next'
import { Camera, Copy, Download, ExternalLink, Link2, ScanLine, UserPlus, X } from 'lucide-react'
import { getApkDownloadUrl, setApkDownloadUrl } from '../lib/appLinks'
import { useApp } from '../lib/AppContext'
import { getRelayInfo, setStoredRelayUrl } from '../lib/signaling'
import { cn } from '../lib/utils'
import { Modal } from './Modal'
import { useToast } from './Toast'

const CONTACT_PREFIX = 'KAYTOM:CONTACT:v1:'
const RELAY_PREFIX = 'KAYTOM:RELAY:v1:'

interface ContactPayload {
  n: string
  p: string
  e: string
}

interface DetectedBarcode {
  rawValue: string
}

interface BarcodeDetectorLike {
  detect: (source: CanvasImageSource) => Promise<DetectedBarcode[]>
}

type DetectorConstructor = new (options?: { formats?: string[] }) => BarcodeDetectorLike

function encodeContact(payload: ContactPayload): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  let binary = ''
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte)
  })
  return `${CONTACT_PREFIX}${btoa(binary)}`
}

function decodeContact(value: string): ContactPayload | null {
  try {
    const trimmed = value.trim()
    const encoded = trimmed.startsWith(CONTACT_PREFIX) ? trimmed.slice(CONTACT_PREFIX.length) : trimmed
    const binary = atob(encoded)
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ContactPayload>
    if (!parsed || typeof parsed.n !== 'string' || !parsed.n.trim()) return null
    return { n: parsed.n.trim(), p: typeof parsed.p === 'string' ? parsed.p.trim() : '', e: typeof parsed.e === 'string' ? parsed.e.trim() : '' }
  } catch {
    return null
  }
}

function isValidUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

interface Props {
  open: boolean
  onClose: () => void
}

export function QrPanel({ open, onClose }: Props) {
  const { t } = useTranslation()
  const { me, addContact } = useApp()
  const { show } = useToast()
  const [tab, setTab] = useState<'install' | 'contact' | 'relay'>('install')
  const [relayUrl, setRelayUrl] = useState('')
  const [scanMode, setScanMode] = useState<'contact' | 'relay'>('contact')
  const [url, setUrl] = useState(() => getApkDownloadUrl())
  const [pasted, setPasted] = useState('')
  const [scanning, setScanning] = useState(false)
  const [scanMessage, setScanMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const timerRef = useRef<number | null>(null)

  const contactCode = me
    ? encodeContact({ n: me.displayName, p: me.phone ?? '', e: me.email ?? '' })
    : ''

  const stopScanner = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    timerRef.current = null
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    if (videoRef.current) videoRef.current.srcObject = null
    setScanning(false)
  }

  useEffect(() => {
    if (!open) {
      stopScanner()
      return () => undefined
    }
    void getRelayInfo().then((info) => setRelayUrl(info.url))
    return () => stopScanner()
  }, [open])

  const saveUrl = () => {
    const value = url.trim()
    if (value && !isValidUrl(value)) return show(t('qr.noLink'), 'error')
    setApkDownloadUrl(value)
    show(t('qr.downloadUrlSaved'), 'success')
  }

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      show(t('common.copied'), 'success')
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  const importContact = async (value: string) => {
    const payload = decodeContact(value)
    if (!payload) return show(t('qr.invalid'), 'error')
    setBusy(true)
    try {
      await addContact({ name: payload.n, phone: payload.p, email: payload.e, source: 'manual' })
      setPasted('')
      stopScanner()
      show(t('qr.imported'), 'success')
    } catch {
      show(t('contacts.addFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const applyRelay = (value: string) => {
    const trimmed = value.trim()
    const candidate = trimmed.startsWith(RELAY_PREFIX) ? trimmed.slice(RELAY_PREFIX.length) : trimmed
    try {
      const parsed = new URL(candidate)
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.searchParams.get('token')) {
        show(t('qr.invalidRelay'), 'error')
        return false
      }
      setStoredRelayUrl(candidate)
      setRelayUrl(candidate)
      setPasted('')
      stopScanner()
      show(t('qr.relaySaved'), 'success')
      return true
    } catch {
      show(t('qr.invalidRelay'), 'error')
      return false
    }
  }

  const handleDetected = (value: string) => {
    if (value.startsWith(RELAY_PREFIX) || /^https?:\/\//i.test(value.trim())) applyRelay(value)
    else void importContact(value)
  }

  const startScanner = async (mode: 'contact' | 'relay' = 'contact') => {
    setScanMode(mode)
    const Detector = (window as unknown as { BarcodeDetector?: DetectorConstructor }).BarcodeDetector
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setScanMessage(t('qr.scanUnavailable'))
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      streamRef.current = stream
      setScanMessage('')
      setScanning(true)
      // video elemanı scanning state'iyle mount edilir; bir sonraki karede bağlanır.
      window.requestAnimationFrame(() => {
        const video = videoRef.current
        if (!video) return
        video.srcObject = stream
        void video.play().catch(() => undefined)
        const detector = new Detector({ formats: ['qr_code'] })
        timerRef.current = window.setInterval(async () => {
          if (video.readyState < 2) return
          try {
            const results = await detector.detect(video)
            const first = results[0]?.rawValue
            if (first) {
              stopScanner()
              handleDetected(first)
            }
          } catch {
            /* ignore transient detection errors */
          }
        }, 400)
      })
    } catch {
      setScanMessage(t('qr.cameraDenied'))
      stopScanner()
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('qr.title')} wide>
      <p className="mb-4 text-sm text-muted">{t('qr.subtitle')}</p>

      <div className="mb-5 grid grid-cols-3 gap-2 rounded-xl bg-hoverbg p-1">
        <button
          type="button"
          onClick={() => { stopScanner(); setTab('install') }}
          className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition', tab === 'install' ? 'bg-surface text-brand shadow-sm' : 'text-muted')}
        >
          <Download className="h-4 w-4" /> {t('qr.tabInstall')}
        </button>
        <button
          type="button"
          onClick={() => { stopScanner(); setTab('contact') }}
          className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition', tab === 'contact' ? 'bg-surface text-brand shadow-sm' : 'text-muted')}
        >
          <UserPlus className="h-4 w-4" /> {t('qr.tabContact')}
        </button>
        <button
          type="button"
          onClick={() => { stopScanner(); setTab('relay') }}
          className={cn('flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-semibold transition', tab === 'relay' ? 'bg-surface text-brand shadow-sm' : 'text-muted')}
        >
          <Link2 className="h-4 w-4" /> {t('qr.tabRelay')}
        </button>
      </div>

      {tab === 'install' ? (
        <div className="flex flex-col items-center">
          <label className="mb-2 w-full block">
            <span className="mb-1 block text-xs font-semibold text-muted">{t('qr.downloadUrl')}</span>
            <input
              className="input"
              type="url"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              onBlur={saveUrl}
              placeholder="https://example.com/KAYTOM-1.0.0-android.apk"
            />
          </label>
          <p className="mb-4 w-full text-[11px] leading-5 text-muted">{t('qr.downloadUrlHint')}</p>
          <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
            <QRCodeSVG value={isValidUrl(url) ? url.trim() : 'https://kaytom.local/install'} size={190} level="M" marginSize={2} title={t('qr.installQr')} />
          </div>
          <p className="mt-3 text-center text-xs text-muted">{t('qr.installHint')}</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <button type="button" className="btn-ghost border border-line" onClick={() => void copy(url.trim())} disabled={!url.trim()}>
              <Copy className="h-4 w-4" /> {t('qr.copyLink')}
            </button>
            <button type="button" className="btn-primary" onClick={saveUrl} disabled={!url.trim()}>
              <Download className="h-4 w-4" /> {t('common.save')}
            </button>
            {isValidUrl(url) && (
              <a className="btn-ghost border border-line" href={url.trim()} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" /> {t('qr.openLink')}
              </a>
            )}
          </div>
        </div>
      ) : tab === 'relay' ? (
        <div>
          <p className="mb-3 text-xs leading-5 text-muted">{t('qr.relayHint')}</p>
          <div className="flex flex-col items-center">
            {relayUrl ? (
              <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
                <QRCodeSVG value={`${RELAY_PREFIX}${relayUrl}`} size={170} level="M" marginSize={2} title={t('qr.tabRelay')} />
              </div>
            ) : (
              <p className="rounded-xl bg-hoverbg p-3 text-center text-xs text-muted">{t('qr.relayMissing')}</p>
            )}
            {relayUrl && (
              <button type="button" className="btn-ghost mt-3 border border-line" onClick={() => void copy(`${RELAY_PREFIX}${relayUrl}`)}>
                <Copy className="h-4 w-4" /> {t('qr.copyRelay')}
              </button>
            )}
          </div>

          <div className="mt-5 border-t border-line pt-4">
            <div className="mb-2 flex items-center gap-2">
              <ScanLine className="h-4 w-4 text-brand" />
              <span className="text-xs font-bold">{t('qr.scan')}</span>
            </div>
            {!scanning || scanMode !== 'relay' ? (
              <button type="button" className="btn-ghost w-full border border-line" onClick={() => void startScanner('relay')}>
                <Camera className="h-4 w-4" /> {t('qr.scan')}
              </button>
            ) : (
              <div className="space-y-2">
                <video ref={videoRef} autoPlay playsInline muted className="h-44 w-full rounded-xl bg-black object-cover" />
                <button type="button" className="btn-ghost w-full border border-rose-500/40 text-rose-500" onClick={stopScanner}>
                  <X className="h-4 w-4" /> {t('qr.stopScan')}
                </button>
              </div>
            )}
            {scanMessage && <p className="mt-2 text-xs text-rose-500">{scanMessage}</p>}
            <textarea
              className="input mt-2 min-h-[72px] resize-none text-xs"
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
              placeholder={t('qr.pastePayload')}
            />
            <button type="button" disabled={!pasted.trim()} onClick={() => applyRelay(pasted)} className="btn-primary mt-2 w-full">
              <Link2 className="h-4 w-4" /> {t('qr.relayConnect')}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="flex flex-col items-center">
            <div className="rounded-2xl border border-line bg-white p-4 shadow-sm">
              <QRCodeSVG value={contactCode || 'KAYTOM'} size={170} level="M" marginSize={2} title={t('qr.myContact')} />
            </div>
            <p className="mt-3 text-center text-xs text-muted">{t('qr.contactHint')}</p>
            <button type="button" className="btn-ghost mt-3 border border-line" onClick={() => void copy(contactCode)}>
              <Copy className="h-4 w-4" /> {t('qr.copyContact')}
            </button>
          </div>

          <div className="mt-5 border-t border-line pt-4">
            <div className="mb-2 flex items-center gap-2">
              <ScanLine className="h-4 w-4 text-brand" />
              <span className="text-xs font-bold">{t('qr.scan')}</span>
            </div>
            {!scanning ? (
              <button type="button" className="btn-ghost w-full border border-line" onClick={() => void startScanner('contact')}>
                <Camera className="h-4 w-4" /> {t('qr.scan')}
              </button>
            ) : (
              <div className="space-y-2">
                <video ref={videoRef} autoPlay playsInline muted className="h-44 w-full rounded-xl bg-black object-cover" />
                <button type="button" className="btn-ghost w-full border border-rose-500/40 text-rose-500" onClick={stopScanner}>
                  <X className="h-4 w-4" /> {t('qr.stopScan')}
                </button>
              </div>
            )}
            {scanMessage && <p className="mt-2 text-xs text-rose-500">{scanMessage}</p>}
            <p className="mt-2 text-[11px] leading-5 text-muted">{t('qr.scanHint')}</p>
            <textarea
              className="input mt-2 min-h-[72px] resize-none text-xs"
              value={pasted}
              onChange={(event) => setPasted(event.target.value)}
              placeholder={t('qr.pastePayload')}
            />
            <button type="button" disabled={busy || !pasted.trim()} onClick={() => void importContact(pasted)} className="btn-primary mt-2 w-full">
              <UserPlus className="h-4 w-4" /> {t('qr.importContact')}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
