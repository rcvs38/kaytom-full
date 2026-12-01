import { Capacitor } from '@capacitor/core'

export interface RecordingResult {
  blob: Blob
  duration: number
  extension: string
}

/** GerÃ§ek cihazda kayÄ±t baÅŸlamazsa ekranda gÃ¶sterilecek teknik tanÄ±lama. */
export function audioDiagnostics(): string {
  const gUM = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
  const hasRecorder = typeof MediaRecorder !== 'undefined'
  const supported = hasRecorder
    ? mimeCandidates().filter((type) => type && MediaRecorder.isTypeSupported(type)).join(', ') || 'none'
    : 'MediaRecorder yok'
  const platform = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : 'web'
  const secure = typeof window !== 'undefined' ? window.isSecureContext : false
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 90) : 'n/a'
  return `platform=${platform}; secure=${secure}; getUserMedia=${gUM}; MediaRecorder=${hasRecorder}; mime=[${supported}]; ua=${ua}`
}

/** KayÄ±t hatalarÄ±nÄ± arayÃ¼ze anlamlÄ± kodla taÅŸÄ±r. */
export class RecordingError extends Error {
  constructor(public readonly code: string) {
    super(code)
    this.name = 'RecordingError'
  }
}

/** Chromium webm/opus, iOS ise mp4/aac ile kayÄ±t yapar. */
function mimeCandidates(): string[] {
  const isIOS = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent)
  if (isIOS) {
    return ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac', '']
  }
  return [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/aac',
    '',
  ]
}

/**
 * Android WebView ve Electron'da `MediaRecorder.stop()` sonrasÄ± `onstop`
 * olayÄ± gecikebiliyor ya da hiÃ§ gelmiyor; "Durdur" o zaman sonsuza kadar
 * bekliyordu. Bu sÃ¼re dolunca elde biriken parÃ§alarla kayÄ±t sonlandÄ±rÄ±lÄ±r.
 */
export const RECORDER_STOP_TIMEOUT_MS = 400

export class VoiceRecorder {
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private chunks: Blob[] = []
  private startedAt = 0
  private cancelled = false
  private mimeType = ''
  /** AynÄ± anda gelen birden Ã§ok "Durdur" tek sonuca baÄŸlanÄ±r. */
  private stopping: Promise<RecordingResult> | null = null

  get active(): boolean {
    return this.recorder?.state === 'recording'
  }

  get elapsed(): number {
    return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0
  }

