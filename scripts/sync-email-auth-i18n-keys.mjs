/* E-posta/şifre girişini geri getirir; telefon girişi anahtarlarını kaldırır. */
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const locales = ['tr', 'de', 'en']

const removals = [
  'auth.phone',
  'auth.phonePlaceholder',
  'auth.phoneHint',
  'auth.invalidPhone',
  'auth.enterName',
  'auth.continue',
  'auth.phoneLoginFailed',
  'auth.emailConfirmationRequired',
]

const additions = {
  tr: {
    auth: {
      title: "KAYTOM'a giriş yap",
      subtitle: 'Önemli olduğun kişilere yakın kal.',
      tabLogin: 'Giriş yap',
      tabRegister: 'Hesap oluştur',
      displayName: 'Görünen ad',
      email: 'E-posta adresi',
      password: 'Şifre',
      confirmPassword: 'Şifreyi onayla',
      login: 'Giriş yap',
      register: 'Hesap oluştur',
      fillAll: 'Lütfen tüm alanları doldur',
      invalidEmail: 'Geçerli bir e-posta adresi gir',
      passwordShort: 'Şifre en az 6 karakter olmalı',
      passwordsDontMatch: 'Şifreler eşleşmiyor',
      loginFailed: 'Giriş başarısız. Bilgilerini kontrol et.',
      registerFailed: 'Hesap oluşturulamadı. Lütfen tekrar dene.',
      haveAccount: 'Zaten hesabın var mı?',
      noAccount: 'Hesabın yok mu?',
      forgot: 'Şifremi unuttum',
      recoverySent: 'Şifre kurtarma e-postana gönderildi.',
      emailRequired: 'E-posta gerekli',
      passwordMin: 'Şifre en az {{count}} karakter olmalı.',
      phone: 'Telefon numarası',
      phoneSubtitle: 'Numaranla giriş yap; başka bir şey gerekmez.',
      phoneHint: 'Numaran ve tüm verilerin yalnızca bu cihazda saklanır. Şifre veya SMS gerekmez.',
      dialCode: 'Ülke kodu',
      invalidPhone: 'Geçerli bir telefon numarası gir',
      phoneLoginFailed: 'Telefon numarasıyla giriş yapılamadı. Tekrar dene.',
      quickLogin: 'Tek tıkla giriş',
      rememberMe: 'Beni hatırla',
      localMode: 'Yerel mod etkin — mesajların, kişilerin ve sesli notların yalnızca bu cihazda saklanır. İnternet gerekmez.',
    },
    admin: {
      registration: 'Yeni kayıtlara izin ver',
      registrationHint: 'Kapatıldığında yeni hesap oluşturulamaz.',
      registrationDisabled: 'Yeni kayıt şu anda kapalı.',
      requireVerification: 'E-posta doğrulaması zorunlu',
      requireVerificationHint: 'Kayıt sonrası e-posta onayı gerektirir.',
      minPasswordLength: 'Minimum şifre uzunluğu',
      securityNote: 'Güvenlik ayarları Supabase Authentication ayarlarıyla birlikte kullanılmalıdır.',
    },
  },
  de: {
    auth: {
      title: 'Bei KAYTOM anmelden',
      subtitle: 'Bleib den Menschen nah, die dir wichtig sind.',
      tabLogin: 'Anmelden',
      tabRegister: 'Konto erstellen',
      displayName: 'Anzeigename',
      email: 'E-Mail-Adresse',
      password: 'Passwort',
      confirmPassword: 'Passwort bestätigen',
      login: 'Anmelden',
      register: 'Konto erstellen',
      fillAll: 'Bitte fülle alle Felder aus',
      invalidEmail: 'Gib eine gültige E-Mail-Adresse ein',
      passwordShort: 'Das Passwort muss mindestens 6 Zeichen haben',
      passwordsDontMatch: 'Passwörter stimmen nicht überein',
      loginFailed: 'Anmeldung fehlgeschlagen. Prüfe deine Zugangsdaten.',
      registerFailed: 'Konto konnte nicht erstellt werden. Bitte versuche es erneut.',
      haveAccount: 'Du hast schon ein Konto?',
      noAccount: 'Du hast noch kein Konto?',
      forgot: 'Passwort vergessen?',
      recoverySent: 'Die Passwort-Wiederherstellung wurde an deine E-Mail gesendet.',
      emailRequired: 'E-Mail ist erforderlich',
      passwordMin: 'Das Passwort muss mindestens {{count}} Zeichen lang sein.',
      phone: 'Telefonnummer',
      phoneSubtitle: 'Melde dich mit deiner Nummer an – sonst ist nichts nötig.',
      phoneHint: 'Deine Nummer und alle Daten bleiben nur auf diesem Gerät. Kein Passwort oder SMS nötig.',
      dialCode: 'Ländervorwahl',
      invalidPhone: 'Gib eine gültige Telefonnummer ein',
      phoneLoginFailed: 'Anmeldung mit dieser Nummer fehlgeschlagen. Bitte erneut versuchen.',
      quickLogin: 'Anmeldung mit einem Klick',
      rememberMe: 'Angemeldet bleiben',
      localMode: 'Lokaler Modus aktiv – Nachrichten, Kontakte und Sprachnachrichten werden nur auf diesem Gerät gespeichert. Kein Internet nötig.',
    },
    admin: {
      registration: 'Neue Registrierungen erlauben',
      registrationHint: 'Wenn deaktiviert, können keine neuen Konten erstellt werden.',
      registrationDisabled: 'Registrierung ist derzeit geschlossen.',
      requireVerification: 'E-Mail-Bestätigung erforderlich',
      requireVerificationHint: 'Nach der Registrierung ist eine E-Mail-Bestätigung erforderlich.',
      minPasswordLength: 'Minimale Passwortlänge',
      securityNote: 'Sicherheitseinstellungen sollten zusammen mit den Supabase Authentication-Einstellungen verwendet werden.',
    },
  },
  en: {
    auth: {
      title: 'Sign in to KAYTOM',
      subtitle: 'Stay close to the people who matter.',
      tabLogin: 'Sign in',
      tabRegister: 'Create account',
      displayName: 'Display name',
      email: 'Email address',
      password: 'Password',
      confirmPassword: 'Confirm password',
      login: 'Sign in',
      register: 'Create account',
      fillAll: 'Please fill in all fields',
      invalidEmail: 'Enter a valid email address',
      passwordShort: 'Password must be at least 6 characters',
      passwordsDontMatch: 'Passwords do not match',
      loginFailed: 'Sign in failed. Check your credentials.',
      registerFailed: 'Could not create account. Please try again.',
      haveAccount: 'Already have an account?',
      noAccount: "Don't have an account?",
      forgot: 'Forgot password?',
      recoverySent: 'Password recovery has been sent to your email.',
      emailRequired: 'Email is required',
      passwordMin: 'Password must be at least {{count}} characters.',
      phone: 'Phone number',
      phoneSubtitle: 'Sign in with your number — nothing else needed.',
      phoneHint: 'Your number and all your data stay on this device only. No password or SMS required.',
      dialCode: 'Country code',
      invalidPhone: 'Enter a valid phone number',
      phoneLoginFailed: 'Could not sign in with that number. Please try again.',
      quickLogin: 'One-tap sign in',
      rememberMe: 'Remember me',
      localMode: 'Local mode active — your messages, contacts and voice notes are stored only on this device. No internet required.',
    },
    admin: {
      registration: 'Allow new registrations',
      registrationHint: 'When disabled, new accounts cannot be created.',
      registrationDisabled: 'Registration is currently closed.',
      requireVerification: 'Require email verification',
      requireVerificationHint: 'Requires email confirmation after sign-up.',
      minPasswordLength: 'Minimum password length',
      securityNote: 'Security settings should be used together with Supabase Authentication settings.',
    },
  },
}

function removePaths(object, prefix = '') {
  for (const [key, value] of Object.entries(object)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (removals.includes(path)) delete object[key]
    else if (value && typeof value === 'object' && !Array.isArray(value)) removePaths(value, path)
  }
}

function merge(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!(key in target) || typeof target[key] !== 'object') target[key] = {}
      merge(target[key], value)
    } else target[key] = value
  }
}

function countKeys(object, prefix = '', out = []) {
  for (const [key, value] of Object.entries(object)) {
    const path = prefix ? `${prefix}.${key}` : key
    if (value && typeof value === 'object' && !Array.isArray(value)) countKeys(value, path, out)
    else out.push(path)
  }
  return out.sort()
}

const counts = {}
for (const lang of locales) {
  const file = join(root, 'src/i18n/locales', `${lang}.json`)
  const data = JSON.parse(readFileSync(file, 'utf8'))
  removePaths(data)
  merge(data, additions[lang])
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`)
  counts[lang] = countKeys(data).length
}
console.log(`Email auth locale keys restored: ${counts.tr}/${counts.de}/${counts.en}`)
