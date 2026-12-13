const { app, BrowserWindow, session, shell, Menu, nativeImage, ipcMain, safeStorage, desktopCapturer, dialog } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const os = require('node:os')
const crypto = require('node:crypto')
const { spawn, spawnSync } = require('node:child_process')
const { pathToFileURL } = require('node:url')

const isDev = process.env.ELECTRON_DEV === '1'

// FCM/servis hesabı ayarları paketlenmiş uygulamada userData içinden okunur.
let packagedEnvFile = ''
try { packagedEnvFile = path.join(app.getPath('userData'), 'kaytom.env') } catch { /* yol yok */ }
require('../server/tomkay/env.js').loadRuntimeEnv(packagedEnvFile ? [packagedEnvFile] : [])
const { start: startTomkayServer } = require('../server/tomkay/server.js')
let mainWindow = null

function isTrustedSender(event) {
  const origin = event.senderFrame?.url ?? ''
  return origin.startsWith('file://') || origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1')
}

function openExternalSafe(url) {
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') void shell.openExternal(parsed.href)
  } catch {
    /* geçersiz URL yoksayılır */
  }
}

/* Cihaz içi güvenli depolama: Electron safeStorage (Windows DPAPI / macOS Keychain) */
const vaultPath = () => path.join(app.getPath('userData'), 'kaytom-vault.json')

function readVault() {
  try {
    return JSON.parse(fs.readFileSync(vaultPath(), 'utf8'))
  } catch {
    return {}
  }
}

function writeVault(vault) {
  fs.mkdirSync(path.dirname(vaultPath()), { recursive: true })
  fs.writeFileSync(vaultPath(), JSON.stringify(vault), { mode: 0o600 })
}

function encodeSecret(value) {
  const buffer = Buffer.from(value, 'utf8')
  return (safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(value)
    : buffer
  ).toString('base64')
}

function decodeSecret(value) {
  const buffer = Buffer.from(value, 'base64')
  return safeStorage.isEncryptionAvailable()
    ? safeStorage.decryptString(buffer)
    : buffer.toString('utf8')
}

ipcMain.handle('kaytom:secure:get', (event, key) => {
  if (!isTrustedSender(event)) return null
  const vault = readVault()
  if (!Object.prototype.hasOwnProperty.call(vault, key)) return null
  try { return decodeSecret(vault[key]) } catch { return null }
})

ipcMain.handle('kaytom:secure:set', (event, key, value) => {
  if (!isTrustedSender(event)) return false
  const vault = readVault()
  vault[key] = encodeSecret(String(value))
  writeVault(vault)
  return true
})

ipcMain.handle('kaytom:secure:remove', (event, key) => {
  if (!isTrustedSender(event)) return false
  const vault = readVault()
  delete vault[key]
  writeVault(vault)
  return true
})

ipcMain.handle('kaytom:privacy:set', (event, enabled) => {
  if (!isTrustedSender(event)) return false
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setContentProtection(Boolean(enabled))
  return true
})

/* -------------------------------------------------------------------------- */
/* KAYTOM medya klasörleri (Windows: Documents\KAYTOM)                          */
/* -------------------------------------------------------------------------- */
const MEDIA_SUBFOLDERS = ['Resimler', 'Videolar', 'Belgeler', 'Veri']
const MEDIA_FOLDER_MAP = {
  images: 'Resimler',
  screenshots: 'Resimler',
  videos: 'Videolar',
  documents: 'Belgeler',
  data: 'Veri',
}

function mediaRoot() {
  return path.join(app.getPath('documents'), 'KAYTOM')
}

function mediaFolderName(folder) {
  return MEDIA_FOLDER_MAP[folder] || MEDIA_FOLDER_MAP.documents
}

function ensureMediaFolders() {
  const base = mediaRoot()
  fs.mkdirSync(base, { recursive: true })
  for (const folder of MEDIA_SUBFOLDERS) fs.mkdirSync(path.join(base, folder), { recursive: true })
  return { ok: true, base }
}

function safeMediaName(value) {
  const raw = String(value || '').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim()
  return (raw || 'kaytom-file').slice(0, 120)
}

