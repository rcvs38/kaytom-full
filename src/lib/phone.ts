/** Telefon numarası normalization yardımcıları. */

export interface DialCode {
  code: string
  label: string
}

/** Telefon girişlerinde kullanılan uluslararası alan kodları. */
export const DIAL_CODES: DialCode[] = [
  { code: '+90', label: 'TR' },
  { code: '+49', label: 'DE' },
  { code: '+1', label: 'US/CA' },
  { code: '+44', label: 'GB' },
  { code: '+33', label: 'FR' },
  { code: '+31', label: 'NL' },
  { code: '+43', label: 'AT' },
  { code: '+41', label: 'CH' },
  { code: '+39', label: 'IT' },
  { code: '+34', label: 'ES' },
  { code: '+7', label: 'RU' },
  { code: '+380', label: 'UA' },
  { code: '+971', label: 'AE' },
  { code: '+91', label: 'IN' },
  { code: '+81', label: 'JP' },
  { code: '+86', label: 'CN' },
  { code: '+55', label: 'BR' },
  { code: '+61', label: 'AU' },
  { code: '+27', label: 'ZA' },
]

/** Sadece karşılaştırma/kimlik türetimi için rakamları döndürür. */
export function phoneDigits(value: string): string {
  const digits = String(value ?? '').replace(/\D/g, '')
  return digits.startsWith('00') ? digits.slice(2) : digits
}

/**
 * Numarayı E.164 biçimine getirir. `defaultDialCode`, cihazın kendi
 * numarasından biliniyorsa ulusal formatlı rehber kayıtlarını da doğru
 * ülke koduna bağlar.
 */
export function toE164(value: string, defaultDialCode = ''): string {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const digits = phoneDigits(raw)
  if (!digits) return ''

  const hasInternationalPrefix = raw.startsWith('+') || raw.startsWith('00')
  const fallback = phoneDigits(defaultDialCode)

  if (hasInternationalPrefix) return `+${digits}`
  if (fallback && digits.length > fallback.length + 5 && digits.startsWith(fallback)) return `+${digits}`
  if (fallback && digits.startsWith('0')) return `+${fallback}${digits.slice(1)}`
  // Ulusal numara baştaki 0 olmadan da girilebilir (örn. DE 159 01068747).
  // Almanya'da abone numarası 11 haneye kadar çıkabildiği için eski `<= 10`
  // sınırı bu numaraları yanlışlıkla "+1..." olarak yorumluyordu.
  if (fallback && digits.length <= 11 && !digits.startsWith(fallback)) return `+${fallback}${digits}`
  return `+${digits}`
}

/** Sinyal kanalı için kararlı anahtar: mümkünse E.164, değilse rakamlar. */
export function phoneChannel(value: string, defaultDialCode = ''): string {
  const normalized = toE164(value, defaultDialCode)
  if (phoneDigits(normalized).length >= 7) return normalized
  return phoneDigits(value)
}

/** Kararlı telefon kimliği: E.164, geçersizse ham değer. */
export function canonicalPhone(value: string, defaultDialCode = ''): string {
  const normalized = toE164(value, defaultDialCode)
  return phoneDigits(normalized).length >= 7 ? normalized : String(value ?? '').trim()
}

/** E.164 numaradan bilinen alan kodunu bulur. */
export function dialCodeFromPhone(value: string): string {
  const digits = phoneDigits(value)
  if (!digits) return ''
  const matches = DIAL_CODES.filter((item) => digits.startsWith(phoneDigits(item.code)))
  return matches.sort((a, b) => phoneDigits(b.code).length - phoneDigits(a.code).length)[0]?.code ?? ''
}

/** Giriş alanındaki ulusal kısmı ayıklar. */
export function nationalNumber(value: string, dialCode = ''): string {
  let digits = phoneDigits(value)
  const code = phoneDigits(dialCode)
  if (code && digits.startsWith(code)) digits = digits.slice(code.length)
  return digits.replace(/^0/, '')
}
