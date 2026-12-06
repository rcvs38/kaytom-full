// Sohbeti aç (etiket metnine göre), ardından üst barı ve kompozörü döker.
export default async (page, args) => {
  const chatLabel = args[0] || 'PC TEST'
  // Sohbet listesinde görünen en uygun kartı bul: body metninde aradığımız etikete
  // sahip ilk tıklanabilir kart.
  const opened = await page.evaluate(`(() => {
    const label = ${JSON.stringify(chatLabel)};
    const candidates = [];
    document.querySelectorAll('button, [role="button"], a, div').forEach((el) => {
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const t = el.querySelector('button, [role="button"], a');
      if (!t && txt.includes(label) && txt.length < 80) {
        const r = el.getBoundingClientRect();
        if (r.width > 100 && r.height > 40 && r.width < 500) {
          candidates.push({ el, txt, y: r.y });
        }
      }
    });
    if (!candidates.length) return 'missing';
    candidates.sort((a, b) => a.y - b.y);
    const picked = candidates[0];
    picked.el.click();
    return picked.txt;
  })()`)
  console.log('OPENED_CHAT=' + opened)
  await page.sleep(1200)
  const header = await page.evaluate(`(() => {
    const head = document.querySelector('header');
    if (!head) return null;
    const rect = head.getBoundingClientRect();
    const buttons = [];
    head.querySelectorAll('button').forEach((b) => {
      const r = b.getBoundingClientRect();
      const label = b.getAttribute('aria-label') || b.getAttribute('title') || b.textContent || '';
      buttons.push({ label: label.trim().slice(0, 40), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    });
    return JSON.stringify({
      x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.width), h: Math.round(rect.height),
      text: (head.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120),
      buttons,
    });
  })()`)
  console.log('HEADER=' + header)
  const inputs = await page.evaluate(`(() => {
    const out = [];
    document.querySelectorAll('input, textarea, [contenteditable="true"]').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width < 2) return;
      out.push({ tag: el.tagName, ph: el.getAttribute('placeholder') || '', testid: el.getAttribute('data-testid') || '', x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    });
    return JSON.stringify(out);
  })()`)
  console.log('INPUTS=' + inputs)
}
