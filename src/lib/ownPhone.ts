import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'

const OWN_PHONE_KEY = 'kaytom_own_phone_v1'
export const OWN_PHONE_EVENT = 'kaytom:own-phone-changed'

/** Cihaz sahibinin E.164 biçimindeki kendi numarası. */
export function getOwnPhone(): string {
  try {
    const stored = localStorage.getItem(OWN_PHONE_KEY) ?? ''
    const normalized = toE164(stored, dialCodeFromPhone(stored))
    return phoneDigits(normalized).length >= 7 ? normalized : ''
  } catch {
    return ''
  }
}

export function setOwnPhone(value: string): string {
  const normalized = toE164(value, dialCodeFromPhone(value))
  try {
    localStorage.setItem(OWN_PHONE_KEY, normalized)
  } catch {
    /* storage unavailable */
  }
  try {
    window.dispatchEvent(new CustomEvent(OWN_PHONE_EVENT, { detail: normalized }))
  } catch {
    /* no window in tests */
  }
  return normalized
}

export function clearOwnPhone(): void {
  try {
    localStorage.removeItem(OWN_PHONE_KEY)
  } catch {
    /* storage unavailable */
  }
  try {
    window.dispatchEvent(new CustomEvent(OWN_PHONE_EVENT, { detail: '' }))
  } catch {
    /* no window in tests */
  }
}
