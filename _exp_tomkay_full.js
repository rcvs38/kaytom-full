// Tüm tomkay teşhislerini yakalar (gönderim öncesi bağlanır) ve raporlar.
export default async (page, args) => {
  const testId = args[0] || 'gallery-input'
  const filePath = args[1]
  await page.evaluate(`(() => {
    window.__kx = {
      diags: [],
      log: [],
    };
    window.addEventListener('kaytom:tomkay-diagnostic', (e) => { window.__kx.diags.push({ at: Date.now(), ...e.detail }); });
    ['log','warn','error'].forEach((lv) => {
      const orig = console[lv].bind(console);
      console[lv] = (...a) => { window.__kx.log.push(lv + ': ' + a.map((x) => { try { return typeof x === 'string' ? x : JSON.stringify(x).slice(0,200); } catch { return String(x); } }).join(' ').slice(0, 300)); orig(...a); };
    });
    return true;
  })()`)
  const abs = await page.setFiles(`input[data-testid="${testId}"]`, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(15000)
  const dump = await page.evaluate(`JSON.stringify({ d: window.__kx.diags, l: window.__kx.log.slice(-40) })`)
  const parsed = JSON.parse(dump)
  const relevant = parsed.d.filter((e) => e.event === 'TOMKAY_SEND' || e.event === 'TOMKAY_RECV' || e.event === 'status')
  console.log('DIAGS=' + JSON.stringify(relevant.slice(-60)))
  console.log('LOGS=' + JSON.stringify(parsed.l, null, 0))
}
