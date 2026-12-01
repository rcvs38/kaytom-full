import { useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, FileText, MapPin, Mic, Paperclip, Radio, Send, Smile, Video, X } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { audioDiagnostics, RecordingError, VoiceRecorder, type RecordingResult } from '../lib/audio'
import { useChatPrefs } from '../lib/chatPrefs'
import { CUSTOM_EMOJI_PACKS } from '../lib/customEmojis'
import { detectLanguage, languageVoice } from '../lib/languages'
import { LocationError } from '../lib/location'
import { acceptAttribute, isFileTypeAllowed } from '../lib/settings'
import { ensureDictationPermission, ensureMicrophonePermission, startDictation, stopDictation } from '../lib/speech'
import { translateText } from '../lib/translate'
import type { Message, MessageDraft } from '../lib/types'
import { cn, fileKind, formatClock, formatDuration } from '../lib/utils'
import { PdfEditor } from './PdfEditor'
import { useToast } from './Toast'

const EMOJIS = ['😀', '😂', '😍', '🥰', '😎', '🤔', '👍', '👎', '🙏', '🎉', '❤️', '🔥', '✅', '👋', '😊', '😢', '🚀', '💡', '☕', '🌍']

interface Props {
  conversationId: string
  replyTo: Message | null
  onCancelReply: () => void
  canSend: boolean
}

