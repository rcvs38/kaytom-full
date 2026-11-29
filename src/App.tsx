import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getStoredLanguage } from './i18n'
import { useApp } from './lib/AppContext'
import { OWNER_EMAIL } from './lib/localBackend'
import { getOwnPhone } from './lib/ownPhone'
import { backendKind } from './lib/supabase'
import { requestStartupPermissions } from './lib/permissions'
import { dialCodeFromPhone, phoneDigits, toE164 } from './lib/phone'
import { applyPrivacySettings, startAutoLockWatcher, useAppLock } from './lib/security'
import type { Conversation } from './lib/types'
import { cn } from './lib/utils'
import { AdminPanel } from './components/AdminPanel'
import { AuthScreen } from './components/AuthScreen'
import { CallOverlay } from './components/CallOverlay'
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

export default function App() {
  const { t } = useTranslation()
  const { initializing, me, conversations, activeId, setActiveId, settings, isAdmin, setOwnPhoneNumber } = useApp()
  const [welcomeDone, setWelcomeDone] = useState(() => Boolean(getStoredLanguage()))
  const [phoneReady, setPhoneReady] = useState(() => Boolean(getOwnPhone()))
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [newGroupOpen, setNewGroupOpen] = useState(false)
  const [contactsSection, setContactsSection] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [adminOpen, setAdminOpen] = useState(false)
  const [editing, setEditing] = useState<Conversation | null>(null)
  const locked = useAppLock()

  // Ekran gizliliğini uygula ve arka plandan dönünce otomatik kilidi başlat.
  useEffect(() => {
    void applyPrivacySettings()
    return startAutoLockWatcher()
  }, [])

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
    if (activeId) setContactsSection(false)
  }, [activeId])

  const active = conversations.find((conversation) => conversation.id === activeId)
  const showSidebar = !active && !contactsSection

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

  return (
    <div className="flex h-screen w-full overflow-hidden bg-panel">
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
        />
      </div>
      <div className={cn('h-full min-w-0 flex-1', active || contactsSection ? 'block' : 'hidden md:block')}>
        {contactsSection ? (
          <ContactsPanel open embedded onClose={() => setContactsSection(false)} />
        ) : (
          <ChatPanel conversation={active} onBack={() => setActiveId(null)} onEditGroup={setEditing} />
        )}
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
      <AdminPanel open={adminOpen && isAdmin} onClose={() => setAdminOpen(false)} />
      <CallOverlay />
    </div>
  )
}
