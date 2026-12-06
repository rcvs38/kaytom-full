// KAYTOM canlı test CDP sürücüsü. Kullanım:
//   node _cdp.mjs <ws-url> <script-file>
// script-file: CommonJS modülü; `module.exports = async (page) => {...}`.
// `page` API'si: eval(expr), evalAsync(), click(selector), setFiles(selector, path),
// existe(selector), text(sel), sleep(ms), shot(file).

import WebSocket from 'ws'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'

export async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.on('open', resolve)
    ws.on('error', reject)
  })
  let id = 0
  const pending = new Map()
  const events = []
  ws.on('message', (raw) => {
    let msg
    try {
      msg = JSON.parse(raw.toString())
    } catch {
      return
    }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    } else if (msg.method) {
      events.push(msg)
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const mid = ++id
      pending.set(mid, { resolve, reject })
      ws.send(JSON.stringify({ id: mid, method, params }))
    })
  await send('Runtime.enable')
  await send('DOM.enable').catch(() => undefined)
  await send('Page.enable').catch(() => undefined)

  const evaluate = async (expression, opts = {}) => {
    const result = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      ...opts,
    })
    if (result.exceptionDetails) {
      throw new Error('eval exception: ' + JSON.stringify(result.exceptionDetails.exception?.description || result.exceptionDetails.text))
    }
    return result.result?.value
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  const queryNodeId = async (selector) => {
    const { nodeId } = await send('DOM.querySelector', { nodeId: 1, selector })
    if (!nodeId) {
      // document maybe not ready; try getDocument first
      const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
      const { nodeId: n2 } = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector })
      return n2
    }
    return nodeId
  }

  const click = async (selector) => {
    const ok = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'missing';
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return 'hidden';
      el.click();
      return 'clicked';
    })()`)
    if (ok === 'missing') throw new Error('missing selector: ' + selector)
    return ok
  }

  const setFiles = async (selector, filePath) => {
    const doc = await send('DOM.getDocument', { depth: -1, pierce: true })
    const { nodeId } = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector })
    if (!nodeId) throw new Error('input not found: ' + selector)
    const absolute = path.resolve(filePath)
    await send('DOM.setFileInputFiles', { nodeId, files: [absolute] })
    return absolute
  }

  const shot = async (file) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
    return file
  }

  const text = async (selector) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    return el ? (el.innerText || el.textContent || '').trim() : '';
  })()`)

  const existe = async (selector) => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)

  return {
    ws,
    send,
    events,
    evaluate,
    sleep,
    click,
    setFiles,
    shot,
    text,
    existe,
    close: () => ws.close(),
  }
}

const wsUrl = process.argv[2]
const scriptFile = process.argv[3]
if (!wsUrl || !scriptFile) {
  console.error('usage: node _cdp.mjs <ws-url> <script-file>')
  process.exit(1)
}
const page = await connect(wsUrl)
const extraArgs = process.argv.slice(4)
try {
  const mod = await import(pathToFileURL(path.resolve(scriptFile)).href + '?t=' + Date.now())
  const handler = mod.default || mod
  await handler(page, extraArgs)
} catch (error) {
  console.error('SCRIPT_ERROR:', error)
  process.exit(1)
} finally {
  page.close()
}
