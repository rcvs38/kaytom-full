// Admin PIN doğrulaması (yalnızca fetch, Capacitor köprüsü yok)
export default async (page, args) => {
  const r = await page.evaluate(`(async () => {
    const pin = localStorage.getItem('kaytom_admin_pin_v1') || '';
    const out = { pinLen: pin.length };
    try {
      const res = await fetch('https://kaytom-tomkay-relay.onrender.com/api/admin/summary', { headers: { Authorization: 'Bearer ' + pin }, cache: 'no-store', credentials: 'omit' });
      out.status = res.status;
      if (res.ok) { const j = await res.json(); out.summary = { version: j.version, online: j.onlineUsers, clients: j.onlineClients, users: j.totalUsers, phones: j.registeredPhones, devices: j.devices, queued: j.queued, owner: j.ownerPhone }; }
    } catch (e) { out.error = String(e); }
    return JSON.stringify(out);
  })()`, { timeout: 15000 })
  console.log(r)
}
