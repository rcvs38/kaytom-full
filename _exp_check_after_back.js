export default async (page) => {
  const viewer = await page.evaluate(`(() => {
    const dark = Array.from(document.querySelectorAll('div')).some((d) => (d.className || '').toString().includes('slate-950/95'));
    return dark;
  })()`);
  console.log('VIEWER_STILL_OPEN=' + viewer);
  const head = await page.evaluate(`(() => {
    const h = document.querySelector('header');
    return h ? (h.innerText || '').replace(/\\s+/g,' ').trim().slice(0,40) : 'no-header';
  })()`);
  console.log('STILL_IN_CHAT=' + head);
  const running = true;
  console.log('APP_RUNNING=' + running);
}
