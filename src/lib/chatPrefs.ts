import { useSyncExternalStore } from 'react'
import { getStoredLanguage } from '../i18n'
import { isTranslationLanguage } from './languages'

export type ReadSpeed = 'slow' | 'normal' | 'fast'

export interface ChatPrefs {
  autoTranslate: boolean
  targetLanguage: string
  autoRead: boolean
  readSpeed: ReadSpeed
}

const PREFS_KEY = 'kaytom_chat_prefs'

const defaults = (): ChatPrefs => {
  const lang = getStoredLanguage() ?? 'tr'
  return {
    autoTranslate: true,
    targetLanguage: isTranslationLanguage(lang) ? lang : 'tr',
    autoRead: false,
    readSpeed: 'normal',
  }
}

function load(): ChatPrefs {
  const base = defaults()
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<ChatPrefs>
    return {
      autoTranslate: typeof parsed.autoTranslate === 'boolean' ? parsed.autoTranslate : base.autoTranslate,
      targetLanguage: typeof parsed.targetLanguage === 'string' && isTranslationLanguage(parsed.targetLanguage)
        ? parsed.targetLanguage
        : base.targetLanguage,
      autoRead: typeof parsed.autoRead === 'boolean' ? parsed.autoRead : base.autoRead,
      readSpeed: parsed.readSpeed === 'slow' || parsed.readSpeed === 'normal' || parsed.readSpeed === 'fast'
        ? parsed.readSpeed
        : base.readSpeed,
    }
  } catch {
    return base
  }
}

let current: ChatPrefs = load()
const listeners = new Set<() => void>()

function emit() {
  listeners.forEach((listener) => listener())
}

export function useChatPrefs(): ChatPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
    () => current,
  )
}

export function getChatPrefs(): ChatPrefs {
  return current
}

export function setChatPrefs(patch: Partial<ChatPrefs>): void {
  current = { ...current, ...patch }
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(current))
  } catch {
    /* storage unavailable */
  }
  emit()
}
