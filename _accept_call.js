// Gelen aramayı kabul et ve durumu doğrula
export default async (page, args) => {
  const c = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find(el => (el.textContent||'').trim() === 'Kabul et' || (el.getAttribute('aria-label')||'').includes('Kabul'));
    if (!b) return 'missing';
    b.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('ACCEPT=' + c)
  await page.sleep(6000)
  const r = await page.evaluate(`(() => {
    const overlay = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40)).filter(a => a && (a.includes('mikrofon')||a.includes('kameran')||a.includes('hoparlör')||a.includes('Hoparlör')||a.includes('bitir')||a.includes('Aramayı')));
    const vids = Array.from(document.querySelectorAll('video')).map(v => ({ src: v.getAttribute('src') ? 'src' : (v.srcObject ? 'stream' : 'none'), w: v.videoWidth, h: v.videoHeight }));
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-260);
    return JSON.stringify({ overlay: [...new Set(overlay)].slice(0,10), vids, bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('AFTER_ACCEPT=' + r)
}
