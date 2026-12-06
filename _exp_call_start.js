// Sesli/görüntülü arama başlatır (header butonları). Param: audio|video
export default async (page, args) => {
  const kind = args[0] || 'audio'
  const needle = kind === 'video' ? 'Görüntülü' : 'Sesli'
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button, [role="button"]'));
    const b = btns.find((el) => {
      const a = (el.getAttribute('aria-label') || el.getAttribute('title') || '');
      return a.includes(${JSON.stringify(needle)}) && a.toLowerCase().includes('arama');
    });
    if (!b) return 'missing';
    b.click();
    return 'clicked:' + (b.getAttribute('aria-label') || '');
  })()`)
  console.log('CALL_START=' + r)
  await page.sleep(1500)
  const overlay = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button')).map((b) => {
      const a = (b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 40);
      return a;
    }).filter((a) => a && (a.includes('Kabul') || a.includes('Reddet') || a.includes('bitir') || a.includes('mikrofon') || a.includes('kameran') || a.includes('hoparlö') || a.includes('Mikrofonu') || a.includes('Kamerayı') || a.includes('Hoparlörü')));
    return JSON.stringify([...new Set(btns)].slice(0, 12));
  })()`)
  console.log('CALL_OVERLAY=' + overlay)
  await page.sleep(800)
  await page.shot('evidence_call_' + kind + '.png')
}
