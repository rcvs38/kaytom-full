import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import {
  startIncomingRingtone,
  startRingbackTone,
  stopIncomingRingtone,
  stopRingbackTone,
} from './notifications'
import {
  acquireCallLocks,
  ensureCallPermissions,
  getBluetoothDevices,
  hideIncomingCallNotification,
  onAudioDeviceChanged,
  releaseCallLocks,
  setAudioDevice,
  setCallAudio,
  setSpeakerphone,
  showIncomingCallNotification,
  startCallService,
  stopCallService,
  type AudioOutputDevice,
} from './permissions'
import { isPushAvailable } from './pushNotifications'
import { backendKind, supabase } from './supabase'
import { isRelayActive, relaySignal } from './signaling'
import {
  getIceServers,
  getRtcConfiguration,
  isInternetSignalingActive,
  sendInternetSignal,
  startInternetSignaling,
  stopInternetSignaling,
  updateInternetIdentity,
} from './internetSignaling'
import { emitIceDiagnostic, refreshIceServers } from './iceConfig'
import { NETWORK_CHANGE_EVENT, startNetworkEvents } from './networkInfo'
import { getOwnPhone, OWN_PHONE_EVENT } from './ownPhone'
import { recordDiagnostic } from './diagnostics'
import { getActiveTomkayServerUrl, getTomkayStatus, lookupTomkayPeers, sendTomkayPayload } from './tomkayRelay'
import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'
import { canonicalPeerPhone, resolvePeerPhone, samePhone } from './peerTargets'
import { loadCallHistory, persistCallHistory, type CallLogEntry } from './callHistory'
import { uuid } from './utils'
import { useApp } from './AppContext'
import { ensureLocalContactUser } from './localBackend'
import { isContactPhone } from './kx/env'
import { getKxPrefs } from './kx/prefs'
import { isOwnActiveCallLink, noteLinkJoin, type CallLinkInfo } from './kx/callLinks'
import type { ActiveCall, CallKind, CallParticipant } from './types'

type SignalKind = 'invite' | 'ringing' | 'join' | 'offer' | 'answer' | 'ice' | 'end' | 'decline' | 'peer' | 'state'

interface SignalPayload {
  callId: string
  conversationId?: string
  kind?: CallKind
  isGroup?: boolean
  participants?: CallParticipant[]
  sdp?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
  candidates?: RTCIceCandidateInit[]
  peerId?: string
  offererId?: string
  /** Davet edilen tarafın arama kanalını doğrudan numaradan türetebilmesi için. */
  phone?: string
  /** Arama bağlantısıyla katılan kişinin görünen adı. */
  callerName?: string
  /** Ekran paylaşımı durumu (`state` sinyali). */
  screen?: boolean
  /** Duraklatma durumu (`state` sinyali). */
  hold?: boolean
}

interface SignalRow {
  id: string
  call_id: string
  sender_id: string
  receiver_id: string
  kind: SignalKind
  payload: SignalPayload
  created_at: string
}

interface PendingInvite {
  receiverId: string
  receiverPhone: string
  row: SignalRow
}

/**
 * Bazı WebView/sürücü birleşimlerinde `getUserMedia` ne izin verir ne reddeder;
 * çağrı sonsuza kadar "Arıyor..." ekranında kalıyordu. Bu üst sınır aşılırsa
 * arama iptal edilip kullanıcıya net bir hata gösterilir.
 */
const MEDIA_START_TIMEOUT_MS = 20_000

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('media_timeout')), ms)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        window.clearTimeout(timer)
        reject(error)
      },
    )
  })
}

interface CallContextValue {
  call: ActiveCall | null
  localStream: MediaStream | null
  remoteStreams: Record<string, MediaStream>
  muted: boolean
  videoEnabled: boolean
  speakerEnabled: boolean
  elapsed: number
  error: string | null
  startCall: (conversationId: string, kind: CallKind) => Promise<void>
  /** Rehber kişisinden, sohbet oluşturmadan doğrudan arama başlatır. */
  startDirectCall: (userId: string, kind: CallKind, name?: string, phone?: string) => Promise<void>
  /** Aktif grup aramasına yeni katılımcılar davet eder. */
  addCallParticipants: (userIds: string[]) => Promise<void>
  /** Aramada ekran paylaşımı (masaüstü + destekleyen WebView'lar). */
  screenSharing: boolean
  screenStream: MediaStream | null
  screenShareSupported: boolean
  startScreenShare: () => Promise<void>
  stopScreenShare: () => void
  /** Kendi arama bağlantımın odasını açar; bağlantıyla katılanları bekler. */
  hostLinkCall: (id: string, kind: CallKind, title: string) => Promise<void>
  /** Başkasının arama bağlantısıyla odaya katılır. */
  joinLinkCall: (info: CallLinkInfo) => Promise<void>
  acceptCall: () => Promise<void>
  declineCall: () => void
  endCall: () => void
  toggleMute: () => void
  toggleVideo: () => void
  toggleSpeaker: () => void
  /** Görüşmeyi duraklatır/devam ettirir (ses+video karşı tarafa geçici durdurulur). */
  held: boolean
  toggleHold: () => void
  /** Ön/arka kamera çevirme. */
  flipCamera: () => void
  /** Bağlı Bluetooth/kablolu ses çıkış cihazları (seçici için). */
  audioDevices: AudioOutputDevice[]
  /** Etkin ses çıkış cihazı id (-1 = otomatik). */
  audioDeviceId: number
  selectAudioDevice: (id: number) => void
  clearError: () => void
  /** Kalıcı arama geçmişi (gelen/giden/cevapsız). */
  callHistory: CallLogEntry[]
  removeCallHistoryEntry: (id: string) => void
  clearCallHistory: () => void
}

const CallContext = createContext<CallContextValue | null>(null)

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

interface IceRestartState {
  attempts: number
  at: number
}

const DEFAULT_RTC_CONFIG = getRtcConfiguration(ICE_SERVERS)

function pairKey(a: string, b: string): string {
  return [a, b].sort().join('|')
}

/* -------------------------------------------------------------------------- */
/* WebRTC ABR & codec politikası                                               */
/* - Donanım hızlandırmalı H264 öncelikli, VP8/VP9 yedek kodlayıcı listesi.   */
/* - Video göndericileri için degradationPreference + maxBitrate ölçekleme.    */
/* - NACK/PLI/REMB/transport-cc tarayıcıda varsayılan açıktır; yalnızca ağ     */
/*   istatistiğine göre bit hızı uyarlanır (donma yerine çözünürlük düşer).    */
/* -------------------------------------------------------------------------- */

/** Kodlayıcı kapasitesi (lib.dom'daki RTCRtpCodecCapability her TS sürümünde yok). */
interface RtpCodecCapability {
  mimeType: string
  clockRate?: number
  channels?: number
  sdpFmtpLine?: string
}

function preferredVideoCodecs(): RtpCodecCapability[] {
  try {
    const capabilities = RTCRtpSender.getCapabilities?.('video')
    if (!capabilities) return []
    const byName = (name: string) => capabilities.codecs.filter((codec) => codec.mimeType.toLowerCase().includes(name))
    // AV1 → VP9 → H264 → VP8 sırası (maksimum kalite ve verimlilik)
    return [...byName('av1'), ...byName('vp9'), ...byName('h264'), ...byName('vp8'), ...capabilities.codecs]
  } catch {
    return []
  }
}

/** Video göndericisine ABR + degradation tercihini uygular. */
function applySenderBitratePolicy(peer: RTCPeerConnection, initialMaxBps = 8_000_000): void {
  peer.getTransceivers().forEach((transceiver) => {
    if (transceiver.direction === 'inactive' || transceiver.direction === 'recvonly') return
    const sender = transceiver.sender
    if (!sender?.track || sender.track.kind !== 'video') return
    try {
      const parameters = sender.getParameters()
      if (parameters.degradationPreference === undefined) {
        try {
          ;(parameters as { degradationPreference?: string }).degradationPreference = 'maintain-framerate'
        } catch {
          /* eski sürümlerde salt-okunur */
        }
      }
      if (!parameters.encodings || parameters.encodings.length === 0) parameters.encodings = [{}]
      parameters.encodings.forEach((encoding) => {
        encoding.maxBitrate = initialMaxBps
        // 1080p / 60fps hedefi için çözünürlük ve kare hızı kısıtlamaları
        encoding.scaleResolutionDownBy = 1.0
        encoding.maxFramerate = 60
      })
      sender.setParameters(parameters).catch(() => undefined)
    } catch {
      /* setParameters desteklenmiyor */
    }
    try {
      const codecs = preferredVideoCodecs()
      if (codecs.length > 0) transceiver.setCodecPreferences(codecs as unknown as RTCRtpCodec[])
    } catch {
      /* setCodecPreferences desteklenmiyor */
    }
  })
}

