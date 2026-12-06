(() => {
  const out = { inputs: [], buttons: [], header: '', body: '', ownPhone: '', identity: '' };
  try { out.ownPhone = localStorage.getItem('kaytom_own_phone_v1') || ''; } catch {}
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.includes('tomkay_identity')) keys.push(k); }
    out.identityKeys = keys;
  } catch {}
  document.querySelectorAll('input, textarea, [contenteditable="true"]').forEach((el) => {
    const r = el.getBoundingClientRect();
    out.inputs.push({
      tag: el.tagName, cls: (el.className || '').toString().slice(0, 60),
      ph: el.getAttribute('placeholder') || '', ce: el.isContentEditable,
      x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
    });
  });
  const seen = new Set();
  document.querySelectorAll('button, [role="button"], [aria-label]').forEach((el) => {
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!label) return;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) return;
    const key = label + r.x + r.y;
    if (seen.has(key)) return; seen.add(key);
    if (/call|ara|video|ses|mikro|gönder|send|telefon/i.test(label)) {
      out.buttons.push({ label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
    }
  });
  const head = document.querySelector('header, [class*="header"], [class*="Header"]');
  out.header = head ? (head.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 120) : '';
  out.body = (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 220);
  return JSON.stringify(out);
})()