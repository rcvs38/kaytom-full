export default async (page) => {
  const v = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  const head = await page.evaluate(`(() => { const h = document.querySelector('header'); return h ? (h.innerText||'').replace(/\\s+/g,' ').trim().slice(0,30) : 'no-header'; })()`)
  const box = await page.evaluate(`(() => { const b = window.__kaytomBack; return b ? JSON.stringify({fires:b.fires, handled:b.handled.slice(-4)}) : 'no-box'; })()`)
  console.log('VIEWER_AFTER_BACK=' + v + ' HEAD=' + head + ' BACKBOX=' + box)
}
