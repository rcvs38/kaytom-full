import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Archive,
  ArrowLeft,
  ContactRound,
  Lock,
  LogOut,
  MessageCirclePlus,
  MoreVertical,
  Pin,
  QrCode,
  Search,
  Settings,
  ShieldCheck,
  Star,
  Users,
  X,
} from 'lucide-react'
import { messageStatus, useApp } from '../lib/AppContext'
import { useChatMeta, useChatsUnlocked } from '../lib/kx/chatMeta'
import { useKxPrefs } from '../lib/kx/prefs'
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
import { ChatContextMenu } from './ChatContextMenu'
import { ChatLockSecretDialog } from './kx/ChatLockDialogs'
import { ChatActionsMenu } from './kx/ChatActionsMenu'

interface Props {
  onNewChat: () => void
  onNewGroup: () => void
  onContacts: () => void
  onQr: () => void
  onSettings: () => void
  onProfile: () => void
  onAdmin: () => void
  /** Yönetici menüsünün görünürlüğü — yalnızca Uygulama Sahibi numarası girişinde true. */
  canAdmin?: boolean
}

type Filter = 'all' | 'unread' | 'favorites' | 'groups'
type View = 'main' | 'archived' | 'locked'

export function Sidebar({ onNewChat, onNewGroup, onContacts, onQr, onSettings, onProfile, onAdmin, canAdmin }: Props) {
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
  const meta = useChatMeta()
  const prefs = useKxPrefs()
  const unlocked = useChatsUnlocked()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [view, setView] = useState<View>('main')
  const [menuOpen, setMenuOpen] = useState(false)
  const [actionConversation, setActionConversation] = useState<Conversation | null>(null)
  const [deleteConversation, setDeleteConversation] = useState<Conversation | null>(null)
  const [unlockOpen, setUnlockOpen] = useState(false)
  const lang = i18n.language

  const lastByConversation = useMemo(() => {
    const map = new Map<string, Message>()
    messages.forEach((message) => {
      const previous = map.get(message.conversationId)
      if (!previous || previous.createdAt <= message.createdAt) map.set(message.conversationId, message)
    })
    return map
  }, [messages])

  const visible = useMemo(
    () =>
      conversations.filter((conversation) => {
        if (conversation.isGroup) return true
        const otherId = conversation.memberIds.find((id) => id !== me?.id)
        return !otherId || !isBlocked(otherId)
      }),
    [conversations, isBlocked, me?.id],
  )

  const archivedCount = visible.filter((item) => meta[item.id]?.archived && !meta[item.id]?.locked).length
  const lockedCount = visible.filter((item) => meta[item.id]?.locked).length

  const sorted = useMemo(() => {
    const trimmed = query.trim().toLocaleLowerCase()
    const list = visible
      .filter((conversation) => {
        const entry = meta[conversation.id] ?? {}
        if (view === 'locked') return Boolean(entry.locked)
        if (entry.locked) return false
        if (view === 'archived') return Boolean(entry.archived)
        // Arama yaparken arşivlenen sohbetler de bulunur.
        if (entry.archived && !trimmed) return false
        return true
      })
      .filter((conversation) => {
        if (filter === 'unread') return (unread[conversation.id] ?? 0) > 0
        if (filter === 'favorites') return Boolean(meta[conversation.id]?.favorite)
        if (filter === 'groups') return conversation.isGroup
        return true
      })
      .sort((a, b) => {
        const pinA = meta[a.id]?.pinned ?? 0
        const pinB = meta[b.id]?.pinned ?? 0
        if (pinA !== pinB) return pinB - pinA
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      })
    if (!trimmed) return list
    return list.filter((conversation) => {
      const title = conversationTitle(conversation, users, me?.id ?? '').toLocaleLowerCase()
      if (title.includes(trimmed)) return true
      return messages.some(
        (message) => message.conversationId === conversation.id && !message.deleted && message.body.toLocaleLowerCase().includes(trimmed),
      )
    })
  }, [filter, me?.id, messages, meta, query, unread, users, view, visible])

  const openConversation = (conversation: Conversation) => setActiveId(conversation.id)

  const openLocked = () => {
    if (unlocked || !prefs.account.chatLockSecretSet) setView('locked')
    else setUnlockOpen(true)
  }

  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'all', label: t('kx.filters.all') },
    { id: 'unread', label: t('kx.filters.unread') },
    { id: 'favorites', label: t('kx.filters.favorites') },
    { id: 'groups', label: t('kx.filters.groups') },
  ]

  const unreadTotal = Object.values(unread).reduce((sum, count) => sum + count, 0)

  return (
    <aside className="flex h-full w-full flex-col border-r border-line bg-surface md:w-[340px] lg:w-[370px]">
      <div className="safe-top border-b border-line px-4 pb-3 pt-4">
        {view === 'main' ? (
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
                      {t('kx.advanced.title')}
                    </button>
                    {isAdmin && canAdmin && (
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
        ) : (
          <div className="mb-3 flex items-center gap-2">
            <button type="button" className="icon-btn" onClick={() => setView('main')} aria-label={t('common.back')}>
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="text-base font-bold">{view === 'archived' ? t('kx.archived.title') : t('kx.lockedChats.title')}</h2>
          </div>
        )}

        <div className="mb-3 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              className="input pl-9 pr-9 py-2.5"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('sidebar.searchPlaceholder')}
              data-testid="chat-search"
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
          <button 
            type="button" 
            className="icon-btn bg-gradient-to-br from-brand to-brand/80 text-white hover:from-brand-hover hover:to-brand/70 hover:text-white shadow-brand-glow" 
            onClick={onNewChat} 
            aria-label={t('sidebar.newChat')}
            title={t('sidebar.newChatTooltip')}
          >
            <MessageCirclePlus className="h-4 w-4" />
          </button>
        </div>

        {view === 'main' && (
          <div className="flex gap-1.5 overflow-x-auto pb-0.5" role="tablist" aria-label={t('kx.filters.label')} data-testid="chat-filters">
            {filters.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                data-testid={`filter-${item.id}`}
                onClick={() => setFilter(item.id)}
                className={cn(
                  'shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition',
                  filter === item.id ? 'border-brand bg-brand text-white' : 'border-line text-muted hover:bg-hoverbg hover:text-ink',
                )}
              >
                {item.label}
                {item.id === 'unread' && unreadTotal > 0 && (
                  <span className={cn('ml-1.5 rounded-full px-1.5 text-[10px]', filter === item.id ? 'bg-white/25' : 'bg-brand/15 text-brand')}>{unreadTotal}</span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto py-2">
        {view === 'main' && !query.trim() && filter === 'all' && archivedCount > 0 && (
          <FolderRow icon={<Archive className="h-5 w-5" />} label={t('kx.archived.title')} count={archivedCount} onClick={() => setView('archived')} testId="open-archived" />
        )}
        {view === 'main' && !query.trim() && filter === 'all' && lockedCount > 0 && (
          <FolderRow icon={<Lock className="h-5 w-5" />} label={t('kx.lockedChats.title')} count={lockedCount} onClick={openLocked} testId="open-locked" />
        )}

        {sorted.length === 0 && (
          <div className="flex flex-col items-center px-8 py-16 text-center">
            <MessageCirclePlus className="mb-4 h-10 w-10 text-brand/60" />
            <p className="text-sm font-semibold">
              {query ? t('sidebar.noResults') : filter !== 'all' ? t(`kx.filters.empty.${filter}`) : t('sidebar.emptyTitle')}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted">{t('sidebar.emptyDesc')}</p>
          </div>
        )}

        {sorted.map((conversation) => (
          <ChatRow
            key={conversation.id}
            conversation={conversation}
            active={activeId === conversation.id}
            count={unread[conversation.id] ?? 0}
            last={lastByConversation.get(conversation.id)}
            lang={lang}
            pinned={Boolean(meta[conversation.id]?.pinned)}
            favorite={Boolean(meta[conversation.id]?.favorite)}
            locked={Boolean(meta[conversation.id]?.locked)}
            onClick={() => openConversation(conversation)}
            onMenu={() => setActionConversation(conversation)}
          />
        ))}
      </div>

      {actionConversation && (
        <ChatActionsMenu
          conversation={actionConversation}
          onClose={() => setActionConversation(null)}
          onDelete={(conversation) => setDeleteConversation(conversation)}
        />
      )}
      {deleteConversation && <ChatContextMenu conversation={deleteConversation} onClose={() => setDeleteConversation(null)} />}
      <ChatLockSecretDialog
        open={unlockOpen}
        mode="unlock"
        onClose={() => setUnlockOpen(false)}
        onDone={() => {
          setUnlockOpen(false)
          setView('locked')
        }}
      />
    </aside>
  )
}

function FolderRow({ icon, label, count, onClick, testId }: { icon: ReactNode; label: string; count: number; onClick: () => void; testId: string }) {
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      className="flex w-full items-center gap-3 border-l-[3px] border-transparent px-4 py-3 text-left transition hover:bg-hoverbg"
    >
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand/10 text-brand">{icon}</span>
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{label}</span>
      <span className="rounded-full bg-hoverbg px-2 py-0.5 text-xs font-semibold text-muted">{count}</span>
    </button>
  )
}

function ChatRow({
  conversation,
  active,
  count,
  last,
  lang,
  pinned,
  favorite,
  locked,
  onClick,
  onMenu,
}: {
  conversation: Conversation
  active: boolean
  count: number
  last?: Message
  lang: string
  pinned: boolean
  favorite: boolean
  locked: boolean
  onClick: () => void
  onMenu: () => void
}) {
  const { t } = useTranslation()
  const { users, me, typing, getPeerStatus } = useApp()
  const pressTimer = useRef<number | null>(null)
  const longPressed = useRef(false)
  const startPoint = useRef({ x: 0, y: 0 })
  const cancelPress = () => {
    if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
    pressTimer.current = null
  }
  const title = conversationTitle(conversation, users, me?.id ?? '')
  const other = users.find((user) => user.id === conversation.memberIds.find((id) => id !== me?.id))
  const source = conversation.isGroup ? users.find((user) => user.id === last?.senderId) : other
  const peerStatus = other ? getPeerStatus(other.phone || other.id) : undefined
  const isTyping = typing.some((entry) => entry.conversationId === conversation.id && entry.userId !== me?.id)
  const showDay = last ? !isSameDay(new Date(last.createdAt), new Date()) : false

  return (
    <div className="group relative" data-testid="chat-row">
      <button
        type="button"
        onClick={() => {
          // Uzun basıştan sonra gelen tıklama sohbeti açmasın.
          if (longPressed.current) {
            longPressed.current = false
            return
          }
          onClick()
        }}
        onPointerDown={(event) => {
          if (event.pointerType === 'mouse' && event.button !== 0) return
          longPressed.current = false
          startPoint.current = { x: event.clientX, y: event.clientY }
          cancelPress()
          pressTimer.current = window.setTimeout(() => {
            pressTimer.current = null
            longPressed.current = true
            try {
              navigator.vibrate?.(15)
            } catch {
              /* titreşim yok */
            }
            onMenu()
          }, 500)
        }}
        onPointerMove={(event) => {
          if (Math.hypot(event.clientX - startPoint.current.x, event.clientY - startPoint.current.y) > 10) cancelPress()
        }}
        onPointerUp={cancelPress}
        onPointerLeave={cancelPress}
        onPointerCancel={cancelPress}
        onContextMenu={(event) => {
          // PC'de sağ tık, mobilde sistemin uzun basış menüsü yerine kendi menümüz.
          event.preventDefault()
          cancelPress()
          longPressed.current = true
          onMenu()
        }}
        className={cn(
          'select-none [-webkit-touch-callout:none] flex w-full items-center gap-3 px-4 py-3 text-left transition',
          active ? 'border-l-[3px] border-brand bg-brand/10 pl-[13px]' : 'border-l-[3px] border-transparent hover:bg-hoverbg',
        )}
      >
        <Avatar
          src={conversationAvatar(conversation, users, me?.id ?? '')}
          name={title}
          online={conversation.isGroup ? undefined : other?.isOnline}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</span>
            {conversation.isGroup ? null : (
              <span className="shrink-0 flex items-center gap-1 text-[10px]">
                {!peerStatus?.state ? null : peerStatus.state === 'unregistered' ? (
                  <span className="text-[10px] text-muted" title={t('status.unregistered')}>{t('status.unregistered')}</span>
                ) : peerStatus.state === 'background' ? (
                  <>
                    <span className="h-1.5 w-1.5 rounded-full border-[2px] border-cyan-400 bg-transparent shrink-0" title={t('status.available')} />
                    <span className="text-cyan-500" title={t('status.available')}>{t('status.available')}</span>
                  </>
                ) : peerStatus.state === 'online' ? (
                  <>
                    <span className="h-2 w-2 rounded-full bg-[#22C55E] shrink-0 ring-1 ring-white" title={t('status.online')} />
                    <span className="text-[#22C55E]" title={t('status.online')}>{t('status.online')}</span>
                  </>
                ) : (
                  <span className="text-[10px] text-muted" title={t('status.offline')}>{t('status.offline')}</span>
                )}
              </span>
            )}
            {favorite && <Star className="h-3 w-3 shrink-0 fill-amber-400 text-amber-400" />}
            {locked && <Lock className="h-3 w-3 shrink-0 text-muted" />}
            {last && <span className="shrink-0 text-[10px] text-muted md:group-hover:hidden">{formatTime(last.createdAt, lang)}</span>}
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
            {pinned && <Pin className="h-3.5 w-3.5 shrink-0 rotate-45 text-muted" />}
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
      <button
        type="button"
        data-testid="chat-row-menu"
        aria-label={t('common.more')}
        onClick={onMenu}
        className="absolute right-3 top-3 hidden h-8 w-8 items-center justify-center rounded-full text-muted transition hover:bg-hoverbg hover:text-brand md:group-hover:flex"
      >
        <MoreVertical className="h-4 w-4" />
      </button>
    </div>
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
