import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourceDir = path.join(root, 'public', 'emojis')
const outputFile = path.join(root, 'src', 'lib', 'customEmojiData.ts')

const packOrder = ['samurai', 'gemss', 'memes', 'nature', 'verified']
const labels = {
  samurai: 'Samurai',
  gemss: 'GEMSS',
  memes: 'Memes',
  nature: 'Nature',
  verified: 'Verified',
}

function emojiId(file) {
  return path
    .basename(file, path.extname(file))
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
}

const packs = packOrder.map((id) => {
  const directory = path.join(sourceDir, id)
  const files = fs
    .readdirSync(directory)
    .filter((file) => /\.(gif|png)$/i.test(file))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  const used = new Set()
  const entries = files.map((file) => {
    const base = emojiId(file)
    let candidate = base || 'emoji'
    if (used.has(candidate)) candidate = `${candidate}_${path.extname(file).slice(1).toLowerCase()}`
    let suffix = 2
    while (used.has(candidate)) candidate = `${base}_${suffix++}`
    used.add(candidate)
    return { id: candidate, file }
  })
  return { id, label: labels[id] ?? id, entries }
})

const lines = [
  '// Bu dosya scripts/generate-emoji-packs.mjs tarafından üretilir.',
  '// Elle düzenlemek yerine public/emojis içeriğini değiştirip scripti çalıştırın.',
  'export const CUSTOM_EMOJI_DATA = [',
]
for (const pack of packs) {
  lines.push('  {')
  lines.push(`    id: '${pack.id}',`)
  lines.push(`    label: '${pack.label}',`)
  lines.push('    entries: [')
  for (const entry of pack.entries) {
    lines.push(`      { id: '${entry.id}', file: '${entry.file}' },`)
  }
  lines.push('    ],')
  lines.push('  },')
}
lines.push('] as const')
lines.push('')
fs.writeFileSync(outputFile, lines.join('\n'), 'utf8')
const total = packs.reduce((sum, pack) => sum + pack.entries.length, 0)
console.log(`EMOJI_MANIFEST=${outputFile}`)
console.log(`PACKS=${packs.length} EMOJIS=${total}`)
for (const pack of packs) console.log(`${pack.id}: ${pack.entries.length}`)
