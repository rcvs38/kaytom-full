// Kişiler listesinde hedef numara ara
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const targets = ['+4915901068747', '+491590106879', '+491590106874'];
    const body = document.body ? document.body.innerText || '' : '';
    const hits = {};
    targets.forEach(t => { hits[t] = body.includes(t); });
    const sevda = [];
    document.querySelectorAll('*').forEach((el) => {
      const txt = (el.textContent || '').trim();
      if (!el.querySelector('*') && txt && (txt.includes('Sevda') || targets.some(t => txt.includes(t)))) {
        const r2 = el.getBoundingClientRect();
        sevda.push({ txt: txt.slice(0, 60), x: Math.round(r2.x), y: Math.round(r2.y), w: Math.round(r2.width), h: Math.round(r2.height) });
      }
    });
    const allPhones = [...new Set(Array.from(document.querySelectorAll('*')).map(el => (el.textContent||'').trim()).filter(t => /\\+49159[0-9]{6,7}/.test(t)))].slice(0, 10);
    return JSON.stringify({ hits, sevda: sevda.slice(0, 10), phones159: allPhones, len: body.length });
  })()`, { timeout: 8000 })
  console.log(r)
}
