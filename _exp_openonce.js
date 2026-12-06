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
  await page.sleep(1500)
  const v1 = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  console.log('VIEWER_OPENED=' + v1)
  // Şimdi tam bir pas: geri tuşu CDP dışından basılacak
}
