#!/usr/bin/env node
/**
 * GitHub Releases'e varlık yükleyici (CI iş akışı ve scripts/publish-release.ps1
 * için tek kaynak). Aynı etikete yeniden yüklendiğinde eski varlıklar silinir
 * (clobber), böylece KAYTOM-GUNCEL.apk / KAYTOM-Setup-*.exe her zaman tekil ve
 * en yeni olur.
 *
 * Kullanım: node scripts/gh-upload.mjs <tag> <file1> [file2...]
 * Ortam:    GH_TOKEN / GITHUB_TOKEN gerekir; GH_OWNER, GH_REPO (rastgele).
 */
import fs from 'node:fs'
import path from 'node:path'

const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
const owner = process.env.GH_OWNER || 'rcvs38'
const repo = process.env.GH_REPO || 'kaytom-full'
const API = 'https://api.github.com'
const UPLOAD = 'https://uploads.github.com'
const tag = process.argv[2]
const files = process.argv.slice(3).filter((file) => file && fs.existsSync(file))

function headers() {
  return {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${token}`,
  }
}

async function github(route, options = {}) {
  const response = await fetch(`${API}${route}`, { ...options, headers: { ...headers(), ...(options.headers || {}) } })
  const body = response.status === 204 ? null : await response.json().catch(() => null)
  return { status: response.status, body }
}

async function withRetry(fn, attempts = 3) {
  let last
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn()
    } catch (error) {
      last = error
      await new Promise((resolve) => setTimeout(resolve, 1500 * (i + 1)))
    }
  }
  throw last
}

async function main() {
  if (!token) throw new Error(`Token yok. GH_TOKEN/GITHUB_TOKEN gerekli (${tag}).`)
  if (!tag) throw new Error('Tag gerekli: node scripts/gh-upload.mjs <tag> <files...>')
  if (files.length === 0) throw new Error('Yükleyecek dosya yok.')

  console.log(`[gh-upload] ${owner}/${repo} tag=${tag} files=${files.map((file) => path.basename(file)).join(', ')}`)

  // 1) Etiketli yayını bul ya da oluştur.
  const found = await github(`/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`)
  let release = found.status === 200 ? found.body : null
  if (!release) {
    const created = await withRetry(() =>
      github(`/repos/${owner}/${repo}/releases`, {
        method: 'POST',
        body: JSON.stringify({ tag_name: tag, name: `KAYTOM ${tag}`, draft: false, prerelease: false }),
      }),
    )
    if (created.status !== 200 && created.status !== 201) {
      throw new Error(`Yayın oluşturulamadı ${created.status}: ${JSON.stringify(created.body ?? {})}`.slice(0, 400))
    }
    release = created.body
    console.log(`[gh-upload] yayın oluşturuldu: ${tag} (#${release.id})`)
  } else {
    console.log(`[gh-upload] yayın bulundu: ${tag} (#${release.id})`)
  }

  // 2) Aynı adlı eski varlıkları sil (clobber).
  const existing = release.assets || []
  for (const file of files) {
    const name = path.basename(file)
    const prior = existing.find((asset) => asset.name === name) || existing.find((asset) => asset.name.toLowerCase() === name.toLowerCase())
    if (prior) {
      const removed = await github(`/repos/${owner}/${repo}/releases/assets/${prior.id}`, { method: 'DELETE' })
      console.log(`[gh-upload] eski varlık silindi: ${name} (${removed.status})`)
    }
  }

  // 3) Yeni varlıkları yükle.
  for (const file of files) {
    const name = path.basename(file)
    const bytes = fs.readFileSync(file)
    const result = await withRetry(async () => {
      const response = await fetch(`${UPLOAD}/repos/${owner}/${repo}/releases/${release.id}/assets?name=${encodeURIComponent(name)}`, {
        method: 'POST',
        headers: {
          ...headers(),
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(bytes.length),
        },
        body: bytes,
      })
      const body = await response.json().catch(() => null)
      return { status: response.status, body }
    })
    if (result.status !== 200 && result.status !== 201) {
      throw new Error(`Varlık yüklenemedi ${name} ${result.status}: ${JSON.stringify(result.body ?? {})}`.slice(0, 400))
    }
    console.log(`[gh-upload] yüklendi: ${name} -> ${result.body?.browser_download_url ?? 'OK'}`)
  }

  console.log(`[gh-upload] bitti: https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`)
}

main().catch((error) => {
  console.error('[gh-upload] HATA:', error?.message ?? error)
  process.exit(1)
})