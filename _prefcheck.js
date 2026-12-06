export default async (page, args) => {
  const r = await page.evaluate(`(async () => {
    try {
      const key = Object.keys(localStorage).find(k => k.includes('kx_prefs'));
      const raw = localStorage.getItem(key) || '';
      const parsed = JSON.parse(raw);
      const prefs = parsed?.account ?? parsed;
      return JSON.stringify({ key, raw: raw.slice(0, 800), account: parsed?.account, parsed: parsed });
    } catch (e) { return 'err:' + e.message }
  })()`)
  console.log('PREF=' + r)
}