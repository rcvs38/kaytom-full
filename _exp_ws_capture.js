// PC'nin röleye gönderdiği tüm WebSocket frame'lerini yakalar (parçalı akış gözlemi).
export default async (page, args) => {
  const testId = args[0] || 'gallery-input'
  const filePath = args[1]
  await page.evaluate(`(() => {
    window.__frames = [];
    const origSend = window.WebSocket.prototype.send;
    window.WebSocket.prototype.send = function (data) {
      try {
        const s = String(data);
        if (s.length < 200) {
          window.__frames.push({ dir: 'OUT', len: s.length, head: s.slice(0, 160) });
        } else {
          const parsed = JSON.parse(s);
          const t = parsed.t;
          if (t === 'send') {
            const envStr = JSON.stringify(parsed.env || {});
            window.__frames.push({ dir: 'OUT', t: 'send', to: parsed.to, envChars: envStr.length, hint: parsed.hint, hasHintKind: !!(parsed.hint && parsed.hint.kind) });
          } else {
            window.__frames.push({ dir: 'OUT', t, len: s.length, head: s.slice(0, 120) });
          }
        }
      } catch {}
      return origSend.call(this, data);
    };
    return true;
  })()`)
  const abs = await page.setFiles(`input[data-testid="${testId}"]`, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(12000)
  const frames = await page.evaluate(`JSON.stringify(window.__frames)`)
  const arr = JSON.parse(frames || '[]')
  const sends = arr.filter((f) => f.t === 'send')
  console.log('SEND_FRAMES=' + JSON.stringify(sends.slice(-20)))
  console.log('OTHER_FRAMES=' + JSON.stringify(arr.filter((f) => f.t !== 'send').slice(-15)))
}
