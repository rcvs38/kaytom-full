export default async (page, args) => {
  const out = args[0] || 'evidence_call.png'
  await page.shot(out)
  const streams = await page.evaluate(`(() => {
    const vids = Array.from(document.querySelectorAll('video'));
    return JSON.stringify(vids.map((v) => ({ src: (v.getAttribute('src')||v.srcObject ? 'stream' : ''), w: v.videoWidth, h: v.videoHeight })));
  })()`)
  console.log('STREAMS=' + streams)
  console.log('SHOT=' + out)
}
