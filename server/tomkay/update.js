// KAYTOM OTA güncelleme yöneticisi.
//
// Sürüm durumu sırasıyla şu kalıcı kaynaklardan okunur:
//   1) Ortam değişkenleri (UPDATE_VERSION vb.) — Render panelinden anında değiştirilebilir.
//   2) Diskteki güncelleme durumu (Render /data/ kalıcı cildi — yeniden başlatmada korunur).
//   3) GitHub Releases API yedeği — henüz yayın yapılmadıysa "son sürüm" buradan gelir.
// `publish` işlemi diske yazar ve o an bağlı TÜM WebSocket kullanıcılarına `app_update` yayınlar.
const fs = require('fs');

const GITHUB_OWNER = process.env.GITHUB_OWNER || 'rcvs38';
const GITHUB_REPO = process.env.GITHUB_REPO || 'kaytom-full';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
const ADMIN_KEY = process.env.ADMIN_KEY || 'kaytom-admin-2026';
const GITHUB_REFRESH_MS = 5 * 60 * 1000;

/** "1.0.0" → 10000; "1.0.1" → 10001. Yayınlanmış sürümler her zaman +1 ile basılır. */
function deriveBuildCode(version) {
  const parts = String(version || '').replace(/[^\d.]/g, '').split('.').filter(Boolean).map((part) => parseInt(part, 10));
  let code = 0;
  for (let i = 0; i < parts.length && i < 4; i += 1) code = code * 100 + parts[i];
  return code;
}

function nowIso() {
  return new Date().toISOString();
}

function cloneUpdate(update) {
  if (!update) return null;
  return {
    version: String(update.version ?? ''),
    buildCode: Number(update.buildCode ?? deriveBuildCode(update.version)),
    apkUrl: String(update.apkUrl ?? ''),
    exeUrl: String(update.exeUrl ?? ''),
    notes: String(update.notes ?? ''),
    mandatory: update.mandatory === true || String(update.mandatory) === 'true',
    publishedAt: String(update.publishedAt ?? nowIso()),
    source: String(update.source ?? (update.version ? 'disk' : 'github')),
  };
}

