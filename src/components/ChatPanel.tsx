import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Check, Info, Languages, Phone, Search, Timer, Video, X } from 'lucide-react'
import { isMember, memberRole, useApp, useMessages, useTypingUsers } from '../lib/AppContext'
import { useCall } from '../lib/CallContext'
import { registerBackHandler } from '../lib/backButton'
import { setChatPrefs, useChatPrefs, type ReadSpeed } from '../lib/chatPrefs'
import { effectiveDisappearing, useChatMeta } from '../lib/kx/chatMeta'
import { useKxBlobUrl } from '../lib/kx/media'
import { DISAPPEARING_OPTIONS, useKxPrefs } from '../lib/kx/prefs'
import { canSeePeer } from '../lib/kx/privacy'
import { durationLabel } from './kx/settings/PrivacyPage'
import { Sheet } from './kx/ui'
import { TRANSLATION_LANGUAGES } from '../lib/languages'
import { stopSpeaking } from '../lib/speech'
import type { Conversation, Message } from '../lib/types'
import {
  cn,
  conversationAvatar,
  conversationTitle,
  formatDate,
  formatTime,
  isSameDay,
} from '../lib/utils'
import { Avatar } from './Avatar'
import { Composer, type EditingState } from './Composer'
import { GroupDrawer } from './GroupDrawer'
import { MediaViewer } from './MediaViewer'
import { MessageBubble } from './MessageBubble'

interface Props {
  conversation: Conversation | undefined
  onBack: () => void
  onEditGroup: (conversation: Conversation) => void
}

