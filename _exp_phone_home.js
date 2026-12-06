export default async (page) => {
  const list = await page.evaluate(`(() => {
    const items = [];
    document.querySelectorAll('[role="button"], button, a').forEach((el) => {
      const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60);
      if (!label) return;
      const r = el.getBoundingClientRect();
      if (r.width < 8) return;
      items.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    });
    return JSON.stringify(items.slice(0, 40));
  })()`);
  console.log('BUTTONS=' + list);
  const body = await page.evaluate(`document.body.innerText.replace(/\\s+/g,' ').slice(0,300)`);
  console.log('BODY=' + body);
}
