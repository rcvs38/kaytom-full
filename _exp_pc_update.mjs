// PC (Electron) OTA canlı test sürücüsü — KAYTOM masaüstü uygulamasını CDP ile sürer.
// Kullanım:
//   node _exp_pc_update.mjs [ws-url-or-http-json-url] [--tap]
//   ws-url-or-http-json-url: http://127.0.0.1:9222/json (üste) ya da ws://.../devtools/page/...
//   --tap: "Şimdi Güncelle" butonuna otomatik tıklar (indirme/kurulum akışını tetikler).
import WebSocket from 'ws'

const argIndex = () => {
  const extra = process.argv.slice(2).filter((a) => !a.startsWith('--'))
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'))
  return { url: extra[0] || '', tap: flags.includes('--tap') }
}
const { url, tap } = argIndex()

async function resolvePageWs(input) {
  let target = input
  if (!target) target = 'http://127.0.0.1:9222/json'
  if (/^https?:\/\//.test(target) && !target.includes('/devtools/')) {
    const list = await fetch(target).then((r) => r.json())
    const page = (list || []).find((item) => item.type === 'page') || (list || [])[0]
    if (!page) throw new Error('CDP sayfası bulunamadı: ' + JSON.stringify(list).slice(0, 200))
    target = page.webSocketDebuggerUrl
  }
  return target
}

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.on('open', resolve)
    ws.on('error', reject)
  })
  let id = 0
  const pending = new Map()
  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id
      pending.set(mid, { resolve, reject })
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  await send('Runtime.enable').catch(() => undefined)
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.exceptionDetails) {
      throw new Error('eval exception: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text).slice(0, 300))
    }
    return result.result?.value
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  return { evaluate, sleep, close: () => ws.close() }
}

function summarize(text) {
  if (!text) return ''
  return text.replace(/\s+/g, ' ').trim().slice(0, 600)
}

;(async () => {
  const wsUrl = await resolvePageWs(url)
  console.log('[pc-update] CDP bağlanıyor:', wsUrl)
  const { evaluate, sleep, close } = await connect(wsUrl)

  // Uygulama durumu: köprü, sürüm, kullanıcı arayüzü metni
  const probe = await evaluate(`(async () => {
    const bridge = window.kaytomAppUpdate;
    const version = bridge && typeof bridge.getVersion === 'function' ? await bridge.getVersion() : '';
    const tomkay = window.kaytomTomkay && typeof window.kaytomTomkay.info === 'function' ? await window.kaytomTomkay.info() : null;
    return {
      platform: navigator.userAgent.slice(0, 60),
      hasBridge: !!bridge,
      version,
      tomkay: tomkay ? (tomkay.url || '') : '',
      bodyHasUpdate: /güncelleme|update|verfügbar|aktualisierung/i.test(document.body.innerText),
      body: document.body.innerText.replace(/\\s+/g, ' ').trim().slice(0, 900),
    };
  })()`)
  console.log('[pc-update] PROBE:', JSON.stringify(probe, null, 2))

  if (!tap) {
    close()
    return
  }

  // "Şimdi Güncelle" benzeri ana butonu bul ve tıkla (busy değilse).
  const clicked = await evaluate(`(async () => {
    const buttons = [...document.querySelectorAll('button')];
    const target = buttons.filter(b => !b.disabled).find(b => {
      const txt = (b.innerText || '').trim().toLowerCase();
      return /şimdi güncelle|update now|jetzt updaten/.test(txt);
    });
    if (!target) return { ok: false, found: buttons.map(b => (b.innerText || '').trim()).slice(0, 12) };
    target.click();
    return { ok: true, label: (target.innerText || '').trim() };
  })()`)
  console.log('[pc-update] TAP:', JSON.stringify(clicked, null, 2))
  if (!clicked.ok) {
    close()
    return
  }

  // İndirme ilerlemesi + durum metni gözle
  for (let i = 0; i < 40; i += 1) {
    await sleep(1500)
    const state = await evaluate(`(async () => {
      const txt = document.body.innerText.replace(/\\s+/g, ' ').trim();
      return {
        downloading: /indiriliyor|downloading|wird geladen/i.test(txt),
        installing: /kurulum başl|installation/i.test(txt) && /indiriliyor|downloading/i.test(txt) === false,
        percent: (txt.match(/(\\d+)%/) || [])[1] || '',
        head: txt.slice(0, 500),
      };
    })()`)
    console.log('[pc-update] durum', i, JSON.stringify(state))
    if (state.installing || /%/.test(state.percent)) {
      // ilerleme başladı; birkaç tur izle
      await sleep(4000)
      const finalState = await evaluate(`document.body.innerText.replace(/\\s+/g,' ').trim().slice(0,700)`)
      console.log('[pc-update] FINAL:', finalState)
      close()
      return
    }
  }
  close()
})().catch((error) => {
  console.error('[pc-update] HATA:', error?.message ?? error)
  process.exit(1)
})