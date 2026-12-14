import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCheck, Copy, Download, FileText, Pause, Pencil, Play, Reply, Square, Timer, Trash2, Volume2 } from 'lucide-react'
import { EDIT_WINDOW_MS, messageStatus, useApp } from '../lib/AppContext'
import { shouldAutoDownload, useNetworkMode } from '../lib/kx/storage'
import { ContactMessage, EventMessage, PollMessage, VideoNoteMessage, ViewOnceMessage } from './kx/chat/RichMessages'
import { useChatPrefs } from '../lib/chatPrefs'
import { envelopePreview, isValidEnvelopeString } from '../lib/crypto'
import { isOnlyCustomEmoji, stripCustomEmojiTokens } from '../lib/customEmojis'
import { decryptBody } from '../lib/e2ee'
import { openDeviceMedia, kaytomFolderFor, saveMediaBlobToDevice } from '../lib/kaytomMedia'
import { useMediaUrl } from '../lib/mediaUrl'
import { detectLanguage, languageVoice } from '../lib/languages'
import { READ_RATES, speakText, stopSpeaking } from '../lib/speech'
import { translateText, type TranslationResult } from '../lib/translate'
import type { Conversation, Message } from '../lib/types'
import { cn, downloadUrl, formatBytes, formatDuration, formatTime } from '../lib/utils'
import { Avatar } from './Avatar'
import { CustomEmojiText } from './CustomEmojiText'
import { LocationMessage } from './LocationMessage'

interface Props {
  message: Message
  conversation: Conversation
  onReply: (message: Message) => void
  onMedia: (message: Message) => void
  onEdit: (message: Message, plainBody: string) => void
}

