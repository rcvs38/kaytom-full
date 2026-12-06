// Telefon uygulaması durumu teşhisi (CDP, güvenli zaman aşımlı).
export default async (page, args) => {
  const r = await page.evaluate(`(async () => {
    const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
    const LOG = [];
    const info = (k, v) => LOG.push(k + '=' + (typeof v === 'string' ? v.slice(0, 240) : JSON.stringify(v)));
    try {
      const keys = Object.keys(window).filter((k) => /kaytom|capacitor|fcm|push|relay|tomkay|bridge/i.test(k));
      info('window_keys', keys);

      try {
        const ls = {};
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          const v = localStorage.getItem(k) || '';
          if (/kaytom_admin_pin|tomkay_identity|kaytom_tomkay_server|own.?phone|my.?phone|kaytom_push/i.test(k)) {
            if (k === 'kaytom_admin_pin_v1') ls[k] = '<PIN present=' + (v.length > 0) + ' len=' + v.length + '>';
            else if (k.startsWith('kaytom_tomkay_identity')) ls[k] = v.slice(0, 200);
            else ls[k] = v.slice(0, 120);
          }
        }
        info('localStorage_interesting', Object.keys(ls).length ? ls : '(yok)');
      } catch (e) { info('localStorage_err', String(e)); }

      let adminStatus = 'no_pin';
      try {
        const pin = localStorage.getItem('kaytom_admin_pin_v1') || '';
        if (pin) {
          const res = await withTimeout(fetch('https://kaytom-tomkay-relay.onrender.com/api/admin/summary', { headers: { Authorization: 'Bearer ' + pin }, cache: 'no-store' }), 12000);
          adminStatus = res.status;
          if (res.ok) { const j = await res.json(); info('admin_summary', { version: j.version, online: j.onlineUsers, users: j.totalUsers, devices: j.devices, queue: j.queued }); }
        } else { adminStatus = 'pin_yok'; }
      } catch (e) { adminStatus = 'fetch_err:' + String(e); }
      info('admin_status', adminStatus);

      try {
        const C = window.Capacitor;
        if (C && C.Plugins && C.Plugins.KaytomPush) {
          const P = C.Plugins.KaytomPush;
          const avail = await withTimeout(P.isAvailable(), 5000);
          info('fcm_isAvailable', avail);
          if (avail && avail.available) {
            try {
              const t = await withTimeout(P.getToken(), 8000);
              const tok = (t && t.token) ? String(t.token) : '';
              info('fcm_token', tok ? ('present len=' + tok.length + ' starts=' + tok.slice(0, 12) + ' ends=' + tok.slice(-4)) : 'MISSING');
            } catch (e) { info('fcm_token_err', String(e)); }
          }
        } else {
          info('fcm_plugin', 'KaytomPush plugin yok / Capacitor erisilemiyor -> FCM KAPALI olabilir');
        }
      } catch (e) { info('fcm_err', String(e)); }

      const bodyText = document.body ? (document.body.innerText || '').slice(0, 1200) : '';
      info('body_preview', bodyText.replace(/\\n/g, ' | '));
    } catch (e) { LOG.push('TOP_ERR=' + String(e)); }
    return LOG.join('\\n');
  })()`, { timeout: 25000 })
  console.log(r)
}
