/**
 * KAYTOM Ses & Zil Tonu Yöneticisi — JS köprüsü.
 *
 * - Android: kullanıcı cihazından MP3/WAV/OGG/M4A seçer (`ACTION_OPEN_DOCUMENT`),
 *   dosyayı dahili depoya (`filesDir/custom_sounds/`) kalıcı kopyalar ve
 *   FileProvider content:// URI ile döndürür. Özel ses, dinamik/sürümlü
 *   bildirim kanalına (`kaytom_call_channel_<hash>` / `kaytom_message_channel_<hash>`)
 *   bağlanır; böylece kilitli ekranda gelen arama/mesajda seçilen ton çalar.
 * - PC / Web: `<input type="file" accept="audio/*">` ile dosya yüklenir ve
 *   IndexedDB'de saklanır; önizleme tarayıcıdaki `<audio>` ile çalınır.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import { kxBlobUrl, putKxBlob } from './kx/media'
import { isBundledCallTone, bundledToneAndroidUri } from './kx/tones'
import type { BundledCallToneId, CallToneId, CustomSoundRef } from './kx/prefs'

export type CustomSoundKind = 'call' | 'message'

const CALL_SOUND_KEY = 'custom_sound_call'
const MESSAGE_SOUND_KEY = 'custom_sound_message'

interface KaytomSoundsPluginDef {
  pickFile(): Promise<{ cancelled?: boolean; uri?: string; name?: string; mime?: string; size?: number }>
  importSound(options: { uri: string; name: string }): Promise<{ uri: string; name: string }>
  previewSound(options: { uri: string; loop?: boolean }): Promise<{ ok: boolean }>
  stopPreview(): Promise<{ ok: boolean }>
  applyCallSound(options: { uri?: string; tone?: string }): Promise<{ ok: boolean; channelId?: string; uri?: string; reset?: boolean }>
  applyMessageSound(options: { uri?: string; tone?: string }): Promise<{ ok: boolean; channelId?: string; uri?: string; reset?: boolean }>
  resetCallSound(): Promise<{ ok: boolean }>
  resetMessageSound(): Promise<{ ok: boolean }>
  getSoundState(): Promise<{ callChannelId: string; callSoundUri: string; messageChannelId: string; messageSoundUri: string }>
}

let soundsPlugin: KaytomSoundsPluginDef | null | undefined

function nativeSounds(): KaytomSoundsPluginDef | null {
  if (soundsPlugin !== undefined) return soundsPlugin
  try {
    soundsPlugin = registerPlugin<KaytomSoundsPluginDef>('KaytomSounds', {
      web: () => ({ web: true }) as unknown as KaytomSoundsPluginDef,
      electron: () => ({ web: true }) as unknown as KaytomSoundsPluginDef,
    })
  } catch {
    soundsPlugin = null
  }
  return soundsPlugin
}

export function soundsNativeSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

function soundBlobKey(kind: CustomSoundKind): string {
  return kind === 'call' ? CALL_SOUND_KEY : MESSAGE_SOUND_KEY
}

/* ------------------------------------------------------------------ */
/* Dosya seçme                                                           */
/* ------------------------------------------------------------------ */

/** PC/Web için gizli `<input type="file">` ile ses dosyası seçtirir. */
function pickWebAudioFile(): Promise<File | null> {
  return new Promise((resolve) => {
    let settled = false
    const cleanup = () => window.removeEventListener('focus', onFocus)
    const done = (file: File | null) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(file)
    }
    // Kullanıcı seçiciyi iptal ederse pencereye geri dönüş olur; dosya yoksa null.
    const onFocus = () => {
      window.setTimeout(() => {
        if (!input.files?.length) done(null)
      }, 300)
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'audio/*,.mp3,.wav,.ogg,.m4a,.aac,.flac,.amr'
    input.onchange = () => {
      const file = input.files?.[0] ?? null
      input.value = ''
      done(file)
    }
    window.addEventListener('focus', onFocus)
    input.click()
  })
}

/**
 * Kullanıcının seçtiği sesi hazırlar:
 * - Android: dosya seçici → dahili depoya kalıcı kopya → content:// URI
 * - Web/PC: dosya IndexedDB'ye saklanır → `kx:<anahtar>` URI
 * İptal edilirse `null` döner.
 */
