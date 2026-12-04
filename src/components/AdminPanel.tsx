import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldCheck, Users } from 'lucide-react'
import { LANGUAGES } from '../i18n'
import { useApp } from '../lib/AppContext'
import { FILE_TYPE_GROUPS, normalizeSettings } from '../lib/settings'
import type { AppSettings, Lang } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
}

type Tab = 'general' | 'users' | 'content' | 'calls' | 'security'

export function AdminPanel({ open, onClose }: Props) {
  const { t } = useTranslation()
  const { settings, updateSettings, directory, setUserRole, setUserBanned, me } = useApp()
  const { show } = useToast()
  const [draft, setDraft] = useState<AppSettings>(() => normalizeSettings(settings))
  const [tab, setTab] = useState<Tab>('general')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (open) setDraft(normalizeSettings(settings))
  }, [open, settings])

  const patch = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((previous) => ({ ...previous, [key]: value }))
  }

  const save = async () => {
    setSaving(true)
    try {
      await updateSettings(draft)
      show(t('admin.saved'))
      onClose()
    } catch {
      show(t('admin.saveFailed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const tabs: Array<{ id: Tab; label: string }> = [
    { id: 'general', label: t('admin.tabGeneral') },
    { id: 'users', label: t('admin.tabUsers') },
    { id: 'content', label: t('admin.tabContent') },
    { id: 'calls', label: t('admin.tabCalls') },
    { id: 'security', label: t('admin.tabSecurity') },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('admin.title')}
      wide
      footer={
        <button type="button" disabled={saving} onClick={() => void save()} className="btn-primary w-full">
          <ShieldCheck className="h-4 w-4" />
          {saving ? t('common.loading') : t('admin.save')}
        </button>
      }
    >
      <p className="mb-4 text-xs leading-5 text-muted">{t('admin.subtitle')}</p>
      <div className="mb-5 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'rounded-xl border px-2 py-2 text-[11px] font-semibold transition sm:text-xs',
              tab === item.id ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:bg-hoverbg',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'general' && (
        <div className="space-y-4">
          <Group title={t('admin.sectionGeneral')}>
            <Toggle label={t('admin.registration')} hint={t('admin.registrationHint')} enabled={draft.registrationEnabled} onChange={(value) => patch('registrationEnabled', value)} />
            <Toggle label={t('admin.maintenanceMode')} hint={t('admin.maintenanceHint')} enabled={draft.maintenanceMode} onChange={(value) => patch('maintenanceMode', value)} />
            <Text label={t('admin.maintenanceMessage')} value={draft.maintenanceMessage} onChange={(value) => patch('maintenanceMessage', value)} />
            <Labeled label={t('admin.defaultLanguage')}>
              <select className="input" value={draft.defaultLanguage} onChange={(event) => patch('defaultLanguage', event.target.value as Lang)}>
                {LANGUAGES.map((language) => (
                  <option key={language.code} value={language.code}>{language.native}</option>
                ))}
              </select>
            </Labeled>
            <NumberField label={t('admin.sessionTimeout')} hint={t('admin.sessionTimeoutHint')} value={draft.sessionTimeoutMinutes} min={0} max={10080} onChange={(value) => patch('sessionTimeoutMinutes', value)} />
          </Group>
          <Group title={t('admin.sectionNotifications')}>
            <Toggle label={t('admin.notificationsEnabled')} enabled={draft.notificationsEnabled} onChange={(value) => patch('notificationsEnabled', value)} />
            <Toggle label={t('admin.messageSoundDefault')} enabled={draft.messageSoundDefault} onChange={(value) => patch('messageSoundDefault', value)} />
          </Group>
        </div>
      )}

      {tab === 'users' && (
        <Group title={t('admin.sectionUsers')}>
          <p className="mb-3 flex items-center gap-2 rounded-xl bg-brand/5 p-3 text-xs leading-5 text-muted">
            <Users className="h-4 w-4 shrink-0 text-brand" />
            {t('admin.usersHint')}
          </p>
          <div className="max-h-[420px] space-y-1.5 overflow-y-auto">
            {directory.length === 0 && <p className="py-6 text-center text-sm text-muted">{t('admin.noUsers')}</p>}
            {directory.map((user) => (
              <div key={user.id} className="flex items-center gap-3 rounded-xl border border-line p-2.5">
                <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{user.displayName}</p>
                  <p className="truncate text-[11px] text-muted">{user.email}</p>
                </div>
                <button
                  type="button"
                  disabled={user.id === me?.id}
                  onClick={() => void setUserRole(user.id, user.role === 'admin' ? 'user' : 'admin').catch(() => show(t('admin.saveFailed'), 'error'))}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[10px] font-bold disabled:opacity-50',
                    user.role === 'admin' ? 'bg-brand text-white' : 'bg-hoverbg text-muted',
                  )}
                >
                  {user.role === 'admin' ? t('common.admin') : t('common.member')}
                </button>
                <button
                  type="button"
                  disabled={user.id === me?.id}
                  onClick={() => void setUserBanned(user.id, !user.banned).catch(() => show(t('admin.saveFailed'), 'error'))}
                  className={cn(
                    'rounded-full px-2.5 py-1 text-[10px] font-bold disabled:opacity-50',
                    user.banned ? 'bg-rose-500 text-white' : 'bg-hoverbg text-muted',
                  )}
                >
                  {user.banned ? t('admin.unban') : t('admin.ban')}
                </button>
              </div>
            ))}
          </div>
        </Group>
      )}

      {tab === 'content' && (
        <div className="space-y-4">
          <Group title={t('admin.sectionGroups')}>
            <Toggle label={t('admin.allowGroups')} enabled={draft.allowGroupCreation} onChange={(value) => patch('allowGroupCreation', value)} />
            <NumberField label={t('admin.maxGroupMembers')} value={draft.maxGroupMembers} min={2} max={1000} onChange={(value) => patch('maxGroupMembers', value)} />
            <NumberField label={t('admin.maxMessageLength')} value={draft.maxMessageLength} min={100} max={20000} onChange={(value) => patch('maxMessageLength', value)} />
            <Toggle label={t('admin.allowMessageDelete')} enabled={draft.allowMessageDelete} onChange={(value) => patch('allowMessageDelete', value)} />
          </Group>
          <Group title={t('admin.sectionFiles')}>
            <NumberField label={t('admin.maxFileSize')} hint={t('admin.maxFileSizeHint')} value={draft.maxFileSizeMb} min={1} max={1024} onChange={(value) => patch('maxFileSizeMb', value)} />
            <div>
              <span className="mb-2 block text-xs font-semibold text-muted">{t('admin.allowedTypes')}</span>
              <div className="flex flex-wrap gap-2">
                {FILE_TYPE_GROUPS.map((group) => {
                  const active = draft.allowedFileTypes.includes(group.id)
                  return (
                    <button
                      key={group.id}
                      type="button"
                      title={group.extensions}
                      onClick={() => patch('allowedFileTypes', active ? draft.allowedFileTypes.filter((item) => item !== group.id) : [...draft.allowedFileTypes, group.id])}
                      className={cn('rounded-full border px-3 py-1.5 text-xs font-semibold transition', active ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:bg-hoverbg')}
                    >
                      {group.id.toUpperCase()}
                    </button>
                  )
                })}
              </div>
            </div>
            <Toggle label={t('admin.allowVoiceNotes')} enabled={draft.allowVoiceNotes} onChange={(value) => patch('allowVoiceNotes', value)} />
          </Group>
        </div>
      )}

      {tab === 'calls' && (
        <div className="space-y-4">
          <Group title={t('admin.sectionCalls')}>
            <Toggle label={t('admin.allowCalls')} enabled={draft.allowCalls} onChange={(value) => patch('allowCalls', value)} />
            <Toggle label={t('admin.allowGroupCalls')} enabled={draft.allowGroupCalls} onChange={(value) => patch('allowGroupCalls', value)} />
            <Toggle label={t('admin.allowVideoCalls')} enabled={draft.allowVideoCalls} onChange={(value) => patch('allowVideoCalls', value)} />
            <NumberField label={t('admin.maxCallMinutes')} hint={t('admin.maxCallMinutesHint')} value={draft.maxCallMinutes} min={1} max={1440} onChange={(value) => patch('maxCallMinutes', value)} />
          </Group>
          <Group title={t('admin.sectionLocationContacts')}>
            <Toggle label={t('admin.allowLocation')} enabled={draft.allowLocation} onChange={(value) => patch('allowLocation', value)} />
            <Toggle label={t('admin.allowLiveLocation')} enabled={draft.allowLiveLocation} onChange={(value) => patch('allowLiveLocation', value)} />
            <Toggle label={t('admin.autoImportContacts')} hint={t('admin.autoImportHint')} enabled={draft.autoImportContacts} onChange={(value) => patch('autoImportContacts', value)} />
            <Toggle label={t('admin.allowContactSync')} enabled={draft.allowContactSync} onChange={(value) => patch('allowContactSync', value)} />
          </Group>
        </div>
      )}

      {tab === 'security' && (
        <Group title={t('admin.sectionSecurity')}>
          <Toggle label={t('admin.requireVerification')} hint={t('admin.requireVerificationHint')} enabled={draft.requireEmailVerification} onChange={(value) => patch('requireEmailVerification', value)} />
          <NumberField label={t('admin.minPasswordLength')} value={draft.minPasswordLength} min={4} max={32} onChange={(value) => patch('minPasswordLength', value)} />
          <p className="rounded-xl bg-hoverbg p-3 text-xs leading-5 text-muted">{t('admin.securityNote')}</p>
        </Group>
      )}
    </Modal>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line p-4">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function Toggle({ label, hint, enabled, onChange }: { label: string; hint?: string; enabled: boolean; onChange: (value: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!enabled)} className="flex w-full items-center gap-3 rounded-xl py-2 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-[11px] leading-4 text-muted">{hint}</span>}
      </span>
      <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition', enabled ? 'bg-brand' : 'bg-line')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', enabled ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

function NumberField({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <Labeled label={label} hint={hint}>
      <input
        className="input"
        type="number"
        min={min}
        max={max}
        value={value}
        onChange={(event) => {
          const parsed = Number(event.target.value)
          if (Number.isFinite(parsed)) onChange(Math.min(max, Math.max(min, parsed)))
        }}
      />
    </Labeled>
  )
}

function Text({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <Labeled label={label}>
      <textarea className="input min-h-[62px] resize-none" value={value} onChange={(event) => onChange(event.target.value)} />
    </Labeled>
  )
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block pt-1">
      <span className="mb-1 block text-xs font-semibold text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-4 text-muted">{hint}</span>}
    </label>
  )
}
