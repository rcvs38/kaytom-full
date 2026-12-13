/**
 * KAYTOM Android disk yardımcıları.
 *
 * Gelen/gönderilen medyayı telefonun genel depolamasında dosya yöneticisinden
 * görülebilen KAYTOM klasörlerine kaydeder ve dosyayı uygun uygulamayla açar.
 * Büyük dosyalar `beginStream/streamChunk/commitStream` ile akışlı yazılır;
 * aynı anda tüm dosya asla JS/ördek belleğine alınmaz.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'

export type KaytomFolder = 'images' | 'videos' | 'documents' | 'screenshots' | 'data'

interface KaytomMediaPluginDef {
  ensureFolders(): Promise<{ ok: boolean; base?: string }>
  saveMedia(options: {
    name: string
    mime: string
    folder: KaytomFolder
    base64: string
  }): Promise<{ uri: string; displayPath: string }>
  streamChunk(options: { transferId: string; base64: string; append: boolean }): Promise<void>
  commitStream(options: {
    transferId: string
    name: string
    mime: string
    folder: KaytomFolder
  }): Promise<{ uri: string; displayPath: string }>
  cancelStream(options: { transferId: string }): Promise<void>
  openUri(options: { uri: string; mime: string }): Promise<void>
}

/** Electron ön yükleme köprüsü (Windows: Documents\\KAYTOM). */
function desktopMediaBridge(): KaytomMediaPluginDef | null {
  try {
    const bridge = (window as unknown as { kaytomMediaDisk?: KaytomMediaPluginDef }).kaytomMediaDisk
    return bridge ?? null
  } catch {
    return null
  }
}

const plugin = /* @__PURE__ */ () => {
  const desktop = desktopMediaBridge()
  if (desktop) return desktop
  try {
    return registerPlugin<KaytomMediaPluginDef>('KaytomMedia', {
      web: () => {
        throw new Error('kaytom-media-only-native')
      },
      electron: () => {
        throw new Error('kaytom-media-desktop-bridge')
      },
    })
  } catch {
    return null
  }
}

export function kaytomMediaSupported(): boolean {
  return Capacitor.isNativePlatform() || desktopMediaBridge() !== null
}

/** Mesaj türüne göre KAYTOM klasörünü seçer; ekran görüntüsü adı olanlar ayrı klasöre gider. */
export function kaytomFolderFor(kind: string, name = '', meta?: { screenshot?: boolean }): KaytomFolder {
  if (kind === 'image') {
    if (meta?.screenshot === true) return 'screenshots'
    // Alt çizgi/tire/sayı ekran görüntüsü adlarında sıktır: "Screenshot_2026...", "Screen_Shot-1"
    const normalized = String(name ?? '')
      .toLocaleLowerCase()
      .replace(/[_\-]+/g, ' ')
    if (/\b(screenshot|screen ?shot|ekran goruntusu|ekran g\u00f6r\u00fcnt\u00fcs\u00fc|screen ?capture)\b/.test(normalized)) {
      return 'screenshots'
    }
    return 'images'
  }
  if (kind === 'video') return 'videos'
  return 'documents'
}

/** KAYTOM dört alt klasörünü telefonda açılışta oluşturur (dosya yöneticisinde hep görünür). */
export async function ensureKaytomFolders(): Promise<void> {
  if (!kaytomMediaSupported()) return
  const native = plugin()
  if (!native) return
  await native.ensureFolders().catch(() => undefined)
}

function blobSliceSize(): number {
  // Android'de bridge'i şişirmemek için parça boyutu 8 MB'tır (base64 ≈ 10,7 MB).
  return 8 * 1024 * 1024
}

async function blobSliceToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const value = String(reader.result ?? '')
      resolve(value.indexOf(',') >= 0 ? value.slice(value.indexOf(',') + 1) : value)
    }
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'))
    reader.readAsDataURL(blob)
  })
}

/**
 * Blob'u akışlı olarak KAYTOM klasörüne kaydeder. Başarıda `{ uri, displayPath }`,
 * desteklenmeyen platformda `null` döner.
 */
export async function saveMediaBlobToDevice(
  blob: Blob | null | undefined,
  name: string,
  mime: string,
  folder: KaytomFolder,
): Promise<{ uri: string; displayPath: string } | null> {
  if (!blob || !kaytomMediaSupported()) return null
  const native = plugin()
  if (!native) return null
  try {
    await native.ensureFolders().catch(() => undefined)
    // Küçük dosya tek hamlede; büyük dosya akışlı.
    if (blob.size <= 12 * 1024 * 1024) {
      const base64 = await blobSliceToBase64(blob)
      return await native.saveMedia({ name: safeName(name) || 'kaytom-file', mime, folder, base64 })
    }
    const transferId = `k${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`
    const sliceSize = blobSliceSize()
    let offset = 0
    let append = false
    while (offset < blob.size) {
      const part = blob.slice(offset, Math.min(offset + sliceSize, blob.size))
      const base64 = await blobSliceToBase64(part)
      await native.streamChunk({ transferId, base64, append })
      append = true
      offset += part.size
    }
    const result = await native.commitStream({
      transferId,
      name: safeName(name) || 'kaytom-file',
      mime,
      folder,
    })
    return result
  } catch {
    return null
  }
}

/** Kaydettiğimiz medyayı Android'de uygun uygulamayla açar. */
export async function openDeviceMedia(uri: string, mime: string): Promise<boolean> {
  if (!uri || !kaytomMediaSupported()) return false
  const native = plugin()
  if (!native) return false
  try {
    await native.openUri({ uri, mime })
    return true
  } catch {
    return false
  }
}

/** Yarım kalan akışı (native cache) temizler. */
export async function cancelDeviceStream(transferId: string): Promise<void> {
  if (!kaytomMediaSupported()) return
  const native = plugin()
  if (!native) return
  await native.cancelStream({ transferId }).catch(() => undefined)
}

function safeName(value: string): string {
  return String(value ?? '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120)
}
