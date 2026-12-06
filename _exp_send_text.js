// Kompozöre metin yazıp gönderir. Param: mesaj metni (base64 ile güvenli).
export default async (page, args) => {
  const text = args[0] || 'CDP-TEST'
  const setOk = await page.evaluate(`(() => {
    const ta = document.querySelector('textarea.composer-input') || document.querySelector('[data-testid="composer-input"]');
    if (!ta) return 'no-textarea';
    const proto = Object.getPrototypeOf(ta);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(ta, ${JSON.stringify(text)});
    else ta.value = ${JSON.stringify(text)};
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return 'set:' + ta.value.length;
  })()`)
  console.log('SET=' + setOk)
  await page.sleep(300)
  const sendBtn = await page.existe('[data-testid="send-button"]')
  console.log('SEND_BTN=' + sendBtn)
  if (sendBtn) {
    const r = await page.evaluate(`(() => {
      const el = document.querySelector('[data-testid="send-button"]');
      if (el.disabled) return 'disabled';
      el.click();
      return 'clicked';
    })()`)
    console.log('SEND=' + r)
  }
  await page.sleep(1500)
  const last = await page.evaluate(`(() => {
    const msgs = document.querySelectorAll('[data-testid="message-bubble"]');
    const el = msgs[msgs.length - 1];
    return el ? (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 120) : 'none';
  })()`)
  console.log('LAST_MSG=' + last)
}
