import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ShieldCheck, Users, Rocket, RefreshCw } from 'lucide-react'
import { LANGUAGES } from '../i18n'
import { useApp } from '../lib/AppContext'
import { updateApiBase, type AppUpdateInfo } from '../lib/appUpdate'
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

type Tab = 'general' | 'users' | 'content' | 'calls' | 'security' | 'updates'

export function AdminPanel({ open, onClose }: Props) {
  const { t } = useTranslation()
  const { settings, updateSettings, directory, setUserRole, setUserBanned, me } = useApp()
  const { show } = useToast()
  const [draft, setDraft] = useState<AppSettings>(() => normalizeSettings(settings))
  const [tab, setTab] = useState<Tab>('general')
  const [saving, setSaving] = useState(false)

  // Uygulama Güncelleme Yönetimi durumu
  const [published, setPublished] = useState<AppUpdateInfo | null | undefined>(undefined)
  const [preview, setPreview] = useState<AppUpdateInfo | null | undefined>(undefined)
  const [ownerPin, setOwnerPin] = useState('')
  const [notes, setNotes] = useState('')
  const [mandatory, setMandatory] = useState(false)
  const [publishing, setPublishing] = useState(false)

  const refreshPublished = async () => {
    try {
      const response = await fetch(`${updateApiBase()}/api/update/latest`, { cache: 'no-store', credentials: 'omit' })
      const data = await response.json()
      setPublished(data?.update ?? null)
    } catch {
      setPublished(null)
    }
  }

  const refreshPreview = async () => {
    setPreview(undefined)
    try {
      const owner = import.meta.env.VITE_GITHUB_OWNER || 'rcvs38'
      const repo = import.meta.env.VITE_GITHUB_REPO || 'kaytom-full'
      const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=6`, { cache: 'no-store' })
      if (!response.ok) {
        setPreview(null)
        return
      }
      const releases = await response.json()
      for (const release of releases || []) {
        const assets = release.assets || []
        const apk = assets.find((asset: any) => asset.name === 'KAYTOM-GUNCEL.apk' || /\.apk$/i.test(String(asset.name)))
        if (!apk) continue
        const tag = String(release.tag_name || '')
        const version = tag.startsWith('v') ? tag.slice(1) : tag || release.name || ''
        if (!version) continue
        const exe = assets.find((asset: any) => /^KAYTOM-Setup-[0-9][^/]*\.exe$/i.test(String(asset.name)))
        setPreview({
          version,
          buildCode: 0,
          apkUrl: apk.browser_download_url || '',
          exeUrl: exe?.browser_download_url || '',
          notes: String(release.body || '').slice(0, 2000),
          mandatory: false,
          publishedAt: release.published_at || release.created_at || '',
        })
        return
      }
      setPreview(null)
    } catch {
      setPreview(null)
    }
  }

  const publishFromGitHub = async () => {
    if (!preview) return
    if (!ownerPin.trim()) {
      show(t('admin.updatePinRequired'), 'error')
      return
    }
    setPublishing(true)
    try {
      const response = await fetch(`${updateApiBase()}/api/update/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: ownerPin.trim(),
          source: 'manual',
          version: preview.version,
          apkUrl: preview.apkUrl,
          exeUrl: preview.exeUrl,
          notes: notes.trim(),
          mandatory,
        }),
      })
      const data = await response.json()
      if (!data?.ok) {
        show(t('admin.updateFailed'), 'error')
        return
      }
      show(t('admin.updatePublished', { version: data.update?.version ?? preview.version }))
      setPublished(data.update)
      setNotes('')
      setMandatory(false)
    } catch {
      show(t('admin.updateFailed'), 'error')
    } finally {
      setPublishing(false)
    }
  }

  useEffect(() => {
    if (open && tab === 'updates') {
      void refreshPublished()
      void refreshPreview()
    }
  }, [open, tab])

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
    { id: 'updates', label: t('admin.tabUpdates') },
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
      <div className="mb-5 grid grid-cols-3 gap-1.5 sm:grid-cols-6">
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

      {tab === 'updates' && (
        <div className="space-y-4">
          <Group title={t('admin.updateTitle')}>
            <p className="mb-3 flex items-center gap-2 rounded-xl bg-brand/5 p-3 text-xs leading-5 text-muted">
              <Rocket className="h-4 w-4 shrink-0 text-brand" />
              {t('admin.updateDescription')}
            </p>

            <Labeled label={t('admin.updateCurrent')}>
              {published === undefined ? (
                <p className="text-sm text-muted">{t('common.loading')}</p>
              ) : published ? (
                <div className="rounded-xl border border-line bg-hoverbg/50 p-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white">{t('kx.update.version', { version: published.version })}</span>
                    <span className="text-[10px] text-muted">{t('admin.updateBuildCode', { buildCode: published.buildCode })}</span>
                    {published.mandatory && <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-500">forced</span>}
                  </div>
                  {published.publishedAt && (
                    <p className="mt-1 text-[11px] text-muted">{t('admin.updatePublishedAt', { publishedAt: new Date(published.publishedAt).toLocaleString() })}</p>
                  )}
                  <div className="mt-1.5 flex gap-2 text-[11px]">
                    {published.apkUrl && <a className="text-brand underline" href={published.apkUrl} target="_blank" rel="noreferrer">{t('admin.updateApk')}</a>}
                    {published.exeUrl && <a className="text-brand underline" href={published.exeUrl} target="_blank" rel="noreferrer">{t('admin.updateExe')}</a>}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">{t('admin.updateNone')}</p>
              )}
            </Labeled>

            <Labeled label={t('admin.updatePreviewTitle')}>
              {preview === undefined ? (
                <p className="text-sm text-muted">{t('admin.updateFetching')}</p>
              ) : preview ? (
                <div className="rounded-xl border border-brand/30 bg-brand/5 p-3">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 shrink-0 text-brand" />
                    <span className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white">{t('kx.update.version', { version: preview.version })}</span>
                  </div>
                  <div className="mt-1.5 flex gap-2 text-[11px]">
                    {preview.apkUrl && <a className="text-brand underline" href={preview.apkUrl} target="_blank" rel="noreferrer">{t('admin.updateApk')}</a>}
                    {preview.exeUrl && <a className="text-brand underline" href={preview.exeUrl} target="_blank" rel="noreferrer">{t('admin.updateExe')}</a>}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">{t('admin.updateGitHubNotFound')}</p>
              )}
            </Labeled>

            <button type="button" className="btn-ghost w-full border border-brand/40 text-brand" onClick={() => void refreshPreview()}>
              <RefreshCw className="h-4 w-4" />
              {t('admin.updateFetch')}
            </button>

            <Labeled label={t('admin.updateOwnerPin')}>
              <input
                className="input"
                type="password"
                autoComplete="off"
                value={ownerPin}
                onChange={(event) => setOwnerPin(event.target.value)}
              />
            </Labeled>

            <Labeled label={t('admin.updateNotes')}>
              <textarea className="input min-h-[64px] resize-none" value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Labeled>

            <Toggle label={t('admin.updateMandatory')} enabled={mandatory} onChange={(value) => setMandatory(value)} />

            <button
              type="button"
              disabled={!preview || publishing}
              onClick={() => void publishFromGitHub()}
              className="btn-primary w-full disabled:opacity-50"
            >
              <Rocket className="h-4 w-4" />
              {publishing ? t('admin.updatePublishing') : t('admin.updatePublish')}
            </button>
          </Group>
        </div>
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
