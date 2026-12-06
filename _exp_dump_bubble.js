export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const bubbles = document.querySelectorAll('[data-testid="message-bubble"]');
    const b = bubbles[bubbles.length - 1];
    if (!b) return 'none';
    const img = b.querySelector('img[alt]');
    const gate = b.querySelector('[data-testid="media-gate"]');
    const video = b.querySelector('video');
    return JSON.stringify({
      bubbleText: (b.innerText||'').replace(/\\s+/g,' ').trim().slice(0,120),
      hasImg: !!img,
      imgAlt: img ? img.getAttribute('alt') : null,
      imgComplete: img ? img.complete : null,
      imgNatural: img ? img.naturalWidth : null,
      imgSrcHead: img ? (img.getAttribute('src')||'').slice(0,28) : null,
      hasGate: !!gate,
      gateText: gate ? (gate.innerText||'').replace(/\\s+/g,' ').trim().slice(0,80) : null,
      hasVideo: !!video,
      html: b.innerHTML.slice(0, 300),
    });
  })()`)
  console.log(r)
}
