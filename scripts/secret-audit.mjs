import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/**
 * KAYTOM gizli anahtar denetimi.
 * Kaynak kodda açık kalmış API anahtarı / DB şifresi / token arar.
 * Gerçek sırların yeri .env dosyasıdır (gitignore ile dışlanır) ve taranmaz.
 */
const ROOT = resolve(import.meta.dirname, '..')
const SKIP_DIRS = new Set([
  'node_modules', 'dist', 'release', 'build', '.git', '.gradle', 'Pods',
  '.idea', '.vscode', 'scripts', 'android', 'ios', 'assets', 'public',
  // Yerel kimlik bilgileri: .gitignore ile dışlanır, asla kaynak koda girmez.
  'secrets',
])
const SKIP_FILES = new Set([
  'package-lock.json', '.env', '.env.example', 'secret-audit.mjs',
  // Firebase Android config cihaz dosyasıdır (.gitignore ile dışlanır).
  'google-services.json',
  'kaytom-fcm-service-account.json',
])
// Yerel (cihaz içi) kimlik sözleşmesi ve protokol test vektörü gerçek sır değildir.
const ALLOWED_LINES = new Set([
  'src/components/AuthScreen.tsx:80',
  'src/lib/localBackend.ts:50',
  'server/tomkay/test.js:42',
])
const EXTENSIONS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.html', '.sql', '.ps1', '.md', '.yml', '.yaml', '.example', '.config']

const patterns = [
  { name: 'JWT benzeri token (service_role olabilir)', re: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { name: 'OpenAI / sk- API anahtarı', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Google API anahtarı', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'AWS erişim anahtarı', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{20,}\b/g },
  { name: 'Özel anahtar bloğu', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { name: 'Kimlik bilgisi ataması', re: /(?:api[_-]?key|apikey|password|passwd|secret|access[_-]?token|auth[_-]?token)\s*[:=]\s*['"`][^'"`\n]{12,}['"`]/gi },
  { name: 'URL içinde kullanıcı/şifre', re: /https?:\/\/[^/\s:@]+:[^@\s]+@/g },
]

const findings = []
let scanned = 0

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.env.example') continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full)
      continue
    }
    if (!entry.isFile() || SKIP_FILES.has(entry.name)) continue
    if (!EXTENSIONS.some((ext) => entry.name.endsWith(ext))) continue
    scanned += 1
    const content = readFileSync(full, 'utf8')
    const lines = content.split(/\r?\n/)
    for (const pattern of patterns) {
      pattern.re.lastIndex = 0
      lines.forEach((line, index) => {
        pattern.re.lastIndex = 0
        const match = pattern.re.exec(line)
        if (!match) return
        const raw = match[0]
        const redacted = raw.length > 14 ? `${raw.slice(0, 8)}…${raw.slice(-4)}` : '***'
        const file = relative(ROOT, full).replace(/\\/g, '/')
        if (ALLOWED_LINES.has(`${file}:${index + 1}`)) return
        findings.push({
          file,
          line: index + 1,
          name: pattern.name,
          value: redacted,
        })
      })
    }
  }
}

walk(ROOT)

console.log('KAYTOM gizli anahtar denetimi')
console.log('-----------------------------')
console.log(`Taranan dosya: ${scanned}`)
if (findings.length === 0) {
  console.log('SONUÇ: Temiz — kaynak kodda açık API anahtarı, DB şifresi veya token bulunamadı.')
  console.log('Not: Gerçek sırlar .env içinde tutulmalı ve .gitignore ile dışlanmalıdır.')
  process.exit(0)
}
console.log(`SONUÇ: ${findings.length} şüpheli bulgu:`)
for (const item of findings) {
  console.log(`  ${item.file}:${item.line}  [${item.name}]  ${item.value}`)
}
console.log('\nBu değerleri .env dosyasına taşıyın ve kaynak koddan kaldırın.')
process.exit(1)
