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
  ensureCallPermissions,
  hideIncomingCallNotification,
  setCallAudio,
  setSpeakerphone,
  showIncomingCallNotification,
  startCallService,
  stopCallService,
} from './permissions'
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
import { candidateTypeOf, emitIceDiagnostic, getRtcUpdateConfiguration, refreshIceServers } from './iceConfig'
import { NETWORK_CHANGE_EVENT, startNetworkEvents } from './networkInfo'
import { getOwnPhone, OWN_PHONE_EVENT } from './ownPhone'
import { recordDiagnostic } from './diagnostics'
import { getActiveTomkayServerUrl, getTomkayStatus, sendTomkayPayload, tomkayIdFor } from './tomkayRelay'
import { dialCodeFromPhone, phoneDigits, toE164 } from './phone'
import { uuid } from './utils'
import { useApp } from './AppContext'
import type { ActiveCall, CallKind, CallParticipant } from './types'

type SignalKind = 'invite' | 'ringing' | 'join' | 'offer' | 'answer' | 'ice' | 'end' | 'decline' | 'peer'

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
  acceptCall: () => Promise<void>
  declineCall: () => void
  endCall: () => void
  toggleMute: () => void
  toggleVideo: () => void
  toggleSpeaker: () => void
  clearError: () => void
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

