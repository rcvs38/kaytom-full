// PC: Yeni sohbette Ramazan'ı (4917682235965) seç ve sesli arama başlat
export default async (page, args) => {
  const clicked = await page.evaluate(`(() => {
    const els = Array.from(document.querySelectorAll('button, [role="button"], div'));
    const el = els.find(el => {
      const t = (el.textContent||'').replace(/\\s+/g,' ').trim();
      return t.includes('4917682235965@phone.kaytom.local') && t.length < 60;
    });
    if (!el) return 'missing';
    el.click();
    return 'clicked';
  })()`, { timeout: 8000 })
  console.log('PICK=' + clicked)
  await page.sleep(1500)
  // Sesli arama butonu
  const vc = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||'').toLowerCase().includes('sesli'));
    if (!b) return 'missing';
    b.click(); return 'clicked:' + (b.getAttribute('aria-label')||'');
  })()`, { timeout: 8000 })
  console.log('VOICE_CLICK=' + vc)
  await page.sleep(9000)
  // Durum
  const r = await page.evaluate(`(() => {
    const overlay = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40)).filter(a => a && (a.includes('Kabul')||a.includes('Reddet')||a.includes('bitir')||a.includes('mikrofon')||a.includes('Aramayı')||a.includes('Bağlanıyor')||a.includes('Arıyor')));
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-260);
    return JSON.stringify({ overlay: [...new Set(overlay)], bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('STATE=' + r)
}
