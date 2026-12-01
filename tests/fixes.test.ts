/* KAYTOM düzeltmeleri için bağımsız testler (esbuild ile paketlenip node'da çalışır). */
import assert from 'node:assert/strict'

// ---- Ortam taklidi ---------------------------------------------------------
const store = new Map<string, string>()
;(globalThis as any).window = globalThis
;(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  key: (i: number) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size },
}
;(globalThis as any).fetch = async () => ({})

let passed = 0
async function test(name: string, fn: () => void | Promise<void>) {
  try {
    await fn()
    passed += 1
    console.log(`  ok  ${name}`)
  } catch (error) {
    console.error(`FAIL  ${name}\n`, error)
    process.exitCode = 1
  }
}

const OWN = '+4915112345678'
localStorage.setItem('kaytom_own_phone_v1', OWN)

const { canonicalPeerPhone, phoneAliasKeys, resolvePeerPhone, resolveConversationTargets, samePhone } =
  await import('../src/lib/peerTargets')
const { phoneDigits } = await import('../src/lib/phone')

// ---- Fix 1/2: telefon normalizasyonu ve hedef çözümleme ---------------------
await test('+49 / 0049 / ulusal / ham rakam aynı numaraya iner', () => {
  const forms = ['+491701234567', '00491701234567', '01701234567', '491701234567']
  const digits = new Set(forms.map((f) => phoneDigits(canonicalPeerPhone(f, OWN))))
  assert.equal(digits.size, 1)
  assert.equal([...digits][0], '491701234567')
})

await test('samePhone biçimden bağımsız', () => {
  assert.ok(samePhone('0049 170 1234567', '+49 170 1234567'))
  assert.ok(!samePhone('+491701234567', '+491701234568'))
})

await test('phoneAliasKeys +49, ham rakam, 0049 ve yerel e-postayı içerir', () => {
  const keys = phoneAliasKeys('01701234567').concat()
  // Ulusal biçim için kendi numaramızın ülke kodu kullanılır.
  assert.ok(keys.includes('+491701234567'))
  assert.ok(keys.includes('491701234567'))
  assert.ok(keys.includes('00491701234567'))
  assert.ok(keys.includes('491701234567@phone.kaytom.local'))
})

await test('resolvePeerPhone: profilde telefon yok, yerel e-postadan bulunur', () => {
  const users: any[] = [{ id: 'user_a', email: '491701234567@phone.kaytom.local', phone: '' }]
  assert.equal(resolvePeerPhone('user_a', { users, contacts: [], ownPhone: OWN }), '+491701234567')
})

await test('resolvePeerPhone: rehber kaydı userId ile eşleşir (ulusal biçim)', () => {
  const users: any[] = [{ id: 'user_b', email: 'x@contact.kaytom.local', phone: '' }]
  const contacts: any[] = [{ id: 'c1', name: 'B', phone: '01701234567', userId: 'user_b' }]
  assert.equal(resolvePeerPhone('user_b', { users, contacts, ownPhone: OWN }), '+491701234567')
})

await test('resolvePeerPhone: ipucu önceliklidir', () => {
  const users: any[] = [{ id: 'user_c', email: '', phone: '+491111111111' }]
  assert.equal(resolvePeerPhone('user_c', { users, contacts: [], ownPhone: OWN }, '0049 170 1234567'), '+491701234567')
})

await test('resolveConversationTargets: ben hariç, tekilleştirilmiş', () => {
  const users: any[] = [
    { id: 'me', email: '', phone: OWN },
    { id: 'u1', email: '', phone: '+491701234567' },
    { id: 'u1b', email: '', phone: '01701234567' },
  ]
  const t = resolveConversationTargets(['me', 'u1', 'u1b'], 'me', { users, contacts: [], ownPhone: OWN })
  assert.equal(t.length, 1)
  assert.equal(t[0].phone, '+491701234567')
})

// ---- Fix 4: VoiceRecorder.stop() 400 ms koruması -----------------------------
await test('onstop hiç gelmese bile stop() ~400 ms içinde dosya üretir, mikrofon kapanır', async () => {
  let trackStopped = 0
  const track = { stop: () => { trackStopped += 1 } }
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'node',
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) },
    },
  })
  class FakeRecorder {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = ''
    ondataavailable: ((e: any) => void) | null = null
    onstop: (() => void) | null = null
    onerror: (() => void) | null = null
    start() { this.state = 'recording' }
    requestData() { this.ondataavailable?.({ data: new Blob([new Uint8Array(4096)]) }) }
    stop() { this.state = 'inactive' /* onstop ASLA tetiklenmez */ }
  }
  ;(globalThis as any).MediaRecorder = FakeRecorder
  const { VoiceRecorder } = await import('../src/lib/audio')
  const recorder = new VoiceRecorder()
  await recorder.start()
  await new Promise((r) => setTimeout(r, 650))
  const startedAt = Date.now()
  const [a, b] = await Promise.all([recorder.stop(), recorder.stop()]) // çift "Durdur"
  const took = Date.now() - startedAt
  assert.ok(took >= 350 && took < 900, `stop() süresi beklenmedik: ${took} ms`)
  assert.equal(a, b, 'çift stop aynı sonucu döndürmeli')
  assert.ok(a.blob.size >= 4096)
  assert.equal(a.extension, 'webm')
  assert.equal(trackStopped, 1, 'mikrofon akışı kapatılmalı')
})