export async function pickCustomAudio(kind: CustomSoundKind = 'call'): Promise<CustomSoundRef | null> {
  if (soundsNativeSupported()) {
    const native = nativeSounds()
    if (!native) return null
    try {
      const picked = await native.pickFile()
      if (picked?.cancelled || !picked.uri) return null
      const imported = await native.importSound({ uri: picked.uri, name: picked.name || 'kaytom-sound.mp3' })
      return {
        uri: imported.uri,
        name: imported.name || picked.name || 'Ses',
        mime: picked.mime || 'audio/*',
        size: picked.size || 0,
      }
    } catch {
      return null
    }
  }
  const file = await pickWebAudioFile()
  if (!file) return null
  return saveCustomSoundFile(file, kind)
}

/** Web/PC'de seçilen dosyayı kalıcı olarak IndexedDB'ye saklar. */
export async function saveCustomSoundFile(file: File, kind: CustomSoundKind): Promise<CustomSoundRef> {
  const key = soundBlobKey(kind)
  await putKxBlob(key, file)
  return { uri: `kx:${key}`, name: file.name, mime: file.type || 'audio/*', size: file.size }
}

/** Saklanan özel sesin oynatılabilir URL'sini üretir (Android: content:// direkt). */
export async function customSoundPlayUrl(ref: CustomSoundRef | null | undefined): Promise<string> {
  if (!ref) return ''
  if (ref.uri.startsWith('kx:')) return kxBlobUrl(ref.uri.slice(3))
  return ref.uri
}

/* ------------------------------------------------------------------ */
/* Önizleme                                                              */
/* ------------------------------------------------------------------ */

let previewAudio: HTMLAudioElement | null = null

/** Seçilen sesi önizler. `loop` açıksa durdurulana dek döngü çalar. */
export async function previewCustomSound(ref: CustomSoundRef | null | undefined, loop = false): Promise<boolean> {
  stopCustomPreview()
  if (!ref) return false
  if (soundsNativeSupported()) {
    const native = nativeSounds()
    if (!native) return false
    try {
      await native.previewSound({ uri: ref.uri, loop })
      return true
    } catch {
      return false
    }
  }
  const url = await customSoundPlayUrl(ref)
  if (!url) return false
  try {
    const audio = new Audio(url)
    audio.loop = loop
    await audio.play()
    previewAudio = audio
    return true
  } catch {
    return false
  }
}

export function stopCustomPreview(): void {
  if (soundsNativeSupported()) {
    void nativeSounds()?.stopPreview().catch(() => undefined)
  }
  if (previewAudio) {
    try {
      previewAudio.pause()
      previewAudio.src = ''
    } catch {
      /* yoksay */
    }
    previewAudio = null
  }
}

/* ------------------------------------------------------------------ */
/* Kanal uygulama (Android) / tercih saklama (Web)                        */
/* ------------------------------------------------------------------ */

/** Gelen arama zil sesini uygular: özel ses veya hazır ton; yoksa sıfırlar. */
export async function applyCallSound(ref: CustomSoundRef | null, toneId: CallToneId): Promise<boolean> {
  if (soundsNativeSupported()) {
    const native = nativeSounds()
    if (!native) return false
    try {
      if (ref) await native.applyCallSound({ uri: ref.uri })
      else if (toneId && isBundledCallTone(toneId)) await native.applyCallSound({ uri: bundledToneAndroidUri(toneId as BundledCallToneId) })
      else if (toneId) await native.applyCallSound({ tone: toneId })
      else await native.resetCallSound()
      return true
    } catch {
      return false
    }
  }
  return true
}

/** Mesaj/bildirim sesini uygular: özel ses veya hazır ton; yoksa sıfırlar. */
export async function applyMessageSound(ref: CustomSoundRef | null, toneId: CallToneId | string): Promise<boolean> {
  if (soundsNativeSupported()) {
    const native = nativeSounds()
    if (!native) return false
    try {
      if (ref) await native.applyMessageSound({ uri: ref.uri })
      else if (toneId) await native.applyMessageSound({ tone: toneId })
      else await native.resetMessageSound()
      return true
    } catch {
      return false
    }
  }
  return true
}

export async function resetCallSoundNative(): Promise<boolean> {
  if (!soundsNativeSupported()) return true
  try {
    await nativeSounds()?.resetCallSound()
    return true
  } catch {
    return false
  }
}

export async function resetMessageSoundNative(): Promise<boolean> {
  if (!soundsNativeSupported()) return true
  try {
    await nativeSounds()?.resetMessageSound()
    return true
  } catch {
    return false
  }
}
