/** Sohbet çevirisi ve konuşma için desteklenen diller (25+). */
export interface TranslationLanguage {
  code: string
  native: string
  name: string
  flag: string
  /** TTS / STT için BCP 47 dil kodu. */
  voice: string
}

export const TRANSLATION_LANGUAGES: TranslationLanguage[] = [
  { code: 'tr', native: 'Türkçe', name: 'Turkish', flag: '🇹🇷', voice: 'tr-TR' },
  { code: 'de', native: 'Deutsch', name: 'German', flag: '🇩🇪', voice: 'de-DE' },
  { code: 'en', native: 'English', name: 'English', flag: '🇬🇧', voice: 'en-US' },
  { code: 'ar', native: 'العربية', name: 'Arabic', flag: '🇸🇦', voice: 'ar-SA' },
  { code: 'ru', native: 'Русский', name: 'Russian', flag: '🇷🇺', voice: 'ru-RU' },
  { code: 'fr', native: 'Français', name: 'French', flag: '🇫🇷', voice: 'fr-FR' },
  { code: 'es', native: 'Español', name: 'Spanish', flag: '🇪🇸', voice: 'es-ES' },
  { code: 'it', native: 'Italiano', name: 'Italian', flag: '🇮🇹', voice: 'it-IT' },
  { code: 'nl', native: 'Nederlands', name: 'Dutch', flag: '🇳🇱', voice: 'nl-NL' },
  { code: 'pl', native: 'Polski', name: 'Polish', flag: '🇵🇱', voice: 'pl-PL' },
  { code: 'ro', native: 'Română', name: 'Romanian', flag: '🇷🇴', voice: 'ro-RO' },
  { code: 'uk', native: 'Українська', name: 'Ukrainian', flag: '🇺🇦', voice: 'uk-UA' },
  { code: 'pt', native: 'Português', name: 'Portuguese', flag: '🇵🇹', voice: 'pt-PT' },
  { code: 'ja', native: '日本語', name: 'Japanese', flag: '🇯🇵', voice: 'ja-JP' },
  { code: 'ko', native: '한국어', name: 'Korean', flag: '🇰🇷', voice: 'ko-KR' },
  { code: 'zh', native: '中文', name: 'Chinese', flag: '🇨🇳', voice: 'zh-CN' },
  { code: 'hi', native: 'हिन्दी', name: 'Hindi', flag: '🇮🇳', voice: 'hi-IN' },
  { code: 'sv', native: 'Svenska', name: 'Swedish', flag: '🇸🇪', voice: 'sv-SE' },
  { code: 'no', native: 'Norsk', name: 'Norwegian', flag: '🇳🇴', voice: 'nb-NO' },
  { code: 'da', native: 'Dansk', name: 'Danish', flag: '🇩🇰', voice: 'da-DK' },
  { code: 'fi', native: 'Suomi', name: 'Finnish', flag: '🇫🇮', voice: 'fi-FI' },
  { code: 'cs', native: 'Čeština', name: 'Czech', flag: '🇨🇿', voice: 'cs-CZ' },
  { code: 'hu', native: 'Magyar', name: 'Hungarian', flag: '🇭🇺', voice: 'hu-HU' },
  { code: 'el', native: 'Ελληνικά', name: 'Greek', flag: '🇬🇷', voice: 'el-GR' },
  { code: 'he', native: 'עברית', name: 'Hebrew', flag: '🇮🇱', voice: 'he-IL' },
  { code: 'th', native: 'ไทย', name: 'Thai', flag: '🇹🇭', voice: 'th-TH' },
  { code: 'vi', native: 'Tiếng Việt', name: 'Vietnamese', flag: '🇻🇳', voice: 'vi-VN' },
  { code: 'id', native: 'Bahasa Indonesia', name: 'Indonesian', flag: '🇮🇩', voice: 'id-ID' },
  { code: 'bg', native: 'Български', name: 'Bulgarian', flag: '🇧🇬', voice: 'bg-BG' },
  { code: 'sr', native: 'Српски', name: 'Serbian', flag: '🇷🇸', voice: 'sr-RS' },
  { code: 'hr', native: 'Hrvatski', name: 'Croatian', flag: '🇭🇷', voice: 'hr-HR' },
  { code: 'sk', native: 'Slovenčina', name: 'Slovak', flag: '🇸🇰', voice: 'sk-SK' },
  { code: 'fa', native: 'فارسی', name: 'Persian', flag: '🇮🇷', voice: 'fa-IR' },
]

const BY_CODE = new Map(TRANSLATION_LANGUAGES.map((lang) => [lang.code, lang]))

export function isTranslationLanguage(code: string): boolean {
  return BY_CODE.has(code)
}

export function languageLabel(code: string): string {
  return BY_CODE.get(code)?.native ?? code.toUpperCase()
}

export function languageVoice(code: string): string {
  return BY_CODE.get(code)?.voice ?? `${code}-${code.toUpperCase()}`
}