export function ChatPanel({ conversation, onBack, onEditGroup }: Props) {
  const { t, i18n } = useTranslation()
  const { me, users, setActiveId, settings, isBlocked, setDisappearing, getPeerStatus, refreshPeerPresence } = useApp()
  const { startCall } = useCall()
  const prefs = useChatPrefs()
  const kxPrefs = useKxPrefs()
  const chatMeta = useChatMeta()
  const [editing, setEditing] = useState<EditingState | null>(null)
  const [timerOpen, setTimerOpen] = useState(false)
  const wallpaperBlob = useKxBlobUrl(
    kxPrefs.chats.wallpaper.kind === 'custom' ? 'wallpaper' : undefined,
    Number(kxPrefs.chats.wallpaper.value) || 0,
  )
  const messages = useMessages(conversation?.id ?? null)
  const typingUsers = useTypingUsers(conversation?.id ?? null, me?.id)
  const [replyTo, setReplyTo] = useState<Message | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [languageOpen, setLanguageOpen] = useState(false)
  const [media, setMedia] = useState<Message | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const filtered = useMemo(() => {
    const term = search.trim().toLocaleLowerCase()
    return term ? messages.filter((message) => !message.deleted && message.body.toLocaleLowerCase().includes(term)) : messages
  }, [messages, search])

  useEffect(() => {
    if (!search) {
      const list = listRef.current
      if (list) list.scrollTop = list.scrollHeight
    }
  }, [messages.length, conversation?.id, search])

  useEffect(() => {
    setReplyTo(null)
    setEditing(null)
    setTimerOpen(false)
    setSearch('')
    setSearchOpen(false)
    setDrawerOpen(false)
    setLanguageOpen(false)
    if (conversation?.id) void refreshPeerPresence()
  }, [conversation?.id, refreshPeerPresence])

  // Android geri tuşu: önce açık medya önizlemesi, çekmece, dil/açık katmanlar
  // kapanır; hiçbiri yoksa App seviyesi sohbet listesine döner.
  useEffect(() => {
    return registerBackHandler('chatpanel', () => {
      try {
        const box = (window as unknown as Record<string, any>).__kaytomBack
        if (box) box.handled.push({ at: Date.now(), handledBy: 'chat-media' })
      } catch {
        /* tanı */
      }
      if (media) {
        setMedia(null)
        return true
      }
      if (drawerOpen) {
        setDrawerOpen(false)
        return true
      }
      if (languageOpen) {
        setLanguageOpen(false)
        return true
      }
      if (timerOpen) {
        setTimerOpen(false)
        return true
      }
      if (searchOpen) {
        setSearchOpen(false)
        setSearch('')
        return true
      }
      return false
    })
  }, [media, drawerOpen, languageOpen, timerOpen, searchOpen])

  if (!conversation) {
    return (
      <section className="hidden flex-1 flex-col items-center justify-center bg-panel px-6 text-center md:flex">
        <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-3xl bg-brand-gradient text-3xl font-black text-white shadow-soft">K</div>
        <h2 className="text-xl font-bold">{t('chat.selectChat')}</h2>
        <p className="mt-2 max-w-xs text-sm text-muted">{t('chat.selectChatDesc')}</p>
      </section>
    )
  }

  const title = conversationTitle(conversation, users, me?.id ?? '')
  const other = users.find((user) => user.id === conversation.memberIds.find((id) => id !== me?.id))
  const otherBlocked = !conversation.isGroup && Boolean(other && isBlocked(other.id))
  const canSend = isMember(conversation, me?.id) && !otherBlocked
  const admin = memberRole(conversation, me?.id) === 'admin'
  const disappearing = chatMeta[conversation.id]?.disappearing ?? effectiveDisappearing(conversation.id)
  const wallpaper = kxPrefs.chats.wallpaper
  const wallpaperStyle =
    wallpaper.kind === 'color' || wallpaper.kind === 'gradient'
      ? { background: wallpaper.value }
      : wallpaper.kind === 'custom' && wallpaperBlob
        ? { backgroundImage: `url(${wallpaperBlob})`, backgroundSize: 'cover', backgroundPosition: 'center' }
        : undefined

  const subtitle = () => {
    if (typingUsers.length > 0) {
      return (
        <span className="text-brand">
          {typingUsers.length === 1 ? `${typingUsers[0].displayName} ${t('status.typing')}` : `${typingUsers.length} ${t('status.typingTwo')}`}
        </span>
      )
    }
    if (conversation.isGroup) return t('chat.membersCount', { count: conversation.memberIds.length })
    const peerTarget = other?.id ?? conversation.memberIds.find((id) => id !== me?.id) ?? ''
    const peerStatus = getPeerStatus(peerTarget)
    const presenceState = peerStatus.state
    // Karşı tarafın gizlilik tercihleri (Hiçkimse) çevrimiçi/son görülme bilgisini gizler.
    if (presenceState === 'online') {
      return canSeePeer(other?.phone ?? peerTarget, 'online') ? t('status.online') : ''
    }
    if (presenceState === 'background') return t('status.available')
    // Yalnızca sunucu kesin olarak "kayıtsız" dediyse göster; presence
    // gelmeden yanlış "Kayıtlı değil" metni asla görünmez.
    if (presenceState === 'unregistered') return t('status.unregistered')
    if (!canSeePeer(other?.phone ?? peerTarget, 'lastSeen')) return ''
    const lastSeen = peerStatus.lastSeen ?? (other?.lastSeen ? new Date(other.lastSeen).getTime() : 0)
    if (presenceState !== 'offline' && !lastSeen) return ''
    if (!lastSeen) return t('status.offline')
    const minutes = Math.max(0, Math.round((Date.now() - lastSeen) / 60_000))
    if (minutes < 1) return t('common.justNow')
    if (minutes < 60) return t('status.lastSeenMinutes', { count: minutes })
    if (minutes < 1440) return t('status.lastSeenHours', { count: Math.floor(minutes / 60) })
    return t('status.lastSeenDate', { date: formatDate(new Date(lastSeen).toISOString(), i18n.language) })
  }

  let previousDay = ''

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-panel">
      <header className="safe-top relative z-10 flex items-center gap-0.5 border-b border-line bg-surface px-1.5 py-1.5 sm:gap-1.5 sm:px-5 sm:py-2.5">
        <button type="button" className="icon-btn shrink-0 md:hidden" onClick={onBack} aria-label={t('common.back')}>
          <ArrowLeft className="h-5 w-5" />
        </button>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left sm:gap-3" onClick={() => setDrawerOpen(true)}>
          <Avatar
            size="sm"
            src={!conversation.isGroup && !canSeePeer(other?.phone, 'photo') ? undefined : conversationAvatar(conversation, users, me?.id ?? '')}
            name={title}
            online={conversation.isGroup ? undefined : Boolean(other?.isOnline) && canSeePeer(other?.phone, 'online') ? true : canSeePeer(other?.phone, 'online') ? false : undefined}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-bold">{title}</span>
            <span className="flex items-center gap-1 truncate text-[11px] text-muted sm:text-xs">
              {disappearing > 0 && <Timer className="h-3 w-3 shrink-0 text-brand" aria-label={t('kx.disappear.title')} />}
              <span className="truncate">{subtitle()}</span>
            </span>
          </span>
        </button>
        {canSend && !otherBlocked && settings.allowCalls && (!conversation.isGroup || settings.allowGroupCalls) && (
          <>
            <button
              type="button"
              className="header-call-btn text-emerald-500"
              onClick={() => void startCall(conversation.id, 'audio')}
              aria-label={t('call.startAudio')}
              title={t('call.startAudio')}
            >
              <Phone className="h-5 w-5" />
            </button>
            {settings.allowVideoCalls && (
              <button
                type="button"
                className="header-call-btn text-brand"
                onClick={() => void startCall(conversation.id, 'video')}
                aria-label={t('call.startVideo')}
                title={t('call.startVideo')}
              >
                <Video className="h-5 w-5" />
              </button>
            )}
          </>
        )}
        <span className="mx-0.5 hidden h-5 w-px shrink-0 bg-line sm:block" />
        <button
          type="button"
          className={cn('header-sec-btn', (languageOpen || prefs.autoTranslate || prefs.autoRead) && 'text-brand')}
          onClick={() => setLanguageOpen((open) => !open)}
          aria-label={t('translate.title')}
          title={t('translate.title')}
        >
          <Languages className="header-sec-icon" />
        </button>
        <button
          type="button"
          className={cn('header-sec-btn', disappearing > 0 && 'text-brand')}
          onClick={() => setTimerOpen(true)}
          aria-label={t('kx.disappear.title')}
          title={t('kx.disappear.title')}
          data-testid="disappearing-button"
        >
          <Timer className="header-sec-icon" />
        </button>
        <button type="button" className="header-sec-btn" onClick={() => setSearchOpen((open) => !open)} aria-label={t('chat.searchInChat')}>
          {searchOpen ? <X className="header-sec-icon" /> : <Search className="header-sec-icon" />}
        </button>
        <button type="button" className="header-sec-btn" onClick={() => setDrawerOpen(true)} aria-label={t('chat.groupInfo')}>
          <Info className="header-sec-icon" />
        </button>
      {languageOpen && (
        <>
          <button type="button" className="fixed inset-0 z-10 cursor-default" onClick={() => setLanguageOpen(false)} aria-label={t('common.close')} />
          <div className="absolute right-3 top-full z-20 mt-1 w-[min(20rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface p-4 shadow-card animate-slide-up">
            <h3 className="text-sm font-bold">{t('translate.title')}</h3>
            <label className="mt-3 block text-[11px] font-semibold text-muted" htmlFor="chat-target-language">{t('translate.targetLanguage')}</label>
            <select
              id="chat-target-language"
              className="input mt-1 py-2 text-xs"
              value={prefs.targetLanguage}
              onChange={(event) => setChatPrefs({ targetLanguage: event.target.value })}
            >
              {TRANSLATION_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>{lang.flag} {lang.native} — {lang.name}</option>
              ))}
            </select>

            <button
              type="button"
              className="mt-2 flex w-full items-center justify-between gap-3 rounded-xl px-1 py-2 text-left"
              onClick={() => setChatPrefs({ autoTranslate: !prefs.autoTranslate })}
            >
              <span className="text-xs font-medium">{t('translate.autoTranslate')}</span>
              <span className={cn('relative h-5 w-9 shrink-0 rounded-full transition', prefs.autoTranslate ? 'bg-brand' : 'bg-line')}>
                <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all', prefs.autoTranslate ? 'left-[18px]' : 'left-0.5')} />
              </span>
            </button>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 rounded-xl px-1 py-2 text-left"
              onClick={() => setChatPrefs({ autoRead: !prefs.autoRead })}
            >
              <span className="text-xs font-medium">{t('translate.autoRead')}</span>
              <span className={cn('relative h-5 w-9 shrink-0 rounded-full transition', prefs.autoRead ? 'bg-brand' : 'bg-line')}>
                <span className={cn('absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-all', prefs.autoRead ? 'left-[18px]' : 'left-0.5')} />
              </span>
            </button>

            <p className="mt-1 text-[11px] font-semibold text-muted">{t('translate.readSpeed')}</p>
            <div className="mt-1 flex gap-1 rounded-xl bg-hoverbg p-1">
              {(['slow', 'normal', 'fast'] as ReadSpeed[]).map((speed) => (
                <button
                  key={speed}
                  type="button"
                  onClick={() => setChatPrefs({ readSpeed: speed })}
                  className={cn('flex-1 rounded-lg py-1.5 text-[11px] font-semibold transition', prefs.readSpeed === speed ? 'bg-surface text-brand shadow-sm' : 'text-muted')}
                >
                  {t(`translate.${speed}`)}
                </button>
              ))}
            </div>
            <button type="button" className="btn-ghost mt-2 w-full justify-center text-xs" onClick={() => void stopSpeaking()}>
              ⏹ {t('translate.stopRead')}
            </button>
            <p className="mt-2 border-t border-line pt-2 text-[10px] leading-relaxed text-muted">{t('translate.freeNote')}</p>
          </div>
        </>
      )}
      </header>

      {searchOpen && (
        <div className="border-b border-line bg-surface px-4 py-2">
          <input
            className="input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('chat.searchPlaceholder')}
            autoFocus
          />
          {search && (
            <p className="mt-1.5 text-[11px] text-muted">
              {filtered.length ? t('chat.results', { count: filtered.length }) : t('chat.noMatch')}
            </p>
          )}
        </div>
      )}

      {otherBlocked && (
        <div className="border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-center text-xs font-medium text-rose-500">
          {t('privacy.blockedNotice')}
        </div>
      )}

      <div ref={listRef} className={cn('relative flex-1 overflow-y-auto', !wallpaperStyle && 'chat-wallpaper')} style={wallpaperStyle} data-testid="chat-list">
        <div className="pointer-events-none absolute inset-0 opacity-[0.035]" style={{ backgroundImage: 'radial-gradient(#22C55E 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
        <div className="relative min-h-full pb-4 pt-5">
          {filtered.length === 0 && (
            <div className="flex flex-col items-center px-6 py-16 text-center">
              <span className="mb-3 text-4xl">💬</span>
              <p className="text-sm font-semibold">{t(search ? 'chat.noMatch' : 'chat.noMessages')}</p>
              <p className="mt-1 text-xs text-muted">{t('chat.noMessagesDesc')}</p>
            </div>
          )}
          {filtered.map((message) => {
            const date = new Date(message.createdAt)
            const dayKey = date.toDateString()
            const showDivider = dayKey !== previousDay
            previousDay = dayKey
            return (
              <div key={message.id} id={`msg-${message.id}`}>
                {showDivider && (
                  <div className="my-4 flex justify-center px-6">
                    <span className="rounded-full border border-line bg-surface px-3 py-1 text-[10px] font-medium text-muted shadow-sm">
                      {isSameDay(date, new Date())
                        ? t('common.today')
                        : isSameDay(date, new Date(Date.now() - 86_400_000))
                          ? t('common.yesterday')
                          : formatDate(message.createdAt, i18n.language)}
                    </span>
                  </div>
                )}
                <MessageBubble
                  message={message}
                  conversation={conversation}
                  onReply={(target) => {
                    setEditing(null)
                    setReplyTo(target)
                  }}
                  onMedia={setMedia}
                  onEdit={(target, body) => {
                    setReplyTo(null)
                    setEditing({ message: target, body })
                  }}
                />
              </div>
            )
          })}
          {typingUsers.length > 0 && (
            <div className="flex items-center gap-2 px-6 py-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-bubble">
                <span className="flex gap-1">
                  {[0, 1, 2].map((dot) => (
                    <span key={dot} className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-brand" style={{ animationDelay: `${dot * 0.15}s` }} />
                  ))}
                </span>
              </span>
              <span className="text-[11px] text-muted">{typingUsers[0].displayName} {t('status.typing')}</span>
            </div>
          )}
        </div>
      </div>

      <Composer
        conversationId={conversation.id}
        replyTo={replyTo}
        onCancelReply={() => setReplyTo(null)}
        canSend={canSend}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
      />

      <Sheet open={timerOpen} onClose={() => setTimerOpen(false)} title={t('kx.disappear.title')} z={90}>
        <p className="mb-3 text-xs leading-5 text-muted">{t('kx.disappear.hint')}</p>
        <div className="-mx-2" data-testid="disappearing-options">
          {DISAPPEARING_OPTIONS.map((value) => (
            <button
              key={value}
              type="button"
              data-testid={`disappear-${value}`}
              onClick={() => {
                setTimerOpen(false)
                if (value !== disappearing) void setDisappearing(conversation.id, value)
              }}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition hover:bg-hoverbg"
            >
              <span className="min-w-0 flex-1">{durationLabel(value, t)}</span>
              {disappearing === value && <Check className="h-4 w-4 text-brand" />}
            </button>
          ))}
        </div>
      </Sheet>

      <GroupDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        conversation={conversation}
        admin={admin}
        onEdit={() => {
          setDrawerOpen(false)
          onEditGroup(conversation)
        }}
        onLeave={() => {
          setDrawerOpen(false)
          setActiveId(null)
        }}
      />
      <MediaViewer message={media} onClose={() => setMedia(null)} />
    </section>
  )
}

export function ChatHeaderTime({ iso }: { iso: string }) {
  const { i18n } = useTranslation()
  return <span className="text-[10px] text-muted">{formatTime(iso, i18n.language)}</span>
}
