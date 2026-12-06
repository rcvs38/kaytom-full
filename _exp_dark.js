export default async (page) => {
  const r = await page.evaluate(`(() => {
    const dark = document.querySelector('[class*="slate-950"]');
    if (!dark) return 'no-slate';
    const rec = dark.getBoundingClientRect();
    const h = dark.innerHTML.slice(0, 200);
    const near = dark.parentElement ? (dark.parentElement.className || '').toString().slice(0, 80) : '';
    const imgs = dark.querySelectorAll('img').length;
    const vids = dark.querySelectorAll('video').length;
    const btns = Array.from(dark.querySelectorAll('button')).map((b)=>((b.getAttribute('aria-label')||b.textContent||'').trim().slice(0,24)));
    return JSON.stringify({ cls: (dark.className||'').toString().slice(0,80), x:Math.round(rec.x), y:Math.round(rec.y), w:Math.round(rec.width), h:Math.round(rec.height), z: (dark.style.zIndex||''), imgs, vids, btns: btns.slice(0,6), html: h });
  })()`)
  console.log('DARK_INFO=' + r)
}
