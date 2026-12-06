// Tomkay gönderim teşhislerini bağlar, küçük medya gönderir ve sonuçları raporlar.
export default async (page, args) => {
  const events = []
  await page.evaluate(`(() => {
    window.__kaytomDiag = [];
    window.addEventListener('kaytom:tomkay-diagnostic', (e) => {
      window.__kaytomDiag.push(e.detail);
    });
    window.__kaytomDiag.length = 0;
    if (typeof window.startKxProbe === 'undefined') window.startKxProbe = true;
    return true;
  })()`)
  const filePath = args[1]
  const testId = args[0] || 'gallery-input'
  const abs = await page.setFiles(`input[data-testid="${testId}"]`, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(9000)
  const dump = await page.evaluate(`JSON.stringify(window.__kaytomDiag || [])`)
  const events2 = JSON.parse(dump || '[]')
  const sendEvents = events2.filter((e) => e.event === 'TOMKAY_SEND' || e.event === 'TOMKAY_RECV' || e.event === 'status')
  console.log('SEND_EVENTS=' + JSON.stringify(sendEvents.slice(-40)))
  const status = await page.evaluate(`document.querySelectorAll('[data-testid="message-bubble"]').length`)
  console.log('BUBBLES=' + status)
}