function uniqueMediaFile(dir, name) {
  fs.mkdirSync(dir, { recursive: true })
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const ext = dot > 0 ? name.slice(dot) : ''
  let target = path.join(dir, name)
  let counter = 1
  while (fs.existsSync(target) && counter < 10000) {
    target = path.join(dir, `${base} (${counter})${ext}`)
    counter += 1
  }
  return target
}

function mediaTempPath(transferId) {
  const id = String(transferId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80)
  if (!id) return ''
  const dir = path.join(app.getPath('temp'), 'kaytom-transfers')
  fs.mkdirSync(dir, { recursive: true })
  return path.join(dir, id)
}

function mediaSaveResult(file, folder) {
  return {
    uri: pathToFileURL(file).toString(),
    displayPath: path.join('Documents', 'KAYTOM', folder, path.basename(file)),
  }
}

ipcMain.handle('kaytom:media:ensureFolders', (event) => {
  if (!isTrustedSender(event)) return { ok: false }
  try {
    return ensureMediaFolders()
  } catch {
    return { ok: false }
  }
})

ipcMain.handle('kaytom:media:save', (event, payload) => {
  if (!isTrustedSender(event)) return null
  try {
    ensureMediaFolders()
    const folder = mediaFolderName(payload?.folder)
    const dir = path.join(mediaRoot(), folder)
    const name = safeMediaName(payload?.name)
    const raw = String(payload?.base64 || '')
    const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
    const target = uniqueMediaFile(dir, name)
    fs.writeFileSync(target, Buffer.from(base64, 'base64'))
    return mediaSaveResult(target, folder)
  } catch {
    return null
  }
})

ipcMain.handle('kaytom:media:streamChunk', (event, payload) => {
  if (!isTrustedSender(event)) return false
  const target = mediaTempPath(payload?.transferId)
  if (!target) return false
  try {
    const raw = String(payload?.base64 || '')
    const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw
    const flag = payload?.append ? 'a' : 'w'
    fs.writeFileSync(target, Buffer.from(base64, 'base64'), { flag })
    return true
  } catch {
    return false
  }
})

ipcMain.handle('kaytom:media:commitStream', (event, payload) => {
  if (!isTrustedSender(event)) return null
  const source = mediaTempPath(payload?.transferId)
  if (!source || !fs.existsSync(source)) return null
  try {
    ensureMediaFolders()
    const folder = mediaFolderName(payload?.folder)
    const dir = path.join(mediaRoot(), folder)
    const target = uniqueMediaFile(dir, safeMediaName(payload?.name))
    fs.copyFileSync(source, target)
    try { fs.unlinkSync(source) } catch { /* geçici dosya silinemedi */ }
    return mediaSaveResult(target, folder)
  } catch {
    return null
  }
})

ipcMain.handle('kaytom:media:cancelStream', (event, payload) => {
  if (!isTrustedSender(event)) return false
  const target = mediaTempPath(payload?.transferId)
  if (!target) return false
  try { fs.unlinkSync(target) } catch { /* zaten yok */ }
  return true
})

ipcMain.handle('kaytom:media:openUri', (event, payload) => {
  if (!isTrustedSender(event)) return false
  try {
    const raw = String(payload?.uri || '')
    if (!raw) return false
    const filePath = raw.startsWith('file:') ? new URL(raw).pathname.replace(/^\/([A-Za-z]:)/, '$1') : raw
    void shell.openPath(decodeURIComponent(filePath))
    return true
  } catch {
    return false
  }
})

/* -------------------------------------------------------------------------- */
/* Yerel sinyal rölesi — aynı ağdaki KAYTOM cihazları arasında arama kurulumu   */
/* -------------------------------------------------------------------------- */
const RELAY_PORT = 47832
const RELAY_TOKEN = crypto.randomBytes(18).toString('hex')

/* -------------------------------------------------------------------------- */
/* Windows Güvenlik Duvarı — LAN arama rölesi için TCP 47832 kuralı              */
/* -------------------------------------------------------------------------- */
const FIREWALL_RULE = 'KAYTOM-LAN-47832'
const firewallMarkerPath = () => path.join(app.getPath('userData'), 'firewall-rule-v1.json')

function readFirewallMarker() {
  try {
    return JSON.parse(fs.readFileSync(firewallMarkerPath(), 'utf8'))
  } catch {
    return {}
  }
}

