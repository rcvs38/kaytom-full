// PC: Yeni sohbet dialogunu aç ve içeriğini dök
export default async (page, args) => {
  const c = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||el.textContent||'').trim().replace(/\\s+/g,' ') === 'Yeni sohbet');
    if (!b) return 'missing';
    b.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('CLICK=' + c)
  await page.sleep(900)
  const r = await page.evaluate(`(() => {
    const inputs = Array.from(document.querySelectorAll('input, textarea')).map(i => ({ ph: i.getAttribute('placeholder')||'', v: i.value||'' }));
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-400);
    const btns = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,30)).filter(t => t && t !== 'Yeni sohbet').slice(-12);
    return JSON.stringify({ inputs, bodyTail: body, btns });
  })()`, { timeout: 8000 })
  console.log('DIALOG=' + r)
}
