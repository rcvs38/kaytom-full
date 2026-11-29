import { detectLanguage } from './languages'

export interface TranslationResult {
  text: string
  source: string
  target: string
  translated: boolean
}

const cache = new Map<string, string>()
const MAX_CACHE = 400

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } })
  } finally {
    clearTimeout(timer)
  }
}

/** Ücretsiz, anahtarsız çeviri. Başarısız olursa orijinal metni döner (uygulama çökmez). */
export async function translateText(
  text: string,
  target: string,
  source?: string,
  timeoutMs = 9000,
  fallbackLang = 'en',
): Promise<TranslationResult> {
  const original = text.trim()
  if (!original) return { text, source: source ?? target, target, translated: false }
  const from = source ?? detectLanguage(original, fallbackLang)
  if (from === target) return { text: original, source: from, target, translated: false }

  const key = `${from}>${target}>${original}`
  const cached = cache.get(key)
  if (cached !== undefined) return { text: cached, source: from, target, translated: cached !== original }

  // 1) MyMemory: ücretsiz, API anahtarı gerektirmez, CORS destekler.
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(original)}&langpair=${encodeURIComponent(`${from}|${target}`)}`
    const response = await fetchWithTimeout(url, timeoutMs)
    if (response.ok) {
      const data = (await response.json()) as {
        responseStatus?: number | string
        responseData?: { translatedText?: string }
      }
      const translated = decodeEntities(data.responseData?.translatedText ?? '').trim()
      const status = Number(data.responseStatus)
      if (
        status === 200 &&
        translated &&
        !/INVALID|QUERY LENGTH|TOO MANY|LIMIT/i.test(translated) &&
        translated.toLocaleLowerCase() !== original.toLocaleLowerCase()
      ) {
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value ?? '')
        cache.set(key, translated)
        return { text: translated, source: from, target, translated: true }
      }
    }
  } catch {
    // İnternet yoksa veya servis yanıt vermezse bir sonraki adıma geç.
  }

  // 2) Yedek ücretsiz uç nokta (bazı masaüstü ortamlarda CORS sorunsuz çalışır).
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(from)}&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(original)}`
    const response = await fetchWithTimeout(url, Math.min(timeoutMs, 5000))
    if (response.ok) {
      const data = (await response.json()) as unknown
      const first = Array.isArray(data) ? (data[0] as unknown) : null
      const segment = Array.isArray(first) ? (first[0] as unknown) : null
      const translated = Array.isArray(segment) ? String(segment[0] ?? '') : ''
      if (translated && translated.toLocaleLowerCase() !== original.toLocaleLowerCase()) {
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value ?? '')
        cache.set(key, translated)
        return { text: translated, source: from, target, translated: true }
      }
    }
  } catch {
    // Çevrimiçi çeviri kullanılamıyor: orijinal mesaj gösterilir.
  }

  return { text: original, source: from, target, translated: false }
}
