// PC: Yeni sohbet akışını bul (input'lar + butonlar)
export default async (page, args) => {
  const r1 = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).map(b => {
      const r2 = b.getBoundingClientRect();
      return { t: (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,30), x: Math.round(r2.x), y: Math.round(r2.y), w: Math.round(r2.width), h: Math.round(r2.height) };
    }).filter(o => o.t && o.w > 0);
    return JSON.stringify(btns);
  })()`, { timeout: 8000 })
  console.log('BTN=' + r1)
}
