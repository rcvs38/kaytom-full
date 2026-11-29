import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = resolve(import.meta.dirname, '..')
const results = []

function check(name, ok, detail) {
  results.push({ name, ok, detail })
}

check('Node.js 18+', Number(process.versions.node.split('.')[0]) >= 18, process.versions.node)
check('npm', true, process.env.npm_config_user_agent || 'npm')

const envPath = join(root, '.env')
const envText = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
if (existsSync(envPath)) {
  const env = envText
  const configured = /VITE_SUPABASE_URL=https:\/\//.test(env) && /VITE_SUPABASE_ANON_KEY=.{20,}/.test(env)
  check('Supabase .env', configured, configured ? 'Production modu aktif' : 'Sunucu yapılandırılmadı; uygulama veri göstermez')
} else {
  check('Supabase .env', false, '.env.example dosyasını .env olarak kopyalayın (opsiyonel)')
}

const envLine = (key) => (envText.match(new RegExp(`^${key}=(.*)$`, 'm'))?.[1] || '').trim().replace(/^["']|["']$/g, '')
const turnUrls = envLine('VITE_TURN_URLS')
const turnUsername = envLine('VITE_TURN_USERNAME')
const turnCredential = envLine('VITE_TURN_CREDENTIAL')
const turnSharedKey = envLine('VITE_TURN_SHARED_KEY')
const stunUrls = envLine('VITE_STUN_URLS')
const turnEndpoints = turnUrls.split(/[\s,;]+/).filter((item) => /^turns?:/i.test(item))
const turnReady = turnEndpoints.length > 0 &&
  Boolean(turnUsername || turnSharedKey) &&
  Boolean(turnCredential || turnSharedKey)
check(
  'TURN/varsayılan medya yolu',
  turnReady,
  turnReady
    ? `Varsayılan TURN hazır (${turnEndpoints.length} adres), STUN ${stunUrls || 'yerleşik yedekler'}`
    : turnEndpoints.length === 0
      ? '.env içinde VITE_TURN_URLS tanımlı değil'
      : 'VITE_TURN_USERNAME/CREDENTIAL veya SHARED_KEY eksik',
)

const relayUrl = envLine('VITE_TOMKAY_RELAY_URL')
const publicUrl = envLine('KAYTOM_PUBLIC_TOMKAY_URL')
const effectivePublicUrl = publicUrl || relayUrl
const relayReady = /^wss:\/\//.test(relayUrl)
check(
  'Tomkay bulut rölesi',
  relayReady,
  relayReady ? `Varsayılan röle hazır: ${relayUrl}` : '.env içinde VITE_TOMKAY_RELAY_URL=wss://... tanımlı değil; yerel mod',
)
const publicReady = /^wss:\/\//.test(effectivePublicUrl)
const publicMismatch = Boolean(publicUrl && relayUrl && publicUrl !== relayUrl)
check(
  'FCM uyandırma rölesi',
  publicReady && !publicMismatch,
  publicMismatch
    ? 'KAYTOM_PUBLIC_TOMKAY_URL ile VITE_TOMKAY_RELAY_URL farklı; aynı wss:// adresini kullanın'
    : publicReady
      ? `FCM serverUrl hazır: ${effectivePublicUrl}`
      : 'KAYTOM_PUBLIC_TOMKAY_URL veya VITE_TOMKAY_RELAY_URL wss:// olmalı',
)

const googleServices = join(root, 'android', 'app', 'google-services.json')
check('Android FCM yapılandırması', existsSync(googleServices), existsSync(googleServices) ? 'google-services.json mevcut' : 'google-services.json yok; FCM pasif')
const inlineAccount = process.env.KAYTOM_FCM_SERVICE_ACCOUNT_JSON || envLine('KAYTOM_FCM_SERVICE_ACCOUNT_JSON')
const inlineAccountOk = (() => {
  if (!inlineAccount.trim().startsWith('{')) return false
  try {
    const value = JSON.parse(inlineAccount)
    return Boolean(value.client_email && value.private_key && (value.project_id || process.env.KAYTOM_FCM_PROJECT_ID || envLine('KAYTOM_FCM_PROJECT_ID')))
  } catch {
    return false
  }
})()
const accountPath = process.env.KAYTOM_FCM_SERVICE_ACCOUNT || envLine('KAYTOM_FCM_SERVICE_ACCOUNT')
const fileAccountOk = Boolean(accountPath && existsSync(accountPath))
const fcmReady = inlineAccountOk || fileAccountOk
check(
  'FCM servis hesabı',
  fcmReady,
  fcmReady
    ? inlineAccountOk ? 'JSON ortam değişkeni okunabilir' : 'Servis hesabı okunabilir'
    : 'KAYTOM_FCM_SERVICE_ACCOUNT_JSON veya KAYTOM_FCM_SERVICE_ACCOUNT tanımlı değil; FCM pasif',
)

const deployFiles = ['render.yaml', 'railway.json', 'Dockerfile', join('server', 'tomkay', 'Dockerfile'), join('server', 'tomkay', 'package-lock.json')]
const deployReady = deployFiles.every((file) => existsSync(join(root, file)))
check('Bulut dağıtım dosyaları', deployReady, deployReady ? 'Render/Railway/Docker hazır' : 'Eksik: render.yaml, railway.json veya Dockerfile')

if (process.platform === 'win32') {
  const firewall = spawnSync('netsh', ['advfirewall', 'firewall', 'show', 'rule', 'name=KAYTOM-LAN-47832'], { encoding: 'utf8', windowsHide: true, timeout: 6000 })
  const rulePresent = firewall.status === 0 && String(firewall.stdout || '').includes('KAYTOM-LAN-47832')
  check('Windows Güvenlik Duvarı TCP 47832', rulePresent, rulePresent ? 'Kural mevcut' : 'Kural yok; uygulama ilk açılışta ekler')
}

check('dist derlemesi', existsSync(join(root, 'dist', 'index.html')), 'npm run build ile oluşur')
check('Electron bağımlılığı', existsSync(join(root, 'node_modules', 'electron')), 'npm install ile kurulur')
check('Capacitor Android projesi', existsSync(join(root, 'android', 'gradlew.bat')), 'npm run cap:add:android ile oluşur')
check('Android SDK', Boolean(process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT), process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || 'tanımlı değil')

const javaCandidates = [
  'java',
  process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java.exe') : '',
  'C:\\Users\\AR\\toolchain\\jdk21\\bin\\java.exe',
  'C:\\Users\\AR\\toolchain\\jdk21\\jdk-21.0.13+9\\bin\\java.exe',
].filter(Boolean)
let javaVersion = ''
for (const candidate of javaCandidates) {
  try {
    const result = spawnSync(candidate, ['-version'], { encoding: 'utf8' })
    javaVersion = `${result.stdout || ''}${result.stderr || ''}`
    if (javaVersion) break
  } catch {
    /* try next candidate */
  }
}
check('Java 17+', /version "1[7-9]|version "2/.test(javaVersion), javaVersion.split('\n')[0]?.trim() || 'Java bulunamadı')

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  console.log(`${result.ok ? '[OK]' : '[--]'} ${result.name}: ${result.detail}`)
}
console.log('')
console.log(failed.length === 0 ? 'Tüm kontroller geçti.' : `${failed.length} kontrol eksik (bazıları opsiyonel).`)
