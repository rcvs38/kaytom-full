import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Field, Sheet } from '../ui'

interface Props {
  open: boolean
  title: string
  hint?: string
  /** true döndürülürse pencere kapanır; false ise "yanlış PIN" gösterilir. */
  onSubmit: (pin: string) => Promise<boolean>
  onClose: () => void
  /** Yeni PIN belirleme: doğrulama alanı da gösterilir. */
  confirm?: boolean
  label?: string
}

/** 6 haneli PIN girişi (iki adımlı doğrulama için). */
export function PinSheet({ open, title, hint, onSubmit, onClose, confirm, label }: Props) {
  const { t } = useTranslation()
  const [pin, setPin] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setPin('')
      setAgain('')
      setError('')
      setBusy(false)
    }
  }, [open])

  const submit = async () => {
    if (!/^\d{6}$/.test(pin)) return setError(t('kx.account.pinInvalid'))
    if (confirm && pin !== again) return setError(t('kx.lock.mismatch'))
    setBusy(true)
    try {
      const ok = await onSubmit(pin)
      if (!ok) setError(t('kx.account.pinWrong'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      z={110}
      footer={
        <button type="button" className="btn-primary w-full" disabled={busy || pin.length !== 6} onClick={() => void submit()} data-testid="pin-submit">
          {t('common.confirm')}
        </button>
      }
    >
      {hint && <p className="mb-3 text-xs leading-5 text-muted">{hint}</p>}
      <Field label={label ?? t('kx.account.pin')}>
        <input
          className="input text-center text-lg tracking-[0.5em]"
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoFocus
          value={pin}
          data-testid="pin-input"
          onChange={(event) => {
            setPin(event.target.value.replace(/\D/g, ''))
            setError('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void submit()
          }}
        />
      </Field>
      {confirm && (
        <Field label={t('kx.account.pinConfirm')}>
          <input
            className="input text-center text-lg tracking-[0.5em]"
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={again}
            data-testid="pin-confirm"
            onChange={(event) => {
              setAgain(event.target.value.replace(/\D/g, ''))
              setError('')
            }}
          />
        </Field>
      )}
      {error && <p className="text-xs font-medium text-rose-500">{error}</p>}
    </Sheet>
  )
}
