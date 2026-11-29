import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const typeBuffer = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, crc])
}

function distanceToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1
  const dy = y2 - y1
  const lengthSquared = dx * dx + dy * dy
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lengthSquared))
  const closestX = x1 + t * dx
  const closestY = y1 + t * dy
  return Math.hypot(px - closestX, py - closestY)
}

function roundedRect(x, y, radius) {
  const r = 0.2
  if (x >= r && x <= 1 - r && y >= r && y <= 1 - r) return true
  const cx = x < r ? r : x > 1 - r ? 1 - r : x
  const cy = y < r ? r : y > 1 - r ? 1 - r : y
  return Math.hypot(x - cx, y - cy) <= r
}

function glyphK(x, y) {
  const vertical = x > 0.25 && x < 0.37 && y > 0.22 && y < 0.78
  const upper = distanceToSegment(x, y, 0.36, 0.51, 0.76, 0.21) < 0.06
  const lower = distanceToSegment(x, y, 0.36, 0.51, 0.8, 0.79) < 0.06
  return vertical || upper || lower
}

function makePng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1))
  let offset = 0
  for (let y = 0; y < size; y += 1) {
    raw[offset] = 0
    offset += 1
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / size
      const ny = (y + 0.5) / size
      let r = 0
      let g = 180
      let b = 216
      if (!roundedRect(nx, ny, 0.2)) {
        r = 246
        g = 249
        b = 251
      } else {
        const mix = ny
        r = Math.round(0 + mix * 0)
        g = Math.round(180 - mix * 60)
        b = Math.round(216 - mix * 34)
        if (glyphK(nx, ny)) {
          r = 255
          g = 255
          b = 255
        }
        if (Math.hypot(nx - 0.79, ny - 0.73) < 0.045) {
          r = 144
          g = 224
          b = 239
        }
      }
      raw[offset++] = r
      raw[offset++] = g
      raw[offset++] = b
      raw[offset++] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function makeIco(png256) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  const entry = Buffer.alloc(16)
  entry[0] = 0
  entry[1] = 0
  entry.writeUInt16LE(1, 2)
  entry.writeUInt16LE(32, 4)
  entry.writeUInt32LE(png256.length, 8)
  entry.writeUInt32LE(22, 12)
  return Buffer.concat([header, entry, png256])
}

function makeIcns(pngs) {
  const entries = [
    { type: 'ic07', size: 128 },
    { type: 'ic08', size: 256 },
    { type: 'ic09', size: 512 },
    { type: 'ic10', size: 1024 },
  ]
  const parts = entries
    .filter((entry) => pngs[entry.size])
    .map((entry) => {
      const data = pngs[entry.size]
      const header = Buffer.alloc(8)
      header.write(entry.type, 0, 4, 'ascii')
      header.writeUInt32BE(data.length + 8, 4)
      return Buffer.concat([header, data])
    })
  const body = Buffer.concat(parts)
  const header = Buffer.alloc(8)
  header.write('icns', 0, 4, 'ascii')
  header.writeUInt32BE(body.length + 8, 4)
  return Buffer.concat([header, body])
}

const sizes = [48, 72, 96, 128, 144, 152, 167, 180, 192, 256, 384, 512, 1024]
const pngs = {}
for (const size of sizes) {
  const sourcePath = join(ROOT, 'assets', `app-icon-${size}.png`)
  pngs[size] = existsSync(sourcePath) ? readFileSync(sourcePath) : makePng(size)
}

mkdirSync(join(ROOT, 'public', 'assets'), { recursive: true })
mkdirSync(join(ROOT, 'assets'), { recursive: true })

for (const size of [192, 512]) {
  writeFileSync(join(ROOT, 'public', 'assets', `app-icon-${size}.png`), pngs[size])
}
for (const size of [48, 72, 96, 128, 144, 152, 167, 180, 256, 384, 512, 1024]) {
  writeFileSync(join(ROOT, 'assets', `app-icon-${size}.png`), pngs[size])
}
writeFileSync(join(ROOT, 'assets', 'app-icon.ico'), makeIco(pngs[256]))
writeFileSync(join(ROOT, 'assets', 'app-icon.icns'), makeIcns(pngs))

console.log(`Icons generated: ${sizes.length} sizes, ICO + ICNS ready.`)