function writeFirewallMarker(value) {
  try {
    fs.mkdirSync(path.dirname(firewallMarkerPath()), { recursive: true })
    fs.writeFileSync(firewallMarkerPath(), JSON.stringify(value), { mode: 0o600 })
  } catch {
    /* işaretçi yazılamazsa kural yine de denenir */
  }
}

function firewallInnerScript() {
  return [
    `$name = '${FIREWALL_RULE}'`,
    `$port = '${RELAY_PORT}'`,
    'try {',
    '  & netsh advfirewall firewall delete rule name="$name" 2>$null | Out-Null',
    '  & netsh advfirewall firewall add rule name="$name" dir=in action=allow protocol=TCP localport=$port profile=any 2>$null | Out-Null',
    '  if ($LASTEXITCODE -ne 0) { exit 1 }',
    '  exit 0',
    '} catch { exit 1 }',
  ].join('\n')
}

function runFirewallScript() {
  return new Promise((resolve) => {
    const inner = Buffer.from(firewallInnerScript(), 'utf16le').toString('base64')
    // Yönetici değilsek UAC ile yükseltir; zaten yöneticiysek doğrudan çalıştırır.
    const launcher = [
      '$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())',
      'if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {',
      `  & powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand '${inner}'`,
      '  exit $LASTEXITCODE',
      '}',
      'try {',
      `  $p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-EncodedCommand','${inner}') -Verb RunAs -Wait -PassThru -ErrorAction Stop`,
      '  exit $p.ExitCode',
      '} catch { exit 1 }',
    ].join('\n')
    const encoded = Buffer.from(launcher, 'utf16le').toString('base64')
    let settled = false
    const finish = (ok) => {
      if (!settled) {
        settled = true
        resolve(ok)
      }
    }
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], { windowsHide: true, stdio: 'ignore' })
      child.on('error', () => finish(false))
      child.on('close', (code) => finish(code === 0))
      const timer = setTimeout(() => {
        try { child.kill() } catch { /* süreç zaten bitti */ }
        finish(false)
      }, 45_000)
      timer.unref()
    } catch {
      finish(false)
    }
  })
}

async function ensureFirewallRule(automatic = false) {
  if (process.platform !== 'win32') return { supported: false, ok: false, reason: 'unsupported' }
  const marker = readFirewallMarker()
  // İlk açılışta UAC'yı her seferinde tekrar göstermeyiz; kullanıcı Ayarlar'dan
  // yeniden deneyebilir.
  if (automatic && marker.attempted === true) {
    return { supported: true, ok: marker.ok === true, reason: 'already-attempted' }
  }
  writeFirewallMarker({ ...marker, attempted: true, at: Date.now() })
  const ok = await runFirewallScript()
  writeFirewallMarker({ attempted: true, ok, at: Date.now() })
  return { supported: true, ok, reason: ok ? 'added' : 'denied-or-failed' }
}

function firewallStatus() {
  const base = { supported: process.platform === 'win32', rule: FIREWALL_RULE, port: RELAY_PORT }
  if (!base.supported) return { ...base, enabled: false, state: 'unsupported' }
  let present = false
  try {
    const result = spawnSync('netsh.exe', ['advfirewall', 'firewall', 'show', 'rule', `name=${FIREWALL_RULE}`], { encoding: 'utf8', windowsHide: true, timeout: 6000 })
    present = result.status === 0 && String(result.stdout || '').includes(FIREWALL_RULE)
  } catch {
    /* kural okuması izin istiyorsa durum bilinmiyor sayılır */
  }
  return { ...base, enabled: present, state: present ? 'enabled' : 'missing' }
}

ipcMain.handle('kaytom:firewall:status', (event) => {
  if (!isTrustedSender(event)) return { supported: false, enabled: false, rule: FIREWALL_RULE, port: RELAY_PORT, state: 'untrusted' }
  return firewallStatus()
})

ipcMain.handle('kaytom:firewall:ensure', (event) => {
  if (!isTrustedSender(event)) return { supported: false, ok: false, reason: 'untrusted' }
  return ensureFirewallRule(false)
})

const relayPeers = new Map()
const relaySignals = new Map()

