import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { buildKxResources, fillMissing } from '../src/i18n/kxStrings.ts'

/**
 * `t('...')` ile kullanılan tüm statik anahtarların TR/EN/DE kaynaklarında bulunduğunu doğrular
 * (yeni `kx.*` ad alanı + mevcut locale JSON dosyaları).
 */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(path)
  }
  return out
}

const locales = {}
for (const lang of ['tr', 'en', 'de']) {
  const base = JSON.parse(readFileSync(`src/i18n/locales/${lang}.json`, 'utf8'))
  const extra = buildKxResources(lang)
  locales[lang] = fillMissing({ ...base, kx: extra.kx, callErrors: { ...(base.callErrors ?? {}), ...extra.callErrors } }, lang)
}

function has(tree, key) {
  let cursor = tree
  for (const part of key.split('.')) {
    if (cursor === undefined || cursor === null || typeof cursor !== 'object' || !(part in cursor)) return false
    cursor = cursor[part]
  }
  return typeof cursor === 'string'
}

const used = new Map()
for (const file of walk('src')) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/\bt\(\s*'([A-Za-z0-9_.]+)'/g)) {
    const key = match[1]
    if (!used.has(key)) used.set(key, file)
  }
}

let failed = 0
for (const [key, file] of used) {
  for (const lang of Object.keys(locales)) {
    if (!has(locales[lang], key)) {
      console.log(`MISSING [${lang}] ${key}   (${file})`)
      failed += 1
    }
  }
}

// Dinamik anahtar aileleri
const families = [
  ...['classic', 'chime', 'bubble', 'bell', 'drop', 'none'].map((id) => `kx.notifications.tones.${id}`),
  ...['classic', 'digital', 'melody'].map((id) => `kx.notifications.callTones.${id}`),
  ...['desktop', 'web', 'tablet', 'phone'].map((id) => `kx.devices.${id}`),
  ...['storage.mobile', 'storage.wifi', 'storage.roaming'].map((id) => `kx.${id}`),
  ...['d24', 'd168', 'd2160'].map((id) => `kx.disappear.${id}`),
  ...['all', 'unread', 'favorites', 'groups'].map((id) => `kx.filters.empty.${id}`),
  ...['expired', 'code', 'limit', 'invalid_phone', 'same_phone', 'timeout', 'already_linked', 'generic'].map((id) => `kx.devices.errors.${id}`),
  ...[
    'two_step_on',
    'two_step_off',
    'two_step_pin_changed',
    'chat_lock_set',
    'device_linked',
    'device_removed',
    'number_changed',
    'contact_number_changed',
    'contact_deleted_account',
    'link_request_rejected',
  ].map((id) => `kx.account.events.${id}`),
  'callErrors.screen_unsupported',
  'callErrors.screen_denied',
  'callErrors.link_host_unavailable',
]
for (const key of families) {
  for (const lang of Object.keys(locales)) {
    if (!has(locales[lang], key)) {
      console.log(`MISSING [${lang}] ${key}   (dynamic)`)
      failed += 1
    }
  }
}

console.log(failed === 0 ? `OK: ${used.size} statik anahtar, ${families.length} dinamik anahtar doğrulandı.` : `${failed} eksik çeviri anahtarı`)
process.exit(failed === 0 ? 0 : 1)
