// Gelen aramayı kabul eder veya aramayı bitirir. Param: accept|end|state
export default async (page, args) => {
  const action = args[0] || 'state'
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const labels = btns.map((b) => ((b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\\s+/g, ' ')).slice(0, 40));
    if (${JSON.stringify(action)} === 'state') return JSON.stringify(labels.filter((a) => a));
    const want = ${JSON.stringify(action)} === 'accept' ? ['Kabul et', 'Kabul'] : ['Aramayı bitir', 'Bitir', 'Kapat'];
    const btn = btns.find((b) => {
      const a = (b.getAttribute('aria-label') || b.textContent || '').trim().toLowerCase();
      return want.some((w) => a.includes(w.toLowerCase()));
    });
    if (!btn) return 'missing';
    btn.click();
    return 'clicked';
  })()`)
  console.log('CALL_ACTION=' + action + ' -> ' + r)
  await page.sleep(1200)
}
