import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bluetooth, Camera, Check, MessageCircle, Mic, MicOff, Pause, PhoneIncoming, PhoneOff, Play, ScreenShare, ScreenShareOff, Search, UserPlus, Video, VideoOff, Volume2, VolumeX, X } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { useCall } from '../lib/CallContext'
import { setSpeakerphone } from '../lib/permissions'
import type { AppUser, CallParticipant } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { useToast } from './Toast'

function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`
}

export function CallOverlay() {
  const { t } = useTranslation()
  const { me, users, conversations, isBlocked, addMember, getPeerStatus } = useApp()
  const { show } = useToast()
  const {
    call,
    addCallParticipants,
    localStream,
    remoteStreams,
    muted,
    videoEnabled,
    speakerEnabled,
    elapsed,
    error,
    acceptCall,
    declineCall,
    endCall,
    toggleMute,
    toggleVideo,
    toggleSpeaker,
    held,
    toggleHold,
    flipCamera,
    audioDevices,
    audioDeviceId,
    selectAudioDevice,
    clearError,
    screenSharing,
    screenStream,
    startScreenShare,
    stopScreenShare,
  } = useCall()
  const localVideoRef = useRef<HTMLVideoElement | null>(null)
  const remoteVideoRefs = useRef<Record<string, HTMLVideoElement | null>>({})
  const remoteAudioRefs = useRef<Record<string, HTMLAudioElement | null>>({})
  const [addOpen, setAddOpen] = useState(false)
  const [btOpen, setBtOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [addToChat, setAddToChat] = useState(true)
  const [adding, setAdding] = useState(false)

  const candidates = useMemo<AppUser[]>(() => {
    if (!call) return []
    const conversation = conversations.find((item) => item.id === call.conversationId)
    const inCall = new Set(call.participants.map((participant) => participant.id))
    // Birebir arama veya arama bağlantısı: tüm kayıtlı kişilerden katılımcı eklenebilir.
    if (!conversation || !conversation.isGroup) {
      return users.filter(
        (user) =>
          user.id !== me?.id &&
          !inCall.has(user.id) &&
          !isBlocked(user.id) &&
          user.displayName.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      )
    }
    return users.filter(
      (user) =>
        conversation.memberIds.includes(user.id) &&
        user.id !== me?.id &&
        !inCall.has(user.id) &&
        !isBlocked(user.id) &&
        user.displayName.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
    )
  }, [call, conversations, isBlocked, me?.id, query, users])

  useEffect(() => {
    if (!call) {
      setAddOpen(false)
      setSelected([])
      setQuery('')
    }
  }, [call])

  useEffect(() => {
    const element = localVideoRef.current
    if (element) {
      element.srcObject = screenStream ?? localStream
      void element.play().catch(() => undefined)
    }
  }, [localStream, screenStream, screenSharing, call?.participants])

  useEffect(() => {
    Object.entries(remoteVideoRefs.current).forEach(([id, element]) => {
      if (!element) return
      element.srcObject = remoteStreams[id] ?? null
      element.muted = false
      void element.play().catch(() => undefined)
    })
    // Sesli aramada video kutusu olmadığından uzak akış için ayrı <audio> gerekir.
    Object.entries(remoteAudioRefs.current).forEach(([id, element]) => {
      if (!element) return
      element.srcObject = remoteStreams[id] ?? null
      element.muted = false
      element.volume = 1
      void element.play().catch(() => undefined)
    })
  }, [remoteStreams, call?.participants])

  useEffect(() => {
    if (call?.status === 'active') void setSpeakerphone(speakerEnabled)
  }, [call?.status, speakerEnabled])

  const attachRemoteAudio = (id: string, element: HTMLAudioElement | null) => {
    if (!element) return
    remoteAudioRefs.current[id] = element
    const stream = remoteStreams[id]
    if (stream && element.srcObject !== stream) {
      element.srcObject = stream
      element.muted = false
      element.volume = 1
    }
    void element.play().catch(() => undefined)
  }

  if (!call) {
    if (!error) return null
    return (
      <div className="fixed bottom-4 left-1/2 z-[80] flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-rose-500/40 bg-surface px-4 py-3 text-sm shadow-card">
        <span className="text-rose-500">
          {t(`callErrors.${error}`, { defaultValue: t(`call.${error}`, { defaultValue: error }) })}
        </span>
        <button type="button" className="icon-btn" onClick={clearError} aria-label={t('common.close')}>
          <X className="h-4 w-4" />
        </button>
      </div>
    )
  }

  const incoming = call.status === 'incoming'
  const ringing = call.status === 'ringing'
  const outgoing = call.status === 'outgoing' || ringing
  const caller = call.participants.find((participant) => participant.id === call.initiatorId)
  const selfId = me?.id ?? ''

  const statusLabel = incoming
    ? t(call.kind === 'video' ? 'call.incomingVideo' : 'call.incomingAudio')
    : ringing
      ? t('call.ringing')
      : outgoing
        ? t('call.calling')
        : t('call.connected')

  const renderTile = (participant: CallParticipant) => {
    const isSelf = participant.id === selfId
    const stream = isSelf ? (screenStream ?? localStream) : remoteStreams[participant.id]
    const sharing = Boolean(participant.screenSharing) || (isSelf && screenSharing)
    const hasVideo = (call.kind === 'video' || sharing) && Boolean(stream?.getVideoTracks?.().length)
    const connected = participant.connection === 'connected'
    // Karşı taraf çevrimdışıysa FCM ile uyandırılıyor olabilir; kullanıcıya
    // "bağlanıyor" yerine gerçek durumu göster (çağrı donmuş gibi görünmesin).
    const peerPresence = isSelf ? null : getPeerStatus(participant.id)
    const waking = Boolean(peerPresence && !peerPresence.online && peerPresence.pushReady)
    const offlineNoPush = Boolean(peerPresence && !peerPresence.online && !peerPresence.pushReady)
    return (
      <div
        key={participant.id}
        className={cn(
          'relative flex min-h-[170px] items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#0F6277]/80 sm:min-h-[220px]',
          connected && 'ring-1 ring-brand/40',
        )}
      >
        {hasVideo ? (
          <video
            ref={(element) => {
              if (isSelf) localVideoRef.current = element
              else remoteVideoRefs.current[participant.id] = element
            }}
            autoPlay
            playsInline
            muted
            onCanPlay={() => {
              const element = isSelf ? localVideoRef.current : remoteVideoRefs.current[participant.id]
              if (element) void element.play().catch(() => undefined)
            }}
            className={cn('h-full w-full', sharing ? 'bg-black object-contain' : 'object-cover')}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 px-3 text-center">
            <Avatar src={participant.avatarUrl} name={participant.name} size="xl" online={connected} />
            <span className="max-w-[150px] truncate text-sm font-semibold text-white">
              {isSelf ? `${participant.name} (${t('chat.you')})` : participant.name}
            </span>
            <span className="text-[11px] text-white/60">
              {participant.onHold
                ? t('call.held')
                : participant.muted
                  ? t('call.muted')
                  : participant.connection === 'connected'
                    ? t('call.connected')
                    : participant.connection === 'declined'
                      ? t('call.declined')
                      : waking
                        ? t('call.waking', { defaultValue: 'Uyandırılıyor · Bildirim gönderildi…' })
                        : offlineNoPush
                          ? t('call.offline', { defaultValue: 'Çevrimdışı' })
                          : t('call.connecting')}
            </span>
          </div>
        )}
        {hasVideo && (
          <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/50 px-2.5 py-1 text-[11px] text-white">
            {participant.muted && <MicOff className="h-3 w-3" />}
            {sharing && <ScreenShare className="h-3 w-3" />}
            {isSelf ? `${participant.name} (${t('chat.you')})` : participant.name}
          </div>
        )}
        {!hasVideo && sharing && (
          <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[10px] font-semibold text-white">
            <ScreenShare className="h-3 w-3" /> {t('kx.call.sharing')}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-[70] flex flex-col bg-gradient-to-b from-[#167F98] via-[#167F98] to-[#0B4D5E] text-white">
      <header className="safe-top flex items-center gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-gradient font-black">K</div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold sm:text-base">
            {incoming ? caller?.name ?? t('common.unknownUser') : call.isGroup ? t('call.groupTitle') : t(call.kind === 'video' ? 'call.videoTitle' : 'call.audioTitle')}
          </h2>
          <p className="truncate text-xs text-white/60">{users.find((u) => u.id === caller?.id)?.phone ?? ''}</p>
          <p className="flex items-center gap-1.5 text-xs text-white/60">
            {incoming && <PhoneIncoming className="h-3.5 w-3.5" />}
            {statusLabel}
            {call.status === 'active' && <span className="tabular-nums">· {clock(elapsed)}</span>}
          </p>
        </div>
        {call.isGroup && (
          <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px]">{call.participants.length} {t('common.members')}</span>
        )}
        {!incoming && call.status === 'active' && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="flex items-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/20 px-3 py-1.5 text-xs font-medium text-white transition"
            aria-label={t('call.addParticipant')}
            title={t('call.addParticipant')}
          >
            <UserPlus className="h-4 w-4" />
            <span>Ekle</span>
          </button>
        )}
      </header>

      {incoming ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 pb-10 text-center">
          <Avatar src={caller?.avatarUrl} name={caller?.name ?? 'K'} size="3xl" />
          <h3 className="mt-5 text-2xl font-bold">{caller?.name ?? t('common.unknownUser')}</h3>
          <p className="mt-1 text-sm text-white/60">{users.find((u) => u.id === caller?.id)?.phone ?? ''}</p>
          <p className="mt-2 text-sm text-white/60">{t('call.incomingDesc')}</p>
          {/* Kısayollar: Sessize Al / Hatırlat ve Hızlı Mesajla Yanıtla */}
          <div className="mt-8 flex items-center gap-4">
            <button
              type="button"
              className="flex flex-col items-center gap-1.5 text-white/70 transition hover:text-white"
              aria-label="snooze"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
                <VolumeX className="h-5 w-5" />
              </span>
              <span className="text-[10px]">{t('call.mute')}</span>
            </button>
            <button
              type="button"
              className="flex flex-col items-center gap-1.5 text-white/70 transition hover:text-white"
              aria-label="quick-reply"
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/10">
                <MessageCircle className="h-5 w-5" />
              </span>
              <span className="text-[10px]">{t('call.quickReply')}</span>
            </button>
          </div>
          <div className="mt-8 flex items-center gap-7">
            <button
              type="button"
              onClick={() => void declineCall()}
              className="flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-full bg-[#EF4444] text-white shadow-lg transition hover:bg-[#DC2626]"
              aria-label={t('call.decline')}
            >
              <PhoneOff className="h-6 w-6" />
              <span className="text-[9px]">{t('call.decline')}</span>
            </button>
            <button
              type="button"
              onClick={() => void acceptCall()}
              className="flex h-16 w-16 flex-col items-center justify-center gap-1 rounded-full bg-[#22C55E] text-white shadow-lg transition hover:bg-[#16A34A]"
              aria-label={t('call.accept')}
            >
              {call.kind === 'video' ? <Video className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
              <span className="text-[9px]">{t('call.accept')}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className={cn('grid flex-1 gap-3 overflow-y-auto p-3 sm:p-5', call.participants.length > 2 ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-1 sm:grid-cols-2', call.isGroup && call.participants.length >= 4 ? 'pb-36' : '')}>
            {call.participants.map(renderTile)}
          </div>
          {Object.keys(remoteStreams).map((id) => (
            <audio
              key={id}
              ref={(element) => attachRemoteAudio(id, element)}
              autoPlay
              playsInline
              onCanPlay={() => {
                const element = remoteAudioRefs.current[id]
                if (element) void element.play().catch(() => undefined)
              }}
            />
          ))}
          {held && (
            <div className="mx-3 mt-3 flex items-center justify-center gap-2 rounded-xl bg-brand/20 px-3 py-2 text-xs font-semibold text-white">
              <Pause className="h-4 w-4" />
              {t('call.heldBanner')}
            </div>
          )}
          <footer className="safe-bottom flex flex-col items-center gap-2 border-t border-white/10 bg-[#0B4D5E]/60 px-4 py-3 pb-safe">
            {/* Gelen arama: Kabul / Reddet — her zaman görünür, sabit konum */}
            {incoming && (
              <div className="w-full max-w-[520px] flex items-center justify-center">
                <div className="flex items-center gap-4 rounded-2xl bg-white/5 border border-white/10 px-6 py-4 shadow-xl backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={() => void acceptCall()}
                    className="flex flex-col items-center gap-1.5 text-white transition hover:text-white"
                    aria-label={t('call.accept')}
                    title={t('call.accept')}
                  >
                    <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#22C55E] shadow-lg">
                      {call.kind === 'video' ? <Video className="h-7 w-7" /> : <Mic className="h-7 w-7" />}
                    </span>
                    <span className="text-[10px] font-medium">{t('call.accept')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void declineCall()}
                    className="flex flex-col items-center gap-1.5 text-white transition hover:text-white"
                    aria-label={t('call.decline')}
                    title={t('call.decline')}
                  >
                    <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#EF4444] shadow-lg">
                      <PhoneOff className="h-7 w-7" />
                    </span>
                    <span className="text-[10px] font-medium">{t('call.decline')}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Aktif / Giden arama: 2 satır × 4 sütun kompakt ızgara */}
            {!incoming && (
              <div className="w-full max-w-[520px] flex items-center justify-center">
                <div className="w-full rounded-2xl bg-white/5 border border-white/10 p-3 shadow-xl backdrop-blur-sm">
                  {/* Satır 1: Bluetooth, Çevir (video), Hoparlör, Paylaş */}
                  <div className="grid grid-cols-4 gap-2 mb-2">
                    <CallControlBtn
                      icon={<Bluetooth className="h-5 w-5" />}
                      label="Bluetooth"
                      active={audioDeviceId >= 0 || btOpen}
                      onClick={() => setBtOpen(true)}
                      ariaLabel={t('call.bluetooth')}
                      title={t('call.bluetooth')}
                    />
                    {call.kind === 'video' && (
                      <CallControlBtn
                        icon={<Camera className="h-5 w-5" />}
                        label="Çevir"
                        disabled={!videoEnabled}
                        onClick={flipCamera}
                        ariaLabel={t('call.flipCamera')}
                        title={t('call.flipCamera')}
                      />
                    )}
                    {call.kind !== 'video' && <div aria-hidden="true" />} {/* boşluk koru */}
                    <CallControlBtn
                      icon={speakerEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                      label="Hoparlör"
                      active={speakerEnabled}
                      onClick={toggleSpeaker}
                      ariaLabel={t('call.speaker')}
                      title={t('call.speaker')}
                    />
                    <CallControlBtn
                      icon={screenSharing ? <ScreenShareOff className="h-5 w-5" /> : <ScreenShare className="h-5 w-5" />}
                      label={screenSharing ? 'Paylaşımı Durdur' : 'Ekran Paylaş'}
                      active={screenSharing}
                      onClick={() => (screenSharing ? stopScreenShare() : void startScreenShare())}
                      ariaLabel={screenSharing ? t('kx.call.stopShare') : t('kx.call.shareScreen')}
                      title={screenSharing ? t('kx.call.stopShare') : t('kx.call.shareScreen')}
                    />
                  </div>

                  {/* Satır 2: Mikrofon, Kamera (video), Duraklat, Bitir (kırmızı, sabit sağ) */}
                  <div className="grid grid-cols-4 gap-2">
                    <CallControlBtn
                      icon={muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                      label={muted ? 'Mikrofon Aç' : 'Mikrofon Kapat'}
                      active={muted}
                      onClick={toggleMute}
                      ariaLabel={t('call.mute')}
                      title={muted ? t('call.unmute') : t('call.mute')}
                    />
                    {call.kind === 'video' ? (
                      <CallControlBtn
                        icon={videoEnabled ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
                        label={videoEnabled ? 'Kamera Kapat' : 'Kamera Aç'}
                        active={!videoEnabled}
                        onClick={toggleVideo}
                        ariaLabel={t('call.camera')}
                        title={videoEnabled ? t('call.videoOff') : t('call.videoOn')}
                      />
                    ) : (
                      <>
                        <div aria-hidden="true" />
                        {/* boşluk koru */}
                      </>
                    )}
                    <CallControlBtn
                      icon={held ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
                      label={held ? 'Devam Et' : 'Duraklat'}
                      active={held}
                      onClick={toggleHold}
                      ariaLabel={t('call.hold')}
                      title={held ? t('call.resume') : t('call.hold')}
                    />
                    <CallControlBtn
                      icon={<PhoneOff className="h-5 w-5" />}
                      label="Bitir"
                      variant="danger"
                      onClick={() => void endCall()}
                      ariaLabel={t('call.end')}
                      title={t('call.end')}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* "Bağlanıyor..." kart içinde zaten var; ikinci satır kaldırıldı */}
          </footer>

          {addOpen && (
            <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onMouseDown={() => setAddOpen(false)}>
              <div
                className="max-h-[88vh] w-full overflow-hidden rounded-t-3xl border border-line bg-surface text-ink shadow-2xl sm:max-w-md sm:rounded-3xl"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-line px-5 py-4">
                  <h3 className="text-base font-bold">{t('call.addParticipantTitle')}</h3>
                  <button type="button" className="icon-btn" onClick={() => setAddOpen(false)} aria-label={t('common.close')}>
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
                  <div className="relative mb-3">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                    <input
                      className="input pl-9"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder={t('common.search')}
                      autoFocus
                    />
                  </div>
                  {selected.length > 0 && (
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {selected.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setSelected((previous) => previous.filter((item) => item !== id))}
                          className="flex items-center gap-1 rounded-full bg-brand/10 px-2.5 py-1 text-xs font-medium text-brand"
                        >
                          {users.find((user) => user.id === id)?.displayName ?? id}
                          <span className="leading-none">×</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {candidates.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted">{t('call.noCandidates')}</p>
                  ) : (
                    <div className="space-y-1">
                      {candidates.map((user) => {
                        const active = selected.includes(user.id)
                        return (
                          <button
                            key={user.id}
                            type="button"
                            onClick={() => setSelected((previous) => (active ? previous.filter((id) => id !== user.id) : [...previous, user.id]))}
                            className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-hoverbg"
                          >
                            <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
                            <span className="min-w-0 flex-1 truncate text-sm font-medium">{user.displayName}</span>
                            <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', active ? 'border-brand bg-brand text-white' : 'border-line text-muted')}>
                              {active && <Check className="h-3 w-3" />}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>
                <div className="border-t border-line px-5 py-4">
                  {conversations.find((item) => item.id === call.conversationId)?.isGroup && (
                    <label className="mb-3 flex items-center gap-2 text-xs text-muted">
                      <input type="checkbox" checked={addToChat} onChange={(event) => setAddToChat(event.target.checked)} />
                      {t('call.addToChat')}
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={adding || selected.length === 0}
                    onClick={() => {
                      setAdding(true)
                      void addCallParticipants(selected)
                        .then(async () => {
                          if (addToChat && conversations.find((item) => item.id === call?.conversationId)?.isGroup) {
                            await Promise.all(selected.map((id) => addMember(call.conversationId, id).catch(() => undefined)))
                          }
                          show(t('call.participantAdded', { name: selected.map((id) => users.find((user) => user.id === id)?.displayName ?? id).join(', ') }))
                          setAddOpen(false)
                          setSelected([])
                        })
                        .catch(() => show(t('call.inviteFailed'), 'error'))
                        .finally(() => setAdding(false))
                    }}
                    className="btn-primary w-full"
                  >
                    <UserPlus className="h-4 w-4" />
                    {adding ? t('common.loading') : t('call.addParticipant')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {btOpen && (
            <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4" onMouseDown={() => setBtOpen(false)}>
              <div
                className="max-h-[88vh] w-full overflow-hidden rounded-t-3xl border border-line bg-surface text-ink shadow-2xl sm:max-w-md sm:rounded-3xl"
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between border-b border-line px-5 py-4">
                  <h3 className="flex items-center gap-2 text-base font-bold">
                    <Bluetooth className="h-5 w-5 text-brand" />
                    {t('call.bluetoothTitle')}
                  </h3>
                  <button type="button" className="icon-btn" onClick={() => setBtOpen(false)} aria-label={t('common.close')}>
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
                  <p className="mb-3 text-xs leading-5 text-muted">{t('call.bluetoothHint')}</p>
                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        selectAudioDevice(-1)
                        setBtOpen(false)
                      }}
                      className={cn('flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-hoverbg', audioDeviceId === -1 && 'bg-brand/10 ring-1 ring-brand/40')}
                    >
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 text-brand">
                        <Volume2 className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{t('call.audioAuto')}</span>
                        <span className="block text-[11px] text-muted">{t('call.audioAutoHint')}</span>
                      </span>
                      {audioDeviceId === -1 && <Check className="h-4 w-4 text-brand" />}
                    </button>
                    {audioDevices.length === 0 ? (
                      <p className="py-6 text-center text-sm text-muted">{t('call.noBluetoothDevices')}</p>
                    ) : (
                      audioDevices.map((device) => (
                        <button
                          key={device.id}
                          type="button"
                          onClick={() => {
                            selectAudioDevice(device.id)
                            setBtOpen(false)
                          }}
                          className={cn('flex w-full items-center gap-3 rounded-xl p-3 text-left transition hover:bg-hoverbg', audioDeviceId === device.id && 'bg-brand/10 ring-1 ring-brand/40')}
                        >
                          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 text-brand">
                            {device.isBluetooth ? <Bluetooth className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{device.name}</span>
                            <span className="block text-[11px] capitalize text-muted">
                              {device.isBluetooth
                                ? device.kind === 'bluetooth_a2dp'
                                  ? t('call.btA2dp')
                                  : t('call.btSco')
                                : t('call.wiredDevice')}
                            </span>
                          </span>
                          {audioDeviceId === device.id && <Check className="h-4 w-4 text-brand" />}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}

interface CallControlBtnProps {
  icon: React.ReactNode
  label: string
  active?: boolean
  disabled?: boolean
  variant?: 'default' | 'danger'
  onClick: () => void
  ariaLabel: string
  title?: string
}

function CallControlBtn({ icon, label, active, disabled, variant = 'default', onClick, ariaLabel, title }: CallControlBtnProps) {
  const baseBg = variant === 'danger' ? 'bg-[#EF4444] hover:bg-[#DC2626]' : 'bg-white/10 hover:bg-white/20'
  const activeBg = variant === 'danger' ? 'bg-[#EF4444]' : 'bg-brand'
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex flex-col items-center gap-0.5 text-white transition disabled:opacity-30',
        active ? activeBg : baseBg
      )}
      aria-label={ariaLabel}
      title={title ?? label}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full">
        {icon}
      </span>
      <span className="text-[9px] text-white/80 leading-none truncate max-w-[72px]">{label}</span>
    </button>
  )
}