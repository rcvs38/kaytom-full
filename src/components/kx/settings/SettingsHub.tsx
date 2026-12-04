import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Database, KeyRound, Laptop, MessageSquare, QrCode, ShieldCheck, SlidersHorizontal, UserCircle2, Lock } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import { cachedCurrentVersion } from '../../../lib/appUpdate'
import { primaryStore, useCompanionLink } from '../../../lib/kx/devices'
import { Avatar } from '../../Avatar'
import { NavRow, PageHeader } from '../ui'
import { AccountPage } from './AccountPage'
import { ChatsPage } from './ChatsPage'
import { DevicesPage } from './DevicesPage'
import { NotificationsPage } from './NotificationsPage'
import { PrivacyPage } from './PrivacyPage'
import { StoragePage } from './StoragePage'

export type SettingsPageId = 'account' | 'privacy' | 'chats' | 'notifications' | 'storage' | 'devices'

interface Props {
  /** Profil düzenleme, bağlantı/TURN ve güvenlik ayarlarını içeren mevcut ayar penceresi. */
  onAdvanced: () => void
  onQr: () => void
  onAdmin: () => void
  /** Yönetici menüsünün görünürlüğü — yalnızca Uygulama Sahibi numarası girişinde true. */
  canAdmin?: boolean
  initialPage?: SettingsPageId | null
}

/** Ayarlar sekmesi: Hesap, Gizlilik, Sohbetler, Bildirimler, Depolama ve Veriler, Bağlı Cihazlar. */
export function SettingsHub({ onAdvanced, onQr, onAdmin, canAdmin = true, initialPage = null }: Props) {
  const { t } = useTranslation()
  const { me, isAdmin, signOut } = useApp()
  const [page, setPage] = useState<SettingsPageId | null>(initialPage)
  const [appVersion, setAppVersion] = useState('')
  const linked = primaryStore.use().linked.length

  useEffect(() => {
    void cachedCurrentVersion().then(setAppVersion).catch(() => undefined)
  }, [])
  const companion = useCompanionLink()
  const back = () => setPage(null)

  if (page === 'account') return <AccountPage onBack={back} />
  if (page === 'privacy') return <PrivacyPage onBack={back} />
  if (page === 'chats') return <ChatsPage onBack={back} />
  if (page === 'notifications') return <NotificationsPage onBack={back} />
  if (page === 'storage') return <StoragePage onBack={back} />
  if (page === 'devices') return <DevicesPage onBack={back} />

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-hub">
      <PageHeader title={t('kx.nav.settings')} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          <button
            type="button"
            onClick={onAdvanced}
            data-testid="settings-profile"
            className="mb-4 flex w-full items-center gap-4 rounded-2xl border border-line bg-surface p-4 text-left transition hover:bg-hoverbg"
          >
            <Avatar src={me?.avatarUrl} name={me?.displayName ?? 'K'} size="lg" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base font-bold">{me?.displayName}</span>
              <span className="block truncate text-sm text-muted">{me?.phone}</span>
              {me?.about && <span className="mt-0.5 block truncate text-xs text-muted">{me.about}</span>}
            </span>
          </button>

          <div className="mb-4 rounded-2xl border border-line bg-surface p-2">
            <NavRow icon={<KeyRound className="h-5 w-5" />} label={t('kx.settings.account')} hint={t('kx.settings.accountHint')} onClick={() => setPage('account')} />
            <NavRow icon={<Lock className="h-5 w-5" />} label={t('kx.settings.privacy')} hint={t('kx.settings.privacyHint')} onClick={() => setPage('privacy')} />
            <NavRow icon={<MessageSquare className="h-5 w-5" />} label={t('kx.settings.chats')} hint={t('kx.settings.chatsHint')} onClick={() => setPage('chats')} />
            <NavRow icon={<Bell className="h-5 w-5" />} label={t('kx.settings.notifications')} hint={t('kx.settings.notificationsHint')} onClick={() => setPage('notifications')} />
            <NavRow icon={<Database className="h-5 w-5" />} label={t('kx.settings.storage')} hint={t('kx.settings.storageHint')} onClick={() => setPage('storage')} />
            <NavRow
              icon={<Laptop className="h-5 w-5" />}
              label={t('kx.settings.devices')}
              hint={companion ? t('kx.devices.companionBadge') : t('kx.settings.devicesHint')}
              value={companion ? undefined : String(linked)}
              onClick={() => setPage('devices')}
            />
          </div>

          <div className="mb-4 rounded-2xl border border-line bg-surface p-2">
            <NavRow icon={<SlidersHorizontal className="h-5 w-5" />} label={t('kx.advanced.title')} hint={t('kx.advanced.hint')} onClick={onAdvanced} />
            <NavRow icon={<QrCode className="h-5 w-5" />} label={t('qr.title')} onClick={onQr} />
            {isAdmin && canAdmin && <NavRow icon={<ShieldCheck className="h-5 w-5" />} label={t('admin.title')} onClick={onAdmin} />}
            <NavRow
              icon={<UserCircle2 className="h-5 w-5" />}
              label={t('common.logout')}
              danger
              onClick={() => {
                if (window.confirm(t('settings.logoutConfirm'))) void signOut()
              }}
            />
          </div>
          <p className="pb-4 text-center text-[11px] text-muted">KAYTOM · {t('settings.version', { version: appVersion || '1.0.0' })}</p>
        </div>
      </div>
    </div>
  )
}