function relayLanUrls(remoteAddress = '') {
  const interfaces = Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === 'IPv4' && !item.internal)
  const remote = String(remoteAddress).replace(/^::ffff:/, '')
  const remotePrefix = remote.includes('.') ? `${remote.split('.').slice(0, 3).join('.')}.` : ''
  // Keşif isteği Wi-Fi üzerinden geldiyse aynı alt ağdaki adres ilk sırada
  // döndürülür; Hyper-V/WSL/VPN kartları yanlış adresin seçilmesine yol açar.
  const ordered = remotePrefix
    ? [...interfaces].sort(
        (a, b) => Number(b.address.startsWith(remotePrefix)) - Number(a.address.startsWith(remotePrefix)),
      )
    : interfaces
  const urls = ordered.map((item) => `http://${item.address}:${RELAY_PORT}/?token=${RELAY_TOKEN}`)
  return urls.length > 0 ? urls : [`http://127.0.0.1:${RELAY_PORT}/?token=${RELAY_TOKEN}`]
}

function relaySend(res, status, body) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  })
  res.end(JSON.stringify(body))
}

function relayBody(req) {
  return new Promise((resolve, reject) => {
    let raw = ''
    req.on('data', (chunk) => {
      raw += chunk
      if (raw.length > 500_000) reject(new Error('relay_payload_too_large'))
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function relayPublicPeers() {
  return [...relayPeers.values()].map(({ id, name, phone }) => ({ id, name, phone }))
}

function relayPhoneKey(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  const normalized = digits.startsWith('00') ? digits.slice(2) : digits
  return normalized.length >= 7 ? normalized : ''
}

function startRelay() {
  const server = http.createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? '/', 'http://localhost')
        if (req.method === 'OPTIONS') return relaySend(res, 204, {})
        // Aynı Wi-Fi'deki Android cihaz token'ı bilmeden röleyi bulabilir.
        // Yalnızca yerel ağ dinleyicisinde verilir; mesaj verisi taşımaz.
        if (req.method === 'GET' && url.pathname === '/discover') {
          const origin = String(req.headers.origin ?? '')
          const trustedOrigin =
            !origin
            || origin === 'null'
            || origin.startsWith('file://')
            || origin.startsWith('http://localhost')
            || origin.startsWith('http://127.0.0.1')
            || origin.startsWith('capacitor://')
          if (!trustedOrigin) return relaySend(res, 403, { error: 'origin_not_allowed' })
          const urls = relayLanUrls(req.socket.remoteAddress)
          return relaySend(res, 200, { url: urls[0], urls, tomkay: tomkayInfo(req.socket.remoteAddress) })
        }
        if (url.searchParams.get('token') !== RELAY_TOKEN) return relaySend(res, 401, { error: 'unauthorized' })

        if (req.method === 'POST' && url.pathname === '/join') {
          const body = await relayBody(req)
          const id = String(body.id ?? '')
          if (!id) return relaySend(res, 400, { error: 'id_required' })
          relayPeers.set(id, {
            id,
            name: String(body.name ?? ''),
            phone: String(body.phone ?? ''),
            seen: Date.now(),
          })
          relaySignals.set(id, relaySignals.get(id) ?? [])
          return relaySend(res, 200, { peers: relayPublicPeers() })
        }

        if (req.method === 'GET' && url.pathname === '/poll') {
          const id = String(url.searchParams.get('id') ?? '')
          const peer = relayPeers.get(id)
          if (!peer) return relaySend(res, 404, { error: 'not_joined' })
          peer.seen = Date.now()
          const signals = relaySignals.get(id) ?? []
          relaySignals.set(id, [])
          return relaySend(res, 200, { peers: relayPublicPeers(), signals })
        }

        if (req.method === 'POST' && url.pathname === '/signal') {
          const body = await relayBody(req)
          const to = String(body.to ?? '')
          const from = String(body.from ?? '')
          if (!to || !from) return relaySend(res, 400, { error: 'invalid' })
          // Kimlik yerel modda numaradan türetildiği için alıcı kimliği
          // rehberdeki kayıtla uyuşmayabilir. Telefon numarası eşleşen tüm
          // katılımcılara da aynı sinyali ilet; row.id tekrarları ayıklar.
          const phoneKey = relayPhoneKey(body.phone)
          const recipients = new Set([to])
          if (phoneKey) {
            relayPeers.forEach((peer, id) => {
              if (relayPhoneKey(peer.phone) === phoneKey) recipients.add(id)
            })
          }
          recipients.forEach((id) => {
            const queue = relaySignals.get(id) ?? []
            queue.push({ from, row: body.row })
            relaySignals.set(id, queue.slice(-200))
          })
          return relaySend(res, 200, { ok: true })
        }

        return relaySend(res, 404, { error: 'not_found' })
      } catch {
        return relaySend(res, 500, { error: 'relay_error' })
      }
    })()
  })
  server.unref()
  server.on('error', (error) => console.warn('[KAYTOM] Sinyal rölesi hatası:', error.message))
  server.listen(RELAY_PORT, '0.0.0.0', () => console.log(`[KAYTOM] Sinyal rölesi hazır: ${RELAY_PORT}`))

  const cleanup = setInterval(() => {
    const cutoff = Date.now() - 90_000
    relayPeers.forEach((peer, id) => {
      if (peer.seen < cutoff) {
        relayPeers.delete(id)
        relaySignals.delete(id)
      }
    })
  }, 30_000)
  cleanup.unref()
}

