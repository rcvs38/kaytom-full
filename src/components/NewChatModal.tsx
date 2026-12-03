import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquarePlus, Plus, Search, Users, Phone, UserPlus } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { phoneDigits, toE164, dialCodeFromPhone } from '../lib/phone'
import type { AppUser } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  onGroup: () => void
}

export function NewChatModal({ open, onClose, onGroup }: Props) {
  const { t } = useTranslation()
  const { users, me, searchUsers, startDirectChat, setActiveId, addContact } = useApp()
  const { show } = useToast()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AppUser[]>([])
  const [busy, setBusy] = useState(false)
  const [showAddForm, setShowAddForm] = useState(false)
  const [newContactName, setNewContactName] = useState('')
  const [newContactPhone, setNewContactPhone] = useState('')
  const [saveToContacts, setSaveToContacts] = useState(false)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchUsers(query).then((found) => {
        if (!cancelled) setResults(found)
      })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, query, searchUsers])

  const list = query.trim() ? results : users.filter((user) => user.id !== me?.id)

  const openChat = async (userId: string) => {
    setBusy(true)
    try {
      const id = await startDirectChat(userId)
      if (id) {
        setActiveId(id)
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }

  const handleAddNewContact = async () => {
    if (!newContactPhone.trim()) {
      show(t('common.phoneRequired'), 'error')
      return
    }

    setBusy(true)
    try {
      // Telefon numarasını normalize et
      const normalizedPhone = toE164(newContactPhone, dialCodeFromPhone(newContactPhone))
      
      // KAYTOM kullanıcısı ara
      const matchedUser = users.find(user => 
        user.phone && phoneDigits(user.phone) === phoneDigits(normalizedPhone)
      )
      
      if (matchedUser) {
        // Doğrudan sohbet başlat
        const chatId = await startDirectChat(matchedUser.id)
        if (chatId) {
          setActiveId(chatId)
          onClose()
        }
      } else {
        // KAYTOM kullanıcısı yoksa sohbet oluşturmak için numara kullan
        
        // Kişi listesine ekle (isteğe bağlı)
        if (saveToContacts) {
          await addContact({
            name: newContactName.trim() || normalizedPhone,
            phone: normalizedPhone,
            email: ''
          })
          show(t('contacts.added'), 'success')
        }
        
        // Burada rehber dışı kişi için sohbet başlatma mantığı
        // Mevcut yapıda, kullanıcı olmayan kişiler için sohbet oluşturulamaz
        // Bu nedenle kullanıcıya davet gönder
        show(t('contacts.inviteToCall'), 'success')
      }
    } catch (error) {
      show(t('common.error'), 'error')
      console.error('Yeni kişi ekleme hatası:', error)
    } finally {
      setBusy(false)
    }
  }

  const isPhoneNumber = (text: string) => {
    const digits = text.replace(/\D/g, '')
    return digits.length >= 7 && digits.length <= 15
  }

  useEffect(() => {
    if (query.trim() && isPhoneNumber(query)) {
      setShowAddForm(true)
      setNewContactPhone(query)
    } else {
      setShowAddForm(false)
    }
  }, [query])

  return (
    <Modal open={open} onClose={onClose} title={t('sidebar.newChat')} wide>
      <button
        type="button"
        onClick={onGroup}
        className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 p-3.5 text-left transition hover:bg-brand/10"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
          <Users className="h-5 w-5" />
        </span>
        <span className="flex-1">
          <span className="block text-sm font-semibold">{t('sidebar.newGroup')}</span>
          <span className="block text-xs text-muted">{t('chat.membersCount', { count: 3 })}</span>
        </span>
        <MessageSquarePlus className="h-4 w-4 text-brand" />
      </button>

      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          className="input pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('newChat.searchOrPhone')}
          autoFocus
        />
      </div>

      {showAddForm && (
        <div className="mb-4 rounded-2xl border border-brand/30 bg-brand/5 p-4">
          <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-brand">
            <UserPlus className="h-4 w-4" />
            {t('newChat.addNonContact')}
          </h3>
          
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted">
                {t('contacts.namePlaceholder')} ({t('common.optional')})
              </label>
              <input
                className="input input-solid w-full"
                value={newContactName}
                onChange={(e) => setNewContactName(e.target.value)}
                placeholder={t('contacts.namePlaceholder')}
              />
            </div>
            
            <div>
              <label className="mb-1 block text-xs font-semibold text-muted">
                {t('contacts.phonePlaceholder')} *
              </label>
              <div className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-muted" />
                <input
                  className="input input-solid flex-1"
                  value={newContactPhone}
                  onChange={(e) => setNewContactPhone(e.target.value)}
                  placeholder="+90 5XX XXX XX XX"
                  inputMode="tel"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={saveToContacts}
                onChange={(e) => setSaveToContacts(e.target.checked)}
              />
              {t('newChat.saveToContacts')}
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                className="btn-primary flex-1"
                onClick={handleAddNewContact}
                disabled={busy || !newContactPhone.trim()}
              >
                <Plus className="h-4 w-4" />
                {t('newChat.startChat')}
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setShowAddForm(false)}
              >
                {t('common.cancel')}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-1">
        <h3 className="mb-2 text-sm font-semibold text-muted">
          {t('newChat.existingContacts')}
        </h3>
        
        {list.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('group.noUsers')}</p>
        ) : (
          list.map((user) => (
            <button
              key={user.id}
              type="button"
              disabled={busy}
              onClick={() => void openChat(user.id)}
              className={cn('flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-hoverbg disabled:opacity-50')}
            >
              <Avatar src={user.avatarUrl} name={user.displayName} online={user.isOnline} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{user.displayName}</span>
                <span className="block truncate text-xs text-muted">{user.about || user.email}</span>
              </span>
            </button>
          ))
        )}
      </div>
    </Modal>
  )
}
