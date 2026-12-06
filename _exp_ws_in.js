// CDP Network.webSocketFrame* olaylarıyla röle gidiş/dönüş frame'lerini yakalar.
export default async (page, args) => {
  const testId = args[0] || 'gallery-input'
  const filePath = args[1]
  const frames = []
  const onSent = (p) => {
    try {
      const m = JSON.parse(p.response.payloadData)
      frames.push({ dir: 'SENT', t: m.t, to: m.to, env: m.env ? JSON.stringify(m.env).length : undefined, phones: m.phones })
    } catch {}
  }
  const onRecv = (p) => {
    try {
      const m = JSON.parse(p.response.payloadData)
      frames.push({ dir: 'RECV', t: m.t, users: m.users ? (m.users[0] ? m.users[0].id : null) : undefined, code: m.code, response: m.response })
    } catch {}
  }
  await page.sendRaw('Network.enable', {}).catch(() => undefined)
  // _cdp.mjs send is private; use evaluate to hook WebSocket network? Use CDP events via our own ws in script? Fallback: poll.
  // Since we can't subscribe events here, we patch the app socket responses indirectly:
  // Use the WS capture + later inspect incoming via Network events is not possible with this driver.
  // Instead, instrument the app's ws onmessage by patching WebSocket constructor.
  await page.evaluate(`(() => {
    const Orig = window.WebSocket;
    const frames = [];
    window.__wsframes = frames;
    function Patched(url, protocols) {
      const w = new Orig(url, protocols);
      const origAdd = w.addEventListener ? w.addEventListener.bind(w) : null;
      w.addEventListener('message', function (e) {
        try {
          const m = JSON.parse(e.data);
          frames.push({ dir: 'IN', t: m.t, code: m.code, users: m.users ? (m.users[0] ? m.users[0].id : null) : undefined, list: m.list });
        } catch {}
      });
      return w;
    }
    // İleti alımını dinlemek için mevcut soketin onmessage'ını sarmalayamayız; bu yüzden
    // mevcut bağlantıyı değiştirmeden yalnızca ilerideki event'leri yakalarız.
  })()`)
  const abs = await page.setFiles(`input[data-testid="${testId}"]`, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(12000)
  const recv = await page.evaluate(`JSON.stringify(window.__wsframes || [])`)
  console.log('IN_FRAMES=' + JSON.stringify(JSON.parse(recv || '[]').slice(-25)))
}
