// Kişiler sekmesini aç ve telefon numaralarını listele
export default async (page, args) => {
  const clicked = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button, nav button, [role="tab"], button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||el.title||'').toLowerCase().includes('kişiler') || (el.textContent||'').trim() === 'Kişiler');
    if (!b) return 'missing';
    b.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('CLICK_KISILER=' + clicked)
  await page.sleep(1000)
  const r = await page.evaluate(`(() => {
    const phoneish = [];
    document.querySelectorAll('*').forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (/^\\+?[0-9][0-9\\s().-]{6,19}$/.test(txt) && !el.querySelector('*')) phoneish.push(txt);
    });
    const t = (document.body.innerText || '').replace(/\\s+/g,' ').slice(-900);
    return JSON.stringify({ phones: [...new Set(phoneish)].slice(0, 15), tail: t });
  })()`, { timeout: 8000 })
  console.log('KISILER=' + r)
}
