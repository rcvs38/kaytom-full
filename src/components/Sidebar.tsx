import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ContactRound, LogOut, MessageCirclePlus, MoreVertical, QrCode, Search, Settings, ShieldCheck, Users, X } from 'lucide-react'
import { messageStatus, useApp } from '../lib/AppContext'
import type { Conversation, Message } from '../lib/types'
import {
  cn,
  conversationAvatar,
  conversationTitle,
  formatTime,
  isSameDay,
  lastMessagePreview,
} from '../lib/utils'
import { Avatar } from './Avatar'

interface Props {
  onNewChat: () => void
  onNewGroup: () => void
  onContacts: () => void
  onQr: () => void
  onSettings: () => void
  onProfile: () => void
  onAdmin: () => void
}

export function Sidebar({ onNewChat, onNewGroup, onContacts, onQr, onSettings, onProfile, onAdmin }: Props) {
  const { t, i18n } = useTranslation()
  const {
    me,
    isAdmin,
    users,
    conversations,
    messages,
    unread,
    activeId,
    setActiveId,
    signOut,
    connection,
    isBlocked,
  } = useApp()
  const [query, setQuery] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const lang = i18n.language

  const sorted = useMemo(() => {
    const list = [...conversations]
      .filter((conversation) => {
        if (conversation.isGroup) return true
        const otherId = conversation.memberIds.find((id) => id !== me?.id)
        return !otherId || !isBlocked(otherId)
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
    const trimmed = query.trim().toLocaleLowerCase()
    if (!trimmed) return list
    return list.filter((conversation) => {
      const title = conversationTitle(conversation, users, me?.id ?? '').toLocaleLowerCase()
      if (title.includes(trimmed)) return true
      return messages.some(
        (message) => message.conversationId === conversation.id && !message.deleted && message.body.toLocaleLowerCase().includes(trimmed),
      )
    })
  }, [conversations, isBlocked, me?.id, messages, query, users])

  const lastOf = (conversationId: string): Message | undefined => {
    const list = messages.filter((message) => message.conversationId === conversationId)
    return list[list.length - 1]
  }

  return (
    <aside className="flex h-full w-full flex-col border-r border-line bg-surface md:w-[340px] lg:w-[370px]">
      <div className="safe-top border-b border-line px-4 pb-3 pt-4">
        <div className="mb-4 flex items-center gap-3">
          <button type="button" onClick={onProfile} className="flex min-w-0 flex-1 items-center gap-3 text-left">
            <Avatar src={me?.avatarUrl} name={me?.displayName ?? 'K'} size="md" online />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold">{me?.displayName}</span>
              <span className="block truncate text-xs text-muted">
                {connection === 'connected' ? t('status.connected') : t('status.connecting')}
              </span>
            </span>
          </button>
          <div className="relative">
            <button type="button" className="icon-btn" onClick={() => setMenuOpen((open) => !open)} aria-label={t('common.more')}>
              <MoreVertical className="h-5 w-5" />
            </button>
            {menuOpen && (
              <>
                <button type="button" className="fixed inset-0 z-10 cursor-default" onClick={() => setMenuOpen(false)} aria-label={t('common.close')} />
                <div className="absolute right-0 top-10 z-20 w-52 overflow-hidden rounded-2xl border border-line bg-surface py-1.5 shadow-card animate-slide-up">
                  <button type="button" className="btn-ghost w-full justify-start" onClick={() => { setMenuOpen(false); onProfile() }}>
                    <Settings className="h-4 w-4" />
                    {t('sidebar.profile')}
                  </button>
                  <button type="button" className="btn-ghost w-full justify-start" onClick={() => { setMenuOpen(false); onContacts() }}>
                    <ContactRound className="h-4 w-4" />
                    {t('contacts.title')}
                  </button>
                  <button type="button" className="btn-ghost w-full justify-start" onClick={() => { setMenuOpen(false); onQr() }}>
                    <QrCode className="h-4 w-4" />
                    {t('qr.title')}
                  </button>
                  <button type="button" className="btn-ghost w-full justify-start" onClick={() => { setMenuOpen(false); onSettings() }}>
                    <Settings className="h-4 w-4" />
                    {t('sidebar.settings')}
                  </button>
                  {isAdmin && (
                    <button type="button" className="btn-ghost w-full justify-start text-brand" onClick={() => { setMenuOpen(false); onAdmin() }}>
                      <ShieldCheck className="h-4 w-4" />
                      {t('admin.title')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost w-full justify-start text-rose-500 hover:text-rose-600"
                    onClick={() => void signOut()}
                  >
                    <LogOut className="h-4 w-4" />
                    {t('common.logout')}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="mb-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              className="input pl-9 pr-9 py-2.5"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('sidebar.searchPlaceholder')}
            />
            {query && (
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-ink" onClick={() => setQuery('')}>
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button type="button" className="icon-btn border border-line" onClick={onContacts} aria-label={t('contacts.title')}>
            <ContactRound className="h-4 w-4" />
          </button>
          <button type="button" className="icon-btn border border-line" onClick={onNewGroup} aria-label={t('sidebar.newGroup')}>
            <Users className="h-4 w-4" />
          </button>
          <button type="button" className="icon-btn bg-brand text-white hover:bg-brand-hover hover:text-white" onClick={onNewChat} aria-label={t('sidebar.newChat')}>
            <MessageCirclePlus className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-between px-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
          <span>{t('sidebar.chats')}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {sorted.length === 0 && (
          <div className="flex flex-col items-center px-8 py-16 text-center">
            <MessageCirclePlus className="mb-4 h-10 w-10 text-brand/60" />
            <p className="text-sm font-semibold">{t(query ? 'sidebar.noResults' : 'sidebar.emptyTitle')}</p>
            <p className="mt-2 text-xs leading-5 text-muted">{t('sidebar.emptyDesc')}</p>
          </div>
        )}

        {sorted.map((conversation) => (
          <ChatRow
            key={conversation.id}
            conversation={conversation}
            active={activeId === conversation.id}
            count={unread[conversation.id] ?? 0}
            last={lastOf(conversation.id)}
            lang={lang}
            onClick={() => setActiveId(conversation.id)}
          />
        ))}
      </div>
    </aside>
  )
}

function ChatRow({
  conversation,
  active,
  count,
  last,
  lang,
  onClick,
}: {
  conversation: Conversation
  active: boolean
  count: number
  last?: Message
  lang: string
  onClick: () => void
}) {
  const { t } = useTranslation()
  const { users, me, typing } = useApp()
  const title = conversationTitle(conversation, users, me?.id ?? '')
  const other = users.find((user) => user.id === conversation.memberIds.find((id) => id !== me?.id))
  const source = conversation.isGroup ? users.find((user) => user.id === last?.senderId) : other
  const isTyping = typing.some((entry) => entry.conversationId === conversation.id && entry.userId !== me?.id)
  const showDay = last ? !isSameDay(new Date(last.createdAt), new Date()) : false

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-3 px-4 py-3 text-left transition',
        active ? 'border-l-[3px] border-brand bg-brand/10 pl-[13px]' : 'border-l-[3px] border-transparent hover:bg-hoverbg',
      )}
    >
      <Avatar
        src={conversationAvatar(conversation, users, me?.id ?? '')}
        name={title}
        online={conversation.isGroup ? undefined : other?.isOnline}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
          {last && <span className="shrink-0 text-[10px] text-muted">{formatTime(last.createdAt, lang)}</span>}
        </div>
        <div className="mt-1 flex items-center gap-1.5">
          <span className={cn('min-w-0 flex-1 truncate text-xs', count ? 'font-medium text-ink' : 'text-muted')}>
            {isTyping ? (
              <span className="text-brand">{t('status.typing')}</span>
            ) : last && conversation.isGroup ? (
              `${last.senderId === me?.id ? t('chat.you') : source?.displayName ?? ''}: ${lastMessagePreview(last, last.senderId === me?.id, t)}`
            ) : (
              lastMessagePreview(last, last?.senderId === me?.id, t)
            )}
          </span>
          {last && last.senderId === me?.id && (
            <StatusIcon status={messageStatus(last, conversation, me?.id ?? '')} />
          )}
          {count > 0 && (
            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">
              {count}
            </span>
          )}
          {conversation.mutedBy.includes(me?.id ?? '') && count === 0 && <span className="text-[10px] text-muted">🔇</span>}
        </div>
        {showDay && <span className="text-[10px] text-muted">{t('common.today')}</span>}
      </div>
    </button>
  )
}

function StatusIcon({ status }: { status: 'sent' | 'delivered' | 'read' }) {
  const { t } = useTranslation()
  return (
    <span title={t(`status.${status}`)} className={cn('shrink-0 text-[11px]', status === 'read' ? 'text-brand' : 'text-muted')}>
      {status === 'sent' ? '✓' : '✓✓'}
    </span>
  )
}
