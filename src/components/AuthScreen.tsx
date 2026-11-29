import { useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Globe2, Lock, Mail, Smartphone, User, Zap } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { setRememberSession } from '../lib/localBackend'
import { setOwnPhone } from '../lib/ownPhone'
import { DIAL_CODES, phoneDigits, toE164 } from '../lib/phone'
import { backendKind, supabase } from '../lib/supabase'
import { platform, uuid } from '../lib/utils'
import { useToast } from './Toast'

type Tab = 'login' | 'register'

/** Tek tıkla girişte her cihazın ayrı kimliği olur; iki telefon birbirini arayabilir. */
function quickLoginEmail(): string {
  const key = 'kaytom_quick_login_device_v1'
  try {
    let deviceId = localStorage.getItem(key) ?? ''
    if (!deviceId) {
      deviceId = uuid().replace(/-/g, '').slice(0, 16)
      localStorage.setItem(key, deviceId)
    }
    return `user-${deviceId}@kaytom.local`
  } catch {
    return `user-${uuid().replace(/-/g, '').slice(0, 16)}@kaytom.local`
  }
}

export function AuthScreen() {
  const { t } = useTranslation()
  const { signIn, signUp, setOwnPhoneNumber, settings } = useApp()
  const { show } = useToast()
  const isMobile = platform() === 'android' || platform() === 'ios'

  const [tab, setTab] = useState<Tab>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [dialCode, setDialCode] = useState('+90')
  const [phone, setPhone] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)

  const submitEmail = async (event: FormEvent) => {
    event.preventDefault()
    if (!email.includes('@')) return show(t('auth.invalidEmail'), 'error')
    if (password.length < settings.minPasswordLength) {
      return show(t('auth.passwordMin', { count: settings.minPasswordLength }), 'error')
    }
    if (tab === 'register') {
      if (!settings.registrationEnabled) return show(t('admin.registrationDisabled'), 'error')
      if (!name.trim()) return show(t('auth.fillAll'), 'error')
      if (password !== confirm) return show(t('auth.passwordsDontMatch'), 'error')
    }
    setRememberSession(remember)
    setBusy(true)
    try {
      if (tab === 'login') await signIn(email, password)
      else await signUp(name.trim(), email, password)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'registration_disabled') show(t('admin.registrationDisabled'), 'error')
      else if (message === 'password_short') show(t('auth.passwordMin', { count: settings.minPasswordLength }), 'error')
      else show(message.includes('Confirm') ? message : t(tab === 'login' ? 'auth.loginFailed' : 'auth.registerFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const submitPhone = async (event: FormEvent) => {
    event.preventDefault()
    const full = toE164(phone, dialCode)
    const fullDigits = phoneDigits(full)
    if (fullDigits.length < 7) return show(t('auth.invalidPhone'), 'error')
    const codeDigits = phoneDigits(dialCode)
    const national = fullDigits.startsWith(codeDigits) ? fullDigits.slice(codeDigits.length) : fullDigits
    // Yerel kimlik sözleşmesi: alan kodu + ulusal numara, '@phone.kaytom.local'.
    const localEmail = `${fullDigits}@phone.kaytom.local`
    const localPassword = `kt${fullDigits}`
    const displayName = `${dialCode} ${national}`

    setRememberSession(remember)
    setBusy(true)
    try {
      try {
        await signUp(displayName, localEmail, localPassword, full)
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        // Hesap zaten varsa şifreyle giriş yapılır; kullanıcıya şifre gösterilmez.
        if (message.includes('already') || message.includes('zaten')) {
          await signIn(localEmail, localPassword)
        } else {
          throw error
        }
      }
      setOwnPhone(full)
      await setOwnPhoneNumber(full)
    } catch {
      show(t('auth.phoneLoginFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const quickLogin = async () => {
    setRememberSession(remember)
    setBusy(true)
    try {
      await signIn(quickLoginEmail(), 'kaytom-local')
    } catch {
      show(t('auth.loginFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const forgotPassword = async () => {
    if (!email.includes('@')) return show(t('auth.invalidEmail'), 'error')
    const { error } = await supabase.auth.resetPasswordForEmail(email)
    if (error) show(error.message, 'error')
    else show(t('auth.recoverySent'), 'success')
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-welcome px-5 py-10">
      <div className="w-full max-w-md animate-slide-up">
        <div className="mb-7 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-2xl font-black text-white shadow-soft">
            K
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight">{t('auth.title')}</h1>
          <p className="mt-2 text-sm text-muted">
            {isMobile ? t('auth.phoneSubtitle') : t('auth.subtitle')}
          </p>
        </div>

        <div className="rounded-3xl border border-line bg-surface p-6 shadow-card">
          {isMobile ? (
            <form onSubmit={submitPhone} className="space-y-4">
              <Field icon={<Smartphone className="h-4 w-4" />} label={t('auth.phone')}>
                <div className="flex gap-2">
                  <select
                    aria-label={t('auth.dialCode')}
                    className="input w-28 shrink-0 px-2"
                    value={dialCode}
                    onChange={(event) => setDialCode(event.target.value)}
                  >
                    {DIAL_CODES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {item.label} {item.code}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input min-w-0 flex-1"
                    type="tel"
                    inputMode="tel"
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    autoComplete="tel-national"
                    placeholder="555 123 45 67"
                  />
                </div>
              </Field>
              <label className="flex items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(event) => setRemember(event.target.checked)}
                  className="h-4 w-4 accent-brand"
                />
                {t('auth.rememberMe')}
              </label>
              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-gradient px-5 py-3.5 font-semibold text-white shadow-soft transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy ? t('common.loading') : t('auth.login')}
                <ArrowRight className="h-4 w-4" />
              </button>
              <p className="text-center text-xs leading-5 text-muted">{t('auth.phoneHint')}</p>
            </form>
          ) : (
            <>
              <div className="mb-6 grid grid-cols-2 gap-1 rounded-2xl bg-hoverbg p-1">
                {(['login', 'register'] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setTab(item)}
                    className={`rounded-xl px-3 py-2 text-sm font-semibold transition ${
                      tab === item ? 'bg-surface text-brand shadow-sm' : 'text-muted hover:text-ink'
                    }`}
                  >
                    {t(item === 'login' ? 'auth.tabLogin' : 'auth.tabRegister')}
                  </button>
                ))}
              </div>

              <form onSubmit={submitEmail} className="space-y-4">
                {tab === 'register' && (
                  <Field icon={<User className="h-4 w-4" />} label={t('auth.displayName')}>
                    <input
                      className="input"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      placeholder={t('auth.displayName')}
                    />
                  </Field>
                )}
                <Field icon={<Mail className="h-4 w-4" />} label={t('auth.email')}>
                  <input
                    className="input"
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder={t('auth.email')}
                  />
                </Field>
                <Field icon={<Lock className="h-4 w-4" />} label={t('auth.password')}>
                  <input
                    className="input"
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                    placeholder={t('auth.password')}
                  />
                </Field>
                {tab === 'register' && (
                  <Field icon={<Lock className="h-4 w-4" />} label={t('auth.confirmPassword')}>
                    <input
                      className="input"
                      type="password"
                      value={confirm}
                      onChange={(event) => setConfirm(event.target.value)}
                      autoComplete="new-password"
                      placeholder={t('auth.confirmPassword')}
                    />
                  </Field>
                )}
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(event) => setRemember(event.target.checked)}
                    className="h-4 w-4 accent-brand"
                  />
                  {t('auth.rememberMe')}
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-gradient px-5 py-3.5 font-semibold text-white shadow-soft transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {busy ? t('common.loading') : t(tab === 'login' ? 'auth.login' : 'auth.register')}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>

              <div className="mt-5 flex items-center justify-between text-xs">
                {tab === 'login' ? (
                  <>
                    <span className="text-muted">{t('auth.noAccount')}</span>
                    <button type="button" onClick={() => setTab('register')} className="font-semibold text-brand hover:underline">
                      {t('auth.tabRegister')}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-muted">{t('auth.haveAccount')}</span>
                    <button type="button" onClick={() => setTab('login')} className="font-semibold text-brand hover:underline">
                      {t('auth.tabLogin')}
                    </button>
                  </>
                )}
              </div>
              {tab === 'login' && (
                <button type="button" onClick={forgotPassword} className="mt-3 w-full text-center text-xs text-muted hover:text-brand hover:underline">
                  {t('auth.forgot')}
                </button>
              )}
              {backendKind === 'local' && tab === 'login' && (
                <button
                  type="button"
                  onClick={quickLogin}
                  disabled={busy}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl border border-line bg-hoverbg px-5 py-3 text-sm font-semibold text-ink transition hover:border-brand disabled:opacity-50"
                >
                  <Zap className="h-4 w-4 text-brand" />
                  {t('auth.quickLogin')}
                </button>
              )}
            </>
          )}
        </div>

        {backendKind === 'local' && (
          <p className="mt-5 flex items-start justify-center gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4 text-center text-xs leading-5 text-emerald-600 dark:text-emerald-400">
            <Globe2 className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('auth.localMode')}</span>
          </p>
        )}
      </div>
    </div>
  )
}

function Field({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
        {icon}
        {label}
      </span>
      {children}
    </label>
  )
}
