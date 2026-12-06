// Yerel tomkay sunucusunda 1 GB dosya akışı için gerekli ~3 MB zarf boyutunu doğrular.
import WebSocket from 'ws'
import { once } from 'events'
import { start } from '../server/tomkay/server.js'

const port = 38123
const dbFile = 'tests/tmp-big-env.json'
const handle = start(port, dbFile)

const connect = async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`)
  const sent = []
  ws.on('message', (d) => {
    sent.push(JSON.parse(d.toString()))
  })
  ws.on('error', (e) => console.log('CLIENT_ERR', e.message))
  await once(ws, 'open')
  console.log('CLIENT_OPENED')
  return { ws, sent }
}
const waitFor = (sent, predicate, timeout = 10000) =>
  new Promise((resolve, reject) => {
    const startAt = Date.now()
    const timer = setInterval(() => {
      const hit = sent.find(predicate)
      if (hit) {
        clearInterval(timer)
        resolve(hit)
      } else if (Date.now() - startAt > timeout) {
        clearInterval(timer)
        reject(new Error('timeout waiting: ' + JSON.stringify(sent.map((s) => s.t))))
      }
    }, 50)
  })

const alice = await connect()
await waitFor(alice.sent, (m) => m.t === 'challenge')
alice.ws.send(JSON.stringify({ t: 'register', id: 'alice-big', edPub: Buffer.alloc(32, 1).toString('base64'), xPub: Buffer.alloc(32, 2).toString('base64'), r: 1 }))
await waitFor(alice.sent, (m) => m.t === 'registered')
alice.ws.send(JSON.stringify({ t: 'auth', id: 'alice-big', sig: 'x', r: 2 }))
await waitFor(alice.sent, (m) => m.t === 'ready')

const bob = await connect()
await waitFor(bob.sent, (m) => m.t === 'challenge')
bob.ws.send(JSON.stringify({ t: 'register', id: 'bob-big', edPub: Buffer.alloc(32, 3).toString('base64'), xPub: Buffer.alloc(32, 4).toString('base64'), r: 1 }))
await waitFor(bob.sent, (m) => m.t === 'registered')
bob.ws.send(JSON.stringify({ t: 'auth', id: 'bob-big', sig: 'x', r: 2 }))
await waitFor(bob.sent, (m) => m.t === 'ready')

// ~2 MB raw veri → base64 ~2,8 MB zarf: 1 GB dosyanın 2 MB'lık parçasını simüle eder.
const chunk = Buffer.alloc(2 * 1024 * 1024, 7)
const chunkB64 = chunk.toString('base64')
const env = { enc: chunkB64, iv: 'iv', tag: 'tag' }
console.log('ENV_CHARS=', JSON.stringify(env).length)

alice.ws.send(JSON.stringify({ t: 'send', to: 'bob-big', env, r: 10 }))
const sentResp = await waitFor(alice.sent, (m) => m.t === 'sent')
console.log('ALICE_SENT=', JSON.stringify({ delivered: sentResp.delivered, mid: sentResp.mid }))
const received = await waitFor(bob.sent, (m) => m.t === 'msg')
const envSize = JSON.stringify(received.env).length
console.log('BOB_RECEIVED_ENV_CHARS=', envSize)
console.log('ENV_ROUNDTRIP_OK=', envSize === JSON.stringify(env).length)

// Sunucu kabul hâlâ MAX_ENV altında mı çalışıyor? ~4.3MB'lık dev zarf reddedilmeli.
const tooBig = Buffer.alloc(4 * 1024 * 1024, 9).toString('base64')
alice.ws.send(JSON.stringify({ t: 'send', to: 'bob-big', env: { enc: tooBig }, r: 11 }))
const err = await waitFor(alice.sent, (m) => m.t === 'error' && m.r === 11)
console.log('OVERSIZE_REJECTED=', err.code)

alice.ws.close(); bob.ws.close()
await handle.close()
