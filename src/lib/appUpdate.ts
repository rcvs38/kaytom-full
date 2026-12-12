/**
 * KAYTOM OTA (Uygulama İçi) Güncelleme istemcisi.
 *
 * - Uygulama açılışında / ön plana gelişte ve canlı WebSocket `app_update`
 *   sinyalinde sunucudaki sürümü çeker; kurulu sürümle karşılaştırır.
 * - Yeni sürüm varsa UpdateDialog'a bildirir. Zorunlu güncelleme her açılışta
 *   yeniden gösterilir; zorunlu olmayan sürüm bir kez gösterilip "Daha Sonra"
 *   ile kapatılabilir (görülen sürüm kalıcı olarak saklanır).
 * - Android: GitHub Releases APK'sı native KaytomUpdater eklentisiyle indirilir
 *   (ilerleme `kaytomUpdateProgress` olayıyla gelir) ve sistem paket
 *   yükleyicisi otomatik açılır.
 * - Electron: `kaytomAppUpdate` köprüsüyle yeni setup.exe indirilip çalıştırılır.
 * - Web/iOS: indirme bağlantısı yeni sekmede açılır (bilgi amaçlı).
 */

import { Capacitor, registerPlugin } from '@capacitor/core'
import { App } from '@capacitor/app'
import { getActiveTomkayServerUrl } from './tomkayRelay'

export interface AppUpdateInfo {
  version: string
  buildCode: number
  apkUrl: string
  exeUrl: string
  notes: string
  mandatory: boolean
  publishedAt: string
}

interface KaytomUpdaterPlugin {
  downloadAndInstall(options: { url: string; version: string }): Promise<{ ok: boolean; path?: string; needsPermission?: boolean }>
  clearCache(): Promise<{ ok: boolean }>
  canInstall(): Promise<{ allowed: boolean }>
  openInstallSettings(): Promise<{ opened: boolean }>
}

const nativeUpdater = registerPlugin<KaytomUpdaterPlugin>('KaytomUpdater')

const SEEN_KEY = 'kaytom_update_seen_v1'
const DEFAULT_VERSION = '1.0.4'
const UPDATE_EVENT = 'kaytom:app-update'

/** Sunucunun buildCode türetmesiyle aynı: "1.0.0" -> 10000. */
export function deriveBuildCode(version: string): number {
  const parts = String(version || '')
    .replace(/[^\d.]/g, '')
    .split('.')
    .filter(Boolean)
    .map((part) => parseInt(part, 10))
  let code = 0
  for (let i = 0; i < parts.length && i < 4; i += 1) code = code * 100 + parts[i]
  return code
}

function parseParts(version: string): number[] {
  return String(version || '')
    .replace(/^v/i, '')
    .split(/[.-]/)
    .map((part) => parseInt(part, 10) || 0)
}

function semverGt(a: string, b: string): boolean {
  const pa = parseParts(a)
  const pb = parseParts(b)
  const count = Math.max(pa.length, pb.length)
  for (let i = 0; i < count; i += 1) {
    const left = pa[i] ?? 0
    const right = pb[i] ?? 0
    if (left > right) return true
    if (left < right) return false
  }
  return false
}

/* -------------------------------------------------------------------------- */
/* Sürüm & sunucu adresi                                                        */
/* -------------------------------------------------------------------------- */

export async function currentAppVersion(): Promise<string> {
  try {
    if (Capacitor.isNativePlatform()) {
      const info = await App.getInfo()
      if (info?.version) return String(info.version)
    }
  } catch {
    /* native sürüm okunamadı */
  }
  const bridge = (window as unknown as { kaytomAppUpdate?: { getVersion?: () => Promise<string> | string } }).kaytomAppUpdate
  try {
    const version = await bridge?.getVersion?.()
    if (version) return String(version)
  } catch {
    /* köprü yok */
  }
  return DEFAULT_VERSION
}

export async function currentBuildCode(): Promise<number> {
  return deriveBuildCode(await currentAppVersion())
}

/** röle adresinden HTTP tabanı: wss://host -> https://host. */
export function updateApiBase(): string {
  const relay = getActiveTomkayServerUrl()
  try {
    const parsed = new URL(relay)
    parsed.protocol = parsed.protocol === 'wss:' ? 'https:' : 'http:'
    return parsed.toString().replace(/\/$/, '')
  } catch {
    return 'https://kaytom-tomkay-relay.onrender.com'
  }
}

/* -------------------------------------------------------------------------- */
/* Sunucudan en güncel sürüm                                                    */
/* -------------------------------------------------------------------------- */

export async function fetchLatestUpdate(): Promise<AppUpdateInfo | null> {
  try {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    try {
      const response = await fetch(`${updateApiBase()}/api/update/latest`, {
        cache: 'no-store',
        credentials: 'omit',
        signal: controller.signal,
      })
      if (!response.ok) return null
      const data = await response.json()
      return data?.update ?? null
    } finally {
      clearTimeout(timer)
    }
  } catch {
    return null
  }
}

