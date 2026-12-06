export default async (page) => {
  const v = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  const head = await page.evaluate(`(() => { const h = document.querySelector('header'); return h ? (h.innerText||'').replace(/\\s+/g,' ').trim().slice(0,30) : 'no-header'; })()`)
  console.log('VIEWER_AFTER_BACK=' + v + ' HEAD=' + head)
  const running = await page.evaluate(`document.body ? true : false`)
  console.log('APP_DOM_ALIVE=' + running)
}
