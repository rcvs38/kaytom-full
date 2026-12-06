export default async (page, args) => {
  const needle = args[0] || ''
  const r = await page.evaluate(`(() => {
    const bubbles = Array.from(document.querySelectorAll('[data-testid="message-bubble"]'));
    const all = bubbles.map((b) => {
      const img = b.querySelector('img[alt]');
      return {
        alt: img ? img.getAttribute('alt') : null,
        natural: img ? img.naturalWidth : -1,
        complete: img ? img.complete : false,
        src: img ? (img.getAttribute('src')||'').slice(0,24) : '',
      };
    });
    const target = all.filter((x) => x.alt && x.alt.includes(${JSON.stringify(needle)}));
    return JSON.stringify({ all: all.slice(-6), target: target.slice(-3) });
  })()`)
  console.log(r)
}