/* -------------------------------------------------------------------------- */
/* "Görülen" sürüm: zorunlu olmayan güncellemeler bir kez gösterilir           */
/* -------------------------------------------------------------------------- */

function readSeen(): { version: string; buildCode: number } | null {
  try {
    const raw = localStorage.getItem(SEEN_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { version?: string; buildCode?: number }
    if (!parsed?.version) return null
    return { version: String(parsed.version), buildCode: Number(parsed.buildCode ?? 0) }
  } catch {
    return null
  }
}

export function markUpdateSeen(info: AppUpdateInfo): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify({ version: info.version, buildCode: info.buildCode, at: Date.now() }))
  } catch {
    /* storage yoksa oturumluk */
  }
}

/** Zorunlu güncellemeyi de dahil ederek en son gösterilen sürümü iptal et. (Test/panel için) */
export function clearUpdateSeen(): void {
  try {
    localStorage.removeItem(SEEN_KEY)
  } catch {
    /* storage yok */
  }
}

/**
 * Sunucudaki sürüm kurulu sürümden yeni mi, yoksa daha önce gösterilmiş
 * "Daha Sonra" ile kapatılmış bir sürümden daha yeni mi? Zorunlu güncelleme
 * her durumda yeniden gösterilir. `myVersion` kurulu uygulama sürümüdür.
 * 
 * Karşılaştırma sırası:
 * 1. Önce semver (major.minor.patch): sunucu sürümü > kurulu sürüm → güncelleme var.
 * 2. Aynı semverde (1.0.10 == 1.0.10): yalnızca buildCode aynı ölçekteyse
 *    (sunucu buildCode > yerel deriveBuildCode) devreye girer. Bu, aynı sürümün
 *    yeniden basımında (re-publish) "yeni sürüm" uyarısı vermesini sağlar,
 *    fakat sunucunun buildCode ölçeği (10015) yerel versionCode (10) ile
 *    karıştırılarak yanlış uyarı vermesini engeller.
 * 3. Zorunlu **değilse** ve bu sürüm daha önce "Daha Sonra" ile kapatılmışsa → gösterme.
 */
export function shouldShowUpdate(info: AppUpdateInfo | null, myVersion: string, mandatory = false): boolean {
  if (!info || !info.version) return false
  // Zorunlu güncellemeler her zaman gösterilir
  if (mandatory) {
    // 1) Semver önce: major.minor.patch daha yeni mi?
    if (semverGt(info.version, myVersion)) return true
    // 2) Aynı semverse: buildCode karşılaştırması (aynı ölçekteyse geçerli)
    if (info.version === myVersion && info.buildCode > deriveBuildCode(myVersion)) return true
    return false
  }
  // Zorunlu değilse: daha önce görüldüyse gösterme
  const seen = readSeen()
  if (seen && (semverGt(seen.version, info.version) || (seen.version === info.version && seen.buildCode >= info.buildCode))) {
    return false
  }
  // 1) Semver önce: major.minor.patch daha yeni mi?
  if (semverGt(info.version, myVersion)) return true
  // 2) Aynı semverse: buildCode karşılaştırması (aynı ölçekteyse geçerli)
  if (info.version === myVersion && info.buildCode > deriveBuildCode(myVersion)) return true
  return false
}

/* -------------------------------------------------------------------------- */
/* Dialog bildirimi                                                             */
/* -------------------------------------------------------------------------- */

let pending: AppUpdateInfo | null = null
const listeners = new Set<(info: AppUpdateInfo | null) => void>()

function notify(info: AppUpdateInfo | null): void {
  listeners.forEach((listener) => listener(info))
}

export function subscribeUpdateDialogs(listener: (info: AppUpdateInfo | null) => void): () => void {
  listeners.add(listener)
  if (pending) listener(pending)
  return () => listeners.delete(listener)
}

export function getPendingUpdate(): AppUpdateInfo | null {
  return pending
}

/** Sinyal/esnek denetim sonucunda gösterilmeye hak kazanmış sürümü açar. */
export function presentUpdate(info: AppUpdateInfo): void {
  pending = info
  notify(info)
}

export function dismissPendingUpdate(): void {
  if (pending) markUpdateSeen(pending)
  pending = null
  notify(null)
}

let versionPromise: Promise<string> | null = null

export function cachedCurrentVersion(): Promise<string> {
  versionPromise ??= currentAppVersion()
  return versionPromise
}

export function consumeIncomingAppUpdate(payload: Record<string, unknown>): void {
  const version = String(payload?.version ?? '')
  if (!version) return
  const info: AppUpdateInfo = {
    version,
    buildCode: Number(payload.buildCode ?? deriveBuildCode(version)),
    apkUrl: String(payload.apkUrl ?? ''),
    exeUrl: String(payload.exeUrl ?? ''),
    notes: String(payload.notes ?? ''),
    mandatory: payload.mandatory === true || String(payload.mandatory) === 'true',
    publishedAt: String(payload.publishedAt ?? ''),
  }
  void cachedCurrentVersion().then((myVersion) => {
    if (shouldShowUpdate(info, myVersion, info.mandatory)) presentUpdate(info)
  })
}

