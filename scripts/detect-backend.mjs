import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * KAYTOM altyapı otomatik tespiti.
 * Hangisinin kurulu olduğuna göre ilgili sertleştirme dosyası seçilir:
 *  - Supabase  -> supabase/security_hardening.sql (RLS + private storage + rate limit)
 *  - Firebase  -> firestore.rules / storage.rules
 *  - Node/WS   -> JWT + CORS + Helmet + rate limiting ara katmanı
 *  - Yerel     -> cihaz içi güvenli depolama + E2EE
 */
const ROOT = resolve(import.meta.dirname, '..')
const read = (file) => {
  try { return readFileSync(join(ROOT, file), 'utf8') } catch { return '' }
}
const has = (file) => existsSync(join(ROOT, file))

const pkg = JSON.parse(read('package.json') || '{}')
const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
const appSource = ['src/lib/AppContext.tsx', 'src/lib/supabase.ts', 'src/lib/tomkayRelay.ts', 'src/lib/tomkayCrypto.ts', 'src/App.tsx', 'src/main.tsx']
  .map((file) => read(file))
  .join('\n')
const envExample = read('.env.example')

const detected = []
if (deps['@supabase/supabase-js'] || has('supabase') || envExample.includes('VITE_SUPABASE')) detected.push('supabase')
if (deps.firebase || deps['firebase-admin'] || has('firebase.json') || has('firestore.rules') || has('storage.rules')) detected.push('firebase')
const nodeFrameworks = ['express', 'fastify', 'koa', '@nestjs/core', 'hapi']
if (nodeFrameworks.some((name) => deps[name]) || /(?:createServer|app\.listen\(|\.listen\(\d{4,5})/.test(appSource)) detected.push('node-server')
if (deps.ws || deps['socket.io'] || /WebSocketServer|new WebSocket\(/.test(appSource)) detected.push('websocket')
if (/localStorage|sessionStorage|Capacitor\.Preferences|SecureStoragePlugin/.test(appSource)) detected.push('local-storage')
if (deps.electron) detected.push('electron')
if (deps['@capacitor/core']) detected.push('capacitor')

const recommendations = {
  supabase: 'supabase/security_hardening.sql dosyasını Supabase SQL Editor içinde çalıştırın (anon erişim kapalı, message-media özel, RLS oda bazlı, rate limit).',
  firebase: 'firestore.rules ve storage.rules dosyalarını oluşturup request.auth != null ve oda üyeliği koşullarını uygulayın.',
  'node-server': 'Tüm uç noktalara JWT doğrulama, CORS allowlist, helmet() ve rate limiting ekleyin.',
  websocket: 'WebSocket bağlantısında JWT doğrulaması ve bağlantı başına rate limiting uygulayın.',
  'local-storage': 'Anahtarlar cihaz içi güvenli depolamada (Keystore/DPAPI) tutuluyor; mesajlar E2EE ile şifreleniyor.',
  electron: 'Electron: contextIsolation + sandbox + setContentProtection + safeStorage kasası etkin.',
  capacitor: 'Android: FLAG_SECURE (privacy-screen) ve biyometrik kilit etkin.',
}

console.log('KAYTOM altyapı tespiti')
console.log('-----------------------')
console.log(`Tespit edilenler: ${detected.join(', ') || 'yerel depolama'}`)
for (const item of detected) console.log(`  - ${item}: ${recommendations[item]}`)
if (!detected.includes('supabase') && !detected.includes('firebase') && !detected.includes('node-server')) {
  console.log('  - Not: Sunucu bulunamadı; uygulama Production modunda veri göstermez. .env dosyasını yapılandırın.')
}
console.log(`\nSonuç: ${detected.length} altyapı bileşeni tespit edildi.`)
