import { createClient } from '@supabase/supabase-js'
import { localClient, type KaytomClient } from './localBackend'

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? ''
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? ''

/**
 * Sunucu bilgisi yoksa otomatik olarak cihaz içi yerel backend kullanılır.
 * Uygulama hiçbir koşulda "sunucu yapılandırılmadı" ekranı göstermez.
 */
export const isSupabaseConfigured = url.startsWith('http') && anonKey.length > 20
export const backendKind: 'supabase' | 'local' = isSupabaseConfigured ? 'supabase' : 'local'

export const AVATARS_BUCKET = (import.meta.env.VITE_SUPABASE_AVATARS_BUCKET as string | undefined)?.trim() || 'avatars'
export const MEDIA_BUCKET = (import.meta.env.VITE_SUPABASE_MEDIA_BUCKET as string | undefined)?.trim() || 'message-media'

export const supabase: KaytomClient = isSupabaseConfigured
  ? (createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storageKey: 'kaytom_auth',
      },
      realtime: { params: { eventsPerSecond: 20 } },
    }) as unknown as KaytomClient)
  : localClient

export async function uploadToStorage(
  bucket: string,
  path: string,
  file: Blob,
  contentType: string,
): Promise<string> {
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl: '3600',
    upsert: true,
    contentType,
  })
  if (error) throw error
  const { data } = supabase.storage.from(bucket).getPublicUrl(path)
  return data.publicUrl
}

/** Özel message-media bucket'ına yükler ve public URL yerine storage path döner. */
export async function uploadPrivateMedia(
  path: string,
  file: Blob,
  contentType: string,
): Promise<string> {
  const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, file, {
    cacheControl: '3600',
    upsert: false,
    contentType,
  })
  if (error) throw error
  return path
}