/**
 * Uygulama açılışında / ön plana gelişte çağrılır: sunucudaki sürümü çeker ve
 * yeni sürüm varsa penceresini açar.
 */
export async function refreshUpdateCheck(): Promise<AppUpdateInfo | null> {
  const latest = await fetchLatestUpdate()
  if (!latest) return null
  const myVersion = await cachedCurrentVersion()
  if (shouldShowUpdate(latest, myVersion, latest.mandatory)) {
    presentUpdate(latest)
    return latest
  }
  return null
}

export function clearPendingUpdate(): void {
  pending = null
}

/* -------------------------------------------------------------------------- */
/* İndirme & kurulum                                                           */
/* -------------------------------------------------------------------------- */

const progressListeners = new Set<(received: number, total: number) => void>()

export function onUpdateProgress(listener: (received: number, total: number) => void): () => void {
  progressListeners.add(listener)
  return () => progressListeners.delete(listener)
}

function emitProgress(received: number, total: number): void {
  progressListeners.forEach((listener) => listener(received, total))
}

function bindProgressChannels(): void {
  if ((window as unknown as { _kaytomProgressBound?: boolean })._kaytomProgressBound) return
  ;(window as unknown as { _kaytomProgressBound?: boolean })._kaytomProgressBound = true

  window.addEventListener('kaytomUpdateProgress', (event) => {
    const detail = (event as unknown as { detail?: { received?: number; total?: number } }).detail
    if (detail) emitProgress(Number(detail.received ?? 0), Number(detail.total ?? 0))
  })

  const bridge = (window as unknown as { kaytomAppUpdate?: { onProgress?: (cb: (value: { received: number; total: number }) => void) => void } }).kaytomAppUpdate
  try {
    bridge?.onProgress?.((value) => emitProgress(Number(value?.received ?? 0), Number(value?.total ?? 0)))
  } catch {
    /* köprü yok */
  }
}

/**
 * Güncellemeyi indirir ve kurulumu başlatır:
 * Android → native indirme + sistem paket yükleyicisi; Electron → setup.exe
 * indirilip çalıştırılır; web → indirme bağlantısı açılır.
 *
 * Android'de "bilinmeyen kaynaklardan kurulum" izni yoksa sistem ayar ekranı
 * açılır ve `needs_permission` döner; kullanıcı izni verdikten sonra
 * `installUpdate` tekrar çağrılabilir.
 */
export async function installUpdate(info: AppUpdateInfo): Promise<'installing' | 'launched' | 'opened' | 'failed' | 'needs_permission'> {
  if (!info?.version) return 'failed'
  bindProgressChannels()

  try {
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      if (!info.apkUrl) return 'failed'
      const result = await nativeUpdater.downloadAndInstall({ url: info.apkUrl, version: info.version })
      if (result?.needsPermission === true) {
        await openInstallSettings()
        return 'needs_permission'
      }
      return result?.ok === true ? 'installing' : 'failed'
    }
  } catch {
    return 'failed'
  }

  const bridge = (window as unknown as { kaytomAppUpdate?: { downloadAndRun?: (url: string) => Promise<boolean> } }).kaytomAppUpdate
  if (bridge?.downloadAndRun) {
    try {
      const ok = await bridge.downloadAndRun(info.exeUrl || info.apkUrl)
      return ok ? 'launched' : 'failed'
    } catch {
      return 'failed'
    }
  }

  try {
    window.open(info.apkUrl || info.exeUrl, '_blank', 'noopener,noreferrer')
    return 'opened'
  } catch {
    return 'failed'
  }
}

/** Android'de "bilinmeyen kaynaklardan kurulum" izni var mı? */
export async function canInstallApk(): Promise<boolean> {
  if (!isNativeAndroid()) return true
  try {
    const result = await nativeUpdater.canInstall()
    return result?.allowed !== false
  } catch {
    return true
  }
}

/** Android "bilinmeyen kaynaklardan kurulum" ayar ekranını açar. */
export async function openInstallSettings(): Promise<void> {
  if (!isNativeAndroid()) return
  try {
    await nativeUpdater.openInstallSettings()
  } catch {
    /* ayar ekranı açılamazsa sessizce geç */
  }
}

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'
}

export function isDesktopApp(): boolean {
  return typeof (window as unknown as { kaytomAppUpdate?: unknown }).kaytomAppUpdate !== 'undefined'
}

export function onIncomingAppUpdate(handler: (payload: Record<string, unknown>) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as unknown as { detail?: Record<string, unknown> }).detail
    if (detail) handler(detail)
  }
  window.addEventListener(UPDATE_EVENT, listener)
  return () => window.removeEventListener(UPDATE_EVENT, listener)
}