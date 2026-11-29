import { Capacitor, type PluginListenerHandle } from '@capacitor/core'
import { SpeechRecognition } from '@capacitor-community/speech-recognition'
import { TextToSpeech } from '@capacitor-community/text-to-speech'
import type { ReadSpeed } from './chatPrefs'

/* Web Speech API (TypeScript DOM tiplerinde yer almadığı için yerel tanımlar) */
interface WebSpeechResult {
  isFinal: boolean
  0: { transcript: string }
}
interface WebSpeechEvent {
  resultIndex: number
  results: { length: number; [index: number]: WebSpeechResult }
}
interface WebSpeechErrorEvent {
  error: string
}
interface WebRecognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: WebSpeechEvent) => void) | null
  onerror: ((event: WebSpeechErrorEvent) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type WebRecognitionCtor = new () => WebRecognition

export const READ_RATES: Record<ReadSpeed, number> = { slow: 0.75, normal: 1, fast: 1.45 }

interface DictationSession {
  native: boolean
  recognition?: WebRecognition
  partialListener?: PluginListenerHandle
  latest: string
  onPartial: (text: string) => void
  resolve: (text: string) => void
  reject: (error: Error) => void
  settled: boolean
  stopped: boolean
  safetyTimer?: number
}

let dictation: DictationSession | null = null
let speechTimer: number | null = null
let webUtterance: SpeechSynthesisUtterance | null = null

function webRecognitionCtor(): WebRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as {
    SpeechRecognition?: WebRecognitionCtor
    webkitSpeechRecognition?: WebRecognitionCtor
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

/**
 * Sesli mesaj kaydı için gerekli izinleri hazırlar.
 *
 * Web/Electron'da getUserMedia ile ÖN KONTROL YAPILMAZ: izin zaten MediaRecorder
 * başlatılırken istenir. Ön kontrol mikrofonu açıp hemen kapatıyordu; ikinci
 * çağrı bazı cihazlarda/Electron file:// origin'inde reddediliyordu.
 * Native platformlarda Android/iOS çalışma zamanı izni burada alınır.
 */
export async function ensureMicrophonePermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await SpeechRecognition.requestPermissions()
      return status.speechRecognition === 'granted'
    } catch {
      // Sorgu desteklenmiyorsa kayıt yine de getUserMedia ile izin isteyebilir.
      return true
    }
  }
  return typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
}

/**
 * SESLİ DİKTE için izin kontrolü.
 * Web'de Web Speech API kendi izin penceresini açar; getUserMedia ön kontrolü
 * gereksizdir ve özellikle Electron'un file:// origin'inde reddedilerek dikteyi
 * başlamadan engelliyordu. Bu yüzden yalnızca motorun varlığını kontrol ederiz.
 */
export async function ensureDictationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const status = await SpeechRecognition.requestPermissions()
      return status.speechRecognition === 'granted'
    } catch {
      // Sorgu başarısızsa devam et; gerçek hata startDictation'da görünür.
      return true
    }
  }
  return Boolean(webRecognitionCtor())
}

function settle(session: DictationSession, text: string) {
  if (session.settled) return
  session.settled = true
  if (session.safetyTimer) window.clearTimeout(session.safetyTimer)
  if (dictation === session) dictation = null
  session.resolve(text)
}

function fail(session: DictationSession, message: string) {
  if (session.settled) return
  session.settled = true
  if (session.safetyTimer) window.clearTimeout(session.safetyTimer)
  if (dictation === session) dictation = null
  session.reject(new Error(message))
}

async function nativeRecognitionAvailable(): Promise<boolean> {
  try {
    const { available } = await SpeechRecognition.available()
    return Boolean(available)
  } catch {
    return false
  }
}

/** Native konuşma tanıma eklentisiyle dikte. */
function startNativeDictation(voiceLang: string, onPartial: (text: string) => void): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const session: DictationSession = {
      native: true,
      latest: '',
      onPartial,
      resolve,
      reject,
      settled: false,
      stopped: false,
    }
    dictation = session

    void SpeechRecognition.addListener('partialResults', ({ matches }) => {
      const text = matches.join(' ').trim()
      if (!text) return
      session.latest = text
      session.onPartial(text)
    }).then((handle) => {
      session.partialListener = handle
    }).catch(() => undefined)

    void SpeechRecognition.start({
      language: voiceLang,
      partialResults: true,
      popup: false,
      maxResults: 1,
    }).catch((error: unknown) => {
      void SpeechRecognition.stop().catch(() => undefined)
      fail(session, error instanceof Error ? error.message : 'start-failed')
    })
  })
}

