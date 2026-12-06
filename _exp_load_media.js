// Medya kapısını tıklar ve video/yüklemenin gerçekleştiğini doğrular.
export default async (page) => {
  const gateOk = await page.click('[data-testid="media-gate"]').catch((e) => 'err:' + e.message)
  console.log('GATE_TAP=' + gateOk)
  await page.sleep(2500)
  const r = await page.evaluate(`(() => {
    const bubbles = Array.from(document.querySelectorAll('[data-testid="message-bubble"]'));
    const last = bubbles[bubbles.length - 1];
    if (!last) return 'none';
    const video = last.querySelector('video');
    const img = last.querySelector('img[alt]');
    return JSON.stringify({
      hasVideo: !!video,
      videoSrc: video ? (video.getAttribute('src')||'').slice(0,24) : '',
      videoReady: video ? video.readyState : -1,
      hasImg: !!img,
      imgNatural: img ? img.naturalWidth : -1,
      text: (last.innerText||'').replace(/\\s+/g,' ').trim().slice(0,60),
    });
  })()`)
  console.log('AFTER_TAP=' + r)
}
