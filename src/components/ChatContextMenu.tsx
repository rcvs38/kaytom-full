import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Trash2, UserMinus, UserX } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import type { Conversation } from '../lib/types'
import { conversationAvatar, conversationTitle } from '../lib/utils'
import { Avatar } from './Avatar'
import { useToast } from './Toast'

type Action = 'chat' | 'contact' | 'both'

/** Sohbet satırına uzun basınca / sağ tıklayınca açılan silme seçimi. */
export function ChatContextMenu({ conversation, onClose }: { conversation: Conversation; onClose: () => void }) {
  const { t } = useTranslation()
  const { users, me, clearChat, deleteChatContact, deleteChatAndContact } = useApp()
  const { show } = useToast()
  const [busy, setBusy] = useState(false)
  const title = conversationTitle(conversation, users, me?.id ?? '')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const run = async (action: Action) => {
    if (conversation.isGroup && action !== 'chat') return
    const confirmKey = action === 'chat' ? 'confirmChat' : action === 'contact' ? 'confirmContact' : 'confirmBoth'
    if (!window.confirm(`${title}\n\n${t(`chatMenu.${confirmKey}`)}`)) return
    setBusy(true)
    try {
      if (action === 'chat') await clearChat(conversation.id)
      else if (action === 'contact') await deleteChatContact(conversation.id)
      else await deleteChatAndContact(conversation.id)
      show(t(`chatMenu.done${action === 'chat' ? 'Chat' : action === 'contact' ? 'Contact' : 'Both'}`), 'success')
      onClose()
    } catch {
      show(t('chatMenu.failed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const items: Array<{ action: Action; icon: typeof Trash2; label: string; desc: string; danger?: boolean; disabled?: boolean }> = [
    { action: 'chat', icon: Trash2, label: t('chatMenu.deleteChat'), desc: t('chatMenu.deleteChatDesc') },
    {
      action: 'contact',
      icon: UserMinus,
      label: t('chatMenu.deleteContact'),
      desc: t('chatMenu.deleteContactDesc'),
      disabled: conversation.isGroup,
    },
    {
      action: 'both',
      icon: UserX,
      label: t('chatMenu.deleteBoth'),
      desc: t('chatMenu.deleteBothDesc'),
      danger: true,
      disabled: conversation.isGroup,
    },
  ]

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-slate-950/50 p-4 backdrop-blur-sm animate-fade-in sm:items-center"
      onClick={onClose}
      onContextMenu={(event) => {
        event.preventDefault()
        onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('chatMenu.title')}
        className="w-full max-w-sm overflow-hidden rounded-3xl border border-line bg-surface shadow-2xl animate-slide-up"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-5 py-4">
          <Avatar src={conversationAvatar(conversation, users, me?.id ?? '')} name={title} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{title}</p>
            <p className="text-xs text-muted">{t('chatMenu.title')}</p>
          </div>
        </div>
        <div className="py-1.5">
          {items.map(({ action, icon: Icon, label, desc, danger, disabled }) => (
            <button
              key={action}
              type="button"
              disabled={busy || disabled}
              onClick={() => void run(action)}
              className={`flex w-full items-start gap-3 px-5 py-3 text-left transition hover:bg-hoverbg disabled:opacity-40 ${danger ? 'text-rose-500' : ''}`}
            >
              <Icon className="mt-0.5 h-5 w-5 shrink-0" />
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{label}</span>
                <span className="mt-0.5 block text-xs leading-5 text-muted">{desc}</span>
              </span>
            </button>
          ))}
        </div>
        <button type="button" className="w-full border-t border-line px-5 py-3.5 text-sm font-semibold text-muted transition hover:bg-hoverbg" onClick={onClose}>
          {t('common.cancel')}
        </button>
      </div>
    </div>
  )
}
