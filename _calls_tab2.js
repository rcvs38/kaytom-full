// Ana listeye dön, Aramalar sekmesini aç (text ile sağlam tıklama)
export default async (page, args) => {
  for (let i = 0; i < 3; i++) {
    const back = await page.evaluate(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find(el => (el.getAttribute('aria-label')||'').trim() === 'Geri');
      if (!b) return false;
      const r = b.getBoundingClientRect();
      if (r.width === 0) return false;
      b.click(); return true;
    })()`, { timeout: 8000 })
    if (!back) break
    await page.sleep(600)
  }
  const c = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button, nav a, [role="tab"]'));
    const all = btns.map(el => ({ el, t: (el.textContent||'').trim() })).filter(o => o.t === 'Aramalar');
    const b = all[all.length - 1];
    if (!b) return 'missing';
    b.el.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('TAB=' + c)
  await page.sleep(1100)
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).map(el => {
      const r2 = el.getBoundingClientRect();
      return { t: (el.getAttribute('aria-label')||el.textContent||'').trim().replace(/\\s+/g,' ').slice(0,45), y: Math.round(r2.y), x: Math.round(r2.x), w: Math.round(r2.width), h: Math.round(r2.height) };
    }).filter(o => o.t && o.w > 0).slice(0, 30);
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-400);
    return JSON.stringify({ btns, bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('CALLS=' + r)
}
