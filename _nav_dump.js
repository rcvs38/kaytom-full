// Nav tiklamasi sonrasi durum
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).map(el => {
      const r2 = el.getBoundingClientRect();
      return { t: (el.textContent||'').replace(/\\s+/g,' ').trim().slice(0,28), y: Math.round(r2.y), x: Math.round(r2.x), w: Math.round(r2.width), h: Math.round(r2.height), aria: (el.getAttribute('aria-label')||'').slice(0,28) };
    }).filter(o => o.t || o.aria).slice(0, 60);
    return JSON.stringify({ h: innerHeight, btns });
  })()`, { timeout: 8000 })
  console.log(r)
}