/** Web Speech API ile dikte (Electron / tarayıcı). */
function startWebDictation(voiceLang: string, onPartial: (text: string) => void): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const session: DictationSession = {
      native: false,
      latest: '',
      onPartial,
      resolve,
      reject,
      settled: false,
      stopped: false,
    }
    dictation = session

    const ctor = webRecognitionCtor()
    if (!ctor) return fail(session, 'unsupported')
    const recognition = new ctor()
    recognition.lang = voiceLang
    recognition.continuous = false
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    session.recognition = recognition

    recognition.onresult = (event) => {
      let interim = ''
      let final = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index]
        const transcript = result[0]?.transcript ?? ''
        if (result.isFinal) final += transcript
        else interim += transcript
      }
      const text = (final || interim).trim()
      if (!text) return
      session.latest = text
      session.onPartial(text)
      if (final) settle(session, final)
    }
    recognition.onerror = (event) => {
      if (session.stopped && event.error === 'aborted') return settle(session, session.latest)
      fail(session, event.error || 'recognition-error')
    }
    recognition.onend = () => {
      if (session.latest) settle(session, session.latest)
      else fail(session, 'no-speech')
    }
    try {
      recognition.start()
    } catch (error) {
      fail(session, error instanceof Error ? error.message : 'start-failed')
    }
  })
}

/**
 * Konuşmayı yazıya çevirir. Native eklenti yoksa/çalışmıyorsa Web Speech API'ye düşer.
 */
export async function startDictation(voiceLang: string, onPartial: (text: string) => void): Promise<string> {
  await stopDictation()
  if (Capacitor.isNativePlatform() && await nativeRecognitionAvailable()) {
    try {
      return await startNativeDictation(voiceLang, onPartial)
    } catch (error) {
      // Native motor başlatılamadıysa web motorunu dene.
      if (!webRecognitionCtor()) throw error
      await stopDictation()
    }
  }
  if (!webRecognitionCtor()) throw new Error('unsupported')
  return startWebDictation(voiceLang, onPartial)
}

/** Dikteyi sonlandırır; toplanan metni Promise sonucu olarak döner. */
export async function stopDictation(): Promise<void> {
  const session = dictation
  if (!session || session.stopped) return
  session.stopped = true
  try {
    if (session.native) {
      await SpeechRecognition.stop()
      await new Promise<void>((resolve) => setTimeout(resolve, 350))
      await session.partialListener?.remove().catch(() => undefined)
      settle(session, session.latest)
    } else {
      session.safetyTimer = window.setTimeout(() => settle(session, session.latest), 900)
      session.recognition?.stop()
    }
  } catch {
    settle(session, session.latest)
  }
}

/** Mesajı seçilen dilde ve hızda sesli okur. */
export async function speakText(text: string, voiceLang: string, speed: ReadSpeed): Promise<void> {
  await stopSpeaking()
  const rate = READ_RATES[speed]
  if (Capacitor.isNativePlatform()) {
    try {
      await TextToSpeech.speak({ text, lang: voiceLang, rate, pitch: 1, volume: 1 })
      const words = text.trim().split(/\s+/).filter(Boolean).length
      const estimate = Math.min(60_000, Math.max(1500, (words / 2.8 / rate) * 60_000 + 400))
      speechTimer = window.setTimeout(() => { speechTimer = null }, estimate)
      return
    } catch {
      // Native motor yoksa web sentezine düş.
    }
  }
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) throw new Error('unsupported')
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = voiceLang
  utterance.rate = rate
  const base = voiceLang.split('-')[0].toLocaleLowerCase()
  const voices = window.speechSynthesis.getVoices()
  const voice = voices.find((item) => item.lang.toLocaleLowerCase() === voiceLang.toLocaleLowerCase())
    ?? voices.find((item) => item.lang.toLocaleLowerCase().startsWith(base))
  if (voice) utterance.voice = voice
  const done = () => { if (webUtterance === utterance) webUtterance = null }
  utterance.onend = done
  utterance.onerror = done
  webUtterance = utterance
  window.speechSynthesis.cancel()
  window.speechSynthesis.speak(utterance)
}

/** Aktif sesli okumayı durdurur. */
export async function stopSpeaking(): Promise<void> {
  if (speechTimer !== null) {
    window.clearTimeout(speechTimer)
    speechTimer = null
  }
  if (Capacitor.isNativePlatform()) {
    try { await TextToSpeech.stop() } catch { /* motor kapalı */ }
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  webUtterance = null
}
