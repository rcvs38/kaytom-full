export default async (page) => {
  const r = await page.evaluate(`(() => {
    const darks = Array.from(document.querySelectorAll('[class*="slate-950"]'));
    const first = darks[0];
    let closeResult = 'none';
    if (first) {
      const btns = Array.from(first.querySelectorAll('button'));
      const closeBtn = btns.find((b) => (b.getAttribute('aria-label')||'').toLowerCase().includes('kapat'));
      if (closeBtn) {
        // Hem mousedown hem click deneyelim
        closeBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        closeBtn.click();
        closeResult = 'clicked';
      }
    }
    return JSON.stringify({ count: darks.length, closeResult: closeResult });
  })()`)
  console.log('CLOSE_RS=' + r)
  await page.sleep(1500)
  const after = await page.evaluate(`document.querySelectorAll('[class*="slate-950"]').length`)
  console.log('SLAITE_COUNT_AFTER=' + after)
}
