// Yeni sunucu teşhis uçları (PIN sayfadan okunur, dışarı yazılmaz)
export default async (page, args) => {
  const r = await page.evaluate(`(async () => {
    const pin = localStorage.getItem('kaytom_admin_pin_v1') || '';
    const base = 'https://kaytom-tomkay-relay.onrender.com';
    const out = {};
    const call = async (path) => {
      try {
        const res = await fetch(base + path, { headers: { Authorization: 'Bearer ' + pin }, cache: 'no-store', credentials: 'omit' });
        return res.status === 200 ? await res.json() : { status: res.status };
      } catch (e) { return { err: String(e) }; }
    };
    out.target = await call('/api/admin/diag/phone?phone=' + encodeURIComponent('+4915901068747'));
    out.suspect879 = await call('/api/admin/diag/phone?phone=' + encodeURIComponent('+491590106879'));
    out.owner = await call('/api/admin/diag/phone?phone=' + encodeURIComponent('+4917682235965'));
    out.events = (await call('/api/admin/diag/events')).events || [];
    return JSON.stringify(out);
  })()`, { timeout: 20000 })
  console.log(r)
}
