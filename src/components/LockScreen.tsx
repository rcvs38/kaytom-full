import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Fingerprint, LockKeyhole, LogOut } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { hasPin, isBiometricAvailable, unlockApp, unlockWithBiometric, verifyPin } from '../lib/security'
import { useToast } from './Toast'

/** Uygulama kilitlendiğinde tüm arayüzün üzerine binen tam ekran doğrulama katmanı. */
export function LockScreen() {
  const { t } = useTranslation()
  const { signOut } = useApp()
  const { show } = useToast()
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [biometric, setBiometric] = useState(false)
  const [pinExists, setPinExists] = useState(true)

  useEffect(() => {
    void hasPin().then(setPinExists)
    void isBiometricAvailable().then(setBiometric)
  }, [])

  const submitPin = async () => {
    if (!pin || busy) return
    setBusy(true)
    try {
      const ok = await verifyPin(pin)
      if (ok) {
        unlockApp()
        setPin('')
      } else {
        show(t('security.pinWrong'), 'error')
        setPin('')
      }
    } finally {
      setBusy(false)
    }
  }

  const submitBiometric = async () => {
    if (busy) return
    setBusy(true)
    try {
      const ok = await unlockWithBiometric()
      if (!ok) show(t('security.biometricFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-welcome px-6">
      <div className="w-full max-w-sm rounded-3xl border border-line bg-surface p-7 text-center shadow-card">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-soft">
          <LockKeyhole className="h-7 w-7" />
        </div>
        <h1 className="text-xl font-bold">{t('security.unlockTitle')}</h1>
        <p className="mt-2 text-sm leading-6 text-muted">{t('security.unlockBody')}</p>

        {pinExists ? (
          <form
            className="mt-6"
            onSubmit={(event) => {
              event.preventDefault()
              void submitPin()
            }}
          >
            <input
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              autoFocus
              maxLength={12}
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              className="input text-center text-lg tracking-[0.4em]"
              aria-label={t('security.pinTitle')}
            />
            <button type="submit" disabled={busy || pin.length < 4} className="btn-primary mt-4 w-full">
              {t('security.unlockButton')}
            </button>
          </form>
        ) : (
          <p className="mt-6 text-sm text-rose-500">{t('security.pinRequired')}</p>
        )}

        {biometric && pinExists && (
          <button type="button" onClick={() => void submitBiometric()} disabled={busy} className="btn-ghost mt-3 w-full border border-line">
            <Fingerprint className="h-4 w-4" />
            {t('security.biometricButton')}
          </button>
        )}

        <button
          type="button"
          className="mt-6 flex w-full items-center justify-center gap-2 text-xs text-muted hover:text-rose-500"
          onClick={() => {
            if (window.confirm(t('settings.logoutConfirm'))) void signOut()
          }}
        >
          <LogOut className="h-3.5 w-3.5" />
          {t('settings.logout')}
        </button>
      </div>
    </div>
  )
}
