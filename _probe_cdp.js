// Minimal CDP canlılık probe'u
export default async (page, args) => {
  const a = await page.evaluate(`1+1`)
  console.log('PROBE=' + a)
  const b = await page.evaluate(`(async () => { return 'pong-' + Date.now() })()`)
  console.log('PROBE_ASYNC=' + b)
  const c = await page.evaluate(`({ ua: navigator.userAgent.slice(0,80), title: document.title })`)
  console.log('PROBE_INFO=' + JSON.stringify(c))
}
