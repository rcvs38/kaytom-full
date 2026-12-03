import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, KeyRound, ShieldAlert, Smartphone, Trash2 } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import {
  changeOwnNumber,
  changeTwoStepPin,
  completeTwoStepReset,
  deleteAccountEverywhere,
  disableTwoStep,
  enableTwoStep,
  requestTwoStepReset,
  securityLogStore,
  twoStepResetRemainingMs,
  verifyTwoStep,
  type SecurityEvent,
} from '../../../lib/kx/accountSecurity'
import { patchKxPrefs, useKxPrefs } from '../../../lib/kx/prefs'
import { formatDateTime } from '../../../lib/utils'
import { useToast } from '../../Toast'
import { Card, Field, PageHeader, Sheet, ToggleRow } from '../ui'
import { PinSheet } from './PinSheet'

type PinFlow = null | 'enable' | 'change-old' | 'change-new' | 'disable' | 'number' | 'delete'

function eventLabel(event: SecurityEvent, t: (key: string, options?: Record<string, unknown>) => string): string {
  return t(`kx.account.events.${event.type}`, { detail: event.detail.split('|')[0] })
}

export function AccountPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { me } = useApp()
  const { show } = useToast()
  const prefs = useKxPrefs()
  const log = securityLogStore.use()
  const [flow, setFlow] = useState<PinFlow>(null)
  const [pendingPin, setPendingPin] = useState('')
  const [email, setEmail] = useState('')
  const [numberOpen, setNumberOpen] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deletePhrase, setDeletePhrase] = useState('')
  const [busy, setBusy] = useState(false)
  const twoStep = prefs.account.twoStepEnabled
  const resetMs = twoStepResetRemainingMs()

  const runChangeNumber = async () => {
    setBusy(true)
    try {
      await changeOwnNumber(newNumber)
      show(t('kx.account.numberChanged'), 'success')
      setNumberOpen(false)
      setNewNumber('')
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      show(code === 'same_phone' ? t('kx.account.samePhone') : t('kx.account.invalidPhone'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const startNumberChange = () => {
    if (!newNumber.trim()) return
    if (twoStep) setFlow('number')
    else void runChangeNumber()
  }

  const startDelete = () => {
    if (deletePhrase.trim().toUpperCase() !== t('kx.account.deletePhrase').toUpperCase()) return show(t('kx.account.deletePhraseWrong'), 'error')
    if (twoStep) setFlow('delete')
    else void confirmDelete()
  }

  const confirmDelete = async () => {
    if (!window.confirm(t('kx.account.deleteFinal'))) return
    setBusy(true)
    await deleteAccountEverywhere()
  }

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-account">
      <PageHeader title={t('kx.settings.account')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Card>
            <p className="text-sm font-bold">{me?.displayName}</p>
            <p className="text-xs text-muted">{me?.phone}</p>
          </Card>

          <Card title={t('kx.account.securityTitle')}>
            <ToggleRow
              icon={<Bell className="h-4 w-4" />}
              label={t('kx.account.securityNotifications')}
              hint={t('kx.account.securityNotificationsHint')}
              enabled={prefs.account.securityNotifications}
              onToggle={() => patchKxPrefs('account', { securityNotifications: !prefs.account.securityNotifications })}
            />
            {log.length > 0 && (
              <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-hoverbg p-2" data-testid="security-log">
                {log.slice(0, 20).map((event) => (
                  <div key={event.id} className="flex items-start gap-2 text-[11px]">
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand" />
                    <span className="min-w-0 flex-1">{eventLabel(event, t)}</span>
                    <span className="shrink-0 text-muted">{formatDateTime(event.at)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={t('kx.account.twoStepTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.account.twoStepHint')}</p>
            {twoStep ? (
              <>
                <p className="mb-3 flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-600">
                  <KeyRound className="h-4 w-4" /> {t('kx.account.twoStepOn')}
                  {prefs.account.twoStepEmail && <span className="truncate font-normal text-muted">· {prefs.account.twoStepEmail}</span>}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => setFlow('change-old')} data-testid="twostep-change">
                    {t('kx.account.changePin')}
                  </button>
                  <button type="button" className="btn-ghost flex-1 border border-line text-rose-500" onClick={() => setFlow('disable')} data-testid="twostep-disable">
                    {t('kx.account.disable')}
                  </button>
                </div>
                <div className="mt-3 rounded-xl bg-hoverbg p-3 text-[11px] leading-5 text-muted">
                  {prefs.account.twoStepResetRequestedAt ? (
                    resetMs > 0 ? (
                      <p>{t('kx.account.resetPending', { days: Math.ceil(resetMs / 86_400_000) })}</p>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary w-full"
                        onClick={() => void completeTwoStepReset().then(() => show(t('kx.account.resetDone'), 'success'))}
                      >
                        {t('kx.account.resetNow')}
                      </button>
                    )
                  ) : (
                    <>
                      <p>{t('kx.account.forgotHint')}</p>
                      <button type="button" className="mt-2 font-semibold text-brand" onClick={() => { requestTwoStepReset(); show(t('kx.account.resetRequested'), 'success') }}>
                        {t('kx.account.forgotPin')}
                      </button>
                    </>
                  )}
                </div>
              </>
            ) : (
              <>
                <Field label={t('kx.account.recoveryEmail')} hint={t('kx.account.recoveryEmailHint')}>
                  <input className="input" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
                </Field>
                <button type="button" className="btn-primary w-full" onClick={() => setFlow('enable')} data-testid="twostep-enable">
                  <KeyRound className="h-4 w-4" /> {t('kx.account.enable')}
                </button>
              </>
            )}
          </Card>

          <Card title={t('kx.account.numberTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.account.numberHint')}</p>
            <button type="button" className="btn-ghost w-full border border-line" onClick={() => setNumberOpen(true)} data-testid="change-number">
              <Smartphone className="h-4 w-4" /> {t('kx.account.changeNumber')}
            </button>
          </Card>

          <Card title={t('kx.account.deleteTitle')} className="border-rose-500/40">
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.account.deleteHint')}</p>
            <button type="button" className="btn-ghost w-full border border-rose-500/40 text-rose-500" onClick={() => setDeleteOpen(true)} data-testid="delete-account">
              <Trash2 className="h-4 w-4" /> {t('kx.account.deleteAccount')}
            </button>
          </Card>
        </div>
      </div>

      <PinSheet
        open={flow === 'enable'}
        confirm
        title={t('kx.account.enable')}
        hint={t('kx.account.newPinHint')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await enableTwoStep(pin, email)
          if (ok) {
            show(t('kx.account.twoStepEnabled'), 'success')
            setFlow(null)
          }
          return ok
        }}
      />
      <PinSheet
        open={flow === 'change-old'}
        title={t('kx.account.changePin')}
        label={t('kx.account.currentPin')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await verifyTwoStep(pin)
          if (ok) {
            setPendingPin(pin)
            setFlow('change-new')
          }
          return ok
        }}
      />
      <PinSheet
        open={flow === 'change-new'}
        confirm
        title={t('kx.account.changePin')}
        hint={t('kx.account.newPinHint')}
        label={t('kx.account.newPin')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await changeTwoStepPin(pendingPin, pin)
          if (ok) {
            show(t('kx.account.pinChanged'), 'success')
            setFlow(null)
          }
          return ok
        }}
      />
      <PinSheet
        open={flow === 'disable'}
        title={t('kx.account.disable')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await disableTwoStep(pin)
          if (ok) {
            show(t('kx.account.twoStepDisabled'), 'success')
            setFlow(null)
          }
          return ok
        }}
      />
      <PinSheet
        open={flow === 'number'}
        title={t('kx.account.changeNumber')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await verifyTwoStep(pin)
          if (ok) {
            setFlow(null)
            void runChangeNumber()
          }
          return ok
        }}
      />
      <PinSheet
        open={flow === 'delete'}
        title={t('kx.account.deleteAccount')}
        onClose={() => setFlow(null)}
        onSubmit={async (pin) => {
          const ok = await verifyTwoStep(pin)
          if (ok) {
            setFlow(null)
            void confirmDelete()
          }
          return ok
        }}
      />

      <Sheet
        open={numberOpen}
        onClose={() => setNumberOpen(false)}
        title={t('kx.account.changeNumber')}
        footer={
          <button type="button" className="btn-primary w-full" disabled={busy || !newNumber.trim()} onClick={startNumberChange} data-testid="change-number-submit">
            {busy ? t('common.loading') : t('common.confirm')}
          </button>
        }
      >
        <p className="mb-3 text-xs leading-5 text-muted">{t('kx.account.numberWarning')}</p>
        <Field label={t('kx.account.currentNumber')}>
          <input className="input" value={me?.phone ?? ''} disabled />
        </Field>
        <Field label={t('kx.account.newNumber')}>
          <input className="input" inputMode="tel" placeholder="+49 …" value={newNumber} onChange={(event) => setNewNumber(event.target.value)} data-testid="new-number" />
        </Field>
      </Sheet>

      <Sheet
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={t('kx.account.deleteAccount')}
        footer={
          <button type="button" className="btn-primary w-full bg-rose-500 hover:bg-rose-600" disabled={busy} onClick={startDelete} data-testid="delete-account-confirm">
            <Trash2 className="h-4 w-4" /> {t('kx.account.deleteAccount')}
          </button>
        }
      >
        <p className="mb-3 text-xs leading-5 text-muted">{t('kx.account.deleteWarning')}</p>
        <Field label={t('kx.account.deleteTypePhrase', { phrase: t('kx.account.deletePhrase') })}>
          <input className="input" value={deletePhrase} onChange={(event) => setDeletePhrase(event.target.value)} data-testid="delete-phrase" />
        </Field>
      </Sheet>
    </div>
  )
}
