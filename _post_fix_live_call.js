// Post-fix canlı arama testi: Sevda (+4915901068747) sohbetinde GERÇEK sesli/görüntülü arama
// Param: audio | video
export default async (page, args) => {
  const kind = args[0] || 'audio'
  const needle = kind === 'video' ? 'Görüntülü' : 'Sesli'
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
  // Ana listeye dön (Geri)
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
    await page.sleep(600)
  }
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
          if (!best || r.width * r.height < best.area) best = { el, area: r.width * r.height };
        }
      }
    }
    if (!best) return 'missing';
    best.el.click();
    return 'opened';
  })()`, { timeout: 8000 })
  console.log('OPEN_CHAT=' + opened)
  await page.sleep(1300)
  // GERÇEK arama butonuna bas
  const r1 = await page.evaluate(`(() => {
    const btns = Array.from(document.querySelectorAll('header button'));
    const b = btns.find(el => (el.getAttribute('aria-label')||'').toLowerCase().includes(${JSON.stringify(needle.toLowerCase())}));
    if (!b) return 'missing';
    b.click();
    return 'clicked:' + (b.getAttribute('aria-label')||'');
  })()`, { timeout: 8000 })
  console.log('CALL_CLICK=' + r1)
  await page.sleep(8000)
  // Kareler + overlay durumu
  const r2 = await page.evaluate(`(() => {
    const frames = (window.__wsOut || []).slice(-70);
    const clean = frames.map((f) => {
      try {
        const o = JSON.parse(f);
        if (!o.t) return null;
        let sum = o.t;
        if (o.t === 'send') sum += ' to=' + (o.to||'');
        if (o.t === 'lookupMany') sum += ' phones=' + JSON.stringify((o.phones||[]).slice(0,3)) + ' ids=' + JSON.stringify((o.ids||[]).slice(0,4));
        if (o.t === 'call-start') sum += ' to=' + (o.to||'') + ' type=' + (o.callType||'');
        if (o.t === 'phone-register') sum += ' phone=' + o.phone;
        if (o.t === 'fcm') sum += ' token=' + (String(o.token||'').length>10 ? 'present' : 'none');
        if (o.r !== undefined) sum += ' r=' + o.r;
        if (o.t === 'send' && o.hint) sum += ' hint=' + JSON.stringify(o.hint);
        return sum;
      } catch (e) { return null; }
    }).filter(Boolean);
    const overlay = Array.from(document.querySelectorAll('button')).map(b => (b.getAttribute('aria-label')||b.textContent||'').trim().replace(/\\s+/g,' ').slice(0,40)).filter(a => a && (a.includes('Kabul')||a.includes('Reddet')||a.includes('bitir')||a.includes('mikrofon')||a.includes('kameran')||a.includes('Aramayı')));
    const body = (document.body.innerText||'').replace(/\\s+/g,' ').slice(-300);
    return JSON.stringify({ frames: clean, overlay: [...new Set(overlay)].slice(0,12), bodyTail: body });
  })()`, { timeout: 8000 })
  console.log('CAPTURE=' + r2)
}
