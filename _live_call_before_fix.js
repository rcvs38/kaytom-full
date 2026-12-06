// WS kare yakalama: Geri -> Sevda sohbeti -> sesli arama (gerçek UI)
export default async (page, args) => {
  await page.evaluate(`(() => {
    window.__wsOut = window.__wsOut || [];
    if (!window.__wsPatched) {
      const orig = WebSocket.prototype.send;
      WebSocket.prototype.send = function (data) {
        try { window.__wsOut.push(String(data)); } catch (e) {}
        return orig.apply(this, arguments);
      };
      window.__wsPatched = true;
    }
  })()`, { timeout: 8000 })
  // Geri tuşları (en fazla 3)
  for (let i = 0; i < 3; i++) {
    const back = await page.evaluate(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const b = btns.find(el => (el.getAttribute('aria-label')||'').trim() === 'Geri');
      if (!b) return false;
      const r = b.getBoundingClientRect();
      if (r.width === 0) return false;
      b.click(); return true;
    })()`, { timeout: 8000 })
    if (!back) break
    await page.sleep(700)
  }
  const list = await page.evaluate(`(() => (document.body.innerText||'').replace(/\\s+/g,' ').slice(0,300))()`, { timeout: 8000 })
  console.log('AFTER_BACK=' + list)
  // Sevda sohbetini aç
  const opened = await page.evaluate(`(() => {
    const label = 'Sevda cvs';
    const els = Array.from(document.querySelectorAll('button, [role="button"], a, div'));
    let best = null;
    for (const el of els) {
      const t = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (t.startsWith(label) && t.length < 80) {
        const r = el.getBoundingClientRect();
        if (r.width > 150 && r.height > 40) {
          if (!best || r.width * r.height < best.area) best = { el, t, area: r.width * r.height };
        }
      }
    }
    if (!best) return 'missing';
    best.el.click();
    return 'clicked:' + best.t.slice(0, 30) + ' area=' + Math.round(best.area);
  })()`, { timeout: 8000 })
  console.log('OPEN=' + opened)
  await page.sleep(1500)
  // Sesli arama
  const r1 = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||'').toLowerCase().includes('sesli'));
    if (!b) return 'missing';
    b.click(); return 'clicked:' + (b.getAttribute('aria-label')||'');
  })()`, { timeout: 8000 })
  console.log('VOICE=' + r1)
  await page.sleep(7000)
  const r2 = await page.evaluate(`(() => {
    const frames = (window.__wsOut || []).slice(-80);
    const clean = frames.map((f) => {
      try {
        const o = JSON.parse(f);
        if (!o.t) return null;
        let sum = o.t;
        if (o.t === 'send') sum += ' to=' + (o.to||'');
        if (o.t === 'lookupMany') sum += ' phones=' + JSON.stringify((o.phones||[]).slice(0,3)) + ' ids=' + JSON.stringify((o.ids||[]).slice(0,3));
        if (o.t === 'lookup') sum += ' id=' + (o.id||'');
        if (o.t === 'phone-register') sum += ' phone=' + o.phone;
        if (o.t === 'fcm') sum += ' token-present=' + (String(o.token||'').length>10);
        if (o.r !== undefined) sum += ' r=' + o.r;
        if (o.t === 'send' && o.hint) sum += ' hint=' + JSON.stringify(o.hint);
        return sum;
      } catch (e) { return null; }
    }).filter(Boolean);
    return JSON.stringify({ frames: clean });
  })()`, { timeout: 8000 })
  console.log('CAPTURE=' + r2)
}
