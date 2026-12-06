// PC uygulaması durumu
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const out = { ownPhone: (localStorage.getItem('kaytom_own_phone_v1')||''), identity: '' };
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('kaytom_tomkay_identity')) { try { out.identity = JSON.parse(localStorage.getItem(k)).id; } catch (e) { out.identity = k; } }
    }
    const body = (document.body ? document.body.innerText : '') || '';
    const btns = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,30)).filter(Boolean).slice(0,25);
    return JSON.stringify({ out, head: body.replace(/\\s+/g,' ').slice(0,300), btns });
  })()`, { timeout: 8000 })
  console.log(r)
}
