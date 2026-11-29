import { useEffect, useState } from 'react'
import { MEDIA_BUCKET, supabase } from './supabase'

/**
 * message-media bucket'ı private olduğu için saklanan değer artık bir storage
 * path'dir. Görüntüleme anında 1 saatlik imzalı URL üretilir; böylece giriş
 * yapmamış hiç kimse ses/dosya kayıtlarına erişemez.
 */
const DIRECT_URL = /^(https?:|blob:|data:|file:)/i

export function isStoredPath(value: string): boolean {
  return Boolean(value) && !DIRECT_URL.test(value)
}

export async function resolveMediaUrl(value: string | undefined, expiresInSeconds = 3600): Promise<string> {
  if (!value || !isStoredPath(value) || !supabase) return value ?? ''
  try {
    const { data, error } = await supabase.storage.from(MEDIA_BUCKET).createSignedUrl(value, expiresInSeconds)
    if (!error && data?.signedUrl) return data.signedUrl
  } catch {
    /* imzalı URL üretilemezse orijinal değer döner */
  }
  return value
}

export function useMediaUrl(value: string | undefined): string {
  const [resolved, setResolved] = useState(value ?? '')

  useEffect(() => {
    let alive = true
    setResolved(value ?? '')
    if (!value || !isStoredPath(value) || !supabase) return () => { alive = false }
    void resolveMediaUrl(value).then((url) => {
      if (alive) setResolved(url)
    })
    return () => { alive = false }
  }, [value])

  return resolved
}
