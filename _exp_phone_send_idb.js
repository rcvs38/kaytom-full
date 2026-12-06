// Telefon: IndexedDB'deki alınmış medyayı okuyup sohbete dosya olarak gönderir.
// Param: kaynak blob yolu anahtarı, dosya adı, mime.
export default async (page, args) => {
  const sourceKey = args[0]
  const fileName = args[1] || 'kaytom-reverse-test.mp4'
  const mime = args[2] || 'video/mp4'
  const r = await page.evaluate(`(async () => {
    const db = await new Promise((res, rej) => {
      const req = indexedDB.open('kaytom-local-media');
      req.onsuccess = () => res(req.result);
      req.onerror = () => rej(new Error('open failed'));
    });
    const blob = await new Promise((res) => {
      const rq = db.transaction('objects','readonly').objectStore('objects').get(${JSON.stringify(sourceKey)});
      rq.onsuccess = () => res(rq.result);
    });
    if (!blob) return 'missing:' + ${JSON.stringify(sourceKey)};
    const file = new File([blob], ${JSON.stringify(fileName)}, { type: ${JSON.stringify(mime)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('input[data-testid="gallery-input"]');
    if (!input) return 'no-input';
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'injected:' + file.size;
  })()`)
  console.log('INJECT=' + r)
  await page.sleep(900)
  const btn = await page.existe('[data-testid="send-button"]')
  console.log('SEND_BTN=' + btn)
  if (btn) {
    await page.evaluate(`document.querySelector('[data-testid="send-button"]').click()`)
    console.log('SEND_CLICKED')
  }
  await page.sleep(4000)
  const tail = await page.evaluate(`(() => {
    const msgs = document.querySelectorAll('[data-testid="message-bubble"]');
    const el = msgs[msgs.length - 1];
    if (!el) return 'none';
    const video = el.querySelector('video');
    const img = el.querySelector('img[alt]');
    return JSON.stringify({
      text: (el.innerText||'').replace(/\\s+/g,' ').trim().slice(0,90),
      hasVideo: !!video, hasImg: !!img,
    });
  })()`)
  console.log('TAIL_PHONE=' + tail)
}
