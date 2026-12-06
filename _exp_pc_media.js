export default async (page) => {
  const opened = await page.evaluate(`(() => {
    const bubbles = Array.from(document.querySelectorAll('[data-testid="message-bubble"]'));
    for (let i = bubbles.length - 1; i >= 0; i -= 1) {
      const img = bubbles[i].querySelector('img[alt]');
      if (img && img.naturalWidth > 0) { img.click(); return 'opened:' + img.getAttribute('alt'); }
    }
    return 'no-img';
  })()`)
  console.log('OPEN=' + opened)
  await page.sleep(1000)
  const before = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  console.log('VIEWER_BEFORE=' + before)
  const closed = await page.evaluate(`(() => {
    const viewer = document.querySelector('[class*="bg-slate-950/95"]');
    if (!viewer) return 'no-viewer';
    const btn = Array.from(viewer.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label')||'').toLowerCase().includes('kapat'));
    if (!btn) return 'no-btn';
    btn.click();
    return 'clicked';
  })()`)
  console.log('CLOSE=' + closed)
  await page.sleep(1200)
  const after = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  console.log('VIEWER_AFTER=' + after)
}
