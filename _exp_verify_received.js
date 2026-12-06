// Alıcı tarafta yeni gelen medya mesajını doğrular.
// Param: beklenecek dosya adı, tür (image|video|file), azami bekleme süresi ms.
export default async (page, args) => {
  const fileName = args[0] || ''
  const kind = args[1] || 'image'
  const timeoutMs = Number(args[2]) || 25000
  const started = Date.now()
  let report = null
  while (Date.now() - started < timeoutMs) {
    report = await page.evaluate(`(() => {
      const bubbles = document.querySelectorAll('[data-testid="message-bubble"]');
      const out = [];
      for (const b of bubbles) {
        const img = b.querySelector('img[alt]');
        const video = b.querySelector('video');
        const fileBtn = b.querySelector('[data-testid="message-bubble"] button') ? null : null;
        const texts = Array.from(b.querySelectorAll('span')).map((s) => s.textContent || '');
        const text = (b.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 140);
        out.push({
          kind: img ? 'image' : video ? 'video' : (b.innerText || '').length > 0 && /MB|KB|B\\b/.test(b.innerText) ? 'fileMaybe' : 'text',
          alt: img ? (img.getAttribute('alt') || '') : '',
          videoSrc: video ? (video.getAttribute('src') || '').slice(0, 24) : '',
          imgLoaded: img ? img.complete && img.naturalWidth > 0 : false,
          text,
        });
      }
      return JSON.stringify(out.slice(-8));
    })()`)
    let list
    try {
      list = JSON.parse(report)
    } catch {
      list = []
    }
    const match = list.find((m) => {
      if (fileName && (m.text.includes(fileName) || m.alt.includes(fileName))) return true
      return false
    })
    if (match && (match.kind === kind || (kind === 'file' && (match.kind === 'fileMaybe' || match.kind === 'image')))) {
      console.log('RECEIVED_MATCH=', JSON.stringify(match))
      console.log('RECEIVED_OK')
      return
    }
    await page.sleep(1000)
  }
  console.log('RECEIVED_TAIL=', report)
  console.log('RECEIVED_TIMEOUT')
}
