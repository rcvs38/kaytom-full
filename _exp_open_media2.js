export default async (page) => {
  // Sohbet listesindeki "PC" kartına tıkla (sidebar içindeki, 300px+ genişlikte)
  const r = await page.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('button, a, [role="button"]'));
    const target = cards.find((el) => {
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const r = el.getBoundingClientRect();
      if (r.width < 200 || r.width > 420) return false;
      return /^PC[\\s\\n]/.test(txt) || txt.startsWith('PC ') || txt.startsWith('PC\\n');
    }) || cards.find((el) => {
      const txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      const r = el.getBoundingClientRect();
      return r.width > 200 && r.width < 420 && txt.startsWith('PC');
    });
    if (!target) return 'no-card';
    target.click();
    return 'clicked:' + (target.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 40);
  })()`)
  console.log('CARD_CLICK=' + r)
  await page.sleep(1400)
  const head = await page.evaluate(`(() => {
    const h = document.querySelector('header');
    return h ? (h.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 60) : 'no-header';
  })()`)
  console.log('HEADER_NOW=' + head)
  // Görseli bul ve aç
  const mv = await page.evaluate(`(() => {
    const bubbles = Array.from(document.querySelectorAll('[data-testid="message-bubble"]'));
    for (let i = bubbles.length - 1; i >= 0; i -= 1) {
      const img = bubbles[i].querySelector('img[alt]');
      if (img && img.naturalWidth > 0) { img.click(); return 'opened:' + img.getAttribute('alt'); }
    }
    return 'no-loaded-img';
  })()`)
  console.log('MEDIA_OPEN=' + mv)
  await page.sleep(1200)
  const viewer = await page.evaluate(`(() => {
    const imgs = Array.from(document.querySelectorAll('img'));
    const big = imgs.find((i) => i.getBoundingClientRect().width > 300 && i.getBoundingClientRect().height > 300);
    const dark = Array.from(document.querySelectorAll('div')).some((d) => (d.className || '').toString().includes('slate-950/95'));
    return JSON.stringify({ darkCover: dark, bigImg: !!big });
  })()`)
  console.log('VIEWER_VISIBLE=' + viewer)
}
