import { getKxPrefs, type CallToneId, type MessageToneId } from './prefs'
import { previewCustomSound } from '../kaytomSounds'

type Note = [frequency: number, start: number, duration: number, type?: OscillatorType]

export const MESSAGE_TONES: Record<MessageToneId, Note[]> = {
  classic: [[660, 0, 0.24], [880, 0.12, 0.24]],
  chime: [[784, 0, 0.2], [988, 0.15, 0.2], [1175, 0.3, 0.35]],
  bubble: [[520, 0, 0.12, 'triangle'], [390, 0.1, 0.18, 'triangle']],
  bell: [[1046, 0, 0.55, 'triangle'], [1318, 0.04, 0.55, 'triangle']],
  drop: [[880, 0, 0.1], [660, 0.08, 0.1], [440, 0.16, 0.22]],
  none: [],
}

/** Bir çalma döngüsü (≈3 sn) için notalar. Java `KaytomToneGenerator` ile senkron. */
export const CALL_TONES: Record<CallToneId, { notes: Note[]; cycleMs: number }> = {
  classic: { notes: [[660, 0, 1.1], [880, 0, 1.1]], cycleMs: 3000 },
  digital: {
    notes: [[880, 0, 0.18, 'square'], [880, 0.3, 0.18, 'square'], [880, 0.6, 0.18, 'square'], [1175, 0.9, 0.35, 'square']],
    cycleMs: 2400,
  },
  melody: {
    notes: [[523, 0, 0.3, 'triangle'], [659, 0.3, 0.3, 'triangle'], [784, 0.6, 0.3, 'triangle'], [1046, 0.9, 0.6, 'triangle']],
    cycleMs: 2800,
  },
  modern: {
    notes: [[659, 0, 0.4, 'sine'], [784, 0.3, 0.4, 'sine'], [659, 0.6, 0.4, 'sine'], [988, 0.9, 0.8, 'sine']],
    cycleMs: 2600,
  },
  business: {
    notes: [[392, 0, 0.45, 'sine'], [392, 0.4, 0.45, 'sine'], [523, 0.8, 0.45, 'sine'], [392, 1.2, 0.8, 'sine']],
    cycleMs: 2800,
  },
}

let context: AudioContext | null = null

function audio(): AudioContext | null {
  try {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Context) return null
    context ??= new Context()
    if (context.state === 'suspended') void context.resume()
    return context
  } catch {
    return null
  }
}

export function playNotes(notes: Note[], volume = 0.12): void {
  const ctx = audio()
  if (!ctx || notes.length === 0) return
  const now = ctx.currentTime
  notes.forEach(([frequency, start, duration, type]) => {
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = type ?? 'sine'
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, now + start)
    gain.gain.exponentialRampToValueAtTime(volume, now + start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + start + duration)
    oscillator.connect(gain)
    gain.connect(ctx.destination)
    oscillator.start(now + start)
    oscillator.stop(now + start + duration + 0.05)
  })
}

export function previewMessageTone(id: MessageToneId): void {
  playNotes(MESSAGE_TONES[id])
}

export function previewCallTone(id: CallToneId): void {
  playNotes(CALL_TONES[id].notes, 0.1)
}

export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* titreşim desteklenmiyor */
  }
}

export const MESSAGE_VIBRATION = [60, 40, 60]
export const CALL_VIBRATION = [500, 300, 500, 300, 500]

/** Gelen mesaj için ayarlara uygun ses ve titreşim. */
export function signalIncomingMessage(isGroup: boolean, soundEnabled: boolean): void {
  const prefs = getKxPrefs().notifications
  if (isGroup ? !prefs.groups : !prefs.messages) return
  if (soundEnabled) {
    // Kullanıcı özel bir mesaj/bildirim sesi seçtiyse onu çal.
    if (prefs.messageCustom) {
      void previewCustomSound(prefs.messageCustom, false)
    } else {
      playNotes(MESSAGE_TONES[isGroup ? prefs.groupTone : prefs.messageTone])
    }
  }
  if (prefs.vibrate) vibrate(MESSAGE_VIBRATION)
}