ipcMain.handle('kaytom:relay:info', (event) => {
  if (!isTrustedSender(event)) return { url: '', urls: [] }
  const urls = relayLanUrls()
  return { url: urls[0], urls, tomkay: tomkayInfo() }
})

/* -------------------------------------------------------------------------- */
/* OTA güncelleme — GitHub Releases'den yeni setup.exe indirilip çalıştırılır  */
/* -------------------------------------------------------------------------- */
const updateDirPath = () => path.join(app.getPath('userData'), 'updates')

function sendUpdateProgress(received, total) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('kaytom:update:progress', { received, total })
    }
  } catch {
    /* pencere kapalı */
  }
}

function downloadToFile(url, target, redirects = 0) {
  return new Promise((resolve, reject) => {
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      reject(new Error('invalid_download_url'))
      return
    }
    const mod = parsed.protocol === 'https:' ? require('node:https') : require('node:http')
    const request = mod.get(parsed, (response) => {
      // GitHub Release indirmeleri /releases/download → objects.githubusercontent.com
      // adresine 302 ile yönlendirir; yönlendirmeleri elle takip et.
      if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location && redirects < 6) {
        response.resume()
        const next = new URL(response.headers.location, parsed).href
        resolve(downloadToFile(next, target, redirects + 1))
        return
      }
      if (response.statusCode !== 200 && response.statusCode !== 206) {
        reject(new Error('download_status_' + response.statusCode))
        response.resume()
        return
      }
      const total = Number(response.headers['content-length'] || 0)
      const out = fs.createWriteStream(target)
      let received = 0
      response.on('data', (chunk) => {
        received += chunk.length
        sendUpdateProgress(received, total)
      })
      response.pipe(out)
      out.on('finish', () => {
        out.close()
        sendUpdateProgress(received, total)
        resolve(target)
      })
      out.on('error', reject)
      response.on('error', reject)
    })
    request.setTimeout(30_000, () => request.destroy(new Error('download_timeout')))
    request.on('error', reject)
  })
}

function runUpdateInstaller(url) {
  return new Promise((resolve) => {
    void (async () => {
      try {
        const parsed = new URL(String(url || ''))
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return resolve(false)
        fs.mkdirSync(updateDirPath(), { recursive: true })
        const target = path.join(updateDirPath(), 'KAYTOM-Setup-guncel.exe')
        await downloadToFile(parsed.href, target)
        // NSIS kurulumunu başlat; kurulum tamamlandığında yeni sürüm hazır olur.
        const child = spawn(target, [], { detached: true, stdio: 'ignore', windowsHide: false })
        child.unref()
        resolve(true)
      } catch (error) {
        console.warn('[KAYTOM] Güncelleme indirilemedi:', error?.message ?? error)
        resolve(false)
      }
    })()
  })
}

ipcMain.handle('kaytom:update:getVersion', (event) => {
  if (!isTrustedSender(event)) return ''
  return app.getVersion()
})

ipcMain.handle('kaytom:update:downloadAndRun', (event, url) => {
  if (!isTrustedSender(event)) return false
  return runUpdateInstaller(String(url || ''))
})
const TOMKAY_WS_PORT = Number(process.env.KAYTOM_TOMKAY_PORT || 18080)
let tomkayHandle = null

