import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Camera, Check, ContactRound, Copy, Download, Fingerprint, Info, KeyRound, Languages, LockKeyhole, LogOut, Moon, QrCode, Server, ShieldCheck, ShieldOff, Sun, Timer, Trash2, UserCheck, Users, Volume2, VolumeX } from 'lucide-react'
import { LANGUAGES, setLanguage } from '../i18n'
import { useApp } from '../lib/AppContext'
import { setChatPrefs, useChatPrefs } from '../lib/chatPrefs'
import { TRANSLATION_LANGUAGES } from '../lib/languages'
import { requestNotificationPermission } from '../lib/notifications'
import { clearPin, hasPin, isBiometricAvailable, lockApp, registerBiometricCredential, setPin, setSecurityPrefs, useSecurityPrefs } from '../lib/security'
import { revokeAllDevicesAndRotateKeys } from '../lib/kx/accountSecurity'
import { secureGet, secureRemove, secureSet, secureStorageBackend } from '../lib/secureStore'
import { defaultTurnUserConfig, refreshIceServers, type TurnUserConfig } from '../lib/iceConfig'
import { ensureFirewall, getFirewallStatus, type FirewallStatus } from '../lib/firewall'
import { buildDiagnosticsReport } from '../lib/diagnostics'
import { exportTextFile } from '../lib/share'
import { getRelayInfo, getStoredRelayUrl, setStoredRelayUrl } from '../lib/signaling'
import { cachedCurrentVersion } from '../lib/appUpdate'
import type { Lang, ThemeMode } from '../lib/types'
import { cn, readFileAsDataUrl } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  onAdmin: () => void
  onQr: () => void
}

