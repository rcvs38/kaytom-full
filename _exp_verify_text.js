// Aranan metin sohbet listesinde/mesajlarda görünene kadar bekler. Param: metin, süre sn
export default async (page, args) => {
  const needle = args[0] || ''
  const timeoutMs = (Number(args[1]) || 20) * 1000
  const started = Date.now()
  let last = ''
  while (Date.now() - started < timeoutMs) {
    const body = await page.evaluate(`(() => {
      const msgs = document.querySelectorAll('[data-testid="message-bubble"]');
      let lastBubble = '';
      if (msgs.length) lastBubble = msgs[msgs.length - 1].innerText.replace(/\\s+/g,' ').trim().slice(0,200);
      return JSON.stringify({ body: (document.body.innerText||'').replace(/\\s+/g,' ').slice(-1200), lastBubble });
    })()`)
    let parsed
    try { parsed = JSON.parse(body) } catch { parsed = { body: '' } }
    last = (parsed.body || '') + '|' + (parsed.lastBubble || '')
    if (last.includes(needle)) {
      console.log('TEXT_RECEIVED_TRUE lastBubble=' + parsed.lastBubble)
      console.log('TEXT_VERIFY_OK')
      return
    }
    await page.sleep(800)
  }
  console.log('TEXT_VERIFY_TIMEOUT last200=' + last.slice(-200))
}