/** URL'yi yayın için doğrula: yalnızca https allk (GitHub Releases kalıcı kaynağı). */
function validDownloadUrl(value, required) {
  const raw = String(value ?? '').trim();
  if (!raw) return required ? false : true;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

class UpdateManager {
  constructor(options) {
    this.stateFile = options.stateFile;
    this.broadcast = options.broadcast; // (payload) => void — sunucu bağlı WS istemcilerine gönderir
    this.disk = {};
    this.github = null; // GitHub Releases yedeği (bellek önbelleği)
    this.timer = null;
    this.loadDisk();
    this.owners = new Set((process.env.UPDATE_OWNER_PHONES || '').split(',').map((phone) => phone.trim()).filter(Boolean));
  }

  loadDisk() {
    try {
      const raw = fs.readFileSync(this.stateFile, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && typeof parsed.version === 'string') this.disk = parsed;
    } catch {
      this.disk = {};
    }
  }

  writeDisk(next) {
    this.disk = cloneUpdate(next);
    try {
      const tmp = this.stateFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.disk));
      fs.renameSync(tmp, this.stateFile);
    } catch (error) {
      console.warn('[update] state yazılamadı:', error?.message ?? error);
    }
  }

  /** Ortam değişkenlerinden (Render paneli) tanımlı sürüm. */
  envUpdate() {
    if (!process.env.UPDATE_VERSION) return null;
    const version = String(process.env.UPDATE_VERSION);
    return cloneUpdate({
      version,
      buildCode: Number(process.env.UPDATE_BUILD_CODE || 0) || deriveBuildCode(version) + 1,
      apkUrl: process.env.UPDATE_APK_URL || '',
      exeUrl: process.env.UPDATE_EXE_URL || '',
      notes: process.env.UPDATE_NOTES || '',
      mandatory: String(process.env.UPDATE_MANDATORY || '').toLowerCase() === 'true',
      publishedAt: process.env.UPDATE_PUBLISHED_AT || nowIso(),
      source: 'env',
    });
  }

  /** En güncel sürüm bilgisi: env > disk > GitHub Releases yedeği. */
  latest() {
    const fromEnv = this.envUpdate();
    if (fromEnv) return fromEnv;
    if (this.disk && this.disk.version) return cloneUpdate({ ...this.disk, source: 'disk' });
    return cloneUpdate(this.github);
  }

  /** GitHub Releases API'den kalıcı indirme kaynağı olan son yayını çek. */
  async refreshGitHub() {
    if (!GITHUB_OWNER || !GITHUB_REPO) return null;
    try {
      const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
      if (GITHUB_TOKEN) headers.Authorization = 'Bearer ' + GITHUB_TOKEN;
      const response = await fetch(
        `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases?per_page=8`,
        { headers, signal: AbortSignal.timeout(10_000) },
      );
      if (!response.ok) {
        console.warn('[update] GitHub API ' + response.status + ': ' + (await response.text().catch(() => '')).slice(0, 160));
        return this.github;
      }
      const releases = await response.json();
      for (const release of releases || []) {
        const assets = release.assets || [];
        const apk = assets.find((asset) => asset.name === 'KAYTOM-GUNCEL.apk' || /\.apk$/i.test(String(asset.name)));
        const exe = assets.find((asset) => /^KAYTOM-Setup-[0-9][^/]*\.exe$/i.test(String(asset.name)));
        if (!apk) continue;
        const tag = String(release.tag_name || '');
        const version = tag.startsWith('v') ? tag.slice(1) : tag || release.name || '';
        if (!version) continue;
        const next = cloneUpdate({
          version,
          buildCode: deriveBuildCode(version) + 1,
          apkUrl: apk.browser_download_url || `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}/${encodeURIComponent(apk.name)}`,
          exeUrl: exe?.browser_download_url || '',
          notes: String(release.body || '').slice(0, 2000),
          mandatory: false,
          publishedAt: release.published_at || release.created_at || nowIso(),
          source: 'github',
        });
        this.github = next;
        return next;
      }
    } catch (error) {
      console.warn('[update] GitHub yedeği alınamadı:', error?.message ?? error);
    }
    return this.github;
  }

  /** Yayını başlat: yetkili sahip denetimi → kalıcı diske yaz → WS yayını. */
  async publish(body, expectedKey = ADMIN_KEY) {
    // Yönetici PIN'i panelden değiştirilip db.adminKey'e yazılabiliyor. Bu durumda
    // modül yüklenirken okunan env/default anahtar bayatlar ve geçerli PIN ile
    // yapılan OTA yayını yanlışlıkla 403 dönüyordu. Çağıran, doğrulamada kullandığı
    // GÜNCEL anahtarı (adminKey()) geçirir; eski çağrılar için varsayılan korunur.
    const key = String(body?.key ?? '');
    if (!key || key !== expectedKey) return { error: 'unauthorized' };

    const source = body?.source === 'manual' ? 'manual' : 'github';
    let next;

    if (source === 'github') {
      // "GitHub'daki Son Sürümü Çek": en yeni yayının indirme bağlarını kullan.
      const fresh = await this.refreshGitHub();
      if (!fresh || !fresh.apkUrl) return { error: 'github_unavailable' };
      next = cloneUpdate(fresh);
    } else {
      // Elle yayın: sürüm + indirme bağları sahip tarafından verilir.
      const version = String(body?.version ?? '').trim();
      if (!version) return { error: 'bad_request', detail: 'version_required' };
      const apkUrl = String(body?.apkUrl ?? '').trim();
      const exeUrl = String(body?.exeUrl ?? '').trim();
      if (!validDownloadUrl(apkUrl, true) || !validDownloadUrl(exeUrl, false)) {
        return { error: 'bad_request', detail: 'invalid_url' };
      }
      next = cloneUpdate({
        version,
        buildCode: Number(body?.buildCode || 0) > 0 ? Number(body.buildCode) : 0,
        apkUrl,
        exeUrl,
        notes: String(body?.notes ?? ''),
        mandatory: body?.mandatory === true || String(body?.mandatory ?? '') === 'true',
        publishedAt: nowIso(),
        source: 'manual',
      });
    }

    // buildCode her zaman önceki +1 ve hedef sürümün türetilmiş kodu +1 olmalı:
    // aynı sürümün yeniden basılması da istemcilerde yeni güncelleme olarak görünür.
    const previous = this.disk?.buildCode || (this.github?.buildCode || 0);
    const derived = deriveBuildCode(next.version);
    next.buildCode = Math.max(previous + 1, next.buildCode || 0, derived + 1);

    if (body?.notes !== undefined) next.notes = String(body.notes ?? '').slice(0, 2000);
    if (body?.mandatory !== undefined) next.mandatory = body.mandatory === true || String(body.mandatory) === 'true';

    this.writeDisk(next);

    const sent = typeof this.broadcast === 'function' ? this.broadcast({
      t: 'app_update',
      version: next.version,
      buildCode: next.buildCode,
      apkUrl: next.apkUrl,
      exeUrl: next.exeUrl,
      notes: next.notes,
      mandatory: next.mandatory,
      publishedAt: next.publishedAt,
    }) : 0;
    console.log('[update] yayınlandı v=' + next.version + ' build=' + next.buildCode + ' ws=' + sent);
    return { update: cloneUpdate(next), broadcast: sent };
  }

  /** Uzun ömürlü çalışmada GitHub yedeğini periyodik tazeler. */
  startRefresh() {
    if (this.timer) return;
    void this.refreshGitHub();
    this.timer = setInterval(() => void this.refreshGitHub(), GITHUB_REFRESH_MS);
    if (this.timer.unref) this.timer.unref();
  }

  stopRefresh() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = { UpdateManager, deriveBuildCode };