  /**
   * Tek seferde mikrofon izni ister ve kaydÄ± baÅŸlatÄ±r.
   * AyrÄ± bir getUserMedia Ã¶n kontrolÃ¼ YAPILMAZ; bazÄ± platformlarda ikinci
   * Ã§aÄŸrÄ± reddedildiÄŸi iÃ§in sesli mesaj hiÃ§ baÅŸlamÄ±yordu.
   */
  async start(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new RecordingError('getUserMediaUnavailable')
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new RecordingError('MediaRecorderUnsupported')
    }
    // Ã–nceki kayÄ±ttan kalan yarÄ±m oturum/mikrofon akÄ±ÅŸÄ± varsa serbest bÄ±rak.
    this.discard()

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      // BazÄ± WebView/Electron sÃ¼rÃ¼mleri geliÅŸmiÅŸ kÄ±sÄ±tlarÄ± reddeder; izin
      // reddi dÄ±ÅŸÄ±ndaki hatalarda sade `audio: true` ile bir kez daha dene.
      if (name === 'OverconstrainedError' || name === 'TypeError' || name === 'AbortError') {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } catch (retryError) {
          throw new RecordingError(retryError instanceof DOMException ? retryError.name : 'getUserMediaFailed')
        }
      } else {
        throw new RecordingError(name || 'getUserMediaFailed')
      }
    }

    const supported = mimeCandidates()
    const mimeType = supported.find((type) => !type || MediaRecorder.isTypeSupported(type)) ?? ''
    this.stream = stream
    this.chunks = []
    this.cancelled = false
    this.stopping = null
    this.mimeType = mimeType
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    } catch {
      this.releaseStream()
      throw new RecordingError('MediaRecorderUnsupported')
    }
    this.recorder = recorder
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) this.chunks.push(event.data)
    }
    recorder.onerror = () => {
      this.releaseStream()
    }
    try {
      recorder.start(100)
    } catch {
      this.discard()
      throw new RecordingError('MediaRecorderUnsupported')
    }
    this.startedAt = Date.now()
  }

  /**
   * KaydÄ± durdurur ve gÃ¶nderilebilir sonuÃ§ dÃ¶ndÃ¼rÃ¼r. `onstop` 400 ms iÃ§inde
   * gelmezse biriken parÃ§alarla devam eder; mikrofon akÄ±ÅŸÄ± her durumda kapanÄ±r.
   */
  stop(): Promise<RecordingResult> {
    if (this.stopping) return this.stopping
    const recorder = this.recorder
    if (!recorder) return Promise.reject(new RecordingError('NoActiveRecording'))
    const duration = Math.max(0.5, this.elapsed)

    this.stopping = new Promise<RecordingResult>((resolve, reject) => {
      let settled = false
      let timer: number | null = null

      const finish = () => {
        if (settled) return
        settled = true
        if (timer !== null) window.clearTimeout(timer)
        recorder.onstop = null
        this.releaseStream()
        const type = recorder.mimeType || this.mimeType || 'audio/webm'
        const extension = type.includes('mp4') || type.includes('aac')
          ? 'm4a'
          : type.includes('ogg')
            ? 'ogg'
            : 'webm'
        const blob = new Blob(this.chunks, { type })
        const cancelled = this.cancelled
        this.recorder = null
        this.startedAt = 0
        this.stopping = null
        if (cancelled) return reject(new RecordingError('cancelled'))
        // BoÅŸ/Ã§ok kÄ±sa kayÄ±t gÃ¶nderilmez; aksi halde oynatÄ±lamayan sesli mesaj oluÅŸur.
        if (blob.size < 256 || duration < 0.5) return reject(new RecordingError('empty-recording'))
        resolve({ blob, duration, extension })
      }

      if (recorder.state === 'inactive') {
        finish()
        return
      }
      recorder.onstop = finish
      timer = window.setTimeout(finish, RECORDER_STOP_TIMEOUT_MS)
      try {
        // Kalan tamponu zorla ver; bazÄ± WebView'lerde son parÃ§a yalnÄ±zca bÃ¶yle gelir.
        if (recorder.state === 'recording') recorder.requestData()
      } catch {
        /* requestData desteklenmiyor */
      }
      try {
        if ((recorder.state as string) !== 'inactive') recorder.stop()
      } catch {
        finish()
      }
      // BazÄ± platformlarda stop() sonrasÄ± tracks hemen kapanmaz; zorla kapatÄ±yoruz.
      this.releaseStream()
    })
    return this.stopping
  }

  cancel(): void {
    this.cancelled = true
    this.discard()
  }

  /** KaydÄ± sonuÃ§ Ã¼retmeden bÄ±rakÄ±r ve mikrofonu kapatÄ±r. */
  private discard(): void {
    const recorder = this.recorder
    if (recorder) {
      recorder.ondataavailable = null
      recorder.onerror = null
      recorder.onstop = null
      try {
        if ((recorder.state as string) !== 'inactive') recorder.stop()
      } catch {
        /* kayÄ±t zaten durmuÅŸ */
      }
    }
    this.releaseStream()
    this.recorder = null
    this.startedAt = 0
    this.chunks = []
    this.stopping = null
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => {
      try { track.stop() } catch { /* zaten durmuÅŸ */ }
    })
    this.stream = null
  }
}