export function Composer({ conversationId, replyTo, onCancelReply, canSend }: Props) {
  const { t, i18n } = useTranslation()
  const { sendMessage, sendLocation, setTyping, users, me, settings } = useApp()
  const prefs = useChatPrefs()
  const { show } = useToast()
  const [text, setText] = useState('')
  const [draft, setDraft] = useState<MessageDraft | null>(null)
  const [attachedFile, setAttachedFile] = useState<File | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [emojiPack, setEmojiPack] = useState('unicode')
  const [emojiQuery, setEmojiQuery] = useState('')
  const [emojiLimit, setEmojiLimit] = useState(80)
  const [attachOpen, setAttachOpen] = useState(false)
  const [sendingLocation, setSendingLocation] = useState(false)
  const [liveMinutes, setLiveMinutes] = useState(60)
  const [recording, setRecording] = useState(false)
  const [recordingTime, setRecordingTime] = useState(0)
  const [dictating, setDictating] = useState(false)
  const [dictationText, setDictationText] = useState('')
  const [micPrompt, setMicPrompt] = useState<'record' | 'dictate' | null>(null)
  const [micError, setMicError] = useState('')
  const [sending, setSending] = useState(false)
  const [pdfFiles, setPdfFiles] = useState<File[]>([])
  const [pdfOpen, setPdfOpen] = useState(false)
  const recorderRef = useRef(new VoiceRecorder())
  const dictationRecorderRef = useRef(new VoiceRecorder())
  const fileRef = useRef<HTMLInputElement>(null)
  const cameraImageRef = useRef<HTMLInputElement>(null)
  const cameraVideoRef = useRef<HTMLInputElement>(null)
  const pdfSourceRef = useRef<HTMLInputElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const timerRef = useRef<number | null>(null)
  const dragStart = useRef<number>(0)
  const dragCancelled = useRef(false)
  /** Sürükleyerek iptal yalnızca düğme dışında basılı tutulurken çalışır. */
  const dragging = useRef(false)
  const finishing = useRef(false)
  const holdStart = useRef(0)
  const starting = useRef(false)
  const micApproved = useRef(false)
  const dictationSent = useRef(false)

  useEffect(() => {
    setText('')
    setDraft(null)
    setAttachedFile(null)
    setEmojiOpen(false)
    setEmojiPack('unicode')
    setEmojiQuery('')
    setEmojiLimit(80)
    setAttachOpen(false)
    setPdfOpen(false)
    setPdfFiles([])
    setDictating(false)
    setDictationText('')
  }, [conversationId])

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current)
      recorderRef.current.cancel()
      dictationRecorderRef.current.cancel()
      void stopDictation()
    }
  }, [])

  const activeEmojiPack = useMemo(
    () => CUSTOM_EMOJI_PACKS.find((pack) => pack.id === emojiPack),
    [emojiPack],
  )

  const customEmojiResults = useMemo(() => {
    if (!activeEmojiPack) return []
    const query = emojiQuery.trim().toLocaleLowerCase('en')
    if (!query) return activeEmojiPack.emojis
    return activeEmojiPack.emojis.filter((emoji) =>
      emoji.id.includes(query)
      || emoji.name.toLocaleLowerCase('en').includes(query)
      || emoji.token.includes(query),
    )
  }, [activeEmojiPack, emojiQuery])

  const visibleCustomEmojis = customEmojiResults.slice(0, emojiLimit)

  const insertEmoji = (value: string) => {
    setText((previous) => previous + value)
    setTyping(conversationId, true)
  }

  const sendVoice = async (result: RecordingResult | null, body = '') => {
    setSending(true)
    try {
      const draftMessage: MessageDraft = result
        ? {
            body,
            kind: 'audio',
            duration: result.duration,
            attachment: {
              name: `voice-${Date.now()}.${result.extension}`,
              size: result.blob.size,
              mime: result.blob.type || 'audio/mp4',
              url: URL.createObjectURL(result.blob),
            },
          }
        : { body, kind: 'text' }
      await sendMessage(conversationId, draftMessage)
      setTyping(conversationId, false)
    } catch {
      show(t('errors.generic'), 'error')
    } finally {
      setSending(false)
    }
  }

  const startRecording = async () => {
    if (!settings.allowVoiceNotes) return show(t('admin.voiceNotesDisabled'), 'error')
    if (starting.current || recorderRef.current.active) return
    starting.current = true
    try {
      await recorderRef.current.start()
      setRecording(true)
      setRecordingTime(0)
      holdStart.current = Date.now()
      timerRef.current = window.setInterval(() => setRecordingTime(recorderRef.current.elapsed), 250)
      micApproved.current = true
      setMicError('')
    } catch (error) {
      micApproved.current = false
      const code = error instanceof RecordingError ? error.code : ''
      const key = code === 'NotFoundError' || code === 'DevicesNotFoundError'
        ? 'errors.micNotFound'
        : code === 'NotReadableError' || code === 'TrackStartError'
          ? 'errors.micBusy'
          : code === 'getUserMediaUnavailable' || code === 'MediaRecorderUnsupported'
            ? 'errors.micUnsupported'
            : code === 'SecurityError'
              ? 'errors.micInsecure'
              : 'errors.micDenied'
      show(t(key), 'error')
      // Gerçek cihaz hatasında tam teknik sebep ekranda kalsın.
      setMicError(`${code || 'unknown'} — ${audioDiagnostics()}`)
    } finally {
      starting.current = false
    }
  }

  const finishRecording = async (send: boolean) => {
    // Çift tıklama / hızlı art arda "Durdur" aynı kaydı iki kez kapatmasın.
    if (finishing.current) return
    finishing.current = true
    if (timerRef.current) window.clearInterval(timerRef.current)
    timerRef.current = null
    try {
      const result = await recorderRef.current.stop()
      if (send) await sendVoice(result)
    } catch (error) {
      const code = error instanceof RecordingError ? error.code : ''
      if (code !== 'cancelled') {
        show(t(code === 'empty-recording' ? 'errors.recordingEmpty' : 'errors.recordingFailed'), 'error')
      }
    } finally {
      finishing.current = false
      setRecording(false)
      setRecordingTime(0)
    }
  }

  const requestMic = (action: 'record' | 'dictate') => {
    if (micApproved.current) {
      if (action === 'record') void startRecording()
      else void startDictationFlow()
      return
    }
    setMicPrompt(action)
  }

  const confirmMic = async () => {
    const action = micPrompt
    setMicPrompt(null)
    // Sesli dikte Web Speech API'yi kullanır; getUserMedia ön kontrolü Electron'da
    // file:// origin'inde reddedildiği için dikteyi başlamadan engelliyordu.
    const granted = action === 'dictate'
      ? await ensureDictationPermission()
      : await ensureMicrophonePermission()
    if (!granted) {
      show(t('errors.micDenied'), 'error')
      return
    }
    micApproved.current = true
    if (action === 'record') await startRecording()
    else await startDictationFlow()
  }

  const startDictationFlow = async () => {
    if (starting.current || dictating) return
    starting.current = true
    dictationSent.current = false
    setDictationText('')
    setDictating(true)
    try {
      if (settings.allowVoiceNotes) {
        try { await dictationRecorderRef.current.start() } catch { /* yalnızca metin gönderilir */ }
      }
      const source = languageVoice(i18n.language)
      const transcript = await startDictation(source, (partial) => setDictationText(partial))
      if (dictationSent.current) return
      dictationSent.current = true
      if (!transcript.trim()) {
        show(t('translate.noSpeech'), 'error')
        return
      }
      let recording: RecordingResult | null = null
      try { recording = await dictationRecorderRef.current.stop() } catch { /* metin gönderilir */ }
      const sourceLang = detectLanguage(transcript, i18n.language)
      const translated = await translateText(transcript.trim(), prefs.targetLanguage, sourceLang)
      await sendVoice(recording, translated.text)
      show(t('translate.dictateDone'))
      setDictationText('')
    } catch (error) {
      const code = (error instanceof Error ? error.message : '').toLowerCase()
      const key = code.includes('no-speech')
        ? 'translate.noSpeech'
        : code.includes('unsupported') || code.includes('unavailable')
          ? 'translate.dictateUnsupported'
          : code.includes('network') || code.includes('service-not-allowed')
            ? 'translate.dictateNetwork'
            : code.includes('not-allowed')
              ? 'errors.micDenied'
              : 'translate.dictateFailed'
      show(t(key), 'error')
      setDictationText('')
    } finally {
      dictationRecorderRef.current.cancel()
      setDictating(false)
      starting.current = false
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Düğmelere (İptal / Gönder) basış sürükleme sayılmaz.
    const onButton = (event.target as HTMLElement | null)?.closest('button') !== null
    dragging.current = !onButton
    dragStart.current = event.clientX
    dragCancelled.current = false
  }

  const onPointerEnd = () => {
    dragging.current = false
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    // Fare yalnızca üzerinden geçerken (basılı değilken) kaydı iptal etmemeli;
    // Electron'da bu, kaydı kendiliğinden bozuyordu.
    if (!dragging.current || event.buttons === 0) return
    if (event.clientX < dragStart.current - 90 && !dragCancelled.current) {
      dragCancelled.current = true
      dragging.current = false
      recorderRef.current.cancel()
      if (timerRef.current) window.clearInterval(timerRef.current)
      setRecording(false)
      show(t('chat.cancelRecording'), 'error')
    }
  }

  const attachFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (file.size > settings.maxFileSizeMb * 1024 * 1024) return show(t('errors.fileTooLarge'), 'error')
    if (!isFileTypeAllowed(file, settings)) return show(t('admin.fileTypeBlocked'), 'error')
    const kind = fileKind(file.type, file.name)
    const url = URL.createObjectURL(file)
    setAttachedFile(file)
    setDraft({
      body: '',
      kind,
      attachment: { name: file.name, size: file.size, mime: file.type || 'application/octet-stream', url },
    })
    window.requestAnimationFrame(() => textRef.current?.focus())
  }

  const pickPdfFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    const valid = files.filter((file) => file.size <= settings.maxFileSizeMb * 1024 * 1024)
    if (valid.length === 0) return show(t('errors.fileTooLarge'), 'error')
    setPdfFiles(valid)
    setPdfOpen(true)
    setAttachOpen(false)
  }

  const sendPdf = (file: File, caption: string) => {
    const url = URL.createObjectURL(file)
    setAttachedFile(file)
    setText(caption)
    setDraft({
      body: caption,
      kind: 'file',
      attachment: { name: file.name, size: file.size, mime: file.type || 'application/pdf', url },
    })
    window.requestAnimationFrame(() => textRef.current?.focus())
  }

  const shareLocation = async (live: boolean) => {
    setAttachOpen(false)
    setSendingLocation(true)
    try {
      await sendLocation(conversationId, live, liveMinutes)
      setTyping(conversationId, false)
    } catch (error) {
      const code = error instanceof LocationError ? error.code : 'unavailable'
      show(t(`location.${code}`), 'error')
    } finally {
      setSendingLocation(false)
    }
  }

  const submit = async () => {
    const body = text.trim()
    if (!body && !draft) return show(t('chat.emptyMessage'), 'error')
    setSending(true)
    try {
      const message: MessageDraft = draft ?? { body, kind: 'text' }
      message.body = body
      message.replyTo = replyTo?.id
      await sendMessage(conversationId, message)
      setText('')
      setDraft(null)
      setAttachedFile(null)
      onCancelReply()
      setTyping(conversationId, false)
    } catch {
      show(t('errors.generic'), 'error')
    } finally {
      setSending(false)
    }
  }

  if (dictating) {
    return (
      <div className="border-t border-line bg-surface px-4 py-3 safe-bottom">
        <div className="flex items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 px-4 py-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/15 text-lg text-brand">🗣️</span>
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-xs font-semibold text-brand">
              {t('translate.dictating')}
              <span className="flex h-3 items-end gap-0.5">
                {[0, 1, 2, 3, 4].map((bar) => (
                  <span key={bar} className="wave-bar" style={{ height: 12, animationDelay: `${bar * 0.11}s` }} />
                ))}
              </span>
            </span>
            <span className="mt-1 block min-h-[18px] truncate text-xs text-muted">{dictationText || t('translate.dictateHint')}</span>
          </div>
          <button type="button" onClick={() => void stopDictation()} className="rounded-xl bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-500">
            {t('translate.stopRead')}
          </button>
        </div>
      </div>
    )
  }

  if (recording) {
    return (
      <div
        className="flex select-none items-center gap-3 border-t border-line bg-surface px-4 py-3 safe-bottom"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <button type="button" disabled={sending} onClick={() => void finishRecording(false)} className="flex h-10 items-center justify-center rounded-xl bg-rose-500/10 px-3 text-xs font-semibold text-rose-500 disabled:opacity-50">
          {t('translate.cancelRecording')}
        </button>
        <div className="flex flex-1 items-center justify-center gap-3">
          <span className="flex h-6 items-center gap-[3px] text-brand">
            {[0, 1, 2, 3, 4, 5, 6].map((bar) => (
              <span key={bar} className="wave-bar" style={{ animationDelay: `${bar * 0.09}s` }} />
            ))}
          </span>
          <span className="text-sm font-semibold tabular-nums">{formatClock(recordingTime)}</span>
        </div>
        <button type="button" disabled={sending} onClick={() => void finishRecording(true)} className="btn-primary rounded-full px-5">
          <Send className="h-4 w-4" />
          {t('translate.sendRecording')}
        </button>
      </div>
    )
  }

  return (
    <div className="border-t border-line bg-surface px-3 py-3 safe-bottom sm:px-5">
      {replyTo && (
        <div className="mb-2 flex items-center gap-2 rounded-xl border-l-2 border-brand bg-brand/5 px-3 py-2">
          <div className="min-w-0 flex-1">
            <span className="block text-[11px] font-semibold text-brand">
              {t('chat.replyingTo', { name: replyTo.senderId === me?.id ? t('chat.you') : users.find((user) => user.id === replyTo.senderId)?.displayName ?? t('common.unknownUser') })}
            </span>
            <span className="block truncate text-xs text-muted">{replyTo.body || t('chat.voiceNote')}</span>
          </div>
          <button type="button" className="icon-btn" onClick={onCancelReply} aria-label={t('chat.cancelReply')}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {draft && (
        <div className="mb-2 flex items-center gap-3 rounded-xl border border-line bg-panel p-2">
          {draft.kind === 'image' && <img src={draft.attachment?.url} alt="" className="h-12 w-12 rounded-lg object-cover" />}
          {draft.kind === 'location' && (
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-brand/10 text-brand">
              <MapPin className="h-5 w-5" />
            </span>
          )}
          {draft.kind !== 'image' && draft.kind !== 'location' && (
            <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-brand/10 text-xl">
              {draft.kind === 'video' ? '🎬' : draft.kind === 'audio' ? '🎙️' : '📎'}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold">
              {draft.location?.label ?? draft.attachment?.name ?? t('chat.image')}
            </span>
            <span className="block text-[10px] text-muted">
              {draft.kind === 'audio'
                ? formatDuration(draft.duration ?? 0)
                : draft.kind === 'location'
                  ? t(draft.location?.live ? 'location.liveMessage' : 'location.message')
                  : t(`chat.${draft.kind}`)}
            </span>
          </div>
          {attachedFile && (
            <button
              type="button"
              className="icon-btn text-brand"
              title={t('chat.pdfEdit')}
              aria-label={t('chat.pdfEdit')}
              onClick={() => {
                setPdfFiles([attachedFile])
                setPdfOpen(true)
              }}
            >
              <FileText className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            onClick={() => {
              setDraft(null)
              setAttachedFile(null)
            }}
            aria-label={t('common.remove')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {emojiOpen && (
        <div className="mb-2 rounded-2xl border border-line bg-surface p-2 shadow-card">
          <div className="mb-2 flex items-center gap-2">
            <p className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-muted">{t('chat.emojiPack')}</p>
            {activeEmojiPack && (
              <input
                className="input h-8 min-w-0 flex-1 px-2 py-1 text-xs"
                value={emojiQuery}
                onChange={(event) => {
                  setEmojiQuery(event.target.value)
                  setEmojiLimit(80)
                }}
                placeholder={t('chat.emojiSearch')}
                aria-label={t('chat.emojiSearch')}
              />
            )}
            <button
              type="button"
              className="icon-btn ml-auto h-8 w-8 shrink-0"
              onClick={() => setEmojiOpen(false)}
              aria-label={t('common.close')}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mb-2 flex gap-1 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => {
                setEmojiPack('unicode')
                setEmojiQuery('')
                setEmojiLimit(80)
              }}
              className={cn(
                'shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold transition',
                emojiPack === 'unicode' ? 'bg-brand text-white' : 'bg-hoverbg text-muted hover:text-brand',
              )}
            >
              {t('chat.emojiStandard')}
            </button>
            {CUSTOM_EMOJI_PACKS.map((pack) => (
              <button
                key={pack.id}
                type="button"
                onClick={() => {
                  setEmojiPack(pack.id)
                  setEmojiQuery('')
                  setEmojiLimit(80)
                }}
                className={cn(
                  'shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold transition',
                  emojiPack === pack.id ? 'bg-brand text-white' : 'bg-hoverbg text-muted hover:text-brand',
                )}
              >
                {pack.label}
                <span className={cn('ml-1 text-[9px]', emojiPack === pack.id ? 'text-white/70' : 'text-muted')}>
                  {pack.emojis.length}
                </span>
              </button>
            ))}
          </div>
          {activeEmojiPack ? (
            <>
              {visibleCustomEmojis.length > 0 ? (
                <div className="grid max-h-60 grid-cols-8 gap-1 overflow-y-auto pr-1 sm:grid-cols-10">
                  {visibleCustomEmojis.map((emoji) => (
                    <button
                      key={emoji.token}
                      type="button"
                      className="flex aspect-square min-w-0 items-center justify-center rounded-lg p-1 transition hover:bg-hoverbg"
                      onClick={() => insertEmoji(emoji.token)}
                      title={`${emoji.name} · ${emoji.packLabel}`}
                      aria-label={`${emoji.name} (${emoji.packLabel})`}
                    >
                      <img src={emoji.src} alt="" className="h-8 w-8 object-contain" loading="lazy" draggable={false} />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="px-2 py-4 text-center text-xs text-muted">{t('chat.emojiEmpty')}</p>
              )}
              {customEmojiResults.length > visibleCustomEmojis.length && (
                <button
                  type="button"
                  className="mt-2 w-full rounded-lg bg-hoverbg px-2 py-1.5 text-[11px] font-semibold text-brand transition hover:bg-hoverbg/80"
                  onClick={() => setEmojiLimit((limit) => limit + 80)}
                >
                  {t('common.more')} ({customEmojiResults.length - visibleCustomEmojis.length})
                </button>
              )}
            </>
          ) : (
            <div className="grid grid-cols-10 gap-1">
              {EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="rounded-lg p-1 text-xl transition hover:bg-hoverbg"
                  onClick={() => insertEmoji(emoji)}
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {!canSend ? (
        <div className="rounded-xl bg-hoverbg px-4 py-3 text-center text-xs text-muted">{t('chat.cannotSend')}</div>
      ) : (
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            className="icon-btn shrink-0 text-brand"
            onClick={() => cameraImageRef.current?.click()}
            title={t('chat.camera')}
            aria-label={t('chat.camera')}
          >
            <Camera className="h-5 w-5" />
          </button>
          <div className="relative shrink-0">
            <input ref={fileRef} type="file" className="hidden" onChange={(event) => attachFile(event)} accept={acceptAttribute(settings)} />
            <input ref={pdfSourceRef} type="file" className="hidden" multiple accept="image/*,.pdf" onChange={pickPdfFiles} />
            <input
              ref={cameraImageRef}
              type="file"
              className="hidden"
              accept="image/*"
              capture="environment"
              onChange={(event) => void attachFile(event)}
            />
            <input
              ref={cameraVideoRef}
              type="file"
              className="hidden"
              accept="video/*"
              capture="environment"
              onChange={(event) => void attachFile(event)}
            />
            <button
              type="button"
              className={cn('icon-btn shrink-0', attachOpen && 'text-brand')}
              onClick={() => {
                setAttachOpen((open) => !open)
                setEmojiOpen(false)
              }}
              aria-label={t('chat.attachmentMenu')}
            >
              <Paperclip className="h-5 w-5" />
            </button>
            {attachOpen && (
              <>
                <button type="button" className="fixed inset-0 z-10 cursor-default" onClick={() => setAttachOpen(false)} aria-label={t('common.close')} />
                <div className="absolute bottom-12 left-0 z-20 w-60 rounded-2xl border border-line bg-surface p-2 shadow-card animate-slide-up">
                  <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-muted">{t('chat.attachmentMenu')}</p>
                  <button
                    type="button"
                    className="btn-ghost w-full justify-start"
                    onClick={() => {
                      setAttachOpen(false)
                      fileRef.current?.click()
                    }}
                  >
                    <Paperclip className="h-4 w-4" />
                    {t('chat.attachFile')}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost w-full justify-start"
                    onClick={() => {
                      setAttachOpen(false)
                      cameraImageRef.current?.click()
                    }}
                  >
                    <Camera className="h-4 w-4" />
                    {t('chat.cameraPhoto')}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost w-full justify-start"
                    onClick={() => {
                      setAttachOpen(false)
                      cameraVideoRef.current?.click()
                    }}
                  >
                    <Video className="h-4 w-4" />
                    {t('chat.cameraVideo')}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost w-full justify-start"
                    onClick={() => pdfSourceRef.current?.click()}
                  >
                    <FileText className="h-4 w-4" />
                    {t('chat.pdfEdit')}
                  </button>
                  <button type="button" disabled={sendingLocation || !settings.allowLocation} className="btn-ghost w-full justify-start disabled:opacity-40" onClick={() => void shareLocation(false)}>
                    <MapPin className="h-4 w-4" />
                    {t('location.send')}
                  </button>
                  <div className="flex items-center gap-1 px-1">
                    <button type="button" disabled={sendingLocation || !settings.allowLiveLocation} className="btn-ghost min-w-0 flex-1 justify-start disabled:opacity-40" onClick={() => void shareLocation(true)}>
                      <Radio className="h-4 w-4 shrink-0" />
                      <span className="truncate">{t('location.sendLive')}</span>
                    </button>
                    <select
                      className="input w-16 px-1 py-1 text-[11px]"
                      value={liveMinutes}
                      onChange={(event) => setLiveMinutes(Number(event.target.value))}
                      aria-label={t('location.duration')}
                    >
                      {[15, 60, 120].map((minutes) => (
                        <option key={minutes} value={minutes}>
                          {t('location.minutes', { count: minutes })}
                        </option>
                      ))}
                    </select>
                  </div>
                  {sendingLocation && <p className="px-2 pt-1 text-[10px] text-muted">{t('common.loading')}</p>}
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            className={cn('icon-btn shrink-0', emojiOpen && 'text-brand')}
            onClick={() => {
              setEmojiOpen((open) => !open)
              setAttachOpen(false)
            }}
            aria-label={t('chat.emoji')}
          >
            <Smile className="h-5 w-5" />
          </button>
          <textarea
            ref={textRef}
            className="input max-h-28 min-h-[42px] flex-1 resize-none py-2.5 leading-6"
            rows={1}
            value={text}
            onChange={(event) => {
              setText(event.target.value)
              setTyping(conversationId, event.target.value.length > 0)
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void submit()
              }
            }}
            placeholder={draft && (draft.kind === 'image' || draft.kind === 'video') ? t('chat.captionHint') : t('chat.typeMessage')}
          />
          <button
            type="button"
            disabled={sending}
            onClick={() => requestMic('dictate')}
            className="flex h-10 shrink-0 items-center gap-1 rounded-xl border border-line px-2 text-sm transition hover:bg-hoverbg disabled:opacity-40"
            title={t('translate.dictate')}
            aria-label={t('translate.dictate')}
          >
            <span aria-hidden>🗣️</span>
          </button>
          {text.trim() || draft ? (
            <button type="button" disabled={sending} onClick={() => void submit()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white transition hover:bg-brand-hover disabled:opacity-50" aria-label={t('common.send')}>
              <Send className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              disabled={!settings.allowVoiceNotes || sending}
              onClick={() => requestMic('record')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white transition hover:bg-brand-hover disabled:opacity-40"
              aria-label={t('chat.recordVoice')}
              title={t('chat.recordingHint')}
            >
              <Mic className="h-5 w-5" />
            </button>
          )}
        </div>
      )}

      <PdfEditor
        open={pdfOpen}
        files={pdfFiles}
        onClose={() => setPdfOpen(false)}
        onSend={sendPdf}
      />

      {micError && (
        <div className="mx-4 mb-2 rounded-xl border border-rose-500/30 bg-rose-500/5 px-3 py-2 text-[11px] leading-relaxed text-rose-500">
          <div className="flex items-center justify-between gap-2">
            <b>{t('errors.micDiagnostic')}</b>
            <button type="button" onClick={() => setMicError('')} aria-label={t('common.close')}>✕</button>
          </div>
          <p className="mt-1 break-all font-mono">{micError}</p>
        </div>
      )}

      {micPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-5" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-2xl bg-surface p-5 shadow-card">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-brand/10 text-xl">🎤</div>
            <h3 className="text-base font-bold">{t('translate.micTitle')}</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{t('translate.micBody')}</p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setMicPrompt(null)}>{t('translate.micCancel')}</button>
              <button type="button" className="btn-primary" onClick={() => void confirmMic()}>{t('translate.micAllow')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