await test('onstop zamanında gelirse beklemeden döner', async () => {
  class QuickRecorder {
    static isTypeSupported = () => true
    state = 'inactive'
    mimeType = 'audio/webm'
    ondataavailable: ((e: any) => void) | null = null
    onstop: (() => void) | null = null
    onerror: (() => void) | null = null
    start() { this.state = 'recording' }
    requestData() { this.ondataavailable?.({ data: new Blob([new Uint8Array(2048)]) }) }
    stop() { this.state = 'inactive'; setTimeout(() => this.onstop?.(), 20) }
  }
  ;(globalThis as any).MediaRecorder = QuickRecorder
  const { VoiceRecorder } = await import('../src/lib/audio')
  const recorder = new VoiceRecorder()
  await recorder.start()
  await new Promise((r) => setTimeout(r, 600))
  const t0 = Date.now()
  const result = await recorder.stop()
  assert.ok(Date.now() - t0 < 300)
  assert.ok(result.blob.size >= 2048)
})

// ---- Fix 3: id_taken otomatik kurtarma ---------------------------------------
await test('id_taken: eski kimlik silinir, yeni anahtar çiftiyle yeniden kayıt olunur', async () => {
  const { tomkayIdForPhone, createTomkayIdentity, serializeTomkayIdentity } = await import('../src/lib/tomkayCrypto')
  const tomkay = await import('../src/lib/tomkayRelay')
  localStorage.setItem('kaytom_tomkay_server_v1', 'wss://relay.test')

  const id = await tomkayIdForPhone(OWN)
  const stale = await createTomkayIdentity(OWN)
  localStorage.setItem(`kaytom_tomkay_identity_v1_${id}`, JSON.stringify(serializeTomkayIdentity(stale)))
  const staleEd = Buffer.from(stale.edPub).toString('base64')
  // Başka bir (eski) kimliğin kalıntısı da temizlenmeli.
  localStorage.setItem('kaytom_tomkay_identity_v1_legacy', '{"junk":true}')

  const registrations: string[] = []
  let sockets = 0
  class FakeSocket {
    static OPEN = 1
    readyState = 0
    onopen: any; onmessage: any; onclose: any; onerror: any
    protocol = ''
    constructor(public url: string) {
      sockets += 1
      const attempt = sockets
      setTimeout(() => {
        this.readyState = 1
        this.onopen?.({})
        this.onmessage?.({ data: JSON.stringify({ t: 'challenge', nonce: Buffer.from(new Uint8Array(32)).toString('base64') }) })
      }, 5)
      ;(this as any).attempt = attempt
    }
    send(raw: string) {
      const msg = JSON.parse(raw)
      const reply = (m: any) => setTimeout(() => this.onmessage?.({ data: JSON.stringify(m) }), 5)
      if (msg.t === 'register') {
        registrations.push(msg.edPub)
        if (msg.edPub === staleEd || (this as any).attempt === 1) {
          // Sunucu bu kimliği başka anahtarla tanıyor: id_taken
          reply({ t: 'error', code: 'id_taken', r: msg.r })
        } else {
          reply({ t: 'registered', r: msg.r })
        }
      } else if (msg.t === 'auth') {
        reply({ t: 'ready' })
      }
    }
    close() { this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1000, reason: '', wasClean: true }), 0) }
  }
  ;(globalThis as any).WebSocket = FakeSocket

  const events: string[] = []
  ;(globalThis as any).addEventListener = undefined
  ;(globalThis as any).dispatchEvent = (e: any) => { events.push(e.detail?.event); return true }
  ;(globalThis as any).CustomEvent = class { detail: any; constructor(_t: string, init: any) { this.detail = init?.detail } }

  await tomkay.startTomkay(OWN, {})
  for (let i = 0; i < 100 && tomkay.getTomkayStatus() !== 'online'; i += 1) await new Promise((r) => setTimeout(r, 20))

  assert.equal(tomkay.getTomkayStatus(), 'online', `online olunamadı; olaylar: ${events.join(',')}`)
  assert.ok(events.includes('id_taken_recovery'), 'kurtarma tetiklenmeli')
  assert.ok(events.includes('id_taken_recovered'))
  assert.ok(registrations.length >= 2, 'yeniden kayıt denenmeli')
  assert.ok(!registrations.slice(1).includes(staleEd), 'eski anahtar tekrar gönderilmemeli')
  assert.equal(localStorage.getItem('kaytom_tomkay_identity_v1_legacy'), null, 'eski kimlik kalıntısı silinmeli')
  const saved = JSON.parse(localStorage.getItem(`kaytom_tomkay_identity_v1_${id}`)!)
  assert.notEqual(saved.edPub, staleEd, 'yeni anahtar çifti saklanmalı')
  tomkay.stopTomkay()
})

console.log(`\n${passed} test geçti`)
