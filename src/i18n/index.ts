import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import tr from './locales/tr.json'
import de from './locales/de.json'
import en from './locales/en.json'
import type { Lang } from '../lib/types'
import { buildKxResources, fillMissing } from './kxStrings'

/** Yeni özelliklerin çevirilerini ana kaynağa ekler (mevcut anahtarlar korunur). */
function withKx(base: Record<string, any>, lang: Lang): Record<string, any> {
  const extra = buildKxResources(lang)
  return fillMissing({ ...base, kx: extra.kx, callErrors: { ...(base.callErrors ?? {}), ...extra.callErrors } }, lang)
}

export const LANGUAGES: { code: Lang; label: string; native: string; flag: string }[] = [
  { code: 'tr', label: 'Turkish', native: 'Türkçe', flag: '🇹🇷' },
  { code: 'de', label: 'German', native: 'Deutsch', flag: '🇩🇪' },
  { code: 'en', label: 'English', native: 'English', flag: '🇬🇧' },
]

export const LANGUAGE_KEY = 'kaytom_language'

export function getStoredLanguage(): Lang | null {
  try {
    const value = localStorage.getItem(LANGUAGE_KEY)
    return value === 'tr' || value === 'de' || value === 'en' ? value : null
  } catch {
    return null
  }
}

export function storeLanguage(lang: Lang) {
  try {
    localStorage.setItem(LANGUAGE_KEY, lang)
  } catch {
    /* storage unavailable */
  }
}

const stored = getStoredLanguage()

i18n.use(initReactI18next).init({
  resources: {
    tr: { translation: withKx(tr, 'tr') },
    de: { translation: withKx(de, 'de') },
    en: { translation: withKx(en, 'en') },
  },
  lng: stored ?? 'tr',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnNull: false,
  compatibilityJSON: 'v3',
})

export function setLanguage(lang: Lang) {
  storeLanguage(lang)
  void i18n.changeLanguage(lang)
  document.documentElement.lang = lang
}

if (stored) document.documentElement.lang = stored

export default i18n
