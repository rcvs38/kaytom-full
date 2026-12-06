export default async (page, args) => {
  const r = await page.evaluate(`(() => {
    const body = (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 1200);
    const dlgs = Array.from(document.querySelectorAll('*')).filter(el => el.children.length === 0).map(el => (el.textContent||'').trim()).filter(t => t && (t.includes('1.0.6') || t.toLowerCase().includes('güncelle') || t.toLowerCase().includes('update') || t.toLowerCase().includes('aktualis'))).slice(0, 12);
    return JSON.stringify({ bodyTail: body.slice(body.length-500), up: dlgs });
  })()`)
  console.log('PROBE=' + r)
}