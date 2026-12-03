import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, Eye, KeyRound, Lock, LockOpen, PhoneOff, ShieldOff, UserCheck } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { clearChatLockSecret, setChatLockSecret, verifyChatLockSecret } from '../../../lib/kx/accountSecurity'
import { patchChatMeta, useChatMeta, useChatsUnlocked } from '../../../lib/kx/chatMeta'
import { DISAPPEARING_OPTIONS, HOUR_MS, patchKxPrefs, useKxPrefs, type Visibility } from '../../../lib/kx/prefs'
import { conversationTitle } from '../../../lib/utils'
import { Avatar } from '../../Avatar'
import { ChatLockSecretDialog } from '../ChatLockDialogs'
import { useToast } from '../../Toast'
import { Card, Field, PageHeader, Segmented, Sheet, ToggleRow } from '../ui'

export function durationLabel(ms: number, t: (key: string) => string): string {
  if (ms <= 0) return t('kx.disappear.off')
  const hours = Math.round(ms / HOUR_MS)
  return t(`kx.disappear.d${hours}`)
}

export function PrivacyPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { conversations, users, me, blockedIds, toggleBlock, contacts } = useApp()
  const prefs = useKxPrefs()
  const meta = useChatMeta()
  const unlocked = useChatsUnlocked()
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [changeOpen, setChangeOpen] = useState(false)
  const [oldSecret, setOldSecret] = useState('')
  const [newSecret, setNewSecret] = useState('')

  const options: Array<{ value: Visibility; label: string }> = [
    { value: 'everyone', label: t('kx.privacy.everyone') },
    { value: 'contacts', label: t('kx.privacy.contacts') },
    { value: 'nobody', label: t('kx.privacy.nobody') },
  ]

  const fields: Array<{ key: 'lastSeen' | 'online' | 'photo' | 'readReceipts'; label: string; hint?: string }> = [
    { key: 'lastSeen', label: t('kx.privacy.lastSeen') },
    { key: 'online', label: t('kx.privacy.online') },
    { key: 'photo', label: t('kx.privacy.photo') },
    { key: 'readReceipts', label: t('kx.privacy.readReceipts'), hint: t('kx.privacy.readReceiptsHint') },
  ]

  const lockedConversations = conversations.filter((conversation) => meta[conversation.id]?.locked)

  const labelFor = (id: string): string => contacts.find((contact) => contact.id === id || contact.userId === id)?.name ?? users.find((user) => user.id === id)?.displayName ?? id

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-privacy">
      <PageHeader title={t('kx.settings.privacy')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <Card title={t('kx.privacy.visibilityTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.privacy.visibilityHint')}</p>
            {fields.map((field) => (
              <div key={field.key} className="mb-3" data-testid={`privacy-${field.key}`}>
                <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
                  <Eye className="h-3.5 w-3.5" /> {field.label}
                </p>
                <Segmented<Visibility>
                  value={prefs.privacy[field.key]}
                  options={options}
                  onChange={(value) => patchKxPrefs('privacy', { [field.key]: value })}
                />
                {field.hint && <p className="mt-1 text-[11px] leading-4 text-muted">{field.hint}</p>}
              </div>
            ))}
          </Card>

          <Card title={t('kx.privacy.chatLockTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.privacy.chatLockHint')}</p>
            {prefs.account.chatLockSecretSet ? (
              <div className="mb-3 flex flex-wrap gap-2">
                <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => setChangeOpen(true)} data-testid="lock-change">
                  <KeyRound className="h-4 w-4" /> {t('kx.privacy.changeSecret')}
                </button>
                {!unlocked && lockedConversations.length > 0 && (
                  <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => setUnlockOpen(true)}>
                    <LockOpen className="h-4 w-4" /> {t('kx.lock.unlock')}
                  </button>
                )}
              </div>
            ) : (
              <button type="button" className="btn-primary mb-3 w-full" onClick={() => setCreateOpen(true)} data-testid="lock-create">
                <Lock className="h-4 w-4" /> {t('kx.privacy.createSecret')}
              </button>
            )}
            <div className="space-y-1 rounded-xl bg-hoverbg p-1.5">
              {lockedConversations.length === 0 && <p className="py-3 text-center text-xs text-muted">{t('kx.privacy.noLocked')}</p>}
              {lockedConversations.map((conversation) => (
                <div key={conversation.id} className="flex items-center gap-2 rounded-lg bg-surface px-2 py-1.5">
                  <Avatar src={conversation.avatarUrl} name={conversationTitle(conversation, users, me?.id ?? '') || '?'} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">
                    {unlocked ? conversationTitle(conversation, users, me?.id ?? '') : t('kx.privacy.hiddenChat')}
                  </span>
                  <button
                    type="button"
                    className="icon-btn h-8 w-8"
                    disabled={!unlocked}
                    title={t('kx.chatActions.unlock')}
                    onClick={() => patchChatMeta(conversation.id, { locked: false })}
                  >
                    <LockOpen className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </Card>

          <Card title={t('kx.privacy.disappearTitle')}>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.privacy.disappearHint')}</p>
            <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
              <Clock className="h-3.5 w-3.5" /> {t('kx.privacy.defaultTimer')}
            </p>
            <div data-testid="privacy-disappearing">
              <Segmented<number>
                value={prefs.privacy.defaultDisappearing}
                columns={4}
                options={DISAPPEARING_OPTIONS.map((value) => ({ value, label: durationLabel(value, t) }))}
                onChange={(value) => patchKxPrefs('privacy', { defaultDisappearing: value })}
              />
            </div>
          </Card>

          <Card title={t('kx.privacy.callsTitle')}>
            <ToggleRow
              icon={<PhoneOff className="h-4 w-4" />}
              label={t('kx.privacy.silenceUnknown')}
              hint={t('kx.privacy.silenceUnknownHint')}
              enabled={prefs.privacy.silenceUnknownCallers}
              onToggle={() => patchKxPrefs('privacy', { silenceUnknownCallers: !prefs.privacy.silenceUnknownCallers })}
            />
          </Card>

          <Card title={t('privacy.blockedUsers')}>
            {blockedIds.length === 0 ? (
              <p className="py-2 text-xs text-muted">{t('kx.privacy.noBlocked')}</p>
            ) : (
              <div className="space-y-1">
                {blockedIds.map((id) => (
                  <div key={id} className="flex items-center gap-2 rounded-lg bg-hoverbg px-3 py-2">
                    <ShieldOff className="h-4 w-4 text-rose-500" />
                    <span className="min-w-0 flex-1 truncate text-sm">{labelFor(id)}</span>
                    <button
                      type="button"
                      className="icon-btn h-8 w-8"
                      onClick={() => {
                        void toggleBlock(id, false)
                        show(t('privacy.blockedChanged'), 'success')
                      }}
                      aria-label={t('privacy.unblock')}
                    >
                      <UserCheck className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <ChatLockSecretDialog open={createOpen} mode="create" onClose={() => setCreateOpen(false)} onDone={() => setCreateOpen(false)} />
      <ChatLockSecretDialog open={unlockOpen} mode="unlock" onClose={() => setUnlockOpen(false)} onDone={() => setUnlockOpen(false)} />

      <Sheet
        open={changeOpen}
        onClose={() => setChangeOpen(false)}
        z={95}
        title={t('kx.privacy.changeSecret')}
        footer={
          <div className="flex gap-2">
            <button
              type="button"
              className="btn-ghost flex-1 border border-line text-rose-500"
              onClick={() => {
                if (!window.confirm(t('kx.privacy.removeSecretConfirm'))) return
                void clearChatLockSecret().then(() => {
                  lockedConversations.forEach((conversation) => patchChatMeta(conversation.id, { locked: false }))
                  setChangeOpen(false)
                  show(t('kx.privacy.secretRemoved'), 'success')
                })
              }}
            >
              {t('kx.privacy.removeSecret')}
            </button>
            <button
              type="button"
              className="btn-primary flex-1"
              disabled={!oldSecret || newSecret.length < 4}
              data-testid="lock-change-submit"
              onClick={() => {
                void (async () => {
                  if (!(await verifyChatLockSecret(oldSecret))) return show(t('kx.lock.wrong'), 'error')
                  if (!(await setChatLockSecret(newSecret))) return show(t('errors.generic'), 'error')
                  setOldSecret('')
                  setNewSecret('')
                  setChangeOpen(false)
                  show(t('kx.lock.created'), 'success')
                })()
              }}
            >
              {t('common.save')}
            </button>
          </div>
        }
      >
        <Field label={t('kx.privacy.currentSecret')}>
          <input className="input" type="password" value={oldSecret} onChange={(event) => setOldSecret(event.target.value)} />
        </Field>
        <Field label={t('kx.privacy.newSecret')}>
          <input className="input" type="password" value={newSecret} onChange={(event) => setNewSecret(event.target.value)} />
        </Field>
      </Sheet>
    </div>
  )
}
