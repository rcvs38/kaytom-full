// Gerçek Tomkay WebSocket çağrı başlatan (PC roldeki eş). Kayıt+auth el sıkışmasını
// birebir takip eder, gerçek 'call-start' sinyali gönderir, FCM high-prio push tetikler.
// Ayrıca teslim sonrası hedef telefonun ekran görüntüsünü ve UI metnini yakalar.
// Kullanım: node _real_pc_caller.mjs <hedefPhone> [callType] [screenshotDestBase]
import WebSocket from 'ws'
import crypto from 'crypto'
import { execFile } from 'child_process'

await fetch('https://kaytom-tomkay-relay.onrender.com/health', { cache: 'no-store' }).catch(() => {})
await new Promise((r) => setTimeout(r, 1500))

const RELAY = 'wss://kaytom-tomkay-relay.onrender.com'
const TARGET_PHONE = process.argv[2] || '+4917682235965'
const CALL_TYPE = process.argv[3] || 'audio'
const SHOT_BASE = process.argv[4] || ''

const ed = crypto.generateKeyPairSync('ed25519')
const x = crypto.generateKeyPairSync('x25519')
const edPubRaw = ed.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
const xPubRaw = x.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32)
const id = 'user_pc_' + crypto.randomBytes(6).toString('hex')

const b64 = (b) => Buffer.from(b).toString('base64')
const sign = (nonceB64) => crypto.sign(null, Buffer.from(nonceB64, 'base64'), ed.privateKey).toString('base64')
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a)
log('Caller id=', id, 'target=', TARGET_PHONE, 'type=', CALL_TYPE)

function capture() {
  if (!SHOT_BASE) return
  execFile('adb', ['shell', 'screencap', '-p', '/sdcard/_kay_call.png'], () => {
    execFile('adb', ['pull', '/sdcard/_kay_call.png', SHOT_BASE + '.png'], (e2) => {
      log('SHOT -> ' + SHOT_BASE + '.png' + (e2 ? ' err ' + e2.message : ''))
    })
  })
  execFile('adb', ['shell', 'uiautomator', 'dump', '/sdcard/_kay_ui.xml'], () => {
    execFile('adb', ['pull', '/sdcard/_kay_ui.xml', SHOT_BASE + '.ui.xml'], (e2) => {
      log('UIDUMP -> ' + SHOT_BASE + '.ui.xml' + (e2 ? ' err ' + e2.message : ''))
    })
  })
  execFile('adb', ['shell', 'dumpsys', 'notification'], (e2, out) => {
    if (!e2 && /kaytom|aram|Telefon|Incoming|call/i.test(String(out))) {
      const m = String(out).split('\n').filter((l) => /kaytom|aram|Incoming|call/i.test(l)).slice(0, 8).join('\n')
      log('NOTIF:\n' + m)
    }
  })
}

const ws = new WebSocket(RELAY, { origin: 'https://localhost' })
let nonce = null
let authed = false
let callSent = false
let captured = false
const timer = setTimeout(() => { log('TIMEOUT authed=' + authed + ' callSent=' + callSent); process.exit(1) }, 40000)

ws.on('open', () => log('WS open'))
ws.on('error', (e) => log('WS error', e.message))
ws.on('close', () => { log('WS close'); clearTimeout(timer); process.exit(0) })
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString())
  log('< ' + m.t)
  if (m.t === 'challenge') {
    nonce = m.nonce
    ws.send(JSON.stringify({ t: 'register', id, edPub: b64(edPubRaw), xPub: b64(xPubRaw) }))
  } else if (m.t === 'registered') {
    ws.send(JSON.stringify({ t: 'auth', id, sig: sign(nonce) }))
  } else if (m.t === 'ready') {
    authed = true
    ws.send(JSON.stringify({ t: 'phone-register', phone: '+4915901068999', deviceId: 'real-pc-caller', platform: 'pc' }))
    ws.send(JSON.stringify({ t: 'call-start', to: TARGET_PHONE, callType: CALL_TYPE }))
    callSent = true
    log('CALL-START sent to ' + TARGET_PHONE)
  } else if (m.t === 'call-started') {
    log('CALL-STARTED callId=' + m.callId + ' delivered=' + m.delivered)
    if (!captured) { captured = true; setTimeout(capture, 1500) }
  } else if (m.t === 'error') {
    log('SERVER ERROR code=' + m.code)
  }
})