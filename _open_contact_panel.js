// Sohbet başlığına tıkla (kişi bilgisi paneli) ve numara ara
export default async (page, args) => {
  const clicked = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||'').includes('Sevda'));
    if (!b) return 'missing';
    b.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('CLICK=' + clicked)
  await page.sleep(1200)
  const r = await page.evaluate(`(() => {
    const t = document.body ? (document.body.innerText || '').replace(/\\s+/g, ' ').trim() : '';
    const phoneish = [];
    document.querySelectorAll('*').forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (/^\\+?[0-9][0-9\\s().-]{6,19}$/.test(txt) && !el.querySelector('*')) phoneish.push(txt);
    });
    return JSON.stringify({ tail: t.slice(-1200), phones: [...new Set(phoneish)].slice(0, 10) });
  })()`, { timeout: 8000 })
  console.log('PANEL=' + r)
}
