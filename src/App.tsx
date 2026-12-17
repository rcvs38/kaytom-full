import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { Lock, Megaphone } from 'lucide-react'
import { getStoredLanguage } from './i18n'
import { useApp } from './lib/AppContext'
import { runBackHandlers } from './lib/backButton'
import { ensureKaytomFolders } from './lib/kaytomMedia'
import { OWNER_EMAIL } from './lib/localBackend'
import { getOwnPhone } from './lib/ownPhone'
import { backendKind } from './lib/supabase'
import { requestStartupPermissions } from './lib/permissions'
import { dialCodeFromPhone, phoneDigits, toE164 } from './lib/phone'
import { isAppOwnerPhone } from './lib/adminApi'
import { fetchAdminBroadcast, subscribeAdminBroadcast, type AdminBroadcast } from './lib/tomkayRelay'
import { applyPrivacySettings, startAutoLockWatcher, useAppLock } from './lib/security'
import { clearTwoStepSession, isTwoStepSessionVerified } from './lib/kx/accountSecurity'
import { useChatMeta, useChatsUnlocked } from './lib/kx/chatMeta'
import { useKxPrefs } from './lib/kx/prefs'
import { channelStore, followChannel, parseChannelLink, statusStore, updatesBadgeCount } from './lib/kx/updates'
import { parseCallLink } from './lib/kx/callLinks'
import type { Conversation } from './lib/types'
import { refreshUpdateCheck } from './lib/appUpdate'
import { cn } from './lib/utils'
import { AdminPanel } from './components/AdminPanel'
import { AuthScreen } from './components/AuthScreen'
import { CallOverlay } from './components/CallOverlay'
import { CallsPanel } from './components/CallsPanel'
import { ChatPanel } from './components/ChatPanel'
import { ContactsPanel } from './components/ContactsPanel'
import { GroupModal } from './components/GroupModal'
import { LockScreen } from './components/LockScreen'
import { NewChatModal } from './components/NewChatModal'
import { PhoneSetupScreen } from './components/PhoneSetupScreen'
import { QrPanel } from './components/QrPanel'
import { SettingsPanel } from './components/SettingsPanel'
import { Sidebar } from './components/Sidebar'
import { WelcomeScreen } from './components/WelcomeScreen'
import { ChatLockSecretDialog } from './components/kx/ChatLockDialogs'
import { MainNav, type MainTab } from './components/kx/MainNav'
import { Keypad } from './components/kx/Keypad'
import { SettingsHub } from './components/kx/settings/SettingsHub'
import { TwoStepGate } from './components/kx/TwoStepGate'
import { UpdatesPanel } from './components/kx/updates/UpdatesPanel'
import { UpdateDialog } from './components/UpdateDialog'
import { useToast } from './components/Toast'

