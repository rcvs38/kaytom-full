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
/**
 * Ulusal (baştaki 0 temizlenmiş) rakamlardan ülke kodunu tahmin eder.
 * Cihazın kendi numarası bilinmediğinde `0542...` gibi girişlerin yanlış
 * ülke koduna (+49) bağlanmasını önler; TR mobil ve DE numaraları tanınır.
 */
function inferDialCodeFromNational(digits: string): string {
  if (!digits) return ''
  // Türkiye mobil: 5XXXXXXXXX (10 hane)
  if (/^5\d{9}$/.test(digits)) return '+90'
  // Almanya mobil/sabit: 15/16/17 ile başlayan 10-11 haneli numaralar
  if (/^1[5-7]\d{8,9}$/.test(digits)) return '+49'
  if (/^[2-9]\d{8,10}$/.test(digits)) return '+49'
  return ''
}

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
  // Ülke kodu bilinmiyor: baştaki ulusal 0'i at ve heuristik ülke kodu uygula.
  const national = digits.replace(/^0/, '')
  const inferred = inferDialCodeFromNational(national)
  if (inferred) return `+${phoneDigits(inferred)}${national}`
  return `+${national}`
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
  const raw = String(value ?? '').trim()
  const digits = phoneDigits(raw)
  if (!digits) return ''
  const explicitInternational = raw.startsWith('+') || raw.startsWith('00')
  // "+" veya "00" yoksa numara çoğunlukla ulusaldır ("0542...", "542...",
  // "0176..."): "+1" gibi kısa kodların yanlış eşleşmesini önlemek için önce
  // ulusal desenlerden ülke kodu tahmin edilir.
  if (!explicitInternational) {
    const inferred = inferDialCodeFromNational(digits.replace(/^0/, ''))
    if (inferred) return inferred
  }
  const matches = DIAL_CODES.filter((item) => digits.startsWith(phoneDigits(item.code)))
  if (matches.length > 0) {
    return matches.sort((a, b) => phoneDigits(b.code).length - phoneDigits(a.code).length)[0]?.code ?? ''
  }
  return inferDialCodeFromNational(digits.replace(/^0/, ''))
}

/** Giriş alanındaki ulusal kısmı ayıklar. */
export function nationalNumber(value: string, dialCode = ''): string {
  let digits = phoneDigits(value)
  const code = phoneDigits(dialCode)
  if (code && digits.startsWith(code)) digits = digits.slice(code.length)
  return digits.replace(/^0/, '')
}