export function MessageBubble({ message, conversation, onReply, onMedia, onEdit }: Props) {
  const { t, i18n } = useTranslation()
  const { me, users, messages, deleteMessage, sendReaction } = useApp()
  const prefs = useChatPrefs()
  const [menuOpen, setMenuOpen] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [audioTime, setAudioTime] = useState(0)
  const [audioDuration, setAudioDuration] = useState(message.duration ?? 0)
  const [translated, setTranslated] = useState<TranslationResult | null>(null)
  const [translating, setTranslating] = useState(false)
  const [translationDone, setTranslationDone] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [plainBody, setPlainBody] = useState(message.body)
  const [decrypting, setDecrypting] = useState(false)
  const [decryptFailed, setDecryptFailed] = useState(false)
  const pressTimer = useRef<number | null>(null)
  const pressStart = useRef({ x: 0, y: 0 })
  const [forceLoad, setForceLoad] = useState(false)
  const networkMode = useNetworkMode()
  const mediaUrl = useMediaUrl(message.attachment?.url)
  const audioRef = useRef<HTMLAudioElement>(null)
  const speechTimer = useRef<number | null>(null)
  const autoReadDone = useRef(false)
  const mine = message.senderId === me?.id
  const sender = users.find((user) => user.id === message.senderId)
  const replied = messages.find((item) => item.id === message.replyTo)
  const repliedPreview = replied ? stripCustomEmojiTokens(envelopePreview(replied.body)).trim() : ''
  const status = messageStatus(message, conversation, me?.id ?? '')
  const isDeleted = message.deleted || message.deletedFor?.includes(me?.id ?? '')
  const viewOnce = Boolean(message.meta?.viewOnce)
  const isRound = message.kind === 'video' && Boolean(message.meta?.round)
  const isMediaKind = message.kind === 'image' || message.kind === 'video' || message.kind === 'audio' || message.kind === 'file'
  // Otomatik indirme kapalıysa (ağ türüne göre) medya dokununca yüklenir.
  const gated = !mine && !viewOnce && Boolean(message.attachment) && !forceLoad && !shouldAutoDownload(message.kind, networkMode)
  const showMedia = !viewOnce && !isRound && !gated
  const mediaRemoved = isMediaKind && !message.attachment && !viewOnce && !isDeleted
  const canEdit =
    mine &&
    !isDeleted &&
    ['text', 'image', 'video', 'audio', 'file'].includes(message.kind) &&
    !viewOnce &&
    Date.now() - Date.parse(message.createdAt) <= EDIT_WINDOW_MS
  const expiresAt = message.meta?.expiresAt
  
  const reactions = message.meta?.reactions ?? {}
  const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
  const myPhoneDigits = me?.phone ? String(me.phone).replace(/\D/g, '') : ''
  
  const getReactionCount = (emoji: string) => (reactions[emoji]?.length ?? 0)
  const hasMyReaction = (emoji: string) => reactions[emoji]?.includes(myPhoneDigits) ?? false

  // E2EE zarfını düz metne çöz; çeviri, sesli okuma ve kopyalama hep çözülmüş metni kullanır.
  useEffect(() => {
    let alive = true
    if (!isValidEnvelopeString(message.body)) {
      setPlainBody(message.body)
      setDecrypting(false)
      setDecryptFailed(false)
      return () => { alive = false }
    }
    setDecrypting(true)
    void decryptBody(message.body, me?.id ?? '')
      .then((text) => {
        if (!alive) return
        setPlainBody(text)
        setDecrypting(false)
        setDecryptFailed(false)
      })
      .catch(() => {
        if (!alive) return
        setPlainBody(envelopePreview(message.body))
        setDecrypting(false)
        setDecryptFailed(true)
      })
    return () => { alive = false }
  }, [message.body, me?.id])

  useEffect(() => {
    let alive = true
    const shouldTranslate = prefs.autoTranslate && !mine && Boolean(plainBody) && !isDeleted && message.kind !== 'system'
    if (!shouldTranslate) {
      setTranslated(null)
      setTranslating(false)
      setTranslationDone(true)
      return
    }
    setTranslating(true)
    setTranslationDone(false)
    void translateText(plainBody, prefs.targetLanguage, undefined, 9000, i18n.language)
      .then((result) => {
        if (!alive) return
        setTranslated(result.translated ? result : null)
        setTranslating(false)
        setTranslationDone(true)
      })
      .catch(() => {
        if (!alive) return
        setTranslated(null)
        setTranslating(false)
        setTranslationDone(true)
      })
    return () => { alive = false }
  }, [prefs.autoTranslate, prefs.targetLanguage, plainBody, message.id, message.kind, mine, isDeleted, i18n.language])

  const displayText = translated?.text ?? plainBody
  const speechLanguage = translated ? prefs.targetLanguage : detectLanguage(plainBody, 'en')

  useEffect(() => {
    if (!prefs.autoRead || mine || !displayText || isDeleted || autoReadDone.current) return
    if (prefs.autoTranslate && !translationDone) return
    autoReadDone.current = true
    void speakText(displayText, languageVoice(speechLanguage), prefs.readSpeed)
  }, [prefs.autoRead, prefs.readSpeed, prefs.autoTranslate, translationDone, displayText, speechLanguage, mine, isDeleted])

  useEffect(() => {
    return () => {
      if (speechTimer.current) window.clearTimeout(speechTimer.current)
    }
  }, [])

  if (message.kind === 'system') {
    const timer = message.meta?.disappearing
    const text =
      typeof timer === 'number'
        ? t(timer > 0 ? 'kx.disappear.systemOn' : 'kx.disappear.systemOff', {
            duration: t(`kx.disappear.d${Math.round(timer / 3_600_000)}`, { defaultValue: '' }),
          })
        : message.body
    return (
      <div className="my-4 flex justify-center px-6">
        <span className="rounded-full bg-hoverbg px-4 py-1.5 text-center text-[11px] text-muted">{text}</span>
      </div>
    )
  }

  const copyText = () => {
    void navigator.clipboard?.writeText(displayText).catch(() => undefined)
    setMenuOpen(false)
  }

  const toggleSpeech = async () => {
    if (speaking) {
      await stopSpeaking()
      if (speechTimer.current) window.clearTimeout(speechTimer.current)
      setSpeaking(false)
      return
    }
    if (!displayText) return
    try {
      await speakText(displayText, languageVoice(speechLanguage), prefs.readSpeed)
      setSpeaking(true)
      if (speechTimer.current) window.clearTimeout(speechTimer.current)
      const estimate = Math.min(60_000, Math.max(1500, (displayText.split(/\s+/).length / 2.8 / READ_RATES[prefs.readSpeed]) * 60_000 + 400))
      speechTimer.current = window.setTimeout(() => setSpeaking(false), estimate)
    } catch {
      setSpeaking(false)
    }
  }

  const togglePlayback = () => {
    const audio = audioRef.current
    if (!audio) return
    if (playing) {
      audio.pause()
      setPlaying(false)
      return
    }
    void audio.play().then(() => setPlaying(true)).catch(() => setPlaying(false))
  }

  // Android: dosyayı KAYTOM klasörüne kaydedip uygun uygulamayla açar; PC'de indirir.
  const openFileAttachment = () => {
    const attachment = message.attachment
    if (!attachment) return
    void (async () => {
      try {
        const response = await fetch(mediaUrl)
        if (!response.ok) throw new Error('fetch_failed')
        const blob = await response.blob()
        const saved = await saveMediaBlobToDevice(
          blob,
          attachment.name,
          attachment.mime || blob.type || 'application/octet-stream',
          kaytomFolderFor(message.kind, attachment.name),
        )
        if (saved) {
          const opened = await openDeviceMedia(saved.uri, attachment.mime || blob.type || 'application/octet-stream')
          if (opened) return
        }
        downloadUrl(mediaUrl, attachment.name)
      } catch {
        downloadUrl(mediaUrl, attachment.name)
      }
    })()
  }

  return (
    <div className={cn('group flex items-end gap-2 px-3 py-1 animate-bubble-in sm:px-6', mine ? 'justify-end' : 'justify-start')}>
      {!mine && conversation.isGroup && (
        <Avatar src={sender?.avatarUrl} name={sender?.displayName ?? '?'} size="sm" className="mb-1" />
      )}
      <div className={cn('relative max-w-[82%] sm:max-w-[68%]', mine ? 'items-end' : 'items-start')}>
        {!mine && conversation.isGroup && (
          <span className="mb-1 block px-1 text-[11px] font-semibold text-brand">{sender?.displayName ?? t('common.unknownUser')}</span>
        )}
        <div
          data-testid="message-bubble"
          className={cn(
            'relative rounded-2xl px-3.5 py-2.5 text-sm shadow-sm',
            mine
              ? 'rounded-br-md bg-brand text-white'
              : 'rounded-bl-md border border-line bg-bubble text-ink',
          )}
          onContextMenu={(event) => {
            if ((event.target as HTMLElement).closest('a,input,textarea')) return
            event.preventDefault()
            if (!isDeleted) setMenuOpen(true)
          }}
          onPointerDown={(event) => {
            if (event.pointerType === 'mouse' || isDeleted) return
            pressStart.current = { x: event.clientX, y: event.clientY }
            if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
            pressTimer.current = window.setTimeout(() => {
              pressTimer.current = null
              setMenuOpen(true)
            }, 550)
          }}
          onPointerMove={(event) => {
            if (pressTimer.current !== null && Math.hypot(event.clientX - pressStart.current.x, event.clientY - pressStart.current.y) > 10) {
              window.clearTimeout(pressTimer.current)
              pressTimer.current = null
            }
          }}
          onPointerUp={() => {
            if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
            pressTimer.current = null
          }}
          onPointerCancel={() => {
            if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
            pressTimer.current = null
          }}
        >
          {replied && (
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              className={cn(
                'mb-2 block w-full rounded-lg border-l-2 px-2 py-1 text-left text-[11px]',
                mine ? 'border-white/70 bg-white/15' : 'border-brand bg-surface/70',
              )}
            >
              <span className="block font-semibold">{replied.senderId === me?.id ? t('chat.you') : sender?.displayName}</span>
              <span className="block truncate opacity-80">
                {repliedPreview || (replied.kind === 'location'
                  ? t(replied.location?.live ? 'location.liveMessage' : 'location.message')
                  : replied.kind === 'image'
                    ? t('chat.image')
                    : replied.kind === 'video'
                      ? t('chat.video')
                      : replied.kind === 'audio'
                        ? t('chat.voiceNote')
                        : t('chat.emoji'))}
              </span>
            </button>
          )}

          {isDeleted ? (
            <p className="message-text italic opacity-70">{t('chat.messageDeleted')}</p>
          ) : (
            <>
              {viewOnce && <ViewOnceMessage message={message} mine={mine} />}
              {isRound && message.attachment && !gated && <VideoNoteMessage message={message} />}
              {message.kind === 'poll' && <PollMessage message={message} mine={mine} />}
              {message.kind === 'event' && <EventMessage message={message} mine={mine} />}
              {message.kind === 'contact' && <ContactMessage message={message} mine={mine} />}
              {gated && message.attachment && (
                <button
                  type="button"
                  data-testid="media-gate"
                  onClick={() => setForceLoad(true)}
                  className="mb-2 flex w-full min-w-[200px] items-center gap-3 rounded-xl border border-line bg-surface px-3 py-3 text-left text-ink"
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                    <Download className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{message.attachment.name}</span>
                    <span className="block text-[11px] text-muted">
                      {t('kx.storage.tapToDownload')} · {formatBytes(message.attachment.size)}
                    </span>
                  </span>
                </button>
              )}
              {mediaRemoved && (
                <p className="mb-2 rounded-xl bg-black/10 px-3 py-2 text-xs italic opacity-80" data-testid="media-removed">
                  {t('kx.storage.mediaRemoved')}
                </p>
              )}
              {showMedia && message.attachment && message.kind === 'image' && (
                <button type="button" onClick={() => onMedia(message)} className="mb-2 block overflow-hidden rounded-xl">
                  <img src={mediaUrl} alt={message.attachment.name} className="max-h-64 w-full max-w-[280px] object-cover" />
                </button>
              )}
              {showMedia && message.attachment && message.kind === 'video' && (
                <button type="button" onClick={() => onMedia(message)} className="relative mb-2 block overflow-hidden rounded-xl">
                  <video src={mediaUrl} className="max-h-60 w-full max-w-[280px]" preload="metadata" />
                  <span className="absolute inset-0 flex items-center justify-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white">
                      <Play className="h-5 w-5 fill-current" />
                    </span>
                  </span>
                </button>
              )}
              {showMedia && message.attachment && message.kind === 'audio' && (
                <div className="mb-2 min-w-[230px] rounded-xl px-1 py-1">
                  <audio
                    ref={audioRef}
                    src={mediaUrl}
                    preload="metadata"
                    onLoadedMetadata={(event) => setAudioDuration(event.currentTarget.duration || message.duration || 0)}
                    onDurationChange={(event) => setAudioDuration(event.currentTarget.duration || message.duration || 0)}
                    onTimeUpdate={(event) => setAudioTime(event.currentTarget.currentTime)}
                    onEnded={() => { setPlaying(false); setAudioTime(0) }}
                    onPause={() => setPlaying(false)}
                    className="hidden"
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={togglePlayback}
                      className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-full', mine ? 'bg-white/20' : 'bg-brand/15 text-brand')}
                      aria-label={playing ? t('chat.pause') : t('chat.play')}
                    >
                      {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
                    </button>
                    <div className="min-w-0 flex-1">
                      <input
                        type="range"
                        min={0}
                        max={Math.max(audioDuration, 0.1)}
                        step={0.1}
                        value={Math.min(audioTime, audioDuration || 0.1)}
                        onChange={(event) => {
                          const audio = audioRef.current
                          const value = Number(event.target.value)
                          if (audio) audio.currentTime = value
                          setAudioTime(value)
                        }}
                        className="h-1.5 w-full cursor-pointer"
                        aria-label={t('chat.voiceNote')}
                      />
                      <div className="mt-0.5 flex justify-between text-[10px] opacity-70">
                        <span>{formatDuration(audioTime)}</span>
                        <span>{formatDuration(audioDuration)}</span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
              {showMedia && message.attachment && message.kind === 'file' && (
                <button
                  type="button"
                  onClick={openFileAttachment}
                  className={cn('mb-2 flex w-full items-center gap-2 rounded-xl p-2', mine ? 'bg-white/15' : 'bg-surface')}
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand/15 text-brand">
                    <FileText className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-xs font-semibold">{message.attachment.name}</span>
                    <span className="block text-[10px] opacity-70">{formatBytes(message.attachment.size)}</span>
                  </span>
                  <Download className="h-4 w-4 opacity-70" />
                </button>
              )}
              {message.kind === 'location' && <LocationMessage message={message} mine={mine} />}
              {plainBody && (
                <div>
                  {translated && (
                    <p className="message-text text-[15px] font-medium leading-relaxed">
                      <CustomEmojiText
                        text={translated.text}
                        size={isOnlyCustomEmoji(translated.text) ? 'large' : 'inline'}
                      />
                    </p>
                  )}
                  <p className={cn('message-text', translated ? 'mt-1 text-[11px] opacity-60' : '')}>
                    <CustomEmojiText
                      text={plainBody}
                      size={isOnlyCustomEmoji(plainBody) ? 'large' : 'inline'}
                    />
                  </p>
                  {decrypting && <span className="mt-1 block text-[10px] opacity-60">🔓 {t('security.decrypting')}</span>}
                  {decryptFailed && <span className="mt-1 block text-[10px] opacity-60">🔒 {t('security.decryptFailed')}</span>}
                  {translated && (
                    <span className="mt-1 block text-[10px] font-bold tracking-wide opacity-60">
                      [{translated.source.toUpperCase()} -&gt; {prefs.targetLanguage.toUpperCase()}]
                    </span>
                  )}
                  {translating && <span className="mt-1 block text-[10px] opacity-60">{t('translate.translating')}</span>}
                </div>
              )}
            </>
          )}

          <div className={cn('mt-1 flex items-center justify-end gap-1 text-[10px]', mine ? 'text-white/75' : 'text-muted')}>
            {expiresAt && !isDeleted && <Timer className="h-3 w-3" aria-label={t('kx.disappear.title')} />}
            {message.meta?.editedAt && !isDeleted && <span data-testid="edited-label" className="italic">{t('chat.edited')}</span>}
            <span>{formatTime(message.createdAt, i18n.language)}</span>
            {!isDeleted && plainBody && !decryptFailed && (
              <button
                type="button"
                onClick={() => void toggleSpeech()}
                className="flex h-6 w-6 items-center justify-center rounded-lg transition hover:bg-black/10"
                title={speaking ? t('translate.stopRead') : t('translate.readAloud')}
                aria-label={speaking ? t('translate.stopRead') : t('translate.readAloud')}
              >
                {speaking ? <Square className="h-3.5 w-3.5 fill-current" /> : <Volume2 className="h-3.5 w-3.5" />}
              </button>
            )}
            {mine && !isDeleted && (
              <span title={t(`status.${status}`)} className="flex items-center">
                {status === 'read' ? <CheckCheck className="h-3.5 w-3.5 text-brand-soft" /> : status === 'delivered' ? <CheckCheck className="h-3.5 w-3.5" /> : <span className="text-xs">✓</span>}
              </span>
            )}
          </div>
        </div>

        {/* Reactions display */}
        {!isDeleted && Object.keys(reactions).length > 0 && (
          <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
            {Object.entries(reactions)
              .sort(([, a], [, b]) => b.length - a.length)
              .map(([emoji, phones]) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void sendReaction(message.id, emoji, !hasMyReaction(emoji))}
                  className={cn(
                    'flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] transition',
                    hasMyReaction(emoji)
                      ? mine
                        ? 'bg-white/30 text-white'
                        : 'bg-brand/20 text-brand'
                      : mine
                        ? 'bg-white/10 text-white/70 hover:bg-white/20'
                        : 'bg-surface text-muted hover:bg-hoverbg'
                  )}
                  aria-label={`${emoji} ${phones.length} ${t('chat.reactions')}`}
                >
                  <span>{emoji}</span>
                  {phones.length > 0 ? <span className="text-[10px]">{phones.length}</span> : null}
                </button>
              ))}
          </div>
        )}

        {!isDeleted && (
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            className={cn(
              'absolute -top-2 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-muted opacity-0 shadow-sm transition group-hover:opacity-100 focus:opacity-100',
              mine ? '-left-2' : '-right-2',
              menuOpen && 'opacity-100',
            )}
            aria-label={t('common.more')}
          >
            <span className="text-sm leading-none">···</span>
          </button>
        )}

        {menuOpen && (
          <>
            <button type="button" className="fixed inset-0 z-10" onClick={() => setMenuOpen(false)} aria-label={t('common.close')} />
            <div className={cn('absolute top-6 z-20 w-44 overflow-hidden rounded-xl border border-line bg-surface py-1 shadow-card', mine ? 'right-0' : 'left-0')}>
              <button type="button" className="btn-ghost w-full justify-start" onClick={() => { onReply(message); setMenuOpen(false) }}>
                <Reply className="h-4 w-4" /> {t('chat.reply')}
              </button>
              {plainBody && !decryptFailed && !viewOnce && (
                <button type="button" className="btn-ghost w-full justify-start" onClick={copyText}>
                  <Copy className="h-4 w-4" /> {t('chat.copy')}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  data-testid="msg-edit"
                  className="btn-ghost w-full justify-start"
                  onClick={() => {
                    onEdit(message, decryptFailed ? '' : plainBody)
                    setMenuOpen(false)
                  }}
                >
                  <Pencil className="h-4 w-4" /> {t('common.edit')}
                </button>
              )}
              <button type="button" data-testid="msg-delete-me" className="btn-ghost w-full justify-start" onClick={() => { void deleteMessage(message.id, false); setMenuOpen(false) }}>
                <Trash2 className="h-4 w-4" /> {t('chat.deleteForMe')}
              </button>
              {mine && (
                <button
                  type="button"
                  data-testid="msg-delete-all"
                  className="btn-ghost w-full justify-start text-rose-500"
                  onClick={() => {
                    if (window.confirm(t('kx.delete.everyoneConfirm'))) void deleteMessage(message.id, true)
                    setMenuOpen(false)
                  }}
                >
                  <Trash2 className="h-4 w-4" /> {t('chat.deleteForEveryone')}
                </button>
              )}
              <div className="border-t border-line my-1" />
              <div className="px-2 py-1 text-[11px] font-semibold text-muted">{t('chat.reactions')}</div>
              <div className="px-1 flex flex-wrap gap-1">
                {REACTION_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    className={cn(
                      'flex items-center gap-1 rounded-full px-2 py-1 text-base transition',
                      hasMyReaction(emoji)
                        ? mine
                          ? 'bg-white/30 text-white'
                          : 'bg-brand/20 text-brand'
                        : mine
                          ? 'bg-white/10 hover:bg-white/20'
                          : 'bg-surface hover:bg-hoverbg'
                    )}
                    onClick={() => {
                      void sendReaction(message.id, emoji, !hasMyReaction(emoji))
                      setMenuOpen(false)
                    }}
                  >
                    <span>{emoji}</span>
                    {getReactionCount(emoji) > 0 && <span className="text-[10px]">{getReactionCount(emoji)}</span>}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
