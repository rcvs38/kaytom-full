// Ekran görüntüsü + body metni dökümü
export default async (page, args) => {
  const out = args[0] || 'shot_overview.png'
  await page.shot(out)
  console.log('SHOT=' + out)
  const body = await page.evaluate(`(() => { const t = document.body ? (document.body.innerText || '') : ''; const btns = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,30)).filter(Boolean).slice(0,40); return JSON.stringify({ head: t.slice(0,1200), btns }); })()`, { timeout: 8000 })
  console.log('BODY=' + body)
}
