import { Capacitor } from '@capacitor/core'

export interface RecordingResult {
  blob: Blob
  duration: number
  extension: string
}

/** Gerçek cihazda kayıt başlamazsa ekranda gösterilecek teknik tanılama. */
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

/** Kayıt hatalarını arayüze anlamlı kodla taşır. */
export class RecordingError extends Error {
  constructor(public readonly code: string) {
    super(code)
    this.name = 'RecordingError'
  }
}

/** Chromium webm/opus, iOS ise mp4/aac ile kayıt yapar. */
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

export class VoiceRecorder {
  private recorder: MediaRecorder | null = null
  private stream: MediaStream | null = null
  private chunks: Blob[] = []
  private startedAt = 0
  private cancelled = false

  get active(): boolean {
    return this.recorder?.state === 'recording'
  }

  get elapsed(): number {
    return this.startedAt ? (Date.now() - this.startedAt) / 1000 : 0
  }

  /**
   * Tek seferde mikrofon izni ister ve kaydı başlatır.
   * Ayrı bir getUserMedia ön kontrolü YAPILMAZ; bazı platformlarda ikinci
   * çağrı reddedildiği için sesli mesaj hiç başlamıyordu.
   */
  async start(): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new RecordingError('getUserMediaUnavailable')
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new RecordingError('MediaRecorderUnsupported')
    }

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      })
    } catch (error) {
      const code = error instanceof DOMException ? error.name : 'getUserMediaFailed'
      throw new RecordingError(code)
    }

    const supported = mimeCandidates()
    const mimeType = supported.find((type) => !type || MediaRecorder.isTypeSupported(type)) ?? ''
    this.stream = stream
    this.chunks = []
    this.cancelled = false
    try {
      this.recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    } catch {
      stream.getTracks().forEach((track) => track.stop())
      this.stream = null
      throw new RecordingError('MediaRecorderUnsupported')
    }
    this.recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data)
    }
    this.recorder.onerror = () => {
      this.releaseStream()
    }
    this.recorder.start(100)
    this.startedAt = Date.now()
  }

  async stop(): Promise<RecordingResult> {
    const recorder = this.recorder
    if (!recorder) throw new RecordingError('NoActiveRecording')
    const duration = Math.max(0.5, this.elapsed)
    await new Promise<void>((resolve) => {
      recorder.onstop = () => {
        this.releaseStream()
        resolve()
      }
      try {
        recorder.stop()
      } catch {
        this.releaseStream()
        resolve()
      }
    })
    const mimeType = recorder.mimeType || 'audio/webm'
    const extension = mimeType.includes('mp4') || mimeType.includes('aac')
      ? 'm4a'
      : mimeType.includes('ogg')
        ? 'ogg'
        : 'webm'
    const blob = new Blob(this.chunks, { type: mimeType })
    this.recorder = null
    this.startedAt = 0
    if (this.cancelled) throw new RecordingError('cancelled')
    // Boş/çok kısa kayıt gönderilmez; aksi halde oynatılamayan sesli mesaj oluşur.
    if (blob.size < 256 || duration < 0.5) throw new RecordingError('empty-recording')
    return { blob, duration, extension }
  }

  cancel(): void {
    this.cancelled = true
    try {
      if (this.recorder?.state === 'recording') this.recorder.stop()
    } catch {
      /* kayıt zaten durmuş */
    }
    this.releaseStream()
    this.recorder = null
    this.startedAt = 0
    this.chunks = []
  }

  private releaseStream(): void {
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
  }
}
