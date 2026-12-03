import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import {
  completeTwoStepReset,
  requestTwoStepReset,
  twoStepResetRemainingMs,
  verifyTwoStep,
} from '../../lib/kx/accountSecurity'
import { useKxPrefs } from '../../lib/kx/prefs'

/** İki adımlı doğrulama etkinse (ve süre dolduysa) uygulama açılırken PIN ister. */
export function TwoStepGate({ onVerified }: { onVerified: () => void }) {
  const { t } = useTranslation()
  const prefs = useKxPrefs()
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const resetAt = prefs.account.twoStepResetRequestedAt
  const remaining = twoStepResetRemainingMs()

  const submit = async () => {
    if (!/^\d{6}$/.test(pin)) return setError(t('kx.account.pinInvalid'))
    setBusy(true)
    try {
      if (await verifyTwoStep(pin)) onVerified()
      else setError(t('kx.account.pinWrong'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-welcome px-6 text-center" data-testid="twostep-gate">
      <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-gradient text-white shadow-soft">
        <KeyRound className="h-9 w-9" />
      </div>
      <h1 className="text-xl font-bold">{t('kx.account.gateTitle')}</h1>
      <p className="mt-2 max-w-sm text-sm leading-6 text-muted">{t('kx.account.gateHint')}</p>
      <input
        className="input mt-6 max-w-[240px] text-center text-2xl tracking-[0.5em]"
        type="password"
        inputMode="numeric"
        maxLength={6}
        autoFocus
        value={pin}
        data-testid="gate-pin"
        onChange={(event) => {
          setPin(event.target.value.replace(/\D/g, ''))
          setError('')
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submit()
        }}
      />
      {error && <p className="mt-2 text-xs font-medium text-rose-500">{error}</p>}
      <button type="button" className="btn-primary mt-4 w-full max-w-[240px]" disabled={busy || pin.length !== 6} onClick={() => void submit()} data-testid="gate-submit">
        {t('common.confirm')}
      </button>
      <div className="mt-6 max-w-xs text-[11px] leading-5 text-muted">
        {resetAt ? (
          remaining > 0 ? (
            <p>{t('kx.account.resetPending', { days: Math.ceil(remaining / 86_400_000) })}</p>
          ) : (
            <button type="button" className="font-semibold text-brand" onClick={() => void completeTwoStepReset().then(onVerified)}>
              {t('kx.account.resetNow')}
            </button>
          )
        ) : (
          <button type="button" className="font-semibold text-brand" onClick={requestTwoStepReset}>
            {t('kx.account.forgotPin')}
          </button>
        )}
      </div>
    </div>
  )
}
