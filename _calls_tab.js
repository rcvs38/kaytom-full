// Aramalar sekmesi: arama kayıtları
export default async (page, args) => {
  const c = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.map(el => ({ el, y: el.getBoundingClientRect().y, t: (el.textContent||'').trim() })).filter(o => o.t === 'Aramalar' && o.y > 400).sort((a,b)=>b.y-a.y)[0];
    if (!b) return 'missing';
    b.el.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('TAB=' + c)
  await page.sleep(1000)
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).map(el => {
      const r2 = el.getBoundingClientRect();
      return { t: (el.getAttribute('aria-label')||el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,50), y: Math.round(r2.y), x: Math.round(r2.x), w: Math.round(r2.width), h: Math.round(r2.height) };
    }).filter(o => o.t && o.w > 0).slice(0, 40);
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-350);
    return JSON.stringify({ btns, bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('CALLS=' + r)
}
