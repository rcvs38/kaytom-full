import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** src içinde kullanılan `kx.*` çeviri anahtarlarını listeler (düz ve şablon anahtarlar). */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(path)
  }
  return out
}

const plain = new Set()
const dynamic = new Set()
for (const file of walk('src')) {
  const text = readFileSync(file, 'utf8')
  for (const match of text.matchAll(/['"`](kx\.[A-Za-z0-9_.${}]+)['"`]/g)) {
    const key = match[1]
    if (key.includes('${')) dynamic.add(`${key}   <- ${file}`)
    else plain.add(key)
  }
}
console.log([...plain].sort().join('\n'))
console.log('--- dynamic ---')
console.log([...dynamic].sort().join('\n'))
