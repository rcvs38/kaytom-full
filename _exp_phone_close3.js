export default async (page) => {
  const r = await page.evaluate(`(() => {
    const viewer = document.querySelector('[class*="bg-slate-950/95"]');
    if (!viewer) return 'no-viewer';
    // Dış katmanın onMouseDown'ını tetikle (arka plan dokunuşu)
    viewer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    return 'bg-mousedown';
  })()`)
  console.log('AT=' + r)
  await page.sleep(1200)
  const after = await page.evaluate(`document.querySelectorAll('[class*="bg-slate-950/95"]').length`)
  console.log('VIEWER_AFTER=' + after)
  if (after > 0) {
    // React bileşeni kabuğunu zorla kaldır: durumu temizlemek için mesaj geçmişini değil DOM'u dene
    const body = await page.evaluate(`document.body.innerText.replace(/\\s+/g,' ').trim().slice(0,70)`)
    console.log('BODY=' + body)
  }
}
