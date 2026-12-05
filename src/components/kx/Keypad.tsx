import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Delete, Phone } from 'lucide-react'
import { useApp } from '../../lib/AppContext'
import { useCall } from '../../lib/CallContext'
import { canonicalPeerPhone } from '../../lib/peerTargets'
import { phoneDigits } from '../../lib/phone'
import { cn } from '../../lib/utils'
import { useToast } from '../Toast'

const KEYS: Array<{ main: string; sub?: string }> = [
  { main: '1' },
  { main: '2', sub: 'ABC' },
  { main: '3', sub: 'DEF' },
  { main: '4', sub: 'GHI' },
  { main: '5', sub: 'JKL' },
  { main: '6', sub: 'MNO' },
  { main: '7', sub: 'PQRS' },
  { main: '8', sub: 'TUV' },
  { main: '9', sub: 'WXYZ' },
  { main: '*', sub: '+' },
  { main: '0', sub: '+' },
  { main: '#' },
]

interface Props {
  embedded?: boolean
}

export function Keypad({ embedded = false }: Props) {
  const { t } = useTranslation()
  const { users, me } = useApp()
  const { startDirectCall } = useCall()
  const { show } = useToast()
  const [digits, setDigits] = useState('')

  const callable = phoneDigits(digits).length >= 7

  const press = (ch: string) => setDigits((previous) => previous + ch)
  const backspace = () => setDigits((previous) => previous.slice(0, -1))

  const call = async (kind: 'audio' | 'video') => {
    const ownPhone = me?.phone ?? ''
    const normalized = canonicalPeerPhone(digits || '', ownPhone)
    const normalizedDigits = phoneDigits(normalized)
    if (normalizedDigits.length < 7) {
      show(t('kx.keypad.tooShort'), 'error')
      return
    }
    // Aynı son rakamlara sahip; doğrudan eşleşmeyi tercih et.
    const match = users.find((u) => phoneDigits(u.phone) === normalizedDigits)
    if (!match) {
      // KAYTOM kullanıcısı olmayan numara: e-postaya/numaraya göre arama başlatılamaz.
      show(t('kx.keypad.notRegistered'), 'error')
      return
    }
    if (match.id === me?.id) {
      show(t('kx.keypad.selfCall'), 'error')
      return
    }
    await startDirectCall(match.id, kind, match.displayName, match.phone)
  }

  return (
    <div className={cn('flex h-full flex-col bg-panel', !embedded && '')} data-testid="keypad">
      <div className="safe-top sticky top-0 z-10 border-b border-line bg-panel px-4 pb-4 pt-4">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold">{t('kx.keypad.title')}</h2>
          <p className="truncate text-xs text-muted">{t('kx.keypad.subtitle')}</p>
        </div>
      </div>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col px-6 py-6">
        {/* Numara göstergesi */}
        <div className="mb-1 flex min-h-[72px] items-center justify-center">
          <span className={cn('text-4xl font-bold tracking-wider text-white', digits.length > 12 && 'text-3xl')}>
            {digits || t('kx.keypad.enter')}
          </span>
        </div>
        <p className="mb-6 text-center text-sm font-semibold" data-testid="keypad-status">
          <span className={cn('uppercase', callable ? 'text-[#22C55E]' : 'text-[#9CA3AF]')}>
            {callable ? t('kx.keypad.callable') : t('kx.keypad.enterNumber')}
          </span>
        </p>
        {/* Tuş takımı */}
        <div className="grid grid-cols-3 gap-x-4 gap-y-3">
          {KEYS.map(({ main, sub }) => (
            <button
              key={main}
              type="button"
              onClick={() => press(main)}
              className="flex h-16 flex-col items-center justify-center rounded-full bg-[#32304D] text-white shadow-lg transition active:scale-95 hover:bg-[#3D3A5E]"
            >
              <span className="text-2xl font-semibold leading-none">{main}</span>
              {sub && <span className="mt-0.5 text-[9px] uppercase leading-none text-[#9CA3AF]">{sub}</span>}
            </button>
          ))}
        </div>
        {/* Silme ve Ara */}
        <div className="mt-6 flex items-center justify-center gap-12">
          <button
            type="button"
            onClick={backspace}
            disabled={!digits}
            className="flex h-14 w-14 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 disabled:opacity-30"
            aria-label={t('kx.keypad.backspace')}
            title={t('kx.keypad.backspace')}
          >
            <Delete className="h-6 w-6" />
          </button>
          <button
            type="button"
            disabled={!callable}
            onClick={() => void call(digits.startsWith('*') || digits.startsWith('#') ? 'audio' : 'audio')}
            className="flex h-20 w-20 items-center justify-center rounded-full bg-[#22C55E] text-white shadow-lg transition hover:bg-[#16A34A] disabled:opacity-40"
            aria-label={t('kx.keypad.call')}
            title={t('kx.keypad.call')}
          >
            <Phone className="h-8 w-8" />
          </button>
        </div>
      </div>
    </div>
  )
}