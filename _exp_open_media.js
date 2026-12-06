export default async (page) => {
  const r = await page.evaluate(`(() => {
    // En son görsel mesajı: içinde img olan son mesaj balonundaki buton
    const bubbles = Array.from(document.querySelectorAll('[data-testid="message-bubble"]'));
    for (let i = bubbles.length - 1; i >= 0; i -= 1) {
      const img = bubbles[i].querySelector('img[alt]');
      if (img) { img.click(); return 'opened-img:' + img.getAttribute('alt'); }
    }
    return 'no-img';
  })()`);
  console.log('MEDIAVIEW=' + r);
  await page.sleep(1200);
  const visible = await page.evaluate(`JSON.stringify({ viewer: !!document.querySelector('[class*="slate-950/95"], [class*="z-[60]"]'), chat: !!document.querySelector('header') })`);
  console.log('AFTER_OPEN=' + visible);
}
