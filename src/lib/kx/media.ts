import { useEffect, useState } from 'react'

/**
 * Durum / kanal / duvar kâğıdı gibi yeni özelliklerin medya dosyaları için
 * ayrı IndexedDB deposu. Sohbet medyasının deposundan bağımsızdır.
 */
const DB_NAME = 'kaytom-kx-media'
const STORE = 'blobs'
let dbPromise: Promise<IDBDatabase> | null = null
const urlCache = new Map<string, string>()

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'))
  }).catch((error) => {
    dbPromise = null
    throw error
  })
  return dbPromise
}

export async function putKxBlob(key: string, blob: Blob): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(blob, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'))
  })
  const cached = urlCache.get(key)
  if (cached) {
    URL.revokeObjectURL(cached)
    urlCache.delete(key)
  }
}

export async function getKxBlob(key: string): Promise<Blob | undefined> {
  try {
    const db = await openDb()
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
      request.onsuccess = () => resolve(request.result as Blob | undefined)
      request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed'))
    })
  } catch {
    return undefined
  }
}

export async function deleteKxBlob(key: string): Promise<void> {
  const cached = urlCache.get(key)
  if (cached) {
    URL.revokeObjectURL(cached)
    urlCache.delete(key)
  }
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* yoksay */
  }
}

export async function kxBlobUrl(key: string): Promise<string> {
  const cached = urlCache.get(key)
  if (cached) return cached
  const blob = await getKxBlob(key)
  if (!blob) return ''
  const url = URL.createObjectURL(blob)
  urlCache.set(key, url)
  return url
}

export function useKxBlobUrl(key: string | undefined, version = 0): string {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let alive = true
    if (!key) {
      setUrl('')
      return () => undefined
    }
    void kxBlobUrl(key).then((value) => {
      if (alive) setUrl(value)
    })
    return () => {
      alive = false
    }
  }, [key, version])
  return url
}

export async function clearAllKxBlobs(): Promise<void> {
  urlCache.forEach((url) => URL.revokeObjectURL(url))
  urlCache.clear()
  try {
    const db = await openDb()
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).clear()
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } catch {
    /* yoksay */
  }
}

/** Görseli en uzun kenarı `maxSide` olacak şekilde küçültüp JPEG'e çevirir. */
export async function downscaleImage(file: Blob, maxSide = 1280, quality = 0.78): Promise<Blob> {
  const url = URL.createObjectURL(file)
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image()
      element.onload = () => resolve(element)
      element.onerror = () => reject(new Error('image_decode_failed'))
      element.src = url
    })
    const ratio = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight))
    const width = Math.max(1, Math.round(image.naturalWidth * ratio))
    const height = Math.max(1, Math.round(image.naturalHeight * ratio))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('canvas_unavailable')
    context.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality))
    if (!blob) throw new Error('image_encode_failed')
    return blob
  } finally {
    URL.revokeObjectURL(url)
  }
}
