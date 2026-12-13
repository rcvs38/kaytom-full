import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Capacitor } from '@capacitor/core'
import { ArrowLeft, MessageCirclePlus, Phone, Plus, RefreshCw, Search, Send, ShieldOff, Smartphone, Trash2, UserCheck, UserPlus, Users, Video, X } from 'lucide-react'
import { getApkDownloadUrl } from '../lib/appLinks'
import { createDeviceContact } from '../lib/contacts'
import { useApp } from '../lib/AppContext'
import { useCall } from '../lib/CallContext'
import { isShareCancelled, shareText } from '../lib/share'
import type { Contact } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  /** Ana ekranda ayrı bir "Kişiler" bölümü olarak gösterilir. */
  embedded?: boolean
}

function contactTitle(contact: Contact): string {
  return contact.name?.trim() || contact.phone || contact.email || ''
}

export function ContactsPanel({ open, onClose, embedded = false }: Props) {
  const { t } = useTranslation()
  const { contacts, addContact, retryContactsImport, contactsPermissionDenied, checkContactsPermission, removeContact, startChatWithContact, setActiveId, isBlocked, toggleBlock, getPeerStatus, refreshPeerPresence } = useApp()
  const { startDirectCall } = useCall()
  const { show } = useToast()
  const [query, setQuery] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [saveToDevice, setSaveToDevice] = useState(false)
  const [busy, setBusy] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const native = Capacitor.isNativePlatform()

  // Rehber sekmesi açıldığında izin durumunu kontrol eder; dialog açmaz.
  useEffect(() => {
    if (!open || !native) return
    void checkContactsPermission().catch(() => {
      // Hata durumunda retry uyarısı görünür; sessizce yutulur.
    })
  }, [open, native, checkContactsPermission])

  useEffect(() => {
    if (!open) setSelectedId(null)
    else void refreshPeerPresence()
  }, [open, refreshPeerPresence])

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    const list = [...contacts].sort((a, b) => contactTitle(a).localeCompare(contactTitle(b)))
    if (!needle) return list
    return list.filter((contact) =>
      [contactTitle(contact), contact.phone, contact.email]
        .filter(Boolean)
        .some((value) => value.toLocaleLowerCase().includes(needle)),
    )
  }, [contacts, query])

  const selected = contacts.find((contact) => contact.id === selectedId) ?? null
  const selectedBlocked = selected
    ? isBlocked(selected.id) || Boolean(selected.userId && isBlocked(selected.userId))
    : false
  const selectedCanCall = Boolean(selected?.userId) && !selectedBlocked

  const handleImport = async (requestPermission = true) => {
    setBusy(true)
    try {
      const count = await retryContactsImport(requestPermission)
      show(count > 0 ? t('contacts.importedCount', { count }) : t('contacts.emptyTitle'), 'success')
      if (count > 0) setAddOpen(false)
    } catch (error) {
      const denied = error instanceof Error && error.message === 'contacts_denied'
      show(denied ? t('contacts.denied') : t('contacts.importFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const handleAdd = async () => {
    if (!name.trim()) return show(t('common.required'), 'error')
    setBusy(true)
    try {
      await addContact({ name, phone, email })
      if (saveToDevice) {
        try {
          await createDeviceContact({ name, phone, email })
          show(t('contacts.addedToDevice'), 'success')
        } catch {
          show(t('contacts.denied'), 'error')
        }
      } else {
        show(t('contacts.added'), 'success')
      }
      setName('')
      setPhone('')
      setEmail('')
      setAddOpen(false)
    } catch {
      show(t('contacts.addFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const inviteContact = async (contact: Contact) => {
    const name = contactTitle(contact) || t('common.unknownUser')
    const message = t('contacts.inviteMessage', { name })
    const url = getApkDownloadUrl()
    const text = url ? `${message} ${t('contacts.inviteDownload', { url })}` : message
    try {
      const result = await shareText(text, t('contacts.inviteTitle'))
      show(result === 'clipboard' ? t('contacts.inviteCopied') : t('contacts.inviteShared'), 'success')
    } catch (error) {
      if (!isShareCancelled(error)) show(t('contacts.inviteFailed'), 'error')
    }
  }

  const openChat = async (contact: Contact) => {
    const id = await startChatWithContact(contact)
    // KAYTOM kullanıcısı olmayan kişiler engellenmez; davet paylaşımına yönlendirilir.
    if (!id) return inviteContact(contact)
    setActiveId(id)
    onClose()
  }

  const callContact = async (contact: Contact, kind: 'audio' | 'video') => {
    if (!contact.userId) return inviteContact(contact)
    if (isBlocked(contact.userId)) return show(t('contacts.blockedCall'), 'error')
    if (!embedded) onClose()
    await startDirectCall(contact.userId, kind, contact.name, contact.phone)
  }

  const selectionBar = selected && (
    <div className="rounded-2xl border border-brand/30 bg-brand/5 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs font-semibold text-brand">
          {t('contacts.selected', { name: contactTitle(selected) })}
        </p>
        <button type="button" className="icon-btn" onClick={() => setSelectedId(null)} aria-label={t('common.clear')}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className="btn-primary"
          disabled={!selectedCanCall}
          onClick={() => void callContact(selected, 'audio')}
          title={selectedCanCall ? t('contacts.callAudio') : t('contacts.inviteToCall')}
        >
          <Phone className="h-4 w-4" />
          {t('contacts.callAudio')}
        </button>
        <button
          type="button"
          className="btn-ghost border border-line"
          disabled={!selectedCanCall}
          onClick={() => void callContact(selected, 'video')}
          title={selectedCanCall ? t('contacts.callVideo') : t('contacts.inviteToCall')}
        >
          <Video className="h-4 w-4" />
          {t('contacts.callVideo')}
        </button>
        <button type="button" className="btn-ghost border border-line" onClick={() => void openChat(selected)}>
          <MessageCirclePlus className="h-4 w-4" />
          {t('contacts.startChat')}
        </button>
        {!selected.userId && (
          <button type="button" className="btn-ghost border border-amber-500/40 text-amber-500" onClick={() => void inviteContact(selected)}>
            <Send className="h-4 w-4" />
            {t('contacts.inviteToCall')}
          </button>
        )}
      </div>
    </div>
  )

  const content = (
    <>
      {embedded && (
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
          <button type="button" className="icon-btn" onClick={onClose} aria-label={t('common.back')}>
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold">{t('contacts.title')}</h1>
            <p className="truncate text-xs text-muted">{t('contacts.subtitle')}</p>
          </div>
        </div>
      )}
      <div className={embedded ? 'space-y-4 p-4' : ''}>
        {!embedded && <p className="mb-4 text-sm text-muted">{t('contacts.subtitle')}</p>}

        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="btn-primary disabled:opacity-40" onClick={() => void handleImport(true)}>
            <Smartphone className="h-4 w-4" />
            {t('contacts.deviceImport')}
          </button>
          <button type="button" className="btn-ghost border border-line" onClick={() => setAddOpen((value) => !value)}>
            <UserPlus className="h-4 w-4" />
            {t('contacts.addContact')}
          </button>
        </div>

        {!native && <p className="text-[11px] text-muted">{t('contacts.vcfHint')}</p>}

        {contactsPermissionDenied && native && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 text-xs leading-5 text-amber-500">
            <p>{t('contacts.permissionRequired')}</p>
            <button
              type="button"
              className="btn-ghost mt-2 border border-amber-500/40"
              disabled={busy}
              onClick={() => void handleImport(true)}
            >
              <RefreshCw className="h-4 w-4" />
              {t('contacts.retryPermission')}
            </button>
          </div>
        )}

        {addOpen && (
          <div className="space-y-3 rounded-2xl border border-line bg-panel p-3">
            <label className="block">
              <span className="mb-1 block text-xs font-semibold text-muted">{t('contacts.namePlaceholder')}</span>
              <input className="input input-solid" name="contact-name" autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('contacts.namePlaceholder')} />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-muted">{t('contacts.phonePlaceholder')}</span>
                <input className="input input-solid" name="contact-phone" autoComplete="off" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder={t('contacts.phonePlaceholder')} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-muted">{t('contacts.emailPlaceholder')}</span>
                <input className="input input-solid" type="email" name="contact-email" autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t('contacts.emailPlaceholder')} />
              </label>
            </div>
            {native && (
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={saveToDevice} onChange={(event) => setSaveToDevice(event.target.checked)} />
                {t('contacts.saveToDevice')}
              </label>
            )}
            <div className="flex gap-2">
              <button type="button" disabled={busy} className="btn-primary" onClick={() => void handleAdd()}>
                <Plus className="h-4 w-4" />
                {t('common.add')}
              </button>
              <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>
                {t('common.cancel')}
              </button>
            </div>
          </div>
        )}

        {selectionBar}

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input className="input input-solid pl-9" name="contact-search" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('contacts.searchPlaceholder')} />
        </div>

        {filtered.length === 0 ? (
          <div className="flex flex-col items-center px-6 py-12 text-center">
            <Users className="mb-3 h-10 w-10 text-brand/60" />
            <p className="text-sm font-semibold">{t('contacts.emptyTitle')}</p>
            <p className="mt-1 text-xs text-muted">
              {native && contactsPermissionDenied ? t('contacts.permissionRequired') : t('contacts.emptyDesc')}
            </p>
            <button
              type="button"
              className="btn-primary mt-4"
              disabled={busy}
              onClick={() => void handleImport(true)}
            >
              {native ? <RefreshCw className="h-4 w-4" /> : <Smartphone className="h-4 w-4" />}
              {native ? t('contacts.retryPermission') : t('contacts.deviceImport')}
            </button>
          </div>
        ) : (
          <div className="space-y-1">
            {filtered.map((contact) => {
              const title = contactTitle(contact) || t('common.unknownUser')
              const details = [contact.phone, contact.email].filter(Boolean) as string[]
              const secondary =
                details.filter((value) => value !== title).join(' · ') ||
                (contact.phone ? t('contacts.phoneOnly') : t('common.unknownUser'))
              const blocked = isBlocked(contact.id) || Boolean(contact.userId && isBlocked(contact.userId))
              const target = contact.userId && isBlocked(contact.userId) ? contact.userId : contact.id
              const isSelected = selectedId === contact.id
              const peerStatus = getPeerStatus(contact.userId || contact.phone)
              const presenceState = peerStatus.state
              const lastSeenText = () => {
                const at = peerStatus.lastSeen ?? 0
                if (!at) return t('status.offline')
                const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000))
                if (minutes < 1) return t('common.justNow')
                if (minutes < 60) return t('status.lastSeenMinutes', { count: minutes })
                if (minutes < 1440) return t('status.lastSeenHours', { count: Math.floor(minutes / 60) })
                return t('status.lastSeenDate', { date: new Date(at).toLocaleDateString() })
              }
              return (
                <div key={contact.id} className="flex flex-wrap items-center gap-2 rounded-xl px-2 py-2 transition hover:bg-hoverbg">
                  <Avatar src={contact.avatarUrl} name={title} size="md" />
                  <button
                    type="button"
                    onClick={() => setSelectedId(isSelected ? null : contact.id)}
                    aria-pressed={isSelected}
                    title={t('contacts.selectContact')}
                    className={cn('min-w-0 flex-1 basis-40 rounded-lg px-1 text-left', isSelected && 'bg-brand/10')}
                  >
                    <span className="block truncate text-sm font-semibold">{title}</span>
                    <span className="block truncate text-xs text-muted">{secondary}</span>
                    <span className="block flex items-center gap-1 text-[10px] mt-0.5">
                      {!presenceState ? (
                        <span className="text-muted" title={t('status.offline')}>—</span>
                      ) : presenceState === 'unregistered' ? (
                        <span className="text-muted" title={t('status.unregistered')}>{t('status.unregistered')}</span>
                      ) : presenceState === 'background' ? (
                        <>
                          <span className="h-1.5 w-1.5 rounded-full border-[2px] border-cyan-400 bg-transparent shrink-0" title={t('status.available')} />
                          <span className="text-cyan-500" title={t('status.available')}>{t('status.available')}</span>
                        </>
                      ) : presenceState === 'online' ? (
                        <>
                          <span className="h-2 w-2 rounded-full bg-[#22C55E] shrink-0 ring-1 ring-white" title={t('status.online')} />
                          <span className="text-[#22C55E]" title={t('status.online')}>{t('status.online')}</span>
                        </>
                      ) : (
                        <span className="text-muted" title={lastSeenText()}>{lastSeenText()}</span>
                      )}
                    </span>
                  </button>
                  <span className="rounded-full bg-hoverbg px-2 py-0.5 text-[10px] font-semibold text-muted">
                    {t(`contacts.source${contact.source.charAt(0).toUpperCase()}${contact.source.slice(1)}`)}
                  </span>
                  <button
                    type="button"
                    className={cn('icon-btn', blocked && 'text-rose-500')}
                    title={blocked ? t('privacy.unblock') : t('privacy.block')}
                    onClick={() => {
                      if (!blocked && !window.confirm(t('privacy.blockConfirm', { name: title }))) return
                      void toggleBlock(target, !blocked)
                      show(t('privacy.blockedChanged'), 'success')
                    }}
                    aria-label={blocked ? t('privacy.unblock') : t('privacy.block')}
                  >
                    {blocked ? <UserCheck className="h-4 w-4" /> : <ShieldOff className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => {
                      if (window.confirm(t('contacts.removeConfirm', { name: title }))) void removeContact(contact.id)
                    }}
                    aria-label={t('contacts.remove')}
                  >
                    <Trash2 className="h-4 w-4 text-rose-500" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void inviteContact(contact)}
                    title={t('contacts.invite')}
                    aria-label={t('contacts.invite')}
                  >
                    <Send className="h-4 w-4 text-amber-500" />
                  </button>
                  <button
                    type="button"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#22C55E] text-white transition hover:bg-[#16A34A]"
                    onClick={() => void callContact(contact, 'audio')}
                    title={t('contacts.callAudio')}
                    aria-label={t('contacts.callAudio')}
                  >
                    <Phone className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    onClick={() => void callContact(contact, 'video')}
                    title={t('contacts.callVideo')}
                    aria-label={t('contacts.callVideo')}
                  >
                    <Video className="h-4 w-4 text-brand" />
                  </button>
                  <button
                    type="button"
                    className={cn('icon-btn bg-brand/10 text-brand hover:bg-brand/20')}
                    onClick={() => void openChat(contact)}
                    aria-label={t('contacts.startChat')}
                  >
                    <MessageCirclePlus className="h-4 w-4" />
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </>
  )

  if (embedded) {
    return <section className="h-full overflow-y-auto bg-surface">{content}</section>
  }

  return (
    <Modal open={open} onClose={onClose} title={t('contacts.title')} wide>
      {content}
    </Modal>
  )
}