export function SettingsPanel({ open, onClose, onAdmin, onQr }: Props) {
  const { t, i18n } = useTranslation()
  const {
    me,
    theme,
    setTheme,
    soundEnabled,
    setSoundEnabled,
    notificationsEnabled,
    setNotificationsEnabled,
    updateProfile,
    updateAvatar,
    signOut,
    isAdmin,
    settings,
    updateSettings,
    contacts,
    users,
    blockedIds,
    isBlocked,
    toggleBlock,
    removeContact,
    tomkayStatus,
    tomkayServerUrl,
    tomkayIdentityId,
    setTomkayServer,
    tomkaySecurityCodeFor,
  } = useApp()
  const chatPrefs = useChatPrefs()
  const { show } = useToast()
  const [name, setName] = useState(me?.displayName ?? '')
  const [about, setAbout] = useState(me?.about ?? '')
  const [phone, setPhone] = useState(me?.phone ?? '')
  const [avatarPreview, setAvatarPreview] = useState(me?.avatarUrl ?? '')
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const security = useSecurityPrefs()
  const [pinInput, setPinInput] = useState('')
  const [pinExists, setPinExists] = useState(false)
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [storageBackend, setStorageBackend] = useState('—')
  const [relayUrl, setRelayUrl] = useState(() => getStoredRelayUrl())
  const [relayThisDevice, setRelayThisDevice] = useState('')
  const [tomkayUrl, setTomkayUrl] = useState(tomkayServerUrl)
  const [tomkayContactId, setTomkayContactId] = useState('')
  const [tomkayCode, setTomkayCode] = useState('')
  const turnDefaults = useRef<TurnUserConfig>(defaultTurnUserConfig()).current
  const [turnUrls, setTurnUrls] = useState(turnDefaults.urls.join('\n'))
  const [turnUsername, setTurnUsername] = useState(turnDefaults.username)
  const [turnCredential, setTurnCredential] = useState(turnDefaults.credential)
  const [turnSharedKey, setTurnSharedKey] = useState(turnDefaults.sharedKey)
  const [stunUrls, setStunUrls] = useState(turnDefaults.stunUrls.join('\n'))
  const [firewall, setFirewall] = useState<FirewallStatus>({ supported: false, enabled: false, rule: '', port: 47832, state: 'unsupported' })
  const [appVersion, setAppVersion] = useState('')
  const [ntfyTopic, setNtfyTopic] = useState(() => localStorage.getItem('kaytom_ntfy_topic') || '')

  useEffect(() => {
    void cachedCurrentVersion().then(setAppVersion).catch(() => undefined)
  }, [])

  const applyTurnConfig = (config: TurnUserConfig) => {
    setTurnUrls(config.urls.join('\n'))
    setTurnUsername(config.username)
    setTurnCredential(config.credential)
    setTurnSharedKey(config.sharedKey)
    setStunUrls(config.stunUrls.join('\n'))
  }

  useEffect(() => {
    if (!open) return
    setName(me?.displayName ?? '')
    setAbout(me?.about ?? '')
    setPhone(me?.phone ?? '')
    setAvatarPreview(me?.avatarUrl ?? '')
    setAvatarFile(null)
    void hasPin().then(setPinExists)
    void isBiometricAvailable().then(setBiometricAvailable)
    void secureStorageBackend().then(setStorageBackend)
    void getRelayInfo().then((info) => setRelayThisDevice(info.url))
    setTomkayUrl(tomkayServerUrl)
    setTomkayCode('')
    void getFirewallStatus().then(setFirewall)
    applyTurnConfig(turnDefaults)
    void (async () => {
      try {
        const raw = await secureGet('kaytom_turn_config_v1')
        if (!raw) return
        const saved = JSON.parse(raw) as Record<string, unknown>
        const list = (value: unknown): string[] => Array.isArray(value)
          ? value.map((item) => String(item))
          : String(value ?? '').split(/[\s,;]+/).filter(Boolean)
        applyTurnConfig({
          urls: list(saved.urls),
          username: String(saved.username ?? ''),
          credential: String(saved.credential ?? ''),
          sharedKey: String(saved.sharedKey ?? ''),
          stunUrls: list(saved.stunUrls),
        })
      } catch {
        /* bozuk kayıt varsa varsayılanlar korunur */
      }
    })()
  }, [me, open, tomkayServerUrl])

  const saveProfile = async () => {
    if (!name.trim()) return show(t('common.required'), 'error')
    setSaving(true)
    try {
      if (avatarFile) await updateAvatar(avatarFile)
      await updateProfile({ displayName: name.trim(), about: about.trim(), phone: phone.trim() })
      show(t('settings.profileSaved'))
    } catch {
      show(t('settings.profileFailed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const toggleNotifications = async () => {
    if (notificationsEnabled) {
      setNotificationsEnabled(false)
      return
    }
    const granted = await requestNotificationPermission()
    if (granted) {
      setNotificationsEnabled(true)
      show(t('notifications.enableTitle'))
    } else {
      show(t('notifications.permissionDenied'), 'error')
    }
  }

  const exportDiagnostics = async () => {
    try {
      const report = await buildDiagnosticsReport()
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
      await exportTextFile(report, `kaytom-baglanti-testi-${stamp}.txt`, t('settings.tomkayExportLogs'))
      show(t('settings.tomkayExportSaved'), 'success')
    } catch {
      show(t('settings.tomkayExportFailed'), 'error')
    }
  }

  const copyDiagnostics = async () => {
    try {
      const report = await buildDiagnosticsReport()
      await navigator.clipboard.writeText(report)
      show(t('settings.tomkayExportCopied'), 'success')
    } catch {
      show(t('settings.tomkayExportFailed'), 'error')
    }
  }

  const saveTurnConfig = async () => {
    const turn = turnUrls.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean)
    const stun = stunUrls.split(/[\s,;]+/).map((item) => item.trim()).filter(Boolean)
    const invalid = [...turn, ...stun].some((item) => !/^(stun|stuns|turn|turns):/i.test(item))
    const hasTurn = turn.some((item) => /^turns?:/i.test(item))
    if (invalid || (turn.length === 0 && stun.length === 0)) return show(t('settings.turnInvalid'), 'error')
    if (hasTurn && !turnUsername.trim() && !turnSharedKey.trim()) return show(t('settings.turnInvalid'), 'error')
    const saved = {
      urls: turn,
      username: turnUsername.trim(),
      credential: turnCredential.trim(),
      sharedKey: turnSharedKey.trim(),
      stunUrls: stun,
    }
    const ok = await secureSet('kaytom_turn_config_v1', JSON.stringify(saved))
    if (!ok) return show(t('settings.turnFailed'), 'error')
    refreshIceServers()
    show(t('settings.turnSaved'), 'success')
  }

  const clearTurnConfig = async () => {
    await secureRemove('kaytom_turn_config_v1')
    applyTurnConfig(turnDefaults)
    refreshIceServers()
    show(t('settings.turnCleared'), 'success')
  }

  const configureFirewall = async () => {
    const result = await ensureFirewall()
    setFirewall(await getFirewallStatus())
    show(result.ok ? t('settings.firewallOk') : t('settings.firewallFailed'), result.ok ? 'success' : 'error')
  }

  const savePin = async () => {
    if (!/^\d{4,12}$/.test(pinInput)) return show(t('security.pinInvalid'), 'error')
    const ok = await setPin(pinInput)
    if (!ok) return show(t('security.pinInvalid'), 'error')
    if (biometricAvailable) await registerBiometricCredential(pinInput)
    setPinExists(true)
    setPinInput('')
    show(t('security.pinSaved'), 'success')
  }

  const removePinCode = async () => {
    await clearPin()
    setPinExists(false)
    setSecurityPrefs({ appLock: false })
    show(t('security.pinRemoved'))
  }

  const toggleAppLock = () => {
    if (security.appLock) {
      setSecurityPrefs({ appLock: false })
      return
    }
    if (!pinExists) return show(t('security.pinRequired'), 'error')
    setSecurityPrefs({ appLock: true })
  }

  const themeOptions: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
    { value: 'light', label: t('common.light'), icon: Sun },
    { value: 'dark', label: t('common.dark'), icon: Moon },
    { value: 'system', label: t('common.system'), icon: Info },
  ]

  return (
    <Modal open={open} onClose={onClose} title={t('settings.title')} wide>
      <p className="mb-5 text-sm text-muted">{t('settings.subtitle')}</p>

      <Section title={t('settings.accountSection')}>
        <div className="mb-4 flex flex-col items-center gap-2">
          <button type="button" className="relative" onClick={() => fileRef.current?.click()}>
            <Avatar src={avatarPreview || undefined} name={name || 'K'} size="xl" />
            <span className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full border-2 border-surface bg-brand text-white">
              <Camera className="h-4 w-4" />
            </span>
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={async (event) => {
              const file = event.target.files?.[0]
              if (!file) return
              if (file.size > 5 * 1024 * 1024) return show(t('errors.fileTooLarge'), 'error')
              setAvatarFile(file)
              setAvatarPreview(await readFileAsDataUrl(file))
            }}
          />
          <span className="text-center text-[11px] text-muted">{t('settings.avatarHint')}</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-muted">{t('settings.displayName')}</span>
            <input className="input" value={name} onChange={(event) => setName(event.target.value)} />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-semibold text-muted">{t('settings.phone')}</span>
            <input className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder={t('settings.phonePlaceholder')} />
          </label>
          <label className="block sm:col-span-2">
            <span className="mb-1 block text-xs font-semibold text-muted">{t('settings.about')}</span>
            <textarea className="input min-h-[72px] resize-none" value={about} onChange={(event) => setAbout(event.target.value)} placeholder={t('settings.aboutPlaceholder')} />
          </label>
        </div>
        <button type="button" disabled={saving} onClick={() => void saveProfile()} className="btn-primary mt-3">
          <Check className="h-4 w-4" />
          {saving ? t('common.loading') : t('settings.saveProfile')}
        </button>
      </Section>

      <Section title={t('settings.appearanceSection')}>
        <div className="mb-4">
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Moon className="h-3.5 w-3.5" /> {t('settings.theme')}
          </span>
          <div className="grid grid-cols-3 gap-2">
            {themeOptions.map((option) => {
              const Icon = option.icon
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setTheme(option.value)}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-medium transition',
                    theme === option.value ? 'border-brand bg-brand/10 text-brand' : 'border-line hover:bg-hoverbg',
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {option.label}
                </button>
              )
            })}
          </div>
        </div>
        <div>
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Languages className="h-3.5 w-3.5" /> {t('settings.language')}
          </span>
          <div className="grid grid-cols-3 gap-2">
            {LANGUAGES.map((language) => (
              <button
                key={language.code}
                type="button"
                onClick={() => setLanguage(language.code as Lang)}
                className={cn(
                  'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium transition',
                  i18n.language === language.code ? 'border-brand bg-brand/10 text-brand' : 'border-line hover:bg-hoverbg',
                )}
              >
                <span>{language.flag}</span>
                <span className="truncate">{language.native}</span>
              </button>
            ))}
          </div>
        </div>
      </Section>

      <Section title={t('translate.title')}>
        <p className="mb-3 text-xs leading-5 text-muted">{t('translate.freeNote')}</p>
        <label className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted" htmlFor="settings-target-language">
          <Languages className="h-3.5 w-3.5" /> {t('translate.targetLanguage')}
        </label>
        <select
          id="settings-target-language"
          className="input py-2 text-xs"
          value={chatPrefs.targetLanguage}
          onChange={(event) => setChatPrefs({ targetLanguage: event.target.value })}
        >
          {TRANSLATION_LANGUAGES.map((lang) => (
            <option key={lang.code} value={lang.code}>{lang.flag} {lang.native} — {lang.name}</option>
          ))}
        </select>
        <div className="mt-3">
          <ToggleRow
            icon={<Languages className="h-4 w-4" />}
            label={t('translate.autoTranslate')}
            enabled={chatPrefs.autoTranslate}
            onToggle={() => setChatPrefs({ autoTranslate: !chatPrefs.autoTranslate })}
          />
          <ToggleRow
            icon={<Volume2 className="h-4 w-4" />}
            label={t('translate.autoRead')}
            enabled={chatPrefs.autoRead}
            onToggle={() => setChatPrefs({ autoRead: !chatPrefs.autoRead })}
          />
        </div>
        <p className="mt-2 text-[11px] font-semibold text-muted">{t('translate.readSpeed')}</p>
        <div className="mt-1 flex gap-1 rounded-xl bg-hoverbg p-1">
          {(['slow', 'normal', 'fast'] as const).map((speed) => (
            <button
              key={speed}
              type="button"
              onClick={() => setChatPrefs({ readSpeed: speed })}
              className={cn(
                'flex-1 rounded-lg py-1.5 text-[11px] font-semibold transition',
                chatPrefs.readSpeed === speed ? 'bg-surface text-brand shadow-sm' : 'text-muted',
              )}
            >
              {t(`translate.${speed}`)}
            </button>
          ))}
        </div>
      </Section>

      <Section title={t('settings.notificationsSection')}>
        <p className="mb-3 text-xs leading-5 text-muted">{t('settings.notificationHint')}</p>
        <ToggleRow
          icon={<Bell className="h-4 w-4" />}
          label={t('settings.browserNotifications')}
          enabled={notificationsEnabled && settings.notificationsEnabled}
          disabled={!settings.notificationsEnabled}
          onToggle={() => void toggleNotifications()}
        />
        <ToggleRow
          icon={soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
          label={t('settings.messageSound')}
          enabled={soundEnabled}
          onToggle={() => setSoundEnabled(!soundEnabled)}
        />
      </Section>

      <Section title={t('contacts.title')}>
        <ToggleRow
          icon={<ContactRound className="h-4 w-4" />}
          label={t('settings.autoImportContacts')}
          enabled={settings.autoImportContacts}
          onToggle={() => void updateSettings({ autoImportContacts: !settings.autoImportContacts })}
        />
        <p className="mb-1 text-[11px] leading-5 text-muted">{t('settings.autoImportHint')}</p>
      </Section>

      <Section title={t('security.title')}>
        <p className="mb-3 text-xs leading-5 text-muted">{t('security.subtitle')}</p>

        <ToggleRow
          icon={<LockKeyhole className="h-4 w-4" />}
          label={t('security.e2ee')}
          enabled={security.e2ee}
          onToggle={() => setSecurityPrefs({ e2ee: !security.e2ee })}
        />
        <p className="mb-3 text-[11px] leading-5 text-muted">
          {t('security.e2eeHint')} · <span className="font-semibold">{t(security.e2ee ? 'security.e2eeActive' : 'security.e2eeInactive')}</span>
        </p>

        <ToggleRow
          icon={<ShieldCheck className="h-4 w-4" />}
          label={t('security.appLock')}
          enabled={security.appLock}
          onToggle={toggleAppLock}
        />
        <p className="mb-3 text-[11px] leading-5 text-muted">{t('security.appLockHint')}</p>

        <ToggleRow
          icon={<Fingerprint className="h-4 w-4" />}
          label={t('security.biometric')}
          enabled={security.biometric}
          disabled={!biometricAvailable}
          onToggle={() => setSecurityPrefs({ biometric: !security.biometric })}
        />
        {!biometricAvailable && <p className="mb-3 text-[11px] text-muted">{t('security.biometricUnavailable')}</p>}

        <ToggleRow
          icon={<Camera className="h-4 w-4" />}
          label={t('security.privacyScreen')}
          enabled={security.privacyScreen}
          onToggle={() => setSecurityPrefs({ privacyScreen: !security.privacyScreen })}
        />
        <p className="mb-3 text-[11px] leading-5 text-muted">{t('security.privacyHint')}</p>

        <div className="mt-3">
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Timer className="h-3.5 w-3.5" /> {t('security.autoLock')}
          </span>
          <div className="grid grid-cols-4 gap-2">
            {[
              { value: 0, label: t('security.immediately') },
              { value: 1, label: t('security.min1') },
              { value: 5, label: t('security.min5') },
              { value: 15, label: t('security.min15') },
            ].map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setSecurityPrefs({ autoLockMinutes: option.value })}
                className={cn(
                  'rounded-lg border px-1 py-2 text-[11px] font-medium transition',
                  security.autoLockMinutes === option.value ? 'border-brand bg-brand/10 text-brand' : 'border-line hover:bg-hoverbg',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-hoverbg p-3">
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <KeyRound className="h-3.5 w-3.5" /> {t('security.pinTitle')}
          </span>
          <input
            type="password"
            inputMode="numeric"
            maxLength={12}
            value={pinInput}
            onChange={(event) => setPinInput(event.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            className="input text-center tracking-[0.3em]"
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className="btn-primary flex-1" onClick={() => void savePin()}>
              {pinExists ? t('security.pinChange') : t('security.pinSet')}
            </button>
            {pinExists && (
              <button type="button" className="btn-ghost border border-line" onClick={() => void removePinCode()}>
                {t('security.removePin')}
              </button>
            )}
            {security.appLock && (
              <button type="button" className="btn-ghost border border-line" onClick={lockApp}>
                {t('security.lockNow')}
              </button>
            )}
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted">{t('security.pinHint')}</p>
        </div>

        <div className="mt-3 rounded-xl bg-hoverbg p-3">
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <ShieldOff className="h-3.5 w-3.5" /> {t('security.deviceRevoke')}
          </span>
          <p className="mb-2 text-[11px] leading-5 text-muted">{t('security.deviceRevokeHint')}</p>
          <button
            type="button"
            className="btn-ghost border border-rose-500/40 text-rose-500 w-full"
            onClick={async () => {
              if (window.confirm(t('security.deviceRevokeConfirm'))) {
                await revokeAllDevicesAndRotateKeys()
              }
            }}
          >
            <LogOut className="h-4 w-4" /> {t('security.deviceRevokeAction')}
          </button>
        </div>

        <div className="mt-3 rounded-xl bg-hoverbg p-3">
          <span className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted">
            <Server className="h-3.5 w-3.5" /> {t('security.storage')}
          </span>
          <p className="text-[11px] text-muted">{t('security.storageBackend')}: <span className="font-semibold">{storageBackend}</span></p>
          <p className="mt-1 text-[11px] leading-5 text-muted">{t('security.storageHint')}</p>
          <p className="mt-2 text-[11px] leading-5 text-muted"><strong>{t('security.backend')}:</strong> {t('security.backendHint')}</p>
          <p className="mt-1 text-[11px] leading-5 text-muted"><strong>{t('security.audit')}:</strong> {t('security.auditHint')}</p>
        </div>
      </Section>

      <Section title={t('privacy.section')}>
        {blockedIds.length > 0 && (
          <>
            <p className="mb-1.5 text-xs font-semibold text-muted">{t('privacy.blockedUsers')}</p>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {blockedIds.map((id) => {
                const label = contacts.find((contact) => contact.id === id)?.name ?? users.find((user) => user.id === id)?.displayName ?? id
                return (
                  <button
                    key={id}
                    type="button"
                    className="flex items-center gap-1 rounded-full bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-500"
                    onClick={() => {
                      if (window.confirm(t('privacy.unblockConfirm', { name: label }))) {
                        void toggleBlock(id, false)
                        show(t('privacy.blockedChanged'), 'success')
                      }
                    }}
                  >
                    {label} <span aria-hidden="true">×</span>
                  </button>
                )
              })}
            </div>
          </>
        )}

        <p className="mb-1.5 text-xs font-semibold text-muted">{t('privacy.contacts')}</p>
        <div className="mb-3 max-h-40 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
          {contacts.length === 0 ? (
            <p className="py-3 text-center text-xs text-muted">{t('privacy.noContacts')}</p>
          ) : (
            contacts.map((contact) => {
              const blocked = isBlocked(contact.id) || Boolean(contact.userId && isBlocked(contact.userId))
              const target = contact.userId && isBlocked(contact.userId) ? contact.userId : contact.id
              return (
                <div key={contact.id} className="flex items-center gap-2 rounded-lg bg-surface px-2 py-1.5">
                  <Avatar src={contact.avatarUrl} name={contact.name} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">
                    {contact.name}
                    {blocked && <span className="ml-1 text-[10px] text-rose-500">· {t('privacy.blocked')}</span>}
                  </span>
                  <button
                    type="button"
                    className="icon-btn h-8 w-8"
                    title={blocked ? t('privacy.unblock') : t('privacy.block')}
                    onClick={() => {
                      if (!blocked && !window.confirm(t('privacy.blockConfirm', { name: contact.name }))) return
                      void toggleBlock(target, !blocked)
                      show(t('privacy.blockedChanged'), 'success')
                    }}
                  >
                    {blocked ? <UserCheck className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn h-8 w-8 text-rose-500"
                    title={t('privacy.delete')}
                    onClick={() => {
                      if (window.confirm(t('privacy.deleteConfirm', { name: contact.name }))) {
                        void removeContact(contact.id)
                        show(t('privacy.deleted'), 'success')
                      }
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-muted">
          <Users className="h-3.5 w-3.5" /> {t('privacy.appUsers')}
        </p>
        <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
          {users.filter((user) => user.id !== me?.id).length === 0 ? (
            <p className="py-3 text-center text-xs text-muted">{t('privacy.noContacts')}</p>
          ) : (
            users
              .filter((user) => user.id !== me?.id)
              .map((user) => {
                const blocked = isBlocked(user.id)
                return (
                  <div key={user.id} className="flex items-center gap-2 rounded-lg bg-surface px-2 py-1.5">
                    <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{user.displayName}</span>
                    <button
                      type="button"
                      className={cn('icon-btn h-8 w-8', blocked ? 'text-rose-500' : 'text-muted')}
                      title={blocked ? t('privacy.unblock') : t('privacy.block')}
                      onClick={() => {
                        if (!blocked && !window.confirm(t('privacy.blockConfirm', { name: user.displayName }))) return
                        void toggleBlock(user.id, !blocked)
                        show(t('privacy.blockedChanged'), 'success')
                      }}
                    >
                      {blocked ? <UserCheck className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
                    </button>
                  </div>
                )
              })
          )}
        </div>
      </Section>

      <button type="button" className="btn-ghost mb-5 w-full border border-line" onClick={onQr}>
        <QrCode className="h-4 w-4" />
        {t('qr.title')}
      </button>

      {isAdmin && (
        <button type="button" className="btn-ghost mb-5 w-full border border-brand/40 text-brand" onClick={onAdmin}>
          <ShieldCheck className="h-4 w-4" />
          {t('admin.open')}
        </button>
      )}

      <Section title={t('settings.batterySection')}>
        <p className="mb-2 text-xs leading-5 text-muted">{t('settings.batteryHint')}</p>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-muted">{t('settings.ntfyTopic')}</span>
          <input
            className="input text-xs"
            value={ntfyTopic}
            onChange={(event) => setNtfyTopic(event.target.value)}
            placeholder="https://ntfy.sh/my-topic veya my-topic"
          />
          <p className="mt-1 text-[11px] leading-4 text-muted">{t('settings.ntfyHint')}</p>
        </label>
        <button
          type="button"
          className="btn-ghost mt-2 border border-line"
          onClick={() => {
            localStorage.setItem('kaytom_ntfy_topic', ntfyTopic)
            show(t('common.success'), 'success')
          }}
        >
          {t('common.save')}
        </button>
      </Section>

      <Section title={t('settings.relayTitle')}>
        <p className="mb-2 text-xs leading-5 text-muted">{t('settings.relayHint')}</p>
        {relayThisDevice && (
          <p className="mb-2 break-all rounded-lg bg-hoverbg p-2 text-[11px] text-muted">
            <span className="font-semibold text-brand">{t('settings.relayThisDevice')}:</span> {relayThisDevice}
          </p>
        )}
        <div className="flex gap-2">
          <input
            className="input min-w-0 flex-1 text-xs"
            value={relayUrl}
            onChange={(event) => setRelayUrl(event.target.value)}
            placeholder="http://192.168.1.10:47832/?token=..."
          />
          <button
            type="button"
            className="btn-ghost border border-line"
            onClick={() => {
              setStoredRelayUrl(relayUrl)
              show(t('common.success'), 'success')
            }}
          >
            {t('common.save')}
          </button>
        </div>
      </Section>

      <Section title={t('settings.tomkayTitle')}>
        <p className="mb-2 text-xs leading-5 text-muted">{t('settings.tomkayHint')}</p>
        <p className="mb-1 text-xs text-muted">
          <span className="font-semibold text-brand">{t('settings.tomkayStatus')}:</span>{' '}
          {t(
            tomkayStatus === 'online'
              ? 'settings.tomkayOnline'
              : tomkayStatus === 'connecting'
                ? 'settings.tomkayConnecting'
                : 'settings.tomkayOffline',
          )}
        </p>
        {tomkayIdentityId && (
          <p className="mb-2 break-all rounded-lg bg-hoverbg p-2 text-[11px] text-muted">
            <span className="font-semibold text-brand">{t('settings.tomkayIdentity')}:</span> {tomkayIdentityId}
          </p>
        )}
        <div className="flex gap-2">
          <input
            className="input min-w-0 flex-1 text-xs"
            value={tomkayUrl}
            onChange={(event) => setTomkayUrl(event.target.value)}
            placeholder="wss://sunucu.example"
          />
          <button
            type="button"
            className="btn-ghost border border-line"
            onClick={() => {
              void setTomkayServer(tomkayUrl).then(() => show(t('common.success'), 'success'))
            }}
          >
            {t('common.save')}
          </button>
        </div>
        <div className="mt-3 rounded-xl border border-line p-3">
          <p className="mb-1 text-xs font-semibold">{t('settings.turnTitle')}</p>
          <p className="mb-2 text-[11px] leading-4 text-muted">{t('settings.turnHint')}</p>
          <div className="grid gap-2">
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">{t('settings.turnUrls')}</span>
              <textarea
                className="input min-h-[58px] resize-none text-xs"
                value={turnUrls}
                onChange={(event) => setTurnUrls(event.target.value)}
                placeholder="turn:turn.example.com:3478"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">{t('settings.turnUsername')}</span>
              <input className="input text-xs" value={turnUsername} onChange={(event) => setTurnUsername(event.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">{t('settings.turnCredential')}</span>
              <input type="password" className="input text-xs" value={turnCredential} onChange={(event) => setTurnCredential(event.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">{t('settings.turnSharedKey')}</span>
              <input type="password" className="input text-xs" value={turnSharedKey} onChange={(event) => setTurnSharedKey(event.target.value)} />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-muted">{t('settings.stunUrls')}</span>
              <input className="input text-xs" value={stunUrls} onChange={(event) => setStunUrls(event.target.value)} placeholder="stun:stun.example.com:3478" />
            </label>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => void saveTurnConfig()}>
              {t('common.save')}
            </button>
            <button type="button" className="btn-ghost border border-line" onClick={() => void clearTurnConfig()}>
              {t('common.clear')}
            </button>
          </div>
        </div>
        <div className="mt-3 rounded-xl border border-line p-3">
          <p className="mb-2 text-xs font-semibold">{t('settings.tomkayVerify')}</p>
          <div className="flex gap-2">
            <select
              className="input min-w-0 flex-1 text-xs"
              value={tomkayContactId}
              onChange={(event) => {
                setTomkayContactId(event.target.value)
                setTomkayCode('')
              }}
            >
              <option value="">{t('settings.tomkaySelectContact')}</option>
              {contacts
                .filter((contact) => contact.phone)
                .map((contact) => (
                  <option key={contact.id} value={contact.id}>
                    {contact.name || contact.phone}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="btn-ghost border border-line"
              disabled={!tomkayContactId || tomkayStatus !== 'online'}
              onClick={() => {
                const contact = contacts.find((item) => item.id === tomkayContactId)
                if (!contact?.phone) return
                void tomkaySecurityCodeFor(contact.phone)
                  .then(setTomkayCode)
                  .catch(() => show(t('settings.tomkayUnavailable'), 'error'))
              }}
            >
              {t('settings.tomkaySecurityCode')}
            </button>
          </div>
          {tomkayCode && <p className="mt-2 break-all font-mono text-xs text-brand">{tomkayCode}</p>}
        </div>
        <div className="mt-3 rounded-xl border border-line p-3">
          <p className="mb-1 text-xs font-semibold">{t('settings.tomkayExportLogs')}</p>
          <p className="mb-2 text-[11px] leading-4 text-muted">{t('settings.tomkayExportHint')}</p>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => void exportDiagnostics()}>
              <Download className="mr-1 h-3.5 w-3.5" />
              .txt
            </button>
            <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => void copyDiagnostics()}>
              <Copy className="mr-1 h-3.5 w-3.5" />
              {t('common.copy')}
            </button>
          </div>
        </div>
        {firewall.supported && (
          <div className="mt-3 rounded-xl border border-line p-3">
            <p className="mb-1 text-xs font-semibold">{t('settings.firewallTitle')}</p>
            <p className="mb-2 text-[11px] leading-4 text-muted">{t('settings.firewallHint')}</p>
            <p className="mb-2 text-xs text-muted">
              <span className="font-semibold text-brand">{t('settings.firewallStatus')}:</span>{' '}
              {firewall.enabled ? t('settings.firewallEnabled') : t('settings.firewallMissing')}
            </p>
            <button type="button" className="btn-ghost border border-line" onClick={() => void configureFirewall()}>
              <ShieldCheck className="mr-1 h-3.5 w-3.5" />
              {t('settings.firewallConfigure')}
            </button>
          </div>
        )}
      </Section>

      <Section title={t('settings.aboutSection')}>
        <div className="flex items-center gap-3 rounded-xl bg-hoverbg p-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-gradient font-black text-white">K</div>
          <div className="flex-1">
            <p className="text-sm font-bold">{t('common.appName')}</p>
            <p className="text-xs text-muted">{t('settings.version', { version: appVersion || '1.0.0' })}</p>
          </div>
          <span className="rounded-full bg-brand/10 px-2.5 py-1 text-[10px] font-semibold text-brand">
            KAYTOM
          </span>
        </div>
      </Section>

      <button
        type="button"
        className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 py-3 text-sm font-semibold text-rose-500 hover:bg-rose-500/10"
        onClick={() => {
          if (window.confirm(t('settings.logoutConfirm'))) {
            void signOut()
            onClose()
          }
        }}
      >
        <LogOut className="h-4 w-4" />
        {t('settings.logout')}
      </button>
      <p className="mt-3 text-center text-[10px] text-muted">{t('settings.storageNote')}</p>
    </Modal>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mb-5 rounded-2xl border border-line p-4">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">{title}</h3>
      {children}
    </div>
  )
}

function ToggleRow({ icon, label, enabled, onToggle, disabled }: { icon: ReactNode; label: string; enabled: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onToggle} className="flex w-full items-center gap-3 rounded-xl py-2 text-left disabled:opacity-50">
      <span className="text-muted">{icon}</span>
      <span className="flex-1 text-sm font-medium">{label}</span>
      <span className={cn('relative h-6 w-11 rounded-full transition', enabled ? 'bg-brand' : 'bg-line')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', enabled ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}