export default function App() {
  const { t } = useTranslation()
  const { show } = useToast()
  const { initializing, me, conversations, activeId, setActiveId, settings, isAdmin, setOwnPhoneNumber, unread } = useApp()
  // Yönetici menüsü yalnızca Uygulama Sahibi numarasıyla giriş yapıldığında görünür.
  const appOwner = isAppOwnerPhone(getOwnPhone()) || isAppOwnerPhone(me?.phone)
  const [broadcast, setBroadcast] = useState<AdminBroadcast | null>(null)
  const [welcomeDone, setWelcomeDone] = useState(() => Boolean(getStoredLanguage()))
  const [phoneReady, setPhoneReady] = useState(() => Boolean(getOwnPhone()))
  const [tab, setTab] = useState<MainTab>('chats')
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [newGroupOpen, setNewGroupOpen] = useState(false)
  const [contactsSection, setContactsSection] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [adminOpen, setAdminOpen] = useState(false)
  const [editing, setEditing] = useState<Conversation | null>(null)
  const [incomingCallLink, setIncomingCallLink] = useState('')
  const [unlockOpen, setUnlockOpen] = useState(false)
  const [twoStepOk, setTwoStepOk] = useState(() => isTwoStepSessionVerified())
  const locked = useAppLock()
  const kxPrefs = useKxPrefs()
  const chatMeta = useChatMeta()
  const chatsUnlocked = useChatsUnlocked()
  const statuses = statusStore.use()
  const channels = channelStore.use()

  // Ekran gizliliğini uygula ve arka plandan dönünce otomatik kilidi başlat.
  useEffect(() => {
    void applyPrivacySettings()
    return startAutoLockWatcher()
  }, [])

  // Android: KAYTOM indirme klasörlerini açılışta oluştur.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    void ensureKaytomFolders()
  }, [])

  // OTA güncelleme: açılışta ve ön plana gelişte sunucudaki sürümü karşılaştır.
  useEffect(() => {
    const initial = window.setTimeout(() => void refreshUpdateCheck(), 2500)
    if (Capacitor.isNativePlatform()) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) void refreshUpdateCheck()
      })
    }
    return () => window.clearTimeout(initial)
  }, [])

  // Genel duyuru / bakım bandı: açılışta sunucudan çek ve canlı WS yayınını dinle.
  useEffect(() => {
    void fetchAdminBroadcast().then(setBroadcast)
    return subscribeAdminBroadcast(setBroadcast)
  }, [])

  // Çıkış yapılınca iki adımlı doğrulama oturumu sıfırlanır.
  useEffect(() => {
    if (!me && !initializing) {
      clearTwoStepSession()
      setTwoStepOk(false)
    }
  }, [initializing, me])

  // İlk açılışta kendi numarası olmayan kullanıcı için kayıt ekranını aç.
  // Yerel modda numara kayıtlı olsa bile sabit sahip kimliğinden numaradan
  // türetilen kimliğe geçiş başarılı olmadan ana ekran açılmaz; aksi halde
  // iki cihaz aynı kimlikle sinyali kendi filtresine takar ve arama düşer.
  useEffect(() => {
    if (!me) {
      setPhoneReady(Boolean(getOwnPhone()))
      return
    }
    const ownPhone = getOwnPhone()
    const needsMigration = backendKind === 'local' && me.email === OWNER_EMAIL
    if (ownPhone && !needsMigration) {
      setPhoneReady(true)
      return
    }
    const target = ownPhone || toE164(me.phone || '', dialCodeFromPhone(me.phone))
    if (phoneDigits(target).length < 7) {
      setPhoneReady(false)
      return
    }
    setPhoneReady(false)
    void setOwnPhoneNumber(target)
      .then(() => setPhoneReady(true))
      .catch(() => setPhoneReady(false))
  }, [me?.id, me?.email, me?.phone, setOwnPhoneNumber])

  // Ana ekran hazır olduğunda gerekli tüm izinler sırayla ve tek seferde istenir.
  useEffect(() => {
    if (initializing || locked || !welcomeDone || !me || !phoneReady) return
    void requestStartupPermissions()
  }, [initializing, locked, welcomeDone, me?.id, phoneReady])

  // Sohbet seçildiğinde Kişiler bölümü otomatik kapanır; iki görünüm aynı anda açık kalmaz.
  useEffect(() => {
    if (activeId) {
      setContactsSection(false)
      setTab('chats')
    }
  }, [activeId])

  // Derin bağlantılar: arama bağlantısı, kanal bağlantısı ve gelen arama bildirimi.
  const handleLink = useCallback(
    (raw: string) => {
      if (/^kaytom:\/\/channel\//i.test(raw) || raw.startsWith('KAYTOM:CHANNEL:v1:')) {
        const parsed = parseChannelLink(raw)
        if (parsed) {
          followChannel(parsed)
          show(t('kx.channels.followed'), 'success')
          setTab('updates')
        }
        return
      }
      // Gelen arama bildirimi URL'si: kaytom://call/<callId>?kind=video&callerName=...&callerPhone=...
      // Bu bir "arama bağlantısı" DEĞIL, sadece uygulamayı açarak normal sinyal akışının
      // (invite sinyali) işlemesine izin vermek için kullanılır.
      if (/^kaytom:\/\/call\/[A-Za-z0-9_-]+(\?.*)?$/i.test(raw)) {
        setActiveId(null)
        setTab('calls')
        // incomingCallLink'i ayarlama - joinLinkCall çağrılmasın.
        // Normal Tomkay sinyal akışı invite'i işleyecek ve CallOverlay'i gösterecek.
        return
      }
      if (parseCallLink(raw)) {
        setActiveId(null)
        setTab('calls')
        setIncomingCallLink(raw)
      }
    },
    [setActiveId, show, t],
  )

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const handle = CapacitorApp.addListener('appUrlOpen', (event) => handleLink(event.url))
    return () => {
      void handle.then((listener) => listener.remove())
    }
  }, [handleLink])

  // Android sistem geri tuşu: açık katman > sohbet > sekme sırasında geri gider;
  // yalnızca gerçek ana ekrandayken uygulama arka plana alınır.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const handle = CapacitorApp.addListener('backButton', () => {
      try {
        const box = (window as unknown as Record<string, any>).__kaytomBack
        if (box) box.fires += 1
      } catch {
        /* tanı */
      }
      if (runBackHandlers()) return
      if (newChatOpen) {
        setNewChatOpen(false)
        return
      }
      if (newGroupOpen) {
        setNewGroupOpen(false)
        return
      }
      if (editing) {
        setEditing(null)
        return
      }
      if (unlockOpen) {
        setUnlockOpen(false)
        return
      }
      if (settingsOpen) {
        setSettingsOpen(false)
        return
      }
      if (qrOpen) {
        setQrOpen(false)
        return
      }
      if (adminOpen) {
        setAdminOpen(false)
        return
      }
      if (contactsSection) {
        setContactsSection(false)
        return
      }
      if (activeId) {
        setActiveId(null)
        return
      }
      if (tab !== 'chats') {
        setTab('chats')
        return
      }
      // Gerçek ana ekran: uygulamadan çıkmak yerine arka plana al.
      void CapacitorApp.minimizeApp().catch(() => undefined)
    })
    return () => {
      void handle.then((listener) => listener.remove())
    }
  }, [
    newChatOpen,
    newGroupOpen,
    editing,
    unlockOpen,
    settingsOpen,
    qrOpen,
    adminOpen,
    contactsSection,
    activeId,
    tab,
    setActiveId,
    setContactsSection,
    setEditing,
    setTab,
  ])

  const active = conversations.find((conversation) => conversation.id === activeId)
  const activeLocked = Boolean(active && chatMeta[active.id]?.locked && !chatsUnlocked && kxPrefs.account.chatLockSecretSet)
  const chatTab = tab === 'chats'
  const showSidebar = !active && !contactsSection
  const showBottomNav = !(chatTab && (active || contactsSection))
  const unreadTotal = Object.entries(unread).reduce(
    (sum, [conversationId, count]) => (chatMeta[conversationId]?.locked || chatMeta[conversationId]?.archived ? sum : sum + count),
    0,
  )
  const badges: Partial<Record<MainTab, number>> = {
    updates: updatesBadgeCount(statuses, channels),
    chats: unreadTotal,
  }

  const changeTab = (next: MainTab) => {
    setTab(next)
    if (next !== 'chats') {
      setActiveId(null)
      setContactsSection(false)
    }
  }

  if (initializing) {
    return (
      <div className="flex h-screen flex-col items-center justify-center bg-welcome">
        <div className="mb-4 flex h-16 w-16 animate-pulse items-center justify-center rounded-2xl bg-brand-gradient text-2xl font-black text-white shadow-soft">K</div>
        <p className="text-sm text-muted">KAYTOM</p>
      </div>
    )
  }

  if (locked) return <LockScreen />

  if (settings.maintenanceMode && !isAdmin) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-welcome px-8 text-center">
        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-gradient text-3xl font-black text-white shadow-soft">K</div>
        <h1 className="text-xl font-bold">{t('maintenance.title')}</h1>
        <p className="mt-2 max-w-sm text-sm leading-6 text-muted">{settings.maintenanceMessage}</p>
        <button type="button" className="btn-ghost mt-6 border border-line" onClick={() => window.location.reload()}>
          {t('common.retry')}
        </button>
      </div>
    )
  }

  if (!welcomeDone) return <WelcomeScreen onContinue={() => setWelcomeDone(true)} />
  if (!me) return <AuthScreen />
  if (!phoneReady) return <PhoneSetupScreen initialPhone={getOwnPhone() || me.phone} onDone={() => setPhoneReady(true)} />
  if (kxPrefs.account.twoStepEnabled && !twoStepOk) return <TwoStepGate onVerified={() => setTwoStepOk(true)} />

  return (
    <div className="flex h-screen w-full overflow-hidden bg-panel">
      {broadcast && (
        <button
          type="button"
          onClick={() => setBroadcast(null)}
          className="absolute inset-x-0 top-0 z-[60] flex items-center justify-center gap-2 bg-rose-600 px-4 py-2 text-center text-xs font-semibold text-white shadow-lg"
        >
          <Megaphone className="h-3.5 w-3.5 shrink-0" />
          <span className="block truncate">{broadcast.kind === 'maintenance' ? '🔧 ' : ''}{broadcast.text}</span>
          <span className="ml-1 shrink-0 text-[10px] opacity-80">(×)</span>
        </button>
      )}
      <MainNav variant="rail" tab={tab} onTab={changeTab} badges={badges} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1">
          {chatTab ? (
            <>
              <div className={cn('h-full w-full shrink-0 md:w-auto', showSidebar ? 'block' : 'hidden md:block')}>
                <Sidebar
                  onNewChat={() => setNewChatOpen(true)}
                  onNewGroup={() => setNewGroupOpen(true)}
                  onContacts={() => {
                    setActiveId(null)
                    setContactsSection(true)
                  }}
                  onQr={() => setQrOpen(true)}
                  onSettings={() => setSettingsOpen(true)}
                  onProfile={() => setSettingsOpen(true)}
                  onAdmin={() => setAdminOpen(true)}
                  canAdmin={appOwner}
                />
              </div>
              <div className={cn('h-full min-w-0 flex-1', active || contactsSection ? 'block' : 'hidden md:block')}>
                {contactsSection ? (
                  <ContactsPanel open embedded onClose={() => setContactsSection(false)} />
                ) : activeLocked ? (
                  <section className="flex h-full flex-col items-center justify-center bg-panel px-8 text-center" data-testid="locked-gate">
                    <span className="mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-brand/10 text-brand">
                      <Lock className="h-8 w-8" />
                    </span>
                    <h2 className="text-lg font-bold">{t('kx.lockedChats.gateTitle')}</h2>
                    <p className="mt-2 max-w-xs text-sm text-muted">{t('kx.lockedChats.gateHint')}</p>
                    <div className="mt-5 flex gap-2">
                      <button type="button" className="btn-ghost border border-line" onClick={() => setActiveId(null)}>
                        {t('common.back')}
                      </button>
                      <button type="button" className="btn-primary" onClick={() => setUnlockOpen(true)} data-testid="locked-gate-unlock">
                        <Lock className="h-4 w-4" /> {t('kx.lock.unlock')}
                      </button>
                    </div>
                  </section>
                ) : (
                  <ChatPanel conversation={active} onBack={() => setActiveId(null)} onEditGroup={setEditing} />
                )}
              </div>
            </>
          ) : (
            <div className="h-full min-w-0 flex-1">
              {tab === 'updates' && (
                <UpdatesPanel
                  onOpenChat={(id) => {
                    setTab('chats')
                    setActiveId(id)
                  }}
                />
              )}
              {tab === 'calls' && (
                <CallsPanel
                  open
                  embedded
                  onClose={() => setTab('chats')}
                  incomingLink={incomingCallLink}
                  onLinkHandled={() => setIncomingCallLink('')}
                />
              )}
              {tab === 'keypad' && <Keypad embedded />}
              {tab === 'contacts' && <ContactsPanel open embedded onClose={() => setTab('chats')} />}
              {tab === 'settings' && (
                <SettingsHub
                  onAdvanced={() => setSettingsOpen(true)}
                  onQr={() => setQrOpen(true)}
                  onAdmin={() => setAdminOpen(true)}
                  canAdmin={appOwner}
                />
              )}
            </div>
          )}
        </div>
        {showBottomNav && <MainNav variant="bottom" tab={tab} onTab={changeTab} badges={badges} />}
      </div>

      <NewChatModal
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onGroup={() => {
          setNewChatOpen(false)
          setNewGroupOpen(true)
        }}
      />
      <GroupModal
        open={newGroupOpen}
        onClose={() => setNewGroupOpen(false)}
        onCreated={(id) => setActiveId(id)}
      />
      <GroupModal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        editing={editing}
      />
      <SettingsPanel
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onAdmin={() => {
          setSettingsOpen(false)
          setAdminOpen(true)
        }}
        onQr={() => {
          setSettingsOpen(false)
          setQrOpen(true)
        }}
      />
      <QrPanel open={qrOpen} onClose={() => setQrOpen(false)} />
      <AdminPanel open={adminOpen && appOwner} onClose={() => setAdminOpen(false)} />
      <ChatLockSecretDialog open={unlockOpen} mode="unlock" onClose={() => setUnlockOpen(false)} onDone={() => setUnlockOpen(false)} />
      <CallOverlay />
      <UpdateDialog />
    </div>
  )
}
