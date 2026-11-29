import { Capacitor } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** Metin raporlarını Android'de paylaşım sayfasıyla, diğer platformlarda indirme ile kaydeder. */
export async function exportTextFile(text: string, filename: string, title?: string): Promise<void> {
  const file = new File([text], filename, { type: 'text/plain;charset=utf-8' })
  await shareFile(file, title || filename)
}

function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100) || 'kaytom-file'
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? '').split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('read_failed'))
    reader.readAsDataURL(blob)
  })
}

export async function fileFromUrl(url: string, name: string, mime?: string): Promise<File> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('fetch_failed')
  const blob = await response.blob()
  return new File([blob], safeName(name), { type: mime || blob.type || 'application/octet-stream' })
}

/** Telefonda sistem seçicisini açar; "paylaş" veya "uygulamayla aç" aynı akıştır. */
export async function shareFile(file: File, title?: string): Promise<void> {
  const label = title || file.name
  if (Capacitor.isNativePlatform()) {
    const data = await blobToBase64(file)
    const path = `kaytom/${Date.now()}-${safeName(file.name)}`
    const written = await Filesystem.writeFile({
      path,
      data,
      directory: Directory.Cache,
      recursive: true,
    })
    await Share.share({
      title: label,
      text: label === file.name ? undefined : label,
      files: [written.uri],
      dialogTitle: label,
    })
    return
  }

  const nav = navigator as Navigator & {
    canShare?: (data: { files: File[] }) => boolean
  }
  if (nav.share && nav.canShare?.({ files: [file] })) {
    await nav.share({ files: [file], title: label, text: label === file.name ? undefined : label })
    return
  }
  downloadBlob(file, file.name)
}

export type ShareResult = 'native' | 'web' | 'sms' | 'whatsapp' | 'clipboard'

/** Kullanıcı paylaşım iptal ettiğinde hata gösterilmemesi için. */
export function isShareCancelled(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || /cancel/i.test(error.message))
}

/**
 * Metin paylaşımı: Android/iOS paylaşım sayfası, Web Share API, ardından
 * mobil SMS veya WhatsApp bağlantısı; hiçbiri yoksa panoya kopyalar.
 */
export async function shareText(text: string, title: string): Promise<ShareResult> {
  if (Capacitor.isNativePlatform()) {
    await Share.share({ title, text, dialogTitle: title })
    return 'native'
  }

  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (typeof nav.share === 'function') {
    try {
      await nav.share({ title, text })
      return 'web'
    } catch (error) {
      if (isShareCancelled(error)) throw error
      // Tarayıcı paylaşımı başarısızsa SMS/WhatsApp akışına geç.
    }
  }

  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
  if (mobile) {
    try {
      window.location.href = `sms:?&body=${encodeURIComponent(text)}`
      return 'sms'
    } catch {
      // SMS uygulaması açılamazsa WhatsApp'a dene.
    }
  }

  const opened = window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank')
  if (opened) {
    try {
      opened.opener = null
    } catch {
      /* ignore */
    }
    return 'whatsapp'
  }

  try {
    await navigator.clipboard.writeText(text)
    return 'clipboard'
  } catch {
    throw new Error('share_failed')
  }
}

/** PDF/görsel için yazdırma: masaüstünde tarayıcı yazdırma, telefonda uygulama seçici. */
export async function printFile(file: File, title?: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    // Android'de yazdırma, dosyayı destekleyen bir uygulamayla açıp yazdırmak mümkündür.
    await shareFile(file, title || `${file.name} - print`)
    return
  }
  const url = URL.createObjectURL(file)
  const opened = window.open(url, '_blank')
  if (!opened) {
    downloadBlob(file, file.name)
    return
  }
  const trigger = () => {
    try {
      opened.focus()
      opened.print()
    } catch {
      /* print may be blocked; file is still open in the new tab */
    }
  }
  opened.addEventListener('load', trigger, { once: true })
  window.setTimeout(trigger, 800)
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
