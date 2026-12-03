// electron/main.cjs dosyasına kamera/mikrofon izni ve otomatik ses oynatma ayarını ekler.
// Birden fazla çalıştırılabilir (işaretçi varsa tekrar eklemez).
import fs from 'node:fs'
import path from 'node:path'

const file = path.resolve('electron', 'main.cjs')
const MARK = '/* KAYTOM-MEDIA-PATCH */'
if (!fs.existsSync(file)) {
  console.error('electron/main.cjs bulunamadı. Komutu proje kök klasöründe çalıştırın.')
  process.exit(1)
}
const source = fs.readFileSync(file, 'utf8')
if (source.includes(MARK)) {
  console.log('Electron medya yaması zaten uygulanmış.')
  process.exit(0)
}
const patch = `${MARK}
try {
  const { app: __kApp, session: __kSession } = require('electron')
  __kApp.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
  __kApp.whenReady().then(() => {
    const allowed = new Set(['media', 'audioCapture', 'videoCapture', 'notifications', 'geolocation', 'fullscreen', 'clipboard-sanitized-write'])
    __kSession.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => callback(allowed.has(permission)))
    __kSession.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission))
  })
} catch (error) {
  console.error('KAYTOM medya yaması uygulanamadı:', error)
}
`
const useStrict = /^(\s*['"]use strict['"];?\s*\n)/
const next = useStrict.test(source) ? source.replace(useStrict, `$1${patch}`) : patch + source
fs.writeFileSync(file, next)
console.log('Electron medya yaması uygulandı.')
