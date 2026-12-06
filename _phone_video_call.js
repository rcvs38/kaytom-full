// Aramalar sekmesindeki ilk 'Ramazan PC' kaydının Görüntülü arama butonuna bas
export default async (page, args) => {
  const c = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    // Ramazan PC kaydına ait ilk 'Görüntülü arama başlat' butonunu bul
    const entry = btns.find(b => (b.textContent||'').includes('Ramazan PC') && (b.textContent||'').includes('Sesli'));
    const video = btns.find(b => (b.getAttribute('aria-label')||'').includes('Görüntülü') && (b.getAttribute('aria-label')||'').includes('arama'));
    if (!video) return 'missing-video';
    const r = video.getBoundingClientRect();
    if (r.width === 0 || r.y > 300) {
      // İlk görünür (üstteki) video butonuna bas
      const visible = btns.filter(b => (b.getAttribute('aria-label')||'').includes('Görüntülü') && b.getBoundingClientRect().width > 0).sort((a,b) => a.getBoundingClientRect().y - b.getBoundingClientRect().y)[0];
      if (!visible) return 'none-visible';
      visible.click();
      return 'clicked:top-video';
    }
    video.click();
    return 'clicked:first-video';
  })()`, { timeout: 8000 })
  console.log('VIDEO_CLICK=' + c)
  await page.sleep(1500)
  const r = await page.evaluate(`(() => {
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-200);
    return JSON.stringify({ bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('AFTER=' + r)
}
