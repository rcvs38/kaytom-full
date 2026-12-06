// "Aramayı bitir" butonuna bas
export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const b = btns.find(el => {
      const t = (el.getAttribute('aria-label')||el.textContent||'').trim();
      return t.toLowerCase().includes('bitir') || t.includes('Reddet');
    });
    if (!b) return 'missing';
    b.click(); return 'clicked';
  })()`, { timeout: 8000 })
  console.log('END_CALL=' + r)
}
