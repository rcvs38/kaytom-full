import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, Lock } from 'lucide-react'
import { setChatLockSecret, verifyChatLockSecret } from '../../lib/kx/accountSecurity'
import { unlockChats } from '../../lib/kx/chatMeta'
import { Field, Sheet } from './ui'
import { useToast } from '../Toast'

interface Props {
  open: boolean
  mode: 'create' | 'unlock'
  onClose: () => void
  onDone: () => void
}

/** Sohbet kilidi için PIN/şifre oluşturma ve kilit açma penceresi. */
export function ChatLockSecretDialog({ open, mode, onClose, onDone }: Props) {
  const { t } = useTranslation()
  const { show } = useToast()
  const [secret, setSecret] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setSecret('')
      setConfirm('')
      setBusy(false)
    }
  }, [open, mode])

  const submit = async () => {
    setBusy(true)
    try {
      if (mode === 'create') {
        if (secret.length < 4) return show(t('kx.lock.tooShort'), 'error')
        if (secret !== confirm) return show(t('kx.lock.mismatch'), 'error')
        const ok = await setChatLockSecret(secret)
        if (!ok) return show(t('errors.generic'), 'error')
        unlockChats()
        show(t('kx.lock.created'), 'success')
        onDone()
        return
      }
      const ok = await verifyChatLockSecret(secret)
      if (!ok) return show(t('kx.lock.wrong'), 'error')
      unlockChats()
      onDone()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      z={95}
      title={mode === 'create' ? t('kx.lock.createTitle') : t('kx.lock.unlockTitle')}
      footer={
        <button type="button" className="btn-primary w-full" disabled={busy || secret.length === 0} onClick={() => void submit()}>
          {mode === 'create' ? <KeyRound className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
          {mode === 'create' ? t('common.save') : t('kx.lock.unlock')}
        </button>
      }
    >
      <p className="mb-4 text-xs leading-5 text-muted">{mode === 'create' ? t('kx.lock.createHint') : t('kx.lock.unlockHint')}</p>
      <Field label={t('kx.lock.secret')}>
        <input
          className="input"
          type="password"
          autoFocus
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && mode === 'unlock') void submit()
          }}
          data-testid="lock-secret"
        />
      </Field>
      {mode === 'create' && (
        <Field label={t('kx.lock.confirm')}>
          <input className="input" type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} data-testid="lock-confirm" />
        </Field>
      )}
    </Sheet>
  )
}