const STOPWORDS: Record<string, string[]> = {
  tr: ['ve', 'bir', 'için', 'bu', 'olarak', 'ile', 'çok', 'çünkü', 'hakkında', 'merhaba', 'teşekkür', 'lütfen', 'nasıl', 'neden', 'ben', 'sen', 'biz', 'siz', 'evet', 'hayır', 'şimdi', 'yarın', 'güzel', 'iyi'],
  de: ['und', 'der', 'die', 'das', 'ist', 'nicht', 'ich', 'du', 'wir', 'sie', 'mit', 'für', 'auf', 'ein', 'eine', 'danke', 'bitte', 'hallo', 'guten', 'wie', 'was', 'warum', 'jetzt'],
  en: ['the', 'and', 'is', 'are', 'was', 'were', 'to', 'of', 'in', 'for', 'with', 'this', 'that', 'hello', 'thanks', 'please', 'how', 'what', 'why', 'now', 'good', 'morning'],
  fr: ['le', 'la', 'les', 'un', 'une', 'est', 'sont', 'pour', 'avec', 'bonjour', 'merci', 'comment', 'pourquoi', 'je', 'nous', 'vous', 'oui', 'non', 'maintenant'],
  es: ['el', 'los', 'las', 'una', 'son', 'para', 'con', 'hola', 'gracias', 'cómo', 'por qué', 'nosotros', 'sí', 'ahora', 'buenos', 'días'],
  it: ['gli', 'una', 'sono', 'per', 'con', 'ciao', 'grazie', 'come', 'perché', 'noi', 'sì', 'ora', 'buongiorno'],
  nl: ['het', 'een', 'zijn', 'voor', 'met', 'hallo', 'dank', 'alsjeblieft', 'hoe', 'waarom', 'wij', 'ja', 'nu'],
  pl: ['jest', 'są', 'się', 'dla', 'cześć', 'dziękuję', 'proszę', 'jak', 'dlaczego', 'my', 'tak', 'teraz'],
  ro: ['este', 'sunt', 'pentru', 'salut', 'mulțumesc', 'vă rog', 'cum', 'de ce', 'noi', 'da', 'acum'],
  pt: ['uma', 'são', 'para', 'com', 'olá', 'obrigado', 'por favor', 'como', 'por que', 'nós', 'sim', 'agora'],
  sv: ['och', 'är', 'att', 'det', 'ett', 'för', 'med', 'hej', 'tack', 'hur', 'varför', 'vi', 'ja', 'nu'],
  cs: ['je', 'jsou', 'pro', 's', 'ahoj', 'děkuji', 'prosím', 'jak', 'proč', 'my', 'ano', 'teď'],
  hu: ['és', 'egy', 'van', 'hogy', 'kérlek', 'köszönöm', 'hogyan', 'miért', 'most', 'igen'],
  sk: ['je', 'sú', 'pre', 'ahoj', 'ďakujem', 'prosím', 'ako', 'prečo', 'my', 'áno', 'teraz'],
  hr: ['je', 'su', 'za', 'sa', 'bok', 'hvala', 'molim', 'kako', 'zašto', 'mi', 'da', 'sada'],
}

function scriptLanguage(text: string): string | null {
  if (/[\u0600-\u06FF]/.test(text)) return 'ar'
  if (/[\u0400-\u04FF]/.test(text)) {
    if (/[іїєґІЇЄҐ]/.test(text)) return 'uk'
    if (/[ѐѝ]/.test(text)) return 'bg'
    return 'ru'
  }
  if (/[\u3040-\u30FF]/.test(text)) return 'ja'
  if (/[\uAC00-\uD7AF]/.test(text)) return 'ko'
  if (/[\u4E00-\u9FFF]/.test(text)) return 'zh'
  if (/[\u0590-\u05FF]/.test(text)) return 'he'
  if (/[\u0370-\u03FF]/.test(text)) return 'el'
  if (/[\u0E00-\u0E7F]/.test(text)) return 'th'
  if (/[\u0900-\u097F]/.test(text)) return 'hi'
  return null
}

/** Mesaj dilini yazı içeriğinden tahmin eder; emin olamazsa varsayılan dili döner. */
export function detectLanguage(text: string, fallback = 'en'): string {
  const value = text.trim()
  if (!value) return fallback
  const byScript = scriptLanguage(value)
  if (byScript) return byScript

  const lower = value.toLocaleLowerCase()
  const words = lower.split(/[^\p{L}]+/u).filter(Boolean)
  const scores = new Map<string, number>()
  const add = (code: string, weight: number) => scores.set(code, (scores.get(code) ?? 0) + weight)

  if (/[ğşıçöüĞŞİÇÖÜ]/.test(value)) add('tr', 3)
  if (/[äöüßÄÖÜ]/.test(value)) add('de', 2)
  if (/[ñ¿¡]/i.test(value)) add('es', 3)
  if (/[àâçéèêëîïôûùüÿœ]/i.test(value)) add('fr', 2)
  if (/[èòàùì]/i.test(value)) add('it', 2)
  if (/[ąćęłńóśźż]/i.test(value)) add('pl', 3)
  if (/[ăâșțî]/i.test(value)) add('ro', 3)

  for (const [code, list] of Object.entries(STOPWORDS)) {
    for (const word of words) {
      if (list.includes(word)) add(code, word.length > 3 ? 2 : 1)
    }
  }

  let best = ''
  let bestScore = 0
  for (const [code, score] of scores) {
    if (score > bestScore) {
      best = code
      bestScore = score
    }
  }
  return bestScore >= 2 && BY_CODE.has(best) ? best : fallback
}
