export default async (page) => {
  const r = await page.evaluate(`(() => {
    const close = Array.from(document.querySelectorAll('[class*="slate-950"] button')).find((b) => (b.getAttribute('aria-label')||'').includes('Kapat') || (b.getAttribute('title')||'').includes('Kapat'));
    if (close) { close.click(); return 'closed'; }
    const dark = document.querySelector('[class*="slate-950"]');
    if (!dark) return 'no-viewer';
    return 'no-close-btn';
  })()`)
  console.log('CLOSE=' + r)
  await page.sleep(1000)
  const dark = await page.evaluate(`!!document.querySelector('[class*="slate-950"]')`)
  console.log('VIEWER_GONE=' + (!dark))
}