export function CallProvider({ children }: { children: ReactNode }) {
  const { me, users, mode, settings, conversations, soundEnabled, isBlocked } = useApp()
  const [call, setCallState] = useState<ActiveCall | null>(null)
  const [muted, setMuted] = useState(false)
  const [videoEnabled, setVideoEnabled] = useState(true)
  const [speakerEnabled, setSpeakerEnabled] = useState(true)
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [ownPhone, setOwnPhoneState] = useState(() => getOwnPhone())

  const callRef = useRef<ActiveCall | null>(null)
  const meRef = useRef(me)
  const usersRef = useRef(users)
  const settingsRef = useRef(settings)
  const soundRef = useRef(soundEnabled)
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
  settingsRef.current = settings
  soundRef.current = soundEnabled

  const setCall = useCallback((next: ActiveCall | null) => {
    callRef.current = next
    setCallState(next)
  }, [])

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

  /** Arama sinyallerini Tomkay şifreli zarf kanalından da iletir. */
  const sendTomkaySignal = useCallback((row: unknown, receiverPhone: string) => {
    if (!receiverPhone) return
    const rowData = row as SignalRow
    const hint =
      rowData.kind === 'invite'
        ? {
            kind: 'call' as const,
            callId: rowData.payload.callId,
            callKind: rowData.payload.kind === 'video' ? ('video' as const) : ('audio' as const),
            fromName: meRef.current?.displayName,
          }
        : undefined
    void tomkayIdFor(receiverPhone)
      .then(async (id) => {
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'signal',
          to: id,
          callId: rowData.payload.callId,
          kind: rowData.payload.kind,
          server: getActiveTomkayServerUrl(),
        })
        const sent = await sendTomkayPayload([id], { type: 'call', row }, hint)
        recordDiagnostic('system', {
          event: 'CALL_INVITE',
          phase: 'result',
          to: id,
          callId: rowData.payload.callId,
          sent,
          error: sent > 0 ? '' : 'tomkay_send_failed',
        })
      })
      .catch((error) => {
        recordDiagnostic('system', { event: 'CALL_INVITE', phase: 'error', error: String(error) })
      })
  }, [])

  const sendSignal = useCallback(
    (kind: SignalKind, receiverId: string, payload: SignalPayload, receiverPhone?: string) => {
      const currentUser = meRef.current
      if (!currentUser) return
      const ownPhone = getOwnPhone() || currentUser.phone || ''
      const rawPhone =
        receiverPhone ||
        phoneByPeerRef.current.get(receiverId) ||
        usersRef.current.find((user) => user.id === receiverId)?.phone ||
        ''
      const normalizedPhone = toE164(rawPhone, dialCodeFromPhone(ownPhone) || dialCodeFromPhone(rawPhone))
      if (phoneDigits(normalizedPhone).length >= 7) phoneByPeerRef.current.set(receiverId, normalizedPhone)
      const finalPayload: SignalPayload =
        kind === 'invite' && ownPhone ? { ...payload, phone: ownPhone } : payload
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
      sendTomkaySignal(row, normalizedPhone)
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
    [sendTomkaySignal],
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
        sendTomkaySignal(invite.row, invite.receiverPhone)
      })
    })
  }, [sendTomkaySignal])

  const ensureLocalMedia = useCallback(async (kind: CallKind) => {
    if (localStreamRef.current) return localStreamRef.current
    // Yerel eklenti yoksa/izin sorgusu başarısızsa bile getUserMedia denenir; WebView kendi iznini ister.
    await ensureCallPermissions(kind).catch(() => false)
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('media_unavailable')
    const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    let stream: MediaStream
    let gotVideo = kind === 'video'
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio,
        video: kind === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24, max: 30 } } : false,
      })
    } catch (error) {
      const name = (error as { name?: string } | null)?.name ?? ''
      // Kamera bulunamadı/kullanımda: görüntülü arama sesli olarak sürsün. İzin reddi ise hata verilir.
      if (kind === 'video' && ['NotFoundError', 'NotReadableError', 'OverconstrainedError', 'AbortError'].includes(name)) {
        stream = await navigator.mediaDevices.getUserMedia({ audio, video: false })
        gotVideo = false
      } else {
        throw error
      }
    }
    localStreamRef.current = stream
    setLocalStream(stream)
    setVideoEnabled(gotVideo)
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
      peer.onicecandidate = (event) => {
        const current = callRef.current
        if (!current) return
        if (!event.candidate) {
          emitIceDiagnostic({ phase: 'gather', state: 'complete', participantId, callId: current.id })
          flushOutboundIce(participantId)
          return
        }
        emitIceDiagnostic({ phase: 'candidate', candidateType: candidateTypeOf(event.candidate) || undefined, participantId, callId: current.id })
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
          remote = event.streams[0] ?? new MediaStream()
          streams[participantId] = remote
        }
        if (!remote.getTracks().some((track) => track.id === event.track.id)) remote.addTrack(event.track)
        // Yeni track gelince arayüz akışı yeniden bağlasın (yeni nesne = yeni render).
        remoteStreamsRef.current = { ...streams }
        setRemoteStreams({ ...remoteStreamsRef.current })
        event.track.onunmute = () => setRemoteStreams({ ...remoteStreamsRef.current })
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
          stats.forEach((report) => {
            if (
              report.type === 'candidate-pair' &&
              (report as RTCIceCandidatePairStats & { selected?: boolean }).selected
            ) {
              selected = report as RTCIceCandidatePairStats
            }
          })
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
        try { peer.setConfiguration(getRtcUpdateConfiguration(iceConfigRef.current.iceServers ?? [])) } catch { /* eski sürüm */ }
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
      if (current) pendingInvitesRef.current.delete(current.id)
      closeMedia()
      stopRingbackTone()
      stopIncomingRingtone()
      void hideIncomingCallNotification()
      void setCallAudio(false)
      setSpeakerphone(false).catch(() => undefined)
      setMuted(false)
      setVideoEnabled(true)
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
    [closeMedia, setCall],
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
      const ownPhone = getOwnPhone() || currentUser.phone || ''
      recipients.forEach((id) => {
        const rawPhone = usersRef.current.find((item) => item.id === id)?.phone || ''
        const normalized = toE164(rawPhone, dialCodeFromPhone(ownPhone) || dialCodeFromPhone(rawPhone))
        if (phoneDigits(normalized).length >= 7) phoneByPeerRef.current.set(id, normalized)
      })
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


      try {
        await ensureLocalMedia(kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      void ensureIceConfig()
      recipients.forEach((id) =>
        sendSignal('invite', id, {
          callId: next.id,
          conversationId,
          kind,
          isGroup: conversation.isGroup,
          participants: next.participants,
        }),
      )
      scheduleRingingTimeout(next.id)
    },
    [completeCall, conversations, ensureIceConfig, ensureLocalMedia, isBlocked, scheduleRingingTimeout, sendSignal, setCall],
  )

  const startDirectCall = useCallback(
    async (userId: string, kind: CallKind, name?: string, phone?: string) => {
      const currentUser = meRef.current
      if (!currentUser || !userId || userId === currentUser.id || callRef.current) return
      if (!settingsRef.current.allowCalls) return setError('calls_disabled')
      if (kind === 'video' && !settingsRef.current.allowVideoCalls) return setError('video_calls_disabled')
      if (isBlocked(userId)) return setError('call_no_participants')
      const ownPhone = getOwnPhone() || currentUser.phone || ''
      const targetPhone = toE164(
        phone || usersRef.current.find((item) => item.id === userId)?.phone || '',
        dialCodeFromPhone(ownPhone),
      )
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
      try {
        await ensureLocalMedia(kind)
      } catch {
        completeCall(null)
        return setError('media_denied')
      }
      void ensureIceConfig()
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
    [completeCall, ensureIceConfig, ensureLocalMedia, isBlocked, scheduleRingingTimeout, sendSignal, setCall],
  )

  const addCallParticipants = useCallback(
    async (userIds: string[]) => {
      const current = callRef.current
      if (!current || current.status !== 'active' || !current.isGroup) {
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
      setCall({ ...current, participants })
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
      sendSignal('decline', current.initiatorId, { callId: current.id })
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
  }, [completeCall, ensureIceConfig, ensureLocalMedia, sendSignal, setCall, speakerEnabled])

  const declineCall = useCallback(() => {
    const current = callRef.current
    if (current) sendSignal('decline', current.initiatorId, { callId: current.id })
    completeCall(null)
  }, [completeCall, sendSignal])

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
        track.enabled = !next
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
        track.enabled = next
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

  const handleSignal = useCallback(
    async (row: SignalRow) => {
      const currentUser = meRef.current
      if (!currentUser || !row?.payload?.callId || row.sender_id === currentUser.id) return
      if (row.id) {
        if (seenSignalsRef.current.has(row.id)) return
        seenSignalsRef.current.add(row.id)
        if (seenSignalsRef.current.size > 500) seenSignalsRef.current.clear()
      }
      const needsIce = row.kind === 'offer' || row.kind === 'answer' || row.kind === 'ice' || row.kind === 'peer'
      if (needsIce) await ensureIceConfig()
      else void ensureIceConfig()
      const current = callRef.current
      const payload = row.payload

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
        // 2. aşama: cihaz sinyali aldı, kullanıcı daha yanıtlamadı bile olsa
        // arayan tarafa CALL_RINGING onayı gönderilir.
        sendSignal('ringing', row.sender_id, { callId: payload.callId })
        const callerName =
          payload.participants?.find((item) => item.id === row.sender_id)?.name ||
          usersRef.current.find((item) => item.id === row.sender_id)?.displayName ||
          row.sender_id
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
        // Arayan çoktan kapattıysa alıcının askıda kalmaması için karşı tarafa
        // end döner; özellikle ACK kaybında oluşan tek taraflı ringing'i temizler.
        if (row.kind === 'join' || row.kind === 'offer' || row.kind === 'answer') {
          sendSignal('end', row.sender_id, { callId: payload.callId })
        }
        return
      }

      if (row.kind === 'ringing') {
        if (current.status !== 'outgoing') return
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
        const participants = current.participants.map((item) =>
          item.id === participantId ? { ...item, connection: 'connected' as const } : item,
        )
        const active: ActiveCall = {
          ...current,
          status: 'active',
          startedAt: current.startedAt ?? new Date().toISOString(),
          participants,
        }
        setCall(active)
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

      if (row.kind === 'end' || row.kind === 'decline') {
        completeCall(null)
      }
    },
    [completeCall, createPeer, ensureIceConfig, ensureLocalMedia, flushIce, offerTo, preparePeerForOffer, sendSignal, setCall, speakerEnabled],
  )
  handleSignalRef.current = handleSignal

  useEffect(() => {
    const handler = () => setOwnPhoneState(getOwnPhone())
    window.addEventListener(OWN_PHONE_EVENT, handler)
    return () => window.removeEventListener(OWN_PHONE_EVENT, handler)
  }, [])

  useEffect(() => {
    if (!me?.id) {
      void stopCallService()
      return
    }
    void startCallService()
  }, [me?.id])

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
          try { peer.setConfiguration(getRtcUpdateConfiguration(iceConfigRef.current.iceServers ?? [])) } catch { /* eski sürüm */ }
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
      acceptCall,
      declineCall,
      endCall,
      toggleMute,
      toggleVideo,
      toggleSpeaker,
      clearError: () => setError(null),
    }),
    [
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
      acceptCall,
      declineCall,
      endCall,
      toggleMute,
      toggleVideo,
      toggleSpeaker,
    ],
  )

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>
}

export function useCall(): CallContextValue {
  const context = useContext(CallContext)
  if (!context) throw new Error('useCall must be used inside CallProvider')
  return context
}