function tomkayLanUrls(remoteAddress = '') {
  const interfaces = Object.values(os.networkInterfaces())
    .flat()
    .filter((item) => item && item.family === 'IPv4' && !item.internal)
  const remote = String(remoteAddress).replace(/^::ffff:/, '')
  const remotePrefix = remote.includes('.') ? `${remote.split('.').slice(0, 3).join('.')}.` : ''
  const ordered = remotePrefix
    ? [...interfaces].sort(
        (a, b) => Number(b.address.startsWith(remotePrefix)) - Number(a.address.startsWith(remotePrefix)),
      )
    : interfaces
  const urls = ordered.map((item) => `ws://${item.address}:${TOMKAY_WS_PORT}`)
  return urls.length > 0 ? urls : [`ws://127.0.0.1:${TOMKAY_WS_PORT}`]
}

function tomkayInfo(remoteAddress = '') {
  const lanUrls = tomkayLanUrls(remoteAddress)
  return { url: `ws://127.0.0.1:${TOMKAY_WS_PORT}`, lanUrls }
}

function startTomkayRelay() {
  if (tomkayHandle) return
  const dbFile = path.join(app.getPath('userData'), 'tomkay-envelopes.json')
  try {
    tomkayHandle = startTomkayServer(TOMKAY_WS_PORT, dbFile)
    console.log(`[KAYTOM] Tomkay şifreli röle hazır: ${TOMKAY_WS_PORT}`)
  } catch (error) {
    console.warn('[KAYTOM] Tomkay rölesi başlatılamadı:', error?.message ?? error)
  }
}

ipcMain.handle('kaytom:tomkay:info', (event) => {
  if (!isTrustedSender(event)) return { url: '', lanUrls: [] }
  return tomkayInfo()
})

function createWindow() {
  const iconPath = path.join(__dirname, '..', 'assets', 'app-icon.ico')
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    show: false,
    backgroundColor: '#f6f9fb',
    icon: nativeImage.createFromPath(iconPath),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  })

  // Ekran görüntüsü / kayıt engelleme (Windows: SetWindowDisplayAffinity).
  mainWindow.setContentProtection(true)

  Menu.setApplicationMenu(null)

  if (isDev) {
    void mainWindow.loadURL('http://localhost:5173')
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'index.html')
    void mainWindow.loadURL(pathToFileURL(indexPath).href)
  }

  mainWindow.once('ready-to-show', () => mainWindow && mainWindow.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = isDev ? url.startsWith('http://localhost:5173') : url.startsWith('file://')
    if (!allowed) {
      event.preventDefault()
      openExternalSafe(url)
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    // Sesli mesaj / dikte için mikrofon ve bildirim izinlerini uygulama penceresine ver.
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      const allowed = ['media', 'mediaKeySystem', 'notifications'].includes(permission)
      callback(allowed && webContents === mainWindow?.webContents)
    })
    // Arama sırasında "Ekran Paylaşımı": paylaşılacak ekran/pencere kullanıcıya sorulur.
    session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
      try {
        const trusted = request.frame?.url ? isTrustedSender({ senderFrame: request.frame }) : true
        if (!trusted) return callback({})
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
        const choices = [...sources.filter((item) => item.id.startsWith('screen:')), ...sources.filter((item) => item.id.startsWith('window:'))].slice(0, 8)
        if (choices.length === 0) return callback({})
        let selected = choices[0]
        if (choices.length > 1) {
          const answer = await dialog.showMessageBox(mainWindow ?? undefined, {
            type: 'question',
            title: 'KAYTOM',
            message: 'Paylaşılacak ekranı veya pencereyi seçin',
            buttons: [...choices.map((item) => item.name.slice(0, 60)), 'İptal'],
            cancelId: choices.length,
            defaultId: 0,
          })
          if (answer.response >= choices.length) return callback({})
          selected = choices[answer.response]
        }
        callback({ video: selected })
      } catch {
        callback({})
      }
    })
    startRelay()
    startTomkayRelay()
    createWindow()
    // LAN rölesinin diğer cihazlardan erişilebilmesi için kuralı ilk açılışta ekle.
    if (process.platform === 'win32') {
      setTimeout(() => { void ensureFirewallRule(true) }, 1500).unref()
    }
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('before-quit', () => {
  if (tomkayHandle) {
    void tomkayHandle.close()
    tomkayHandle = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
