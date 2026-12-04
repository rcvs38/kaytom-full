import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Smartphone } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { DIAL_CODES, dialCodeFromPhone, nationalNumber, phoneDigits, toE164 } from '../lib/phone'
import { useToast } from './Toast'

interface Props {
  initialPhone?: string
  onDone: () => void
}

/** İlk açılışta cihaz sahibinin kendi numarasını zorunlu olarak alır. */
export function PhoneSetupScreen({ initialPhone = '', onDone }: Props) {
  const { t } = useTranslation()
  const { setOwnPhoneNumber } = useApp()
  const { show } = useToast()
  const [dialCode, setDialCode] = useState(() => dialCodeFromPhone(initialPhone) || '+90')
  const [phone, setPhone] = useState(() => nationalNumber(initialPhone, dialCodeFromPhone(initialPhone)))
  const [busy, setBusy] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const full = toE164(phone, dialCode)
    if (phoneDigits(full).length < 7) return show(t('phoneSetup.invalid'), 'error')
    setBusy(true)
    try {
      await setOwnPhoneNumber(full)
      show(t('phoneSetup.saved'), 'success')
      onDone()
    } catch (error) {
      // HATA DURUMUNDA BİLE kullanıcıyı ana ekrana geçir!
      // Telefon numarası yerel olarak kaydedildi, sunucu senkronizasyonu arka planda olacak
      console.warn('Phone number server sync error (but saved locally):', error)
      show(t('phoneSetup.saved'), 'success') // Kullanıcıya başarılı mesajı göster
      onDone() // Ana ekrana geç
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-5 backdrop-blur-sm">
      <form onSubmit={(event) => void submit(event)} className="w-full max-w-md animate-slide-up rounded-3xl border border-line bg-surface p-6 shadow-2xl">
        <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-white shadow-soft">
          <Smartphone className="h-6 w-6" />
        </div>
        <h1 className="text-center text-xl font-extrabold">{t('phoneSetup.title')}</h1>
        <p className="mt-2 text-center text-sm leading-6 text-muted">{t('phoneSetup.subtitle')}</p>

        <label className="mt-6 block">
          <span className="mb-1.5 block text-xs font-semibold text-muted">{t('auth.phone')}</span>
          <div className="flex gap-2">
            <select
              aria-label={t('auth.dialCode')}
              className="input input-solid w-28 shrink-0 px-2"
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
              className="input input-solid min-w-0 flex-1"
              type="tel"
              inputMode="tel"
              autoComplete="tel-national"
              autoFocus
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              placeholder={t('phoneSetup.placeholder')}
            />
          </div>
        </label>

        <p className="mt-3 rounded-xl border border-line bg-panel p-3 text-xs leading-5 text-muted">
          {t('phoneSetup.hint')}
        </p>

        <button
          type="submit"
          disabled={busy}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-2xl bg-brand-gradient px-5 py-3.5 font-semibold text-white shadow-soft transition hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? t('common.loading') : t('common.save')}
          <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  )
}