/** Seçili candidate-pair üzerinden çıkış bant genişliğine göre maxBitrate uyarla. */
function adaptBitrateToNetwork(peer: RTCPeerConnection, availableBps: number): void {
  if (availableBps <= 0) return
  // 4000-8000 kbps aralığında (4_000_000 - 8_000_000 bps)
  const cap = Math.max(4_000_000, Math.min(8_000_000, Math.round(availableBps * 0.8)))
  peer.getSenders().forEach((sender) => {
    if (sender.track?.kind !== 'video') return
    try {
      const parameters = sender.getParameters()
      if (!parameters.encodings?.length) return
      const current = parameters.encodings[0].maxBitrate ?? 0
      if (current === 0 || Math.abs(current - cap) > 300_000) {
        parameters.encodings.forEach((encoding) => {
          encoding.maxBitrate = cap
          encoding.maxFramerate = 60
        })
        sender.setParameters(parameters).catch(() => undefined)
      }
    } catch {
      /* ölçekleme desteklenmiyor */
    }
  })
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { me, users, contacts, mode, settings, conversations, soundEnabled, isBlocked, updateContactUserId } = useApp()
  const [call, setCallState] = useState<ActiveCall | null>(null)
  const [muted, setMuted] = useState(false)
  const [videoEnabled, setVideoEnabled] = useState(true)
  const [speakerEnabled, setSpeakerEnabled] = useState(true)
  const [held, setHeld] = useState(false)
  const [audioDevices, setAudioDevices] = useState<AudioOutputDevice[]>([])
  const [audioDeviceId, setAudioDeviceId] = useState(-1)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [ownPhone, setOwnPhoneState] = useState(() => getOwnPhone())
  const [screenSharing, setScreenSharing] = useState(false)
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null)
  const screenStreamRef = useRef<MediaStream | null>(null)
  /** Ekran paylaşımı için ayrıca eklenen göndericiler (sesli aramada kamera yok). */
  const screenSendersRef = useRef<Map<string, RTCRtpSender>>(new Map())
  const renegotiateRef = useRef<(participantId: string) => Promise<void>>(async () => undefined)

  const callRef = useRef<ActiveCall | null>(null)
  const meRef = useRef(me)
  const usersRef = useRef(users)
  const contactsRef = useRef(contacts)
  const settingsRef = useRef(settings)
  const soundRef = useRef(soundEnabled)
  const updateContactUserIdRef = useRef(updateContactUserId)
  const heldRef = useRef(false)
  const cameraFacingRef = useRef<'user' | 'environment'>('user')
  const localStreamRef = useRef<MediaStream | null>(null)
  const remoteStreamsRef = useRef<Record<string, MediaStream>>({})
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const linkedRef = useRef<Set<string>>(new Set())
  const seenSignalsRef = useRef<Set<string>>(new Set())
  const phoneByPeerRef = useRef<Map<string, string>>(new Map())
  const iceConfigRef = useRef<RTCConfiguration>(DEFAULT_RTC_CONFIG)
  const iceReadyRef = useRef<Promise<void> | null>(null)
  const iceRestartAttemptsRef = useRef<Map<string, IceRestartState>>(new Map())
  const iceRestartTimersRef = useRef<Set<string>>(new Set())
  const restartIceRef = useRef<(participantId: string) => Promise<void>>(async () => undefined)
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outboundIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const outboundIceTimersRef = useRef<Map<string, number>>(new Map())
  const statsTimersRef = useRef<Map<string, number>>(new Map())
  const pendingAnswerRef = useRef<Map<string, RTCSessionDescriptionInit>>(new Map())
  const pendingInvitesRef = useRef<Map<string, PendingInvite[]>>(new Map())
  const ringingSinceRef = useRef<Map<string, number>>(new Map())
  const offeringRef = useRef<Set<string>>(new Set())
  const offeredRef = useRef<Set<string>>(new Set())
  const handleSignalRef = useRef<(row: SignalRow) => Promise<void>>(async () => undefined)
  const timersRef = useRef<number[]>([])
  const channelRef = useRef<RealtimeChannel | null>(null)

  meRef.current = me
  usersRef.current = users
  contactsRef.current = contacts
  settingsRef.current = settings
  soundRef.current = soundEnabled
  updateContactUserIdRef.current = updateContactUserId

  const setCall = useCallback((next: ActiveCall | null) => {
    callRef.current = next
    setCallState(next)
  }, [])

  const [callHistory, setCallHistory] = useState<CallLogEntry[]>(() => loadCallHistory())

  const commitCallHistory = useCallback(
    (updater: (previous: CallLogEntry[]) => CallLogEntry[]) => {
      const ownerId = meRef.current?.id
      setCallHistory((previous) => {
        const updated = updater(previous)
        persistCallHistory(updated, ownerId)
        return updated
      })
    },
    [],
  )

  const upsertCallLog = useCallback(
    (entry: CallLogEntry) => {
      commitCallHistory((previous) => {
        const index = previous.findIndex((item) => item.id === entry.id)
        if (index === -1) return [entry, ...previous]
        const next = [...previous]
        next[index] = { ...next[index], ...entry }
        return next
      })
    },
    [commitCallHistory],
  )

  const patchCallLog = useCallback(
    (id: string, changes: Partial<CallLogEntry>) => {
      commitCallHistory((previous) => previous.map((item) => (item.id === id ? { ...item, ...changes } : item)))
    },
    [commitCallHistory],
  )

  const removeCallHistoryEntry = useCallback(
    (id: string) => {
      commitCallHistory((previous) => previous.filter((item) => item.id !== id))
    },
    [commitCallHistory],
  )

  const clearCallHistory = useCallback(() => {
    commitCallHistory(() => [])
  }, [commitCallHistory])

  // Oturum açan hesabın kayıtlarını göster; başka hesapların geçmişi görünmesin.
  useEffect(() => {
    if (!me?.id) return
    setCallHistory(loadCallHistory(me.id))
  }, [me?.id])

  /**
   * Alıcının telefonunu kullanıcı kimliği + rehber + yerel e-posta + ipucundan
   * çözer. Gönderim ve alım aynı çözümleyiciyi kullanır (simetrik hedef).
   */
  const peerPhone = useCallback(
    (peerId: string, hint = ''): string =>
      resolvePeerPhone(
        peerId,
        {
          users: usersRef.current,
          contacts: contactsRef.current,
          ownPhone: getOwnPhone() || meRef.current?.phone || '',
        },
        hint || phoneByPeerRef.current.get(peerId) || '',
      ),
    [],
  )

  /** İlk peer oluşmadan TURN yapılandırmasının hazır olmasını bekler. */
  const ensureIceConfig = useCallback(() => {
    if (!iceReadyRef.current) {
      iceReadyRef.current = getIceServers()
        .then((servers) => {
          iceConfigRef.current = getRtcConfiguration(servers)
        })
        .catch(() => undefined)
    }
    return iceReadyRef.current
  }, [])

  /** Arama sinyallerini Tomkay sifreli zarf kanalindan da iletir. */
  const sendTomkaySignal = useCallback((row: unknown, receiverPhone: string, receiverId?: string) => {
    const rowData = row as SignalRow
    const ownPhone = getOwnPhone() || meRef.current?.phone || ''
    const phone = canonicalPeerPhone(receiverPhone || '', ownPhone)
    const fallbackId = String(receiverId || '').trim()
    if (!phone && !fallbackId) return
    const hint =
      rowData.kind === 'invite'
        ? {
            kind: 'call' as const,
            callId: rowData.payload.callId,
            callKind: rowData.payload.kind === 'video' ? ('video' as const) : ('audio' as const),
            fromName: meRef.current?.displayName,
            // Alıcının telefon numarasını hint olarak ekle: sunucu receiverId (eski userId)
            // bulamazsa bu telefonla güncel kullanıcıyı çözebilir.
            receiverPhone: phone,
          }
        : undefined
    void (async () => {
      try {
        // Once telefonla sunucudan gercek kayitli kullaniciyi coz (hash ID'ye guvenme).
        // Tomkay sadece telefon tabanlı kimlikleri anlar; Supabase userId (user_...) gönderilmez.
        let resolvedId = ''
        const targets: string[] = []
        if (phone) {
          const peers = await lookupTomkayPeers([phone])
          const match = peers.find((p) => samePhone(p.phone ?? '', phone)) ?? peers[0]
          resolvedId = match?.id ?? ''
          if (resolvedId) targets.push(resolvedId)
          targets.push(phone)
          if (resolvedId && phone) phoneByPeerRef.current.set(receiverId || resolvedId, phone)
        }
        // fallbackId (Supabase userId) Tomkay hedeflerine EKLENMEZ; sadece MQTT/local için kullanılır.
        if (targets.length === 0) return
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'signal',
          to: targets.join(','),
          callId: rowData.payload.callId,
          kind: rowData.payload.kind,
          server: getActiveTomkayServerUrl(),
        })
        const sent = await sendTomkayPayload(targets, { type: 'call', row }, hint)
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'result',
          to: targets.join(','),
          callId: rowData.payload.callId,
          sent,
          error: sent > 0 ? '' : 'tomkay_send_failed',
        })
      } catch (error) {
        recordDiagnostic('system', { event: 'CALL_INVITE', phase: 'error', error: String(error) })
      }
    })()
  }, [])

  const sendSignal = useCallback(
    (kind: SignalKind, receiverId: string, payload: SignalPayload, receiverPhone?: string) => {
      const currentUser = meRef.current
      if (!currentUser) return
      const ownPhone = getOwnPhone() || currentUser.phone || ''
      const normalizedPhone = peerPhone(receiverId, receiverPhone || '')
      if (phoneDigits(normalizedPhone).length >= 7) phoneByPeerRef.current.set(receiverId, normalizedPhone)
      // Gönderenin numarası HER sinyalde taşınır; karşı taraf (özellikle PC→mobil)
      // yanıtı (ringing/answer/ice) kimlik eşleşmesine bakmadan numaradan yönlendirir.
      const senderPhone = canonicalPeerPhone(ownPhone)
      const finalPayload: SignalPayload = senderPhone ? { ...payload, phone: senderPhone } : payload
      const row = {
        id: uuid(),
        call_id: payload.callId,
        sender_id: currentUser.id,
        receiver_id: receiverId,
        kind,
        payload: finalPayload,
        created_at: new Date().toISOString(),
      }
      if (kind === 'invite') {
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'created',
          callId: payload.callId,
          to: receiverId,
          hasPhone: Boolean(normalizedPhone),
          server: getActiveTomkayServerUrl(),
        })
        const list = pendingInvitesRef.current.get(payload.callId) ?? []
        list.push({ receiverId, receiverPhone: normalizedPhone, row })
        pendingInvitesRef.current.set(payload.callId, list)
      }
      // Aynı cihazdaki sekmeler localStorage/BroadcastChannel, aynı ağdaki
      // cihazlar yerel röle, farklı ağdaki cihazlar internet sinyali üzerinden
      // haberleşir. Alıcı kanalı E.164 numaradan türetilir; id kanalı yedektir.
      void relaySignal(receiverId, row, normalizedPhone)
      void sendInternetSignal(receiverId, row, normalizedPhone)
      sendTomkaySignal(row, normalizedPhone, receiverId)
      // Uzak Supabase kurulumlarında eski CHECK kısıtı `ringing` değerini
      // reddedebiliyor; ACK LAN/MQTT üzerinden zaten gönderiliyor. Yerel modda
      // aynı cihaz sekmeleri için tabloya yazmaya devam et.
      if (supabase && (kind !== 'ringing' || backendKind === 'local')) {
        void supabase
          .from('call_signals')
          .insert(row)
          .then(({ error }: { error: { message?: string } | null }) => {
            if (error) setError('call_setup_failed')
          })
      }
    },
    [peerPhone, sendTomkaySignal],
  )

  /** ICE adaylarını 120 ms pencereyle gruplayıp tek sinyalde iletir. */
  const flushOutboundIce = useCallback(
    (participantId: string) => {
      const timer = outboundIceTimersRef.current.get(participantId)
      if (timer !== undefined) {
        window.clearTimeout(timer)
        outboundIceTimersRef.current.delete(participantId)
      }
      const candidates = outboundIceRef.current.get(participantId) ?? []
      outboundIceRef.current.delete(participantId)
      if (candidates.length === 0) return
      const current = callRef.current
      if (!current) return
      sendSignal('ice', participantId, { callId: current.id, candidates })
    },
    [sendSignal],
  )

  /**
   * Davet; abone olmayan alıcıya QoS1 ile gönderildiyse kaybolabilir. Aynı
   * `id` ile tekrar yayınlanır; alıcı tekrar eden sinyali yok sayar. Ağ
   * değişiminde de bekleyen davetler yeniden gönderilir.
   */
  const retryInvites = useCallback((callId?: string) => {
    const active = callRef.current
    if (!active || active.status !== 'outgoing') return
    const entries = callId
      ? ([[callId, pendingInvitesRef.current.get(callId)]] as Array<[string, PendingInvite[] | undefined]>)
      : Array.from(pendingInvitesRef.current.entries())
    entries.forEach(([id, list]) => {
      if (callId && active.id !== id) return
      ;(list ?? []).forEach((invite) => {
        void relaySignal(invite.receiverId, invite.row, invite.receiverPhone)
        void sendInternetSignal(invite.receiverId, invite.row, invite.receiverPhone)
        sendTomkaySignal(invite.row, invite.receiverPhone, invite.receiverId)
      })
    })
  }, [sendTomkaySignal])

  const ensureLocalMedia = useCallback(async (kind: CallKind) => {
    if (localStreamRef.current) return localStreamRef.current
    await ensureCallPermissions(kind)
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('media_unavailable')
    const acquisition = navigator.mediaDevices.getUserMedia({
      audio: {
        sampleRate: 48000,
        channelCount: 2,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
      video: kind === 'video' ? {
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
        frameRate: { ideal: 60, max: 60 },
        facingMode: cameraFacingRef.current,
      } : false,
    })
    let stream: MediaStream
    try {
      stream = await withTimeout(acquisition, MEDIA_START_TIMEOUT_MS)
    } catch (error) {
      // Zaman aşımından sonra gelen akış açık kalmasın; mikrofon/kamera sızmasın.
      void acquisition.then((late) => late.getTracks().forEach((track) => track.stop())).catch(() => undefined)
      throw error
    }
    localStreamRef.current = stream
    setLocalStream(stream)
    setVideoEnabled(kind === 'video')
    await setCallAudio(true)
    return stream
  }, [])

  const closeMedia = useCallback(() => {
    peersRef.current.forEach((peer) => peer.close())
    peersRef.current.clear()
    linkedRef.current.clear()
    Object.values(remoteStreamsRef.current).forEach((stream) => stream.getTracks().forEach((track) => track.stop()))
    remoteStreamsRef.current = {}
    setRemoteStreams({})
    localStreamRef.current?.getTracks().forEach((track) => track.stop())
    localStreamRef.current = null
    setLocalStream(null)
    screenStreamRef.current?.getTracks().forEach((track) => track.stop())
    screenStreamRef.current = null
    screenSendersRef.current.clear()
    setScreenStream(null)
    setScreenSharing(false)
    timersRef.current.forEach((timer) => window.clearTimeout(timer))
    timersRef.current = []
    stopRingbackTone()
    outboundIceTimersRef.current.forEach((timer) => window.clearTimeout(timer))
    outboundIceTimersRef.current.clear()
    outboundIceRef.current.clear()
    statsTimersRef.current.forEach((timer) => window.clearInterval(timer))
    statsTimersRef.current.clear()
    pendingIceRef.current.clear()
    pendingAnswerRef.current.clear()
    ringingSinceRef.current.clear()
    pendingInvitesRef.current.clear()
    offeringRef.current.clear()
    offeredRef.current.clear()
    iceRestartAttemptsRef.current.clear()
    iceRestartTimersRef.current.clear()
  }, [])

  /** Uzak SDP gelmeden önce gelen ICE adaylarını sırayla uygular. */
  const flushIce = useCallback(async (participantId: string) => {
    const peer = peersRef.current.get(participantId)
    if (!peer?.remoteDescription) return
    const pending = pendingIceRef.current.get(participantId) ?? []
    pendingIceRef.current.delete(participantId)
    for (const candidate of pending) {
      try {
        await peer.addIceCandidate(candidate)
      } catch {
        /* expired candidate */
      }
    }
  }, [])

  /** Offer gönderilmeden önce gelen answer'ı bekletir. */
  const flushPendingAnswer = useCallback(async (participantId: string) => {
    const peer = peersRef.current.get(participantId)
    const sdp = pendingAnswerRef.current.get(participantId)
    if (!peer || !sdp || peer.signalingState !== 'have-local-offer') return
    pendingAnswerRef.current.delete(participantId)
    try {
      await peer.setRemoteDescription(sdp)
      await flushIce(participantId)
    } catch {
      /* invalid answer */
    }
  }, [flushIce])

  const createPeer = useCallback(
    (participantId: string): RTCPeerConnection => {
      const existing = peersRef.current.get(participantId)
      if (existing) {
        // ICE bir SDP'den önce gelebilir; mediaya sonradan ulaşıldıysa track'ler eklenir.
        const currentStream = localStreamRef.current
        if (currentStream && existing.getSenders().length === 0) {
          currentStream.getTracks().forEach((track) => existing.addTrack(track, currentStream))
        }
        return existing
      }
      const peer = new RTCPeerConnection(iceConfigRef.current)
      const peerCreation = Date.now()
      linkedRef.current.add(pairKey(meRef.current?.id ?? 'me', participantId))
      const stream = localStreamRef.current
      if (stream) stream.getTracks().forEach((track) => peer.addTrack(track, stream))
      // Ekran paylaşımı sürerken sonradan katılan kişiye de ekran gider.
      const sharedScreen = screenStreamRef.current?.getVideoTracks()[0]
      if (sharedScreen && screenStreamRef.current) {
        const videoSender = peer.getSenders().find((sender) => sender.track?.kind === 'video')
        if (videoSender) void videoSender.replaceTrack(sharedScreen)
        else screenSendersRef.current.set(participantId, peer.addTrack(sharedScreen, screenStreamRef.current))
      }
      peer.onicecandidate = (event) => {
        const current = callRef.current
        if (!current) return
        if (!event.candidate) {
          emitIceDiagnostic({ phase: 'gather', state: 'complete', participantId, callId: current.id })
          flushOutboundIce(participantId)
          return
        }
        emitIceDiagnostic({ phase: 'candidate', candidateType: event.candidate.type || undefined, participantId, callId: current.id })
        const queue = outboundIceRef.current.get(participantId) ?? []
        queue.push(event.candidate.toJSON())
        outboundIceRef.current.set(participantId, queue)
        if (outboundIceTimersRef.current.has(participantId)) return
        const timer = window.setTimeout(() => {
          outboundIceTimersRef.current.delete(participantId)
          flushOutboundIce(participantId)
        }, 120)
        outboundIceTimersRef.current.set(participantId, timer)
        timersRef.current.push(timer)
      }
      peer.onicegatheringstatechange = () => {
        emitIceDiagnostic({ phase: 'gather', state: peer.iceGatheringState, participantId, callId: callRef.current?.id })
      }
      peer.onicecandidateerror = (event) => {
        emitIceDiagnostic({
          phase: 'error',
          participantId,
          callId: callRef.current?.id,
          url: event.url,
          latencyMs: Date.now() - peerCreation,
          message: event.errorText || String(event.errorCode),
        })
      }
      peer.oniceconnectionstatechange = () => {
        const state = peer.iceConnectionState
        emitIceDiagnostic({ phase: 'state', state, participantId, callId: callRef.current?.id })
        if (state === 'connected' || state === 'completed') {
          iceRestartAttemptsRef.current.delete(participantId)
          return
        }
        if (state !== 'failed' && state !== 'disconnected') return
        if (iceRestartTimersRef.current.has(participantId)) return
        iceRestartTimersRef.current.add(participantId)
        const delay = state === 'failed' ? 600 : 2_500
        const timer = window.setTimeout(() => {
          iceRestartTimersRef.current.delete(participantId)
          void restartIceRef.current(participantId)
        }, delay)
        timersRef.current.push(timer)
      }
      peer.ontrack = (event) => {
        const streams = remoteStreamsRef.current
        let remote = streams[participantId]
        if (!remote) {
          remote = new MediaStream()
          streams[participantId] = remote
          setRemoteStreams({ ...streams })
        }
        if (!remote.getTracks().some((track) => track.id === event.track.id)) remote.addTrack(event.track)
        // Ekran paylaşımı başlayıp bitince arayüz görüntü durumunu yeniden değerlendirsin.
        const refreshStreams = () => setRemoteStreams({ ...remoteStreamsRef.current })
        event.track.onmute = refreshStreams
        event.track.onunmute = refreshStreams
        event.track.onended = refreshStreams
        refreshStreams()
      }
      peer.onconnectionstatechange = () => {
        if (peer.connectionState !== 'connected') return
        const active = callRef.current
        if (!active) return
        const participants = active.participants.map((item) =>
          item.id === participantId ? { ...item, connection: 'connected' as const } : item,
        )
        setCall({ ...active, participants })
      }
      const statsTimer = window.setInterval(() => {
        if (!callRef.current || peer.connectionState !== 'connected') return
        void peer.getStats().then((stats) => {
          let selected: RTCIceCandidatePairStats | undefined
          let availableBps = 0
          stats.forEach((report) => {
            if (report.type === 'candidate-pair') {
              const pair = report as RTCIceCandidatePairStats
              if ((pair as RTCIceCandidatePairStats & { selected?: boolean }).selected) selected = pair
              if ((pair.availableOutgoingBitrate ?? 0) > 0) availableBps = pair.availableOutgoingBitrate ?? 0
            }
          })
          // ABR: ağ hızı düşerse bit hızını düşür (donma yerine kalite); artarsa yükselt.
          if (availableBps > 0) adaptBitrateToNetwork(peer, availableBps)
          if (!selected) return
          const local = selected.localCandidateId
            ? (stats.get(selected.localCandidateId) as { candidateType?: string | null } | undefined)
            : undefined
          const candidateType = local?.candidateType ?? ''
          emitIceDiagnostic({
            phase: 'state',
            state: 'connected',
            participantId,
            callId: callRef.current?.id,
            provider: candidateType === 'relay' ? 'turn' : candidateType ? 'direct' : undefined,
            candidateType,
            latencyMs: Math.round((selected.currentRoundTripTime ?? 0) * 1000),
          })
        }).catch(() => undefined)
      }, 5_000)
      statsTimersRef.current.set(participantId, statsTimer)
      peersRef.current.set(participantId, peer)
      // ABR: video kodlayıcı tercihi + bit hızı politikası yeni peer'a uygulanır.
      applySenderBitratePolicy(peer)
      return peer
    },
    [flushOutboundIce, sendSignal, setCall],
  )

  const offerTo = useCallback(
    async (participantId: string) => {
      const current = callRef.current
      if (!current) return
      if (offeredRef.current.has(participantId) || offeringRef.current.has(participantId)) return
      const peer = createPeer(participantId)
      offeringRef.current.add(participantId)
      try {
        if (peer.signalingState === 'have-remote-offer') {
          const answer = await peer.createAnswer()
          await peer.setLocalDescription(answer)
          if (peer.localDescription) {
            sendSignal('answer', participantId, { callId: current.id, sdp: peer.localDescription })
          }
        } else {
          const offer = await peer.createOffer()
          await peer.setLocalDescription(offer)
          if (peer.localDescription) {
            sendSignal('offer', participantId, { callId: current.id, sdp: peer.localDescription })
            offeredRef.current.add(participantId)
          }
        }
        await flushPendingAnswer(participantId)
      } catch {
        setError('call_setup_failed')
      } finally {
        offeringRef.current.delete(participantId)
      }
    },
    [createPeer, flushPendingAnswer, sendSignal],
  )

  /**
   * ICE failed/disconnected olduğunda CGNAT yolunu yeniden dener. Üç deneme
   * ile sınırlıdır; her deneme yeni bir offer üretip karşı tarafa iletir.
   */
  const restartIce = useCallback(
    async (participantId: string) => {
      const current = callRef.current
      const peer = peersRef.current.get(participantId)
      if (!current || current.status !== 'active' || !peer) return
      const now = Date.now()
      const state = iceRestartAttemptsRef.current.get(participantId) ?? { attempts: 0, at: 0 }
      if (now - state.at < 5_000) return
      if (now - state.at > 60_000) state.attempts = 0
      if (state.attempts >= 3) return
      state.attempts += 1
      state.at = now
      iceRestartAttemptsRef.current.set(participantId, state)
      try {
        emitIceDiagnostic({ phase: 'restart', participantId, callId: current.id, message: `attempt=${state.attempts}` })
        refreshIceServers()
        iceReadyRef.current = null
        await ensureIceConfig()
        try { peer.setConfiguration(iceConfigRef.current) } catch { /* eski sürüm */ }
        const offer = await peer.createOffer({ iceRestart: true })
        await peer.setLocalDescription(offer)
        if (!peer.localDescription) return
        offeredRef.current.add(participantId)
        sendSignal('offer', participantId, { callId: current.id, sdp: peer.localDescription })
      } catch (error) {
        emitIceDiagnostic({ phase: 'error', participantId, callId: current.id, message: `restart=${String(error)}` })
      }
    },
    [ensureIceConfig, sendSignal],
  )
  restartIceRef.current = restartIce

  /** Parça eklenip/çıkarılınca (ekran paylaşımı) yeni bir offer ile yeniden pazarlık yapar. */
  const renegotiate = useCallback(
    async (participantId: string) => {
      const current = callRef.current
      const peer = peersRef.current.get(participantId)
      if (!current || !peer || peer.signalingState !== 'stable') return
      try {
        const offer = await peer.createOffer()
        await peer.setLocalDescription(offer)
        if (peer.localDescription) sendSignal('offer', participantId, { callId: current.id, sdp: peer.localDescription })
      } catch {
        /* sonraki değişiklikte yeniden denenir */
      }
    },
    [sendSignal],
  )
  renegotiateRef.current = renegotiate

  const screenShareSupported =
    typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'

  const announceScreenState = useCallback(
    (sharing: boolean) => {
      const current = callRef.current
      const self = meRef.current
      if (!current || !self) return
      setCall({
        ...current,
        participants: current.participants.map((item) => (item.id === self.id ? { ...item, screenSharing: sharing } : item)),
      })
      current.participants
        .filter((participant) => participant.id !== self.id)
        .forEach((participant) => sendSignal('state', participant.id, { callId: current.id, screen: sharing }))
    },
    [sendSignal, setCall],
  )

  const stopScreenShare = useCallback(() => {
    const stream = screenStreamRef.current
    if (!stream) return
    screenStreamRef.current = null
    stream.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    setScreenStream(null)
    setScreenSharing(false)
    const camera = localStreamRef.current?.getVideoTracks()[0] ?? null
    peersRef.current.forEach((peer, participantId) => {
      const extra = screenSendersRef.current.get(participantId)
      if (extra) {
        try {
          peer.removeTrack(extra)
        } catch {
          /* gönderici zaten kapalı */
        }
        void renegotiateRef.current(participantId)
        return
      }
      const sender = peer.getSenders().find((item) => item.track?.kind === 'video' || item.track === null)
      if (sender && camera) void sender.replaceTrack(camera)
    })
    screenSendersRef.current.clear()
    announceScreenState(false)
  }, [announceScreenState])

  const startScreenShare = useCallback(async () => {
    const current = callRef.current
    if (!current || current.status !== 'active' || screenStreamRef.current) return
    if (!screenShareSupported) return setError('screen_unsupported')
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false })
    } catch {
      return setError('screen_denied')
    }
    const track = stream.getVideoTracks()[0]
    if (!track) {
      stream.getTracks().forEach((item) => item.stop())
      return setError('screen_denied')
    }
    screenStreamRef.current = stream
    setScreenStream(stream)
    setScreenSharing(true)
    track.onended = () => stopScreenShare()
    peersRef.current.forEach((peer, participantId) => {
      const sender = peer.getSenders().find((item) => item.track?.kind === 'video')
      if (sender) {
        void sender.replaceTrack(track)
      } else {
        screenSendersRef.current.set(participantId, peer.addTrack(track, stream))
        void renegotiateRef.current(participantId)
      }
    })
    announceScreenState(true)
  }, [announceScreenState, screenShareSupported, stopScreenShare])

  const preparePeerForOffer = useCallback(
    (participantId: string) => {
      const key = pairKey(meRef.current?.id ?? 'me', participantId)
      if (linkedRef.current.has(key)) return
      createPeer(participantId)
    },
    [createPeer],
  )

  const completeCall = useCallback(
    (status: 'ended' | null = 'ended') => {
      const current = callRef.current
      if (current) {
        const endedAt = new Date().toISOString()
        if (current.status === 'active') {
          const startedAt = current.startedAt ?? endedAt
          const durationSeconds = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000))
          patchCallLog(current.id, { outcome: 'answered', endedAt, durationSeconds })
        } else {
          patchCallLog(current.id, { endedAt })
        }
        pendingInvitesRef.current.delete(current.id)
      }
      closeMedia()
      stopRingbackTone()
      stopIncomingRingtone()
      void hideIncomingCallNotification()
      void setCallAudio(false)
      void releaseCallLocks()
      setSpeakerphone(false).catch(() => undefined)
      setMuted(false)
      setVideoEnabled(true)
      setHeld(false)
      heldRef.current = false
      setElapsed(0)
      if (!current) {
        setCall(null)
        return
      }
      if (status === null) {
        setCall(null)
        return
      }
      setCall({ ...current, status: 'ended' })
      const timer = window.setTimeout(() => {
        if (callRef.current?.id === current.id) setCall(null)
      }, 1200)
      timersRef.current.push(timer)
    },
    [closeMedia, patchCallLog, setCall],
  )

  /**
   * CALL_RINGING yalnızca gerçek bir sinyal kanalı varken beklenir. Hiçbir
   * kanal yoksa davet kuyrukta tutulur; bağlantı gelene kadar arama
   * "Ulaşılamıyor" diye kapatılmaz.
   */
  const scheduleRingingTimeout = useCallback(
    (callId: string) => {
      let waitTimer: number | null = null
      let ackTimer: number | null = null
      let ticks = 0
      const clearWait = () => {
        if (waitTimer === null) return
        window.clearTimeout(waitTimer)
        timersRef.current = timersRef.current.filter((timer) => timer !== waitTimer)
        waitTimer = null
      }
      const clearAck = () => {
        if (ackTimer === null) return
        window.clearInterval(ackTimer)
        timersRef.current = timersRef.current.filter((timer) => timer !== ackTimer)
        ackTimer = null
      }
      const fail = (reason: 'unreachable' | 'call_setup_failed') => {
        const current = callRef.current
        if (current?.id === callId) {
          // Zaman aşımında bekleyen davetleri iptal et; aksi halde alıcı
          // çalmaya devam eder ve geç gelen join sessizce düşer.
          ;(pendingInvitesRef.current.get(callId) ?? []).forEach((invite) =>
            sendSignal('end', invite.receiverId, { callId }, invite.receiverPhone),
          )
        }
        clearAck()
        stopRingbackTone()
        completeCall(null)
        setError(reason)
      }
      const checkTransport = () => {
        const active = callRef.current
        if (
          active?.id !== callId ||
          (active.status !== 'outgoing' && active.status !== 'ringing')
        ) {
          clearWait()
          clearAck()
          return
        }
        const tomkayReady = getTomkayStatus() === 'online'
        if (!isInternetSignalingActive() && !isRelayActive() && !supabase && !tomkayReady) {
          setError('waiting_network')
          clearWait()
          waitTimer = window.setTimeout(() => {
            waitTimer = null
            checkTransport()
          }, 2000)
          timersRef.current.push(waitTimer)
          return
        }
        clearWait()
        setError(null)
        if (ackTimer !== null) return
        const startedAt = Date.now()
        // Aynı davet 4 sn aralıklarla tekrar yayınlanır. QoS1 yayın abone
        // olmayan alıcıya kaybolduğu için ACK gelene kadar yeniden gönderim
        // şart; alıcı `row.id` ile tekrar eden paketleri yok sayar.
        retryInvites(callId)
        ackTimer = window.setInterval(() => {
          const current = callRef.current
          if (current?.id !== callId) {
            clearAck()
            return
          }
          if (current.status === 'outgoing') {
            ticks += 1
            if (ticks % 4 === 0) retryInvites(callId)
            const tomkayOnly =
              getTomkayStatus() === 'online' && !isInternetSignalingActive() && !isRelayActive()
            if (Date.now() - startedAt >= (tomkayOnly ? 40_000 : 25_000)) fail('unreachable')
            return
          }
          if (current.status === 'ringing') {
            // ACK alındıktan sonra join/offer için ek süre tanınır; ACK ile
            // birlikte timeout'u durdurmak iki tarafı sessizce askıda bırakıyordu.
            const acknowledgedAt = ringingSinceRef.current.get(callId) ?? startedAt
            if (Date.now() - acknowledgedAt >= 45_000) fail('call_setup_failed')
            return
          }
          clearAck()
        }, 1000)
        timersRef.current.push(ackTimer)
      }
      checkTransport()
    },
    [completeCall, retryInvites, sendSignal],
  )

  const startCall = useCallback(
    async (conversationId: string, kind: CallKind) => {
      const currentUser = meRef.current
      const conversation = conversations.find((item) => item.id === conversationId)
      if (!currentUser || !conversation || callRef.current) return
      if (!settingsRef.current.allowCalls) return setError('calls_disabled')
      if (conversation.isGroup && !settingsRef.current.allowGroupCalls) return setError('group_calls_disabled')
      if (kind === 'video' && !settingsRef.current.allowVideoCalls) return setError('video_calls_disabled')

      const recipients = conversation.memberIds.filter((id) => id !== currentUser.id && !isBlocked(id))
      if (recipients.length === 0) return setError('call_no_participants')
      recipients.forEach((id) => {
        const normalized = peerPhone(id)
        if (phoneDigits(normalized).length >= 7) phoneByPeerRef.current.set(id, normalized)
      })
      const recipientPhones = recipients.map((id) => peerPhone(id)).filter((p) => phoneDigits(p).length >= 7)
      const self: CallParticipant = {
        id: currentUser.id,
        name: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        muted: false,
        videoEnabled: kind === 'video',
        connection: 'connected',
      }
      const others = recipients.map((id) => {
        const user = usersRef.current.find((item) => item.id === id)
        return {
          id,
          name: user?.displayName ?? id,
          avatarUrl: user?.avatarUrl ?? '',
          muted: false,
          videoEnabled: false,
          connection: 'calling' as const,
        }
      })
      const next: ActiveCall = {
        id: uuid(),
        conversationId,
        kind,
        status: 'outgoing',
        isGroup: conversation.isGroup,
        initiatorId: currentUser.id,
        participants: [self, ...others],
      }
      setError(null)
      setCall(next)
      setElapsed(0)
      setVideoEnabled(kind === 'video')

      const logPeerId = conversation.isGroup ? conversation.id : recipients[0]
      const logPeerUser = usersRef.current.find((item) => item.id === logPeerId)
      upsertCallLog({
        id: next.id,
        ownerId: currentUser.id,
        peerId: logPeerId,
        peerName: conversation.isGroup ? conversation.name || 'KAYTOM' : logPeerUser?.displayName || recipients[0],
        peerPhone: conversation.isGroup ? '' : peerPhone(logPeerId),
        conversationId,
        direction: 'outgoing',
        outcome: 'cancelled',
        kind,
        startedAt: new Date().toISOString(),
        durationSeconds: 0,
      })

      try {
        await ensureLocalMedia(kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      await ensureIceConfig()
      recipients.forEach((id, idx) =>
        sendSignal('invite', id, {
          callId: next.id,
          conversationId,
          kind,
          isGroup: conversation.isGroup,
          participants: next.participants,
        }, recipientPhones[idx] || peerPhone(id)),
      )
      scheduleRingingTimeout(next.id)
    },
    [completeCall, conversations, ensureIceConfig, ensureLocalMedia, isBlocked, scheduleRingingTimeout, sendSignal, setCall, upsertCallLog],
  )

  const startDirectCall = useCallback(
    async (userId: string, kind: CallKind, name?: string, phone?: string) => {
      const currentUser = meRef.current
      if (!currentUser || !userId || userId === currentUser.id || callRef.current) return
      if (!settingsRef.current.allowCalls) return setError('calls_disabled')
      if (kind === 'video' && !settingsRef.current.allowVideoCalls) return setError('video_calls_disabled')
      if (isBlocked(userId)) return setError('call_no_participants')
      const targetPhone = peerPhone(userId, phone || '')
      if (phoneDigits(targetPhone).length >= 7) phoneByPeerRef.current.set(userId, targetPhone)
      const known = usersRef.current.find((item) => item.id === userId)
      const self: CallParticipant = {
        id: currentUser.id,
        name: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        muted: false,
        videoEnabled: kind === 'video',
        connection: 'connected',
      }
      const target: CallParticipant = {
        id: userId,
        name: name?.trim() || known?.displayName || userId,
        avatarUrl: known?.avatarUrl ?? '',
        muted: false,
        videoEnabled: false,
        connection: 'calling',
      }
      const next: ActiveCall = {
        id: uuid(),
        conversationId: `direct:${userId}`,
        kind,
        status: 'outgoing',
        isGroup: false,
        initiatorId: currentUser.id,
        participants: [self, target],
      }
      setError(null)
      setCall(next)
      setElapsed(0)
      setVideoEnabled(kind === 'video')
      upsertCallLog({
        id: next.id,
        ownerId: currentUser.id,
        peerId: userId,
        peerName: target.name,
        peerPhone: targetPhone,
        conversationId: next.conversationId,
        direction: 'outgoing',
        outcome: 'cancelled',
        kind,
        startedAt: new Date().toISOString(),
        durationSeconds: 0,
      })
      try {
        await ensureLocalMedia(kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      await ensureIceConfig()
      sendSignal(
        'invite',
        userId,
        {
          callId: next.id,
          conversationId: next.conversationId,
          kind,
          isGroup: false,
          participants: next.participants,
        },
        targetPhone,
      )
      scheduleRingingTimeout(next.id)
    },
    [completeCall, ensureIceConfig, ensureLocalMedia, isBlocked, scheduleRingingTimeout, sendSignal, setCall, upsertCallLog],
  )

  const hostLinkCall = useCallback(
    async (id: string, kind: CallKind, title: string) => {
      const currentUser = meRef.current
      if (!currentUser || callRef.current) return
      if (!settingsRef.current.allowCalls) return setError('calls_disabled')
      if (kind === 'video' && !settingsRef.current.allowVideoCalls) return setError('video_calls_disabled')
      const startedAt = new Date().toISOString()
      const self: CallParticipant = {
        id: currentUser.id,
        name: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        muted: false,
        videoEnabled: kind === 'video',
        connection: 'connected',
      }
      setError(null)
      setElapsed(0)
      setVideoEnabled(kind === 'video')
      setCall({
        id,
        conversationId: `link:${id}`,
        kind,
        status: 'active',
        isGroup: true,
        initiatorId: currentUser.id,
        participants: [self],
        startedAt,
      })
      upsertCallLog({
        id,
        ownerId: currentUser.id,
        peerId: `link:${id}`,
        peerName: title || 'KAYTOM',
        peerPhone: '',
        conversationId: `link:${id}`,
        direction: 'outgoing',
        outcome: 'cancelled',
        kind,
        startedAt,
        durationSeconds: 0,
      })
      try {
        await ensureLocalMedia(kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      await ensureIceConfig()
    },
    [completeCall, ensureIceConfig, ensureLocalMedia, setCall, upsertCallLog],
  )

  const joinLinkCall = useCallback(
    async (info: CallLinkInfo) => {
      const currentUser = meRef.current
      if (!currentUser || callRef.current) return
      if (!settingsRef.current.allowCalls) return setError('calls_disabled')
      if (info.kind === 'video' && !settingsRef.current.allowVideoCalls) return setError('video_calls_disabled')
      const hostId = ensureLocalContactUser({ name: info.hostName || 'KAYTOM', phone: info.hostPhone })
      if (hostId === currentUser.id) return setError('call_no_participants')
      const hostPhone = peerPhone(hostId, info.hostPhone)
      if (phoneDigits(hostPhone).length >= 7) phoneByPeerRef.current.set(hostId, hostPhone)
      const startedAt = new Date().toISOString()
      const self: CallParticipant = {
        id: currentUser.id,
        name: currentUser.displayName,
        avatarUrl: currentUser.avatarUrl,
        muted: false,
        videoEnabled: info.kind === 'video',
        connection: 'connected',
      }
      const host: CallParticipant = {
        id: hostId,
        name: info.hostName || hostPhone,
        avatarUrl: '',
        muted: false,
        videoEnabled: false,
        connection: 'connecting',
      }
      setError(null)
      setElapsed(0)
      setVideoEnabled(info.kind === 'video')
      setCall({
        id: info.id,
        conversationId: `link:${info.id}`,
        kind: info.kind,
        status: 'active',
        isGroup: true,
        initiatorId: hostId,
        participants: [self, host],
        startedAt,
      })
      upsertCallLog({
        id: info.id,
        ownerId: currentUser.id,
        peerId: hostId,
        peerName: info.hostName || info.title || hostPhone,
        peerPhone: hostPhone,
        conversationId: `link:${info.id}`,
        direction: 'outgoing',
        outcome: 'cancelled',
        kind: info.kind,
        startedAt,
        durationSeconds: 0,
      })
      try {
        await ensureLocalMedia(info.kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      await ensureIceConfig()
      const sendJoin = () =>
        sendSignal('join', hostId, { callId: info.id, callerName: currentUser.displayName }, hostPhone)
      sendJoin()
      // Ev sahibi henüz odada olmayabilir; bağlantı kurulana kadar katılma isteği tekrarlanır.
      let attempts = 0
      const retry = window.setInterval(() => {
        const active = callRef.current
        if (!active || active.id !== info.id) {
          window.clearInterval(retry)
          return
        }
        if (linkedRef.current.has(pairKey(currentUser.id, hostId))) {
          window.clearInterval(retry)
          return
        }
        attempts += 1
        if (attempts > 30) {
          window.clearInterval(retry)
          completeCall(null)
          setError('link_host_unavailable')
          return
        }
        sendJoin()
      }, 2000)
      timersRef.current.push(retry)
    },
    [completeCall, ensureIceConfig, ensureLocalMedia, peerPhone, sendSignal, setCall, upsertCallLog],
  )

  const addCallParticipants = useCallback(
    async (userIds: string[]) => {
      const current = callRef.current
      if (!current || current.status !== 'active') {
        setError('onlyGroup')
        return
      }
      const existing = new Set(current.participants.map((participant) => participant.id))
      const fresh: CallParticipant[] = userIds
        .filter((id) => id && id !== meRef.current?.id && !existing.has(id) && !isBlocked(id))
        .map((id) => {
          const user = usersRef.current.find((item) => item.id === id)
          return {
            id,
            name: user?.displayName ?? id,
            avatarUrl: user?.avatarUrl ?? '',
            muted: false,
            videoEnabled: false,
            connection: 'calling',
          }
        })
      if (fresh.length === 0) return
      const participants = [...current.participants, ...fresh]
      setCall({ ...current, isGroup: true, participants })
      setError(null)


      fresh.forEach((participant) =>
        sendSignal('invite', participant.id, {
          callId: current.id,
          conversationId: current.conversationId,
          kind: current.kind,
          isGroup: true,
          participants,
        }),
      )
    },
    [isBlocked, sendSignal, setCall],
  )

  const acceptCall = useCallback(async () => {
    const current = callRef.current
    const currentUser = meRef.current
    if (!current || current.status !== 'incoming' || !currentUser) return
    setError(null)
    try {
      await ensureLocalMedia(current.kind)
    } catch {
      completeCall(null)
      return setError('media_denied')
    }
    await ensureIceConfig()
    void hideIncomingCallNotification()
    const joined = {
      ...current,
      status: 'active' as const,
      startedAt: new Date().toISOString(),
      participants: current.participants.map((item) =>
        item.id === currentUser.id ? { ...item, connection: 'connected' as const } : item,
      ),
    }
    setCall(joined)
    patchCallLog(current.id, { outcome: 'answered', answeredAt: new Date().toISOString() })
    stopRingbackTone()
    stopIncomingRingtone()
    void setSpeakerphone(speakerEnabled)
    sendSignal('join', current.initiatorId, { callId: current.id })
    // Join kaybolursa arayan offer üretmez; caller aktif olana kadar tekrarla.
    let attempts = 0
    const joinRetry = window.setInterval(() => {
      const active = callRef.current
      if (!active || active.id !== current.id || active.status !== 'active') {
        window.clearInterval(joinRetry)
        return
      }
      if (linkedRef.current.has(pairKey(currentUser.id, current.initiatorId)) || attempts >= 20) {
        window.clearInterval(joinRetry)
        return
      }
      attempts += 1
      sendSignal('join', current.initiatorId, { callId: current.id })
    }, 2000)
    timersRef.current.push(joinRetry)
  }, [completeCall, ensureIceConfig, ensureLocalMedia, patchCallLog, sendSignal, setCall, speakerEnabled])

  const declineCall = useCallback(() => {
    const current = callRef.current
    if (current) {
      patchCallLog(current.id, { outcome: 'declined', endedAt: new Date().toISOString() })
      sendSignal('decline', current.initiatorId, { callId: current.id })
    }
    completeCall(null)
  }, [completeCall, patchCallLog, sendSignal])

  const endCall = useCallback(() => {
    const current = callRef.current
    if (!current) return
    current.participants
      .filter((participant) => participant.id !== meRef.current?.id)
      .forEach((participant) => sendSignal('end', participant.id, { callId: current.id }))
    completeCall()
  }, [completeCall, sendSignal])

  const toggleMute = useCallback(() => {
    setMuted((previous) => {
      const next = !previous
      localStreamRef.current?.getAudioTracks().forEach((track) => {
        track.enabled = !next && !heldRef.current
      })
      const current = callRef.current
      if (current) {
        setCall({
          ...current,
          participants: current.participants.map((item) =>
            item.id === meRef.current?.id ? { ...item, muted: next } : item,
          ),
        })
      }
      return next
    })
  }, [setCall])

  const toggleVideo = useCallback(() => {
    setVideoEnabled((previous) => {
      const next = !previous
      localStreamRef.current?.getVideoTracks().forEach((track) => {
        track.enabled = next && !heldRef.current
      })
      const current = callRef.current
      if (current) {
        setCall({
          ...current,
          participants: current.participants.map((item) =>
            item.id === meRef.current?.id ? { ...item, videoEnabled: next } : item,
          ),
        })
      }
      return next
    })
  }, [setCall])

  const toggleSpeaker = useCallback(() => {
    setSpeakerEnabled((previous) => {
      void setSpeakerphone(!previous)
      return !previous
    })
  }, [])

  /** Görüşmeyi duraklat/devam ettir: karşı tarafa ses+video geçici durdurulur. */
  const toggleHold = useCallback(() => {
    setHeld((previous) => {
      const next = !previous
      heldRef.current = next
      localStreamRef.current?.getTracks().forEach((track) => {
        track.enabled = !next && !(muted && track.kind === 'audio')
      })
      const current = callRef.current
      const self = meRef.current
      if (current && self) {
        setCall({
          ...current,
          participants: current.participants.map((item) =>
            item.id === self.id ? { ...item, onHold: next } : item,
          ),
        })
        current.participants
          .filter((item) => item.id !== self.id)
          .forEach((participant) => sendSignal('state', participant.id, { callId: current.id, hold: next }))
      }
      return next
    })
  }, [muted, sendSignal, setCall])

  /** Ön/arka kamera çevirme (görüntülü aramada). */
  const flipCamera = useCallback(async () => {
    const currentStream = localStreamRef.current
    const currentTrack = currentStream?.getVideoTracks()[0]

    // Eğer kamera kapalıysa (videoEnabled === false), yönü değiştirip açıldığında uygula
    // veya kullanıcıya bilgi ver. Şimdilik yönü değiştirip track'i tekrar başlatıyoruz.
    const nextFacing = cameraFacingRef.current === 'user' ? 'environment' : 'user'

    // Yeni track için cihaz ID'si bulmayı dene (mevcut track'i durdurmadan önce)
    let deviceId: string | undefined
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const videoInputs = devices.filter((d) => d.kind === 'videoinput')
      // facingMode'e göre uygun cihazı bul
      const target = videoInputs.find((d) => {
        const facing = (d as MediaDeviceInfo & { facing?: string }).facing
        return facing === nextFacing
      })
      if (target) deviceId = target.deviceId
    } catch {
      console.warn('[flipCamera] enumerateDevices failed, falling back to facingMode')
    }

    let newStream: MediaStream | null = null
    let newTrack: MediaStreamTrack | null = null

    // 1. deviceId ile dene
    if (deviceId) {
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { deviceId: { exact: deviceId } },
        })
        newTrack = newStream.getVideoTracks()[0]
      } catch (e) {
        console.warn('[flipCamera] getUserMedia with exact deviceId failed:', e)
      }
    }

    // 2. facingMode exact ile dene
    if (!newTrack) {
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { exact: nextFacing } },
        })
        newTrack = newStream.getVideoTracks()[0]
      } catch (e) {
        console.warn('[flipCamera] getUserMedia with exact facingMode failed:', e)
      }
    }

    // 3. facingMode ideal (fallback) ile dene
    if (!newTrack) {
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: nextFacing },
        })
        newTrack = newStream.getVideoTracks()[0]
      } catch (e) {
        console.warn('[flipCamera] getUserMedia with ideal facingMode failed:', e)
      }
    }

    // Hiçbiri başarılı olmadıysa hata ver ve çık
    if (!newTrack) {
      console.warn('[flipCamera] All camera switch attempts failed')
      return
    }

    // Yeni track'in enabled durumunu videoEnabled ile eşitle
    newTrack.enabled = videoEnabled

    // Mevcut track'i durdur (Android'de kamerayı kilitlememek için)
    if (currentTrack) {
      currentTrack.stop()
      currentStream?.removeTrack(currentTrack)
    }

    // Başarılı: yeni track'i yerel stream'e ekle
    cameraFacingRef.current = nextFacing
    if (currentStream && newTrack) {
      currentStream.addTrack(newTrack)
    } else if (newStream) {
      // Mevcut ses track'lerini koru, sadece video değiştir
      const audioTracks = currentStream?.getAudioTracks() ?? []
      const mergedStream = new MediaStream([...audioTracks, newTrack])
      localStreamRef.current = mergedStream
      setLocalStream(mergedStream)
    }

    // Tüm aktif RTCPeerConnection video sender'larında replaceTrack çağır
    // Transceiver üzerinden bul (eski track stop edildiği için sender.track null olabilir)
    await Promise.all(
      Array.from(peersRef.current.entries()).map(async ([participantId, peer]) => {
        // Bağlantı kapalıysa atla
        if (peer.connectionState === 'closed' || peer.connectionState === 'failed') {
          console.warn(`[flipCamera] Skipping peer ${participantId}: connectionState=${peer.connectionState}`)
          return
        }

        // Video sender'ları transceiver üzerinden bul (daha güvenilir)
        const videoSenders = peer
          .getTransceivers()
          .filter((t) => t.receiver.track?.kind === 'video' && t.sender)
          .map((t) => t.sender)

        if (videoSenders.length === 0) {
          // Fallback: sender.track ile dene (track henüz ended olmamış olabilir)
          const fallbackSenders = peer.getSenders().filter((s) => s.track?.kind === 'video')
          if (fallbackSenders.length > 0) {
            videoSenders.push(...fallbackSenders)
          }
        }

        if (videoSenders.length === 0) {
          console.warn(`[flipCamera] No video sender found for peer ${participantId}`)
          return
        }

        // Tüm video sender'lar için replaceTrack çağır
        await Promise.all(
          videoSenders.map(async (sender) => {
            try {
              await sender.replaceTrack(newTrack)
              console.log(`[flipCamera] replaceTrack succeeded for peer ${participantId}`)
            } catch (err) {
              console.warn(`[flipCamera] replaceTrack failed for peer ${participantId}:`, err)
            }
          })
        )
      })
    )

    // Eski video track'i temizle (yeni track eklendikten sonra)
    if (currentTrack && currentStream) {
      currentStream.removeTrack(currentTrack)
    }
  }, [videoEnabled])

  /** Bağlı Bluetooth/kablolu ses çıkış cihazlarını tazele. */
  const refreshAudioDevices = useCallback(async () => {
    const devices = await getBluetoothDevices()
    setAudioDevices(devices)
  }, [])

  /** Ses çıkışını seçilen cihaza yönlendir (-1 = otomatik). */
  const selectAudioDevice = useCallback((id: number) => {
    setAudioDeviceId(id)
    void setAudioDevice(id)
  }, [])

  const handleSignal = useCallback(
    async (row: SignalRow) => {
      const currentUser = meRef.current
      if (!currentUser || !row?.payload?.callId || row.sender_id === currentUser.id) return
      if (row.id) {
        if (seenSignalsRef.current.has(row.id)) return
        seenSignalsRef.current.add(row.id)
        if (seenSignalsRef.current.size > 500) seenSignalsRef.current.clear()
      }
      await ensureIceConfig()
      const current = callRef.current
      const payload = row.payload
      // Her sinyal gönderenin numarasını taşır; yanıt hedefi buradan öğrenilir.
      const signalPhone = canonicalPeerPhone(payload.phone ?? '', getOwnPhone() || currentUser.phone || '')
      if (signalPhone) phoneByPeerRef.current.set(row.sender_id, signalPhone)
      // Eski userId sorunu: sunucu tarafından çözülen güncel Tomkay ID'sini kişinin userId'si olarak kaydet.
      if (signalPhone && row.sender_id) {
        void updateContactUserIdRef.current?.(signalPhone, row.sender_id)
      }

      if (row.kind === 'invite') {
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'received',
          from: row.sender_id,
          callId: payload.callId,
          server: getActiveTomkayServerUrl(),
        })
        // Aynı aramanın farklı kanaldan gelen kopyası zaten ekranda veya
        // bağlanmışsa yeniden "meşgul" demek yanlış olur; sadece ACK yenilenir.
        if (current && current.id === payload.callId) {
          if (current.status === 'outgoing') return
          sendSignal('ringing', row.sender_id, { callId: payload.callId })
          return
        }
        if (current && current.status !== 'ended') {
          sendSignal('decline', row.sender_id, { callId: payload.callId })
          return
        }
        const ownPhone = getOwnPhone() || currentUser.phone || ''
        const callerPhone = toE164(
          payload.phone || usersRef.current.find((item) => item.id === row.sender_id)?.phone || '',
          dialCodeFromPhone(ownPhone),
        )
        if (phoneDigits(callerPhone).length >= 7) phoneByPeerRef.current.set(row.sender_id, callerPhone)
        // "Bilinmeyen arayanları sessize al": rehberde olmayan numaralar çaldırmaz, yalnızca kayıt düşer.
        if (getKxPrefs().privacy.silenceUnknownCallers && !isContactPhone(callerPhone)) {
          upsertCallLog({
            id: payload.callId,
            ownerId: currentUser.id,
            peerId: row.sender_id,
            peerName:
              payload.participants?.find((item) => item.id === row.sender_id)?.name ||
              usersRef.current.find((item) => item.id === row.sender_id)?.displayName ||
              callerPhone ||
              row.sender_id,
            peerPhone: callerPhone,
            conversationId: payload.conversationId ?? '',
            direction: 'incoming',
            outcome: 'missed',
            kind: payload.kind ?? 'audio',
            startedAt: new Date().toISOString(),
            durationSeconds: 0,
          })
          return
        }
        // 2. aşama: cihaz sinyali aldı, kullanıcı daha yanıtlamadı bile olsa
        // arayan tarafa CALL_RINGING onayı gönderilir.
        sendSignal('ringing', row.sender_id, { callId: payload.callId })
        const callerName =
          payload.participants?.find((item) => item.id === row.sender_id)?.name ||
          usersRef.current.find((item) => item.id === row.sender_id)?.displayName ||
          row.sender_id
        upsertCallLog({
          id: payload.callId,
          ownerId: currentUser.id,
          peerId: row.sender_id,
          peerName: callerName,
          peerPhone: callerPhone,
          conversationId: payload.conversationId ?? '',
          direction: 'incoming',
          outcome: 'missed',
          kind: payload.kind ?? 'audio',
          startedAt: new Date().toISOString(),
          durationSeconds: 0,
        })
        void showIncomingCallNotification({
          callId: payload.callId,
          caller: callerName,
          video: payload.kind === 'video',
        })
        setCall({
          id: payload.callId,
          conversationId: payload.conversationId ?? '',
          kind: payload.kind ?? 'audio',
          status: 'incoming',
          isGroup: Boolean(payload.isGroup),
          initiatorId: row.sender_id,
          participants: payload.participants ?? [],
        })
        setError(null)
        setVideoEnabled(payload.kind === 'video')
        if (soundRef.current) startIncomingRingtone()
        // Cevaplanmayan gelen arama 60 sn sonra otomatik kapanır; aksi halde
        // arayan taraf iptal etse bile cihaz sonsuza kadar çalmaya devam eder.
        const incomingTimer = window.setTimeout(() => {
          const pending = callRef.current
          if (pending?.id !== payload.callId || pending.status !== 'incoming') return
          sendSignal('end', row.sender_id, { callId: payload.callId }, callerPhone)
          completeCall(null)
        }, 60_000)
        timersRef.current.push(incomingTimer)
        return
      }

      if (!current || current.id !== payload.callId) {
        // Arama bağlantımın sahibi henüz odaya girmediyse katılma isteği sessizce beklenir;
        // katılan kişi isteği tekrar eder.
        if (!current && row.kind === 'join' && isOwnActiveCallLink(payload.callId)) return
        // Arayan çoktan kapattıysa alıcının askıda kalmaması için karşı tarafa
        // end döner; özellikle ACK kaybında oluşan tek taraflı ringing'i temizler.
        if (row.kind === 'join' || row.kind === 'offer' || row.kind === 'answer') {
          sendSignal('end', row.sender_id, { callId: payload.callId })
        }
        return
      }

      if (row.kind === 'ringing') {
        if (current.status !== 'outgoing') return
        // Eski userId sorunu: çalınan yanıtı (ringing) gönderen tarafın güncel Tomkay ID'sini kaydet.
        const peerPhone = phoneByPeerRef.current.get(row.sender_id)
        if (peerPhone && row.sender_id) {
          void updateContactUserIdRef.current?.(peerPhone, row.sender_id)
        }
        pendingInvitesRef.current.delete(payload.callId)
        ringingSinceRef.current.set(payload.callId, Date.now())
        setCall({
          ...current,
          status: 'ringing',
          participants: current.participants.map((item) =>
            item.id === current.initiatorId ? item : { ...item, connection: 'connecting' },
          ),
        })
        if (soundRef.current) startRingbackTone()
        return
      }

      if (row.kind === 'join') {
        if (current.status !== 'active' && current.status !== 'outgoing' && current.status !== 'ringing') return
        const participantId = row.sender_id
        let participants = current.participants.map((item) =>
          item.id === participantId ? { ...item, connection: 'connected' as const } : item,
        )
        // Arama bağlantısıyla (veya sonradan) katılan, listede olmayan kişiyi ekle.
        if (!participants.some((item) => item.id === participantId)) {
          const known = usersRef.current.find((item) => item.id === participantId)
          participants = [
            ...participants,
            {
              id: participantId,
              name: payload.callerName || known?.displayName || participantId,
              avatarUrl: known?.avatarUrl ?? '',
              muted: false,
              videoEnabled: false,
              connection: 'connected',
            },
          ]
          if (isOwnActiveCallLink(current.id)) noteLinkJoin(current.id)
        }
        const active: ActiveCall = {
          ...current,
          status: 'active',
          startedAt: current.startedAt ?? new Date().toISOString(),
          participants,
        }
        setCall(active)
        patchCallLog(current.id, { outcome: 'answered', answeredAt: active.startedAt ?? new Date().toISOString() })
        stopRingbackTone()
        void setSpeakerphone(speakerEnabled)
        try {
          await ensureLocalMedia(current.kind)
        } catch {
          return setError('media_denied')
        }
        await offerTo(participantId)
        const otherIds = participants
          .filter((item) => item.id !== currentUser.id && item.id !== participantId && item.connection === 'connected')
          .map((item) => item.id)
        otherIds.forEach((otherId) => {
          const offererId = pairKey(otherId, participantId).split('|')[0]
          sendSignal('peer', participantId, { callId: payload.callId, peerId: otherId, offererId })
          sendSignal('peer', otherId, { callId: payload.callId, peerId: participantId, offererId })
        })
        return
      }

      if (row.kind === 'peer' && payload.peerId) {
        if (current.status !== 'active') return
        const key = pairKey(currentUser.id, payload.peerId)
        if (linkedRef.current.has(key)) return
        if (payload.offererId === currentUser.id) {
          void offerTo(payload.peerId)
        } else {
          preparePeerForOffer(payload.peerId)
        }
        return
      }

      if (row.kind === 'offer' && payload.sdp) {
        if (current.status !== 'active' && current.status !== 'outgoing' && current.status !== 'ringing') return
        // Aynı anda iki taraf da offer ürettiyse daha küçük kimlik kazanır.
        if (offeringRef.current.has(row.sender_id) && currentUser.id < row.sender_id) return
        try {
          const peer = createPeer(row.sender_id)
          await peer.setRemoteDescription(payload.sdp)
          // SDP'den önce gelen adaylar burada sırayla uygulanır.
          await flushIce(row.sender_id)
          const answer = await peer.createAnswer()
          await peer.setLocalDescription(answer)
          if (peer.localDescription) {
            sendSignal('answer', row.sender_id, { callId: payload.callId, sdp: peer.localDescription })
          }
        } catch {
          setError('call_setup_failed')
        }
        return
      }

      if (row.kind === 'answer' && payload.sdp) {
        const peer = peersRef.current.get(row.sender_id) ?? createPeer(row.sender_id)
        if (peer.signalingState !== 'have-local-offer') {
          // Offer daha gönderilmediyse answer'ı kaybetme, beklet.
          pendingAnswerRef.current.set(row.sender_id, payload.sdp)
          return
        }
        try {
          await peer.setRemoteDescription(payload.sdp)
          await flushIce(row.sender_id)
        } catch {
          setError('call_setup_failed')
        }
        return
      }

      if (row.kind === 'ice' && (payload.candidate || payload.candidates?.length)) {
        const peer = peersRef.current.get(row.sender_id) ?? createPeer(row.sender_id)
        const candidates = payload.candidates ?? (payload.candidate ? [payload.candidate] : [])
        if (!peer.remoteDescription) {
          const pending = pendingIceRef.current.get(row.sender_id) ?? []
          pending.push(...candidates)
          pendingIceRef.current.set(row.sender_id, pending)
          return
        }
        for (const candidate of candidates) {
          try {
            await peer.addIceCandidate(candidate)
          } catch {
            /* expired candidate */
          }
        }
        return
      }

      if (row.kind === 'state') {
        setCall({
          ...current,
          participants: current.participants.map((item) =>
            item.id === row.sender_id
              ? {
                  ...item,
                  screenSharing: Boolean(payload.screen),
                  ...(payload.hold !== undefined ? { onHold: Boolean(payload.hold) } : {}),
                }
              : item,
          ),
        })
        return
      }

      if (row.kind === 'end' || row.kind === 'decline') {
        // Grup aramasında (veya arama bağlantısında) başlatıcı dışındaki biri ayrılınca
        // arama diğer katılımcılar için sürer.
        if (current.isGroup && row.sender_id !== current.initiatorId) {
          const remaining = current.participants.filter((item) => item.id !== row.sender_id)
          const hostingLink = current.initiatorId === currentUser.id && isOwnActiveCallLink(current.id)
          if (hostingLink || remaining.some((item) => item.id !== currentUser.id)) {
            peersRef.current.get(row.sender_id)?.close()
            peersRef.current.delete(row.sender_id)
            linkedRef.current.delete(pairKey(currentUser.id, row.sender_id))
            const stream = remoteStreamsRef.current[row.sender_id]
            if (stream) {
              stream.getTracks().forEach((track) => track.stop())
              delete remoteStreamsRef.current[row.sender_id]
              setRemoteStreams({ ...remoteStreamsRef.current })
            }
            setCall({ ...current, participants: remaining })
            return
          }
        }
        patchCallLog(current.id, {
          ...(row.kind === 'decline' ? { outcome: 'declined' as const } : {}),
          endedAt: new Date().toISOString(),
        })
        completeCall(null)
      }
    },
    [completeCall, createPeer, ensureIceConfig, ensureLocalMedia, flushIce, offerTo, patchCallLog, preparePeerForOffer, sendSignal, setCall, speakerEnabled, upsertCallLog],
  )
  handleSignalRef.current = handleSignal

  useEffect(() => {
    const handler = () => setOwnPhoneState(getOwnPhone())
    window.addEventListener(OWN_PHONE_EVENT, handler)
    return () => window.removeEventListener(OWN_PHONE_EVENT, handler)
  }, [])

  // Ön plan servisi görüşme (gelen/giden/çalıyor/aktif) sırasında normal,
  // görüşme yokken FCM yapılandırılmamışsa "çevrimiçi" modunda çalışır.
  // google-services.json olmadan FCM jetonu alınamıyor; bu durumda uygulama
  // arka plana atıldığında WebView/WebSocket askıya alınırsa gelen arama
  // hiç ulaşmıyordu. Sessiz (ses/titreşim yok) servis, süreci ve sinyal
  // bağlantısını canlı tutar; arama sırasında tam ekran bildirim açılır.
  useEffect(() => {
    const active = Boolean(call && call.status !== 'ended')
    if (!me?.id) {
      void stopCallService()
      return
    }
    if (active) {
      void startCallService(false)
      return
    }
    let cancelled = false
    void isPushAvailable().then((available) => {
      if (cancelled) return
      if (available) void stopCallService()
      else void startCallService(true)
    })
    return () => {
      cancelled = true
    }
  }, [me?.id, call?.status])

  useEffect(() => {
    const current = meRef.current
    if (!current) {
      stopInternetSignaling()
      return
    }
    void startInternetSignaling(
      {
        id: current.id,
        name: current.displayName,
        phone: ownPhone || current.phone || '',
      },
      (row: SignalRow) => {
        void handleSignalRef.current(row)
      },
    )
    return () => stopInternetSignaling()
    // Numara değişimi aşağıdaki updateInternetIdentity ile soketi kapatmadan
    // yapılır; yeniden bağlanma bekleyen davetleri düşürmesin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id])

  useEffect(() => {
    if (!me?.id) return
    void updateInternetIdentity({
      id: me.id,
      name: me.displayName,
      phone: ownPhone || me.phone || '',
    })
  }, [me?.id, me?.displayName, me?.phone, ownPhone])

  useEffect(() => {
    startNetworkEvents()
    const handler = () => {
      retryInvites()
      refreshIceServers()
      iceReadyRef.current = null
      void ensureIceConfig().then(() => {
        peersRef.current.forEach((peer) => {
          try { peer.setConfiguration(iceConfigRef.current) } catch { /* eski sürüm */ }
        })
      })
    }
    window.addEventListener(NETWORK_CHANGE_EVENT, handler)
    return () => window.removeEventListener(NETWORK_CHANGE_EVENT, handler)
  }, [ensureIceConfig, retryInvites])

  useEffect(() => {
    if (!me) return
    const userId = me.id
    channelRef.current?.unsubscribe()
    const channel = supabase
      .channel(`kaytom-calls-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'call_signals', filter: `receiver_id=eq.${userId}` },
        (event) => {
          void handleSignalRef.current(event.new as SignalRow)
        },
      )
      .subscribe()
    channelRef.current = channel as unknown as RealtimeChannel
    return () => {
      channel.unsubscribe()
    }
  }, [me?.id, mode])

  useEffect(() => {
    const handler = (event: Event) => {
      const row = (event as CustomEvent<SignalRow>).detail
      if (row) void handleSignalRef.current(row)
    }
    window.addEventListener('kaytom:relay-signal', handler)
    window.addEventListener('kaytom:tomkay-signal', handler)
    return () => {
      window.removeEventListener('kaytom:relay-signal', handler)
      window.removeEventListener('kaytom:tomkay-signal', handler)
    }
  }, [])

  useEffect(() => {
    if (call?.status !== 'active' || !call.startedAt) return
    const start = Date.parse(call.startedAt)
    const tick = () => {
      const seconds = Math.max(0, Math.floor((Date.now() - start) / 1000))
      setElapsed(seconds)
      if (settingsRef.current.maxCallMinutes > 0 && seconds >= settingsRef.current.maxCallMinutes * 60) {
        void endCall()
      }
    }
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [call?.startedAt, call?.status, endCall])

  useEffect(() => () => closeMedia(), [closeMedia])

  // Aktif aramada: Wi-Fi/CPU kilitleri alınır, Bluetooth cihaz listesi tazelenir
  // ve ses çıkış cihazı değişiklikleri (kulaklık bağlandı/koptu) izlenir.
  // Otomatik yönlendirme native tarafta (routeToBestDevice) anında yapılır;
  // burada yalnızca arayüz durumu güncellenir.
  useEffect(() => {
    if (call?.status !== 'active') {
      if (call == null) setAudioDeviceId(-1)
      return
    }
    void acquireCallLocks()
    void refreshAudioDevices()
    const off = onAudioDeviceChanged((change) => {
      setAudioDeviceId(change.id ?? -1)
      void refreshAudioDevices()
    })
    return () => {
      off()
    }
  }, [call?.status, refreshAudioDevices])

  const value = useMemo<CallContextValue>(
    () => ({
      call,
      localStream,
      remoteStreams,
      muted,
      videoEnabled,
      speakerEnabled,
      elapsed,
      error,
      startCall,
      startDirectCall,
      addCallParticipants,
      screenSharing,
      screenStream,
      screenShareSupported,
      startScreenShare,
      stopScreenShare,
      hostLinkCall,
      joinLinkCall,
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
      clearError: () => setError(null),
      callHistory,
      removeCallHistoryEntry,
      clearCallHistory,
    }),
    [
      call,
      callHistory,
      clearCallHistory,
      localStream,
      remoteStreams,
      muted,
      videoEnabled,
      speakerEnabled,
      elapsed,
      error,
      removeCallHistoryEntry,
      startCall,
      startDirectCall,
      addCallParticipants,
      screenSharing,
      screenStream,
      screenShareSupported,
      startScreenShare,
      stopScreenShare,
      hostLinkCall,
      joinLinkCall,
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
    ],
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}

export function useCall(): CallContextValue {
  const context = useContext(CallContext)
  if (!context) throw new Error('useCall must be used inside CallProvider')
  return context
}
