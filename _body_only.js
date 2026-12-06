// Yalnızca DOM teşhisi (ekran görüntüsü yok)
export default async (page, args) => {
  const body = await page.evaluate(`(() => {
    const t = document.body ? (document.body.innerText || '') : '';
    const btns = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,34)).filter(Boolean).slice(0,50);
    return JSON.stringify({ head: t.slice(0,1400), btns: btns.length, sample: btns });
  })()`, { timeout: 8000 })
  console.log('BODY=' + body)
}
