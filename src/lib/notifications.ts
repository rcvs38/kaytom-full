import { Capacitor } from '@capacitor/core'
import { getKxPrefs } from './kx/prefs'
import { isBundledCallTone, bundledToneWebPath, CALL_TONES, CALL_VIBRATION, playNotes, vibrate } from './kx/tones'
import { previewCustomSound, stopCustomPreview } from './kaytomSounds'

export async function requestNotificationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications')
      const status = await LocalNotifications.requestPermissions()
      return status.display === 'granted'
    } catch {
      return false
    }
  }
  if (typeof Notification === 'undefined') return false
  if (Notification.permission === 'granted') return true
  if (Notification.permission === 'denied') return false
  try {
    return (await Notification.requestPermission()) === 'granted'
  } catch {
    return false
  }
}

export function hasNotificationPermission(): boolean {
  if (typeof Notification === 'undefined') return false
  return Notification.permission === 'granted'
}

export async function showMessageNotification(title: string, body: string, conversationId: string) {
  if (Capacitor.isNativePlatform()) {
    try {
      const { LocalNotifications } = await import('@capacitor/local-notifications')
      await LocalNotifications.schedule({
        notifications: [
          {
            id: Math.floor(Math.random() * 1_000_000) + 1,
            title,
            body,
            schedule: { at: new Date(Date.now() + 200) },
            extra: { conversationId },
            sound: 'default',
          },
        ],
      })
      return
    } catch {
      /* fall through to browser notification */
    }
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  try {
    const notification = new Notification(title, { body, tag: conversationId, icon: './icon.svg' })
    notification.onclick = () => {
      window.focus()
      window.dispatchEvent(new CustomEvent('kaytom:open-chat', { detail: conversationId }))
      notification.close()
    }
  } catch {
    /* some browsers block constructors from service workers */
  }
}

let audioContext: AudioContext | null = null

export function playMessageSound() {
  try {
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Context) return
    audioContext ??= new Context()
    if (audioContext.state === 'suspended') void audioContext.resume()
    const now = audioContext.currentTime
    const notes = [660, 880]
    notes.forEach((frequency, index) => {
      const oscillator = audioContext!.createOscillator()
      const gain = audioContext!.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, now + index * 0.12)
      gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.12 + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.12 + 0.24)
      oscillator.connect(gain)
      gain.connect(audioContext!.destination)
      oscillator.start(now + index * 0.12)
      oscillator.stop(now + index * 0.12 + 0.25)
    })
  } catch {
    /* audio is optional */
  }
}

let ringbackTimer: number | null = null
let ringbackContext: AudioContext | null = null

/** Arayan tarafın duyduğu "çalıyor" (ringback) sesi. */
export function startRingbackTone() {
  if (ringbackTimer !== null) return
  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Context) return
  ringbackContext ??= new Context()
  const cycle = () => {
    const ctx = ringbackContext
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()
    const now = ctx.currentTime
    ;[440, 480].forEach((frequency) => {
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, now)
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.05)
      gain.gain.setValueAtTime(0.08, now + 1.15)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.3)
      oscillator.connect(gain)
      gain.connect(ctx.destination)
      oscillator.start(now)
      oscillator.stop(now + 1.35)
    })
  }
  cycle()
  ringbackTimer = window.setInterval(cycle, 3200)
}

export function stopRingbackTone() {
  if (ringbackTimer !== null) {
    window.clearInterval(ringbackTimer)
    ringbackTimer = null
  }
}

let incomingTimer: number | null = null

/** Gelen aramada telefonun sürekli çalma sesi. */
export function startIncomingRingtone() {
  if (incomingTimer !== null) return
  const prefs = getKxPrefs().notifications
  if (!prefs.calls) return

  // Kullanıcı cihazından özel bir arama zil sesi seçtiyse onu döngüyle çal
  // (Android'de native MediaPlayer, web/PC'de <audio loop>).
  if (prefs.callCustom) {
    incomingTimer = window.setTimeout(() => undefined, 60_000)
    void previewCustomSound(prefs.callCustom, true)
    if (prefs.callVibrate) vibrate(CALL_VIBRATION)
    return
  }

  // Paketlenmiş müzik tonu (Zerda / Haydi Söyle / Plevne) seçiliyse dosyayı döngüyle çal.
  if (isBundledCallTone(prefs.callTone)) {
    incomingTimer = window.setTimeout(() => undefined, 60_000)
    void previewCustomSound(
      { uri: bundledToneWebPath(prefs.callTone), name: prefs.callTone, mime: 'audio/mpeg', size: 0 },
      true,
    )
    if (prefs.callVibrate) vibrate(CALL_VIBRATION)
    return
  }

  const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Context) return
  ringbackContext ??= new Context()
  const tone = CALL_TONES[prefs.callTone] ?? CALL_TONES.classic
  const cycle = () => {
    const ctx = ringbackContext
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume()
    playNotes(tone.notes, 0.1)
    if (getKxPrefs().notifications.callVibrate) vibrate(CALL_VIBRATION)
  }
  cycle()
  incomingTimer = window.setInterval(cycle, tone.cycleMs)
}

export function stopIncomingRingtone() {
  if (incomingTimer !== null) {
    window.clearInterval(incomingTimer)
    incomingTimer = null
    vibrate(0)
  }
  stopCustomPreview()
}
