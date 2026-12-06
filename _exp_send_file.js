// Dosya/medya gönderir. Param: input selector (data-testid) + dosya yolu.
export default async (page, args) => {
  const testId = args[0] || 'gallery-input'
  const filePath = args[1]
  if (!filePath) {
    console.log('NO_FILE')
    return
  }
  const sel = `input[data-testid="${testId}"]`
  const hasInput = await page.existe(sel)
  console.log('INPUT_EXISTS=' + hasInput)
  if (!hasInput) {
    console.log('INPUT_MISSING ' + sel)
    return
  }
  const abs = await page.setFiles(sel, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  // Önizleme taslağı görünmeli; gönder düğmesine bas.
  const draft = await page.evaluate(`(() => {
    const img = document.querySelector('img[alt=""]');
    const name = document.body.innerText.match(/(kaytom-test-[\\w.-]+)/g);
    return JSON.stringify({ draftImg: !!img, nameHints: name ? name.slice(0, 2) : [] });
  })()`)
  console.log('DRAFT=' + draft)
  await page.sleep(300)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(900)
  const tail = await page.evaluate(`(() => {
    const msgs = document.querySelectorAll('[data-testid="message-bubble"]');
    const el = msgs[msgs.length - 1];
    if (!el) return 'none';
    const img = el.querySelector('img');
    const video = el.querySelector('video');
    const name = el.innerText.replace(/\\s+/g, ' ').trim().slice(0, 100);
    return JSON.stringify({ name, hasImg: !!img, hasVideo: !!video });
  })()`)
  console.log('TAIL=' + tail)
}
