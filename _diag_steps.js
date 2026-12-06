// Aşamalı teşhis: her adım ayrı evaluate, hangisi takılıyor görülür.
export default async (page, args) => {
  const step = async (name, expr) => {
    try {
      const out = await page.evaluate(expr, { timeout: 12000 })
      console.log('STEP_OK ' + name + ' => ' + (typeof out === 'string' ? out.slice(0, 600) : JSON.stringify(out).slice(0, 600)))
    } catch (e) {
      console.log('STEP_ERR ' + name + ' => ' + String(e).slice(0, 300))
    }
  }
  await step('window_keys', `Object.keys(window).filter(k => /kaytom|capacitor|fcm|push|relay|tomkay|bridge/i.test(k))`)
  await step('ls_keys', `(() => { const out = []; for (let i=0;i<localStorage.length;i++){ out.push(localStorage.key(i)); } return out.filter(k=>/kaytom_admin_pin|tomkay_identity|tomkay_server|own.?phone|kaytom_push/i.test(k)); })()`)
  await step('ls_pin_len', `(localStorage.getItem('kaytom_admin_pin_v1')||'').length`)
  await step('cap_present', `!!(window.Capacitor && window.Capacitor.Plugins)`)
  await step('push_plug', `!!(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.KaytomPush)`)
  await step('isAvail', `window.Capacitor.Plugins.KaytomPush.isAvailable().then(a => JSON.stringify(a)).catch(e => 'ERR:'+e)`)
  await step('token', `window.Capacitor.Plugins.KaytomPush.getToken().then(t => { const s = String(t && t.token || ''); return s ? 'present len='+s.length; : 'MISSING'; }).catch(e => 'ERR:'+e)`)
  await step('admin_fetch', `(async () => { const pin = localStorage.getItem('kaytom_admin_pin_v1')||''; if(!pin) return 'no_pin'; const r = await fetch('https://kaytom-tomkay-relay.onrender.com/api/admin/summary', { headers:{Authorization:'Bearer '+pin}, cache:'no-store' }); return 'status='+r.status; })()`)
  await step('body', `(document.body ? (document.body.innerText||'').slice(0,400) : 'none')`)
}
