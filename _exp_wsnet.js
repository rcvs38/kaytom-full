// Röleye giden/gelen WebSocket frame'lerini CDP Network olaylarıyla yakalar.
export default async (page, args) => {
  const testId = args[0] || 'gallery-input'
  const filePath = args[1]
  page.events.length = 0
  await page.send('Network.enable', {}).catch(() => undefined)
  const abs = await page.setFiles(`input[data-testid="${testId}"]`, filePath)
  console.log('FILES_SET=' + abs)
  await page.sleep(700)
  await page.click('[data-testid="send-button"]').catch((e) => console.log('SEND_ERR=' + e.message))
  await page.sleep(14000)
  const sent = page.events.filter((e) => e.method === 'Network.webSocketFrameSent')
  const recv = page.events.filter((e) => e.method === 'Network.webSocketFrameReceived')
  const summarize = (list) =>
    list
      .map((e) => {
        try {
          const m = JSON.parse(e.params.response.payloadData)
          return {
            dir: e.method.includes('Sent') ? 'OUT' : 'IN',
            t: m.t,
            to: m.to,
            code: m.code,
            users: m.users ? m.users.map((u) => u.id) : undefined,
            env: m.env ? JSON.stringify(m.env).length : undefined,
            delivered: m.delivered,
            hint: m.hint ? m.hint.kind : undefined,
          }
        } catch {
          return null
        }
      })
      .filter(Boolean)
  console.log('FRAMES=' + JSON.stringify(summarize([...sent, ...recv]).slice(-60)))
}
