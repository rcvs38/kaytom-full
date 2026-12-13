import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  Ban,
  Gift,
  KeyRound,
  RefreshCw,
  Rocket,
  Save,
  Server,
  ShieldCheck,
  Users,
  Megaphone,
  Lock,
  Monitor,
  Smartphone,
} from 'lucide-react'
import { updateApiBase, type AppUpdateInfo } from '../lib/appUpdate'
import { useApp } from '../lib/AppContext'
import {
  adminClient,
  APP_OWNER_PHONE,
  clearStoredAdminPin,
  getStoredAdminPin,
  setStoredAdminPin,
  type LicenseConfig,
  type LicenseMode,
  type SystemSummary,
} from '../lib/adminApi'
import { cn } from '../lib/utils'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
}

type Tab = 'summary' | 'vip' | 'license' | 'community' | 'update' | 'security'

const MODES: Array<{ value: LicenseMode; label: string; hint: string }> = [
  { value: 'free', label: 'Ücretsiz (Herkese Açık)', hint: 'Lisans gerekmez — tüm kullanıcılar tam erişim.' },
  { value: 'trial', label: 'Deneme + Lisans', hint: 'VIP olmayanlara ücretsiz deneme; süre bitince lisans istenir.' },
  { value: 'full', label: 'Tam Lisans Zorunlu', hint: 'Yalnızca VIP / Uygulama Sahibi kullanabilir; diğerleri lisans ister.' },
]

const OWNER = APP_OWNER_PHONE

export function AdminPanel({ open, onClose }: Props) {
  const { t } = useTranslation()
  const { settings, updateSettings } = useApp()
  const { show } = useToast()
  const [tab, setTab] = useState<Tab>('summary')
  const [saving, setSaving] = useState(false)

  const [ownerPin, setOwnerPin] = useState(() => getStoredAdminPin())
  const [une, setUnauthorizedMsg] = useState('')

  // Modül durumları
  const [summary, setSummary] = useState<SystemSummary | null>(null)
  const [vipList, setVipList] = useState<string[]>([])
  const [bannedList, setBannedList] = useState<string[]>([])
  const [license, setLicense] = useState<LicenseConfig | null>(null)
  const [newVip, setNewVip] = useState('')
  const [banPhone, setBanPhone] = useState('')
  const [announcement, setAnnouncement] = useState('')
  const [annKind, setAnnKind] = useState<'announcement' | 'maintenance'>('announcement')
  // PIN değiştirme
  const [currentPin, setCurrentPin] = useState('')
  const [newPin, setNewPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  // OTA güncelleme (mevcut sekme korunur)
  const [published, setPublished] = useState<AppUpdateInfo | null | undefined>(undefined)
  const [preview, setPreview] = useState<AppUpdateInfo | null | undefined>(undefined)
  const [notes, setNotes] = useState('')
  const [mandatory, setMandatory] = useState(false)
  const [publishing, setPublishing] = useState(false)
  // Telefondan yayın: GitHub önizlemesi otomatik doldurur, gerekirse elle düzenlenir.
  const [publishVersion, setPublishVersion] = useState('')
  const [publishApkUrl, setPublishApkUrl] = useState('')
  const [publishExeUrl, setPublishExeUrl] = useState('')

  const requirePin = () => {
    if (!ownerPin.trim()) {
      setUnauthorizedMsg('Önce Yonetici Sifresini (PIN) girin.')
      return false
    }
    return true
  }

  const if401 = useCallback((res: { status: number }): boolean => {
    if (res.status === 401) {
      setUnauthorizedMsg('401 Unauthorized — Yonetici sifresi (PIN) hatali veya degismis. Pantel PIN guncellemesi sonrasi yeni PIN ile giris yapin.')
      clearStoredAdminPin()
      return true
    }
    setUnauthorizedMsg('')
    return false
  }, [])

  const applyPin = (pin: string) => {
    setOwnerPin(pin.trim())
    setStoredAdminPin(pin.trim())
    setCurrentPin('')
    setUnauthorizedMsg('')
  }

  /** Tüm yönetici verilerini yenile. */
  const refreshAll = useCallback(async () => {
    if (!ownerPin.trim()) return
    const c = adminClient()
    const [sum, vip, ban, lic] = await Promise.all([c.summary(), c.vip(), c.banned(), c.license()])
    if (if401(sum)) return
    if (sum.data) setSummary(sum.data)
    if (vip.data) setVipList((vip.data.vip as string[]) ?? [])
    if (ban.data) setBannedList((ban.data.banned as string[]) ?? [])
    if (lic.data) setLicense(lic.data.license)
  }, [ownerPin, if401])

  useEffect(() => {
    if (open && ownerPin.trim()) void refreshAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, ownerPin])

  /** OTA güncelleme — mevcut sunucu + GitHub preview. */
  const refreshPublished = useCallback(async () => {
    try {
      const response = await fetch(`${updateApiBase()}/api/update/latest`, { cache: 'no-store', credentials: 'omit' })
      const data = await response.json()
      setPublished(data?.update ?? null)
    } catch {
      setPublished(null)
    }
  }, [])

  const refreshPreview = useCallback(async () => {
    setPreview(undefined)
    try {
      const owner = import.meta.env.VITE_GITHUB_OWNER || 'rcvs38'
      const repo = import.meta.env.VITE_GITHUB_REPO || 'kaytom-full'
      const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=6`, { cache: 'no-store' })
      if (!response.ok) {
        setPreview(null)
        return
      }
      const releases = await response.json()
      for (const release of releases || []) {
        const assets = release.assets || []
        const apk = assets.find((asset: any) => asset.name === 'KAYTOM-GUNCEL.apk' || /\.apk$/i.test(String(asset.name)))
        if (!apk) continue
        const tag = String(release.tag_name || '')
        const version = tag.startsWith('v') ? tag.slice(1) : tag || release.name || ''
        if (!version) continue
        const exe = assets.find((asset: any) => /^KAYTOM-Setup-[0-9][^/]*\.exe$/i.test(String(asset.name)))
        const nextPreview: AppUpdateInfo = {
          version,
          buildCode: 0,
          apkUrl: apk.browser_download_url || '',
          exeUrl: exe?.browser_download_url || '',
          notes: String(release.body || '').slice(0, 2000),
          mandatory: false,
          publishedAt: release.published_at || release.created_at || '',
        }
        setPreview(nextPreview)
        setPublishVersion(nextPreview.version)
        setPublishApkUrl(nextPreview.apkUrl)
        setPublishExeUrl(nextPreview.exeUrl)
        setNotes((previous) => previous || nextPreview.notes)
        return
      }
      setPreview(null)
    } catch {
      setPreview(null)
    }
  }, [])

  useEffect(() => {
    if (open && tab === 'update') {
      void refreshPublished()
      void refreshPreview()
    }
  }, [open, tab, refreshPublished, refreshPreview])

  const publishFromGitHub = async () => {
    const version = publishVersion.trim()
    const apkUrl = publishApkUrl.trim()
    if (!version || !apkUrl) return
    if (!requirePin()) return
    setPublishing(true)
    try {
      const response = await fetch(`${updateApiBase()}/api/update/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ownerPin.trim()}` },
        body: JSON.stringify({
          key: ownerPin.trim(),
          source: 'manual',
          version,
          apkUrl,
          exeUrl: publishExeUrl.trim(),
          notes: notes.trim(),
          mandatory,
        }),
      })
      const data = await response.json()
      if (response.status === 401 || response.status === 403) {
        setUnauthorizedMsg(`${response.status} Unauthorized — yonetici sifresi hatali.`)
        show('Yonetici sifresi hatali.', 'error')
        return
      }
      if (!data?.ok) {
        show(t('admin.updateFailed'), 'error')
        return
      }
      show(t('admin.updatePublished', { version: data.update?.version ?? version }))
      setPublished(data.update)
      setNotes('')
      setMandatory(false)
    } catch {
      show(t('admin.updateFailed'), 'error')
    } finally {
      setPublishing(false)
    }
  }

  const handle = async (fn: () => Promise<{ status: number }>, successMsg: string) => {
    if (!requirePin()) return
    setSaving(true)
    try {
      const res = await fn()
      if (res.status === 401) {
        if401(res)
        show('Yonetici sifresi hatali.', 'error')
        return
      }
      if (res.status === 400) {
        show('Gecersiz istek.', 'error')
        return
      }
      show(successMsg)
      await refreshAll()
    } catch {
      show('Islem basarisiz.', 'error')
    } finally {
      setSaving(false)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      await updateSettings(draft)
      show(t('admin.saved'))
      onClose()
    } catch {
      show(t('admin.saveFailed'), 'error')
    } finally {
      setSaving(false)
    }
  }

  const [draft, setDraft] = useState(() => settings)
  useEffect(() => {
    if (open) setDraft(settings)
  }, [open, settings])

  const tabs: Array<{ id: Tab; label: string; icon: ReactNode }> = [
    { id: 'summary', label: t('admin.tabSummary', 'Canli Sistem & Cihaz Ozeti'), icon: <Server className="h-3.5 w-3.5" /> },
    { id: 'vip', label: 'Ucretsiz Kullanim (VIP) Listesi', icon: <Gift className="h-3.5 w-3.5" /> },
    { id: 'license', label: t('admin.tabLicense', 'Ucretli / Lisans Modu'), icon: <Lock className="h-3.5 w-3.5" /> },
    { id: 'community', label: 'Engelleme & Duyuru', icon: <Megaphone className="h-3.5 w-3.5" /> },
    { id: 'update', label: t('admin.tabUpdates'), icon: <Rocket className="h-3.5 w-3.5" /> },
    { id: 'security', label: 'Yonetici Sifresi (PIN)', icon: <KeyRound className="h-3.5 w-3.5" /> },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('admin.title')}
      wide
    >
      {/* Uygulama Sahibi numarası bilgisi */}
      <p className="mb-3 flex items-center gap-2 rounded-xl bg-brand/5 p-3 text-xs leading-5 text-muted">
        <ShieldCheck className="h-4 w-4 shrink-0 text-brand" />
        Bu panel yalnizca Uygulama Sahibi numarasi ({OWNER}) ile gorunur. Tüm islemler sunucuda Yonetici Sifresi (PIN) ile
        dogrulanir (401 korumali).
      </p>

      {/* PIN girişi */}
      <div className="mb-4 flex flex-col gap-2 rounded-xl border border-line p-3 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-semibold text-muted">Yonetici Sifresi (PIN)</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            placeholder="kaytom-admin-2026"
            value={ownerPin}
            onChange={(e) => {
              setOwnerPin(e.target.value)
              setStoredAdminPin(e.target.value.trim())
              setUnauthorizedMsg('')
            }}
          />
        </div>
        <button type="button" onClick={() => void refreshAll()} className="btn-primary shrink-0" disabled={!ownerPin.trim()}>
          <ShieldCheck className="h-4 w-4" /> Dogrula / Yenile
        </button>
      </div>
      {une && <p className="mb-3 mt-0 rounded-xl bg-rose-500/10 p-3 text-xs leading-5 text-rose-500">{une}</p>}

      <div className="mb-5 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-[11px] font-semibold transition sm:text-xs',
              tab === item.id ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted hover:bg-hoverbg',
            )}
          >
            {item.icon}
            <span className="leading-tight">{item.label}</span>
          </button>
        ))}
      </div>

      {tab === 'summary' && <SummaryTab summary={summary} onRefresh={() => void refreshAll()} saving={saving} />}

      {tab === 'vip' && (
        <Group title="İstenen Telefon Numarasına Ucretsiz Kullanim (VIP / Hediye Erisim)">
          <p className="text-xs leading-5 text-muted">
            Buraya eklenen numara, uygulama ucretli/lisansli moda gecse bile hic bir lisans anahtari veya odeme
            istenmeden telefon + PC cihazinda tamamen ucretsiz kullanir. Uygulama Sahibi ({OWNER}) her zaman otomatik VIP'dir.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              className="input flex-1"
              placeholder="+49... (örn 0151 234 567 89)"
              value={newVip}
              onChange={(e) => setNewVip(e.target.value)}
            />
            <button
              type="button"
              disabled={saving || !newVip.trim()}
              onClick={() =>
                void handle(() => adminClient().vipAdd(newVip), 'VIP listesine eklendi').then(() => setNewVip(''))
              }
              className="btn-primary shrink-0 disabled:opacity-50"
            >
              <Gift className="h-4 w-4" /> Ekle
            </button>
          </div>
          {vipList.length > 0 ? (
            <>
              <p className="text-xs font-bold text-brand">Tanımlı {vipList.length} ucretsiz numara:</p>
              <div className="max-h-[300px] space-y-1.5 overflow-y-auto">
                {vipList.map((phone) => (
                  <div key={phone} className="flex items-center gap-2 rounded-xl border border-line p-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{phone}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handle(() => adminClient().vipRemove(phone), 'VIP listesinden cikarildi.')}
                      className="rounded-full bg-rose-500/10 px-2.5 py-1 text-[10px] font-bold text-rose-500 disabled:opacity-50"
                    >
                      Cikar
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="rounded-xl bg-hoverbg p-3 text-center text-sm text-muted">Henüz ucretsiz numara tanımlı degil.</p>
          )}
        </Group>
      )}

      {tab === 'license' && (
        <LicenseTab
          license={license}
          saving={saving}
          onSet={async (patch) => handle(() => adminClient().setLicense(patch), 'Lisans ayarlari guncellendi.')}
        />
      )}

      {tab === 'community' && (
        <div className="space-y-4">
          <Group title="Kullanici Engelleme (Ban / Unban)">
            <p className="text-xs leading-5 text-muted">Sorunlu telefon numarasini tum cihazlarda aninda engelle veya kaldir.</p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                className="input flex-1"
                placeholder="+49... (engellenecek numara)"
                value={banPhone}
                onChange={(e) => setBanPhone(e.target.value)}
              />
              <button
                type="button"
                disabled={saving || !banPhone.trim()}
                onClick={() =>
                  void handle(() => adminClient().ban(banPhone), 'Numara engellendi.').then(() => setBanPhone(''))
                }
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-rose-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Ban className="h-4 w-4" /> Engelle
              </button>
            </div>
            {bannedList.length > 0 && (
              <div className="max-h-[220px] space-y-1.5 overflow-y-auto">
                {bannedList.map((phone) => (
                  <div key={phone} className="flex items-center gap-2 rounded-xl border border-line p-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{phone}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handle(() => adminClient().unban(phone), 'Engel kaldirildi.')}
                      className="rounded-full bg-brand/10 px-2.5 py-1 text-[10px] font-bold text-brand disabled:opacity-50"
                    >
                      Unban
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Group>

          <Group title="Genel Duyuru / Bakim Modu Yayini">
            <p className="text-xs leading-5 text-muted">
              Yazdiginiz metin TÜM bagli cihazlara (telefon + PC) aninda duyuru bandi olarak yayinlanir. Kapatmak icin
              'Duyuruyu Kaldir'.
            </p>
            <div className="flex flex-wrap gap-2">
              {(['announcement', 'maintenance'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setAnnKind(kind)}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs font-semibold',
                    annKind === kind ? 'border-brand bg-brand/10 text-brand' : 'border-line text-muted',
                  )}
                >
                  {kind === 'announcement' ? 'Duyuru (band)' : 'Bakim Modu'}
                </button>
              ))}
            </div>
            <textarea
              className="input min-h-[72px] resize-none"
              placeholder="Tüm kullanicilara duyuru metni..."
              value={announcement}
              onChange={(e) => setAnnouncement(e.target.value)}
            />
            <button
              type="button"
              disabled={saving || !announcement.trim()}
              onClick={() =>
                void handle(() => adminClient().broadcast(announcement, annKind), 'Duyuru yayinlandi.').then(() => setAnnouncement(''))
              }
              className="btn-primary w-full disabled:opacity-50"
            >
              <Megaphone className="h-4 w-4" /> Aninda Yayinla
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handle(() => adminClient().clearBroadcast(), 'Duyuru kaldirildi.')}
              className="btn-ghost w-full border border-line"
            >
              Duyuruyu Kaldir
            </button>
          </Group>
        </div>
      )}

      {tab === 'update' && (
        <div className="space-y-4">
          <Group title={t('admin.updateTitle')}>
            <p className="mb-3 flex items-center gap-2 rounded-xl bg-brand/5 p-3 text-xs leading-5 text-muted">
              <Rocket className="h-4 w-4 shrink-0 text-brand" />
              {t('admin.updateDescription')}
            </p>

            <Labeled label={t('admin.updateCurrent')}>
              {published === undefined ? (
                <p className="text-sm text-muted">{t('common.loading')}</p>
              ) : published ? (
                <div className="rounded-xl border border-line bg-hoverbg/50 p-3">
                  <div className="flex items-center gap-2">
                    <span className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white">{t('kx.update.version', { version: published.version })}</span>
                    <span className="text-[10px] text-muted">{t('admin.updateBuildCode', { buildCode: published.buildCode })}</span>
                    {published.mandatory && <span className="rounded-full bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-500">forced</span>}
                  </div>
                  {published.publishedAt && (
                    <p className="mt-1 text-[11px] text-muted">{t('admin.updatePublishedAt', { publishedAt: new Date(published.publishedAt).toLocaleString() })}</p>
                  )}
                  <div className="mt-1.5 flex gap-2 text-[11px]">
                    {published.apkUrl && <a className="text-brand underline" href={published.apkUrl} target="_blank" rel="noreferrer">{t('admin.updateApk')}</a>}
                    {published.exeUrl && <a className="text-brand underline" href={published.exeUrl} target="_blank" rel="noreferrer">{t('admin.updateExe')}</a>}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">{t('admin.updateNone')}</p>
              )}
            </Labeled>

            <Labeled label={t('admin.updatePreviewTitle')}>
              {preview === undefined ? (
                <p className="text-sm text-muted">{t('admin.updateFetching')}</p>
              ) : preview ? (
                <div className="rounded-xl border border-brand/30 bg-brand/5 p-3">
                  <div className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 shrink-0 text-brand" />
                    <span className="rounded-lg bg-brand px-2 py-1 text-[11px] font-bold text-white">{t('kx.update.version', { version: preview.version })}</span>
                  </div>
                  <div className="mt-1.5 flex gap-2 text-[11px]">
                    {preview.apkUrl && <a className="text-brand underline" href={preview.apkUrl} target="_blank" rel="noreferrer">{t('admin.updateApk')}</a>}
                    {preview.exeUrl && <a className="text-brand underline" href={preview.exeUrl} target="_blank" rel="noreferrer">{t('admin.updateExe')}</a>}
                  </div>
                </div>
              ) : (
                <p className="text-sm text-muted">{t('admin.updateGitHubNotFound')}</p>
              )}
            </Labeled>

            <button type="button" className="btn-ghost w-full border border-brand/40 text-brand" onClick={() => void refreshPreview()}>
              <RefreshCw className="h-4 w-4" />
              {t('admin.updateFetch')}
            </button>

            {/* Telefondan yayın: alanlar GitHub önizlemesiyle dolar, elle düzeltilebilir. */}
            <Labeled label={'Sürüm (örn. 1.0.13)'}>
              <input
                className="input"
                value={publishVersion}
                onChange={(event) => setPublishVersion(event.target.value)}
                placeholder="1.0.13"
                inputMode="text"
                autoCapitalize="off"
                autoCorrect="off"
              />
            </Labeled>

            <Labeled label={'APK indirme bağlantısı (GitHub Release)'}>
              <input
                className="input"
                value={publishApkUrl}
                onChange={(event) => setPublishApkUrl(event.target.value)}
                placeholder="https://github.com/.../KAYTOM-GUNCEL.apk"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
              />
            </Labeled>

            <Labeled label={'PC (EXE) indirme bağlantısı (opsiyonel)'}>
              <input
                className="input"
                value={publishExeUrl}
                onChange={(event) => setPublishExeUrl(event.target.value)}
                placeholder="https://github.com/.../KAYTOM-Setup-1.0.13.exe"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
              />
            </Labeled>

            <Labeled label={'Notlar'}>
              <textarea className="input min-h-[64px] resize-none" value={notes} onChange={(event) => setNotes(event.target.value)} />
            </Labeled>

            <Toggle label={t('admin.updateMandatory')} enabled={mandatory} onChange={(value) => setMandatory(value)} />

            <button
              type="button"
              disabled={!publishVersion.trim() || !publishApkUrl.trim() || publishing}
              onClick={() => void publishFromGitHub()}
              className="btn-primary w-full disabled:opacity-50"
            >
              <Rocket className="h-4 w-4" />
              {publishing ? t('admin.updatePublishing') : t('admin.updatePublish')}
            </button>
          </Group>
        </div>
      )}

      {tab === 'security' && (
        <Group title="Uygulama Ici Yonetici Sifresi (PIN) Degistir">
          <p className="text-xs leading-5 text-muted">
            Panel icinden mevcut sifreyi girip yeni Yonetici sifresi (PIN) belirleyin. Degisiklik sunucuda
            <code>db.adminKey</code> (veritabanı) olarak kaydedilir; ardından yeni PIN ile giris yapin.
            Varsayilan PIN: <code className="rounded bg-hoverbg px-1">kaytom-admin-2026</code>
          </p>
          {summary?.adminKeySource && (
            <p className="mb-3 text-xs leading-5 text-brand flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
              <span>Aktif yönetici anahtarı kaynağı: </span>
              <code className="rounded bg-brand/10 px-1.5 py-0.5 font-mono">
                {summary.adminKeySource === 'env'
                  ? 'ADMIN_KEY env (deploy/restart sonrası kalıcı, UI\'dan değiştirilemez — db.adminKey yokken geçerli)'
                  : summary.adminKeySource === 'database'
                    ? 'Veritabanı / db.adminKey (UI\'dan değişir, ADMIN_KEY env\'i geçersiz kılar; Render ücretsiz planda /data deploy\'da sıfırlanır)'
                    : 'Varsayılan (geçici — hemen değiştirilmeli)'}
              </code>
            </p>
          )}
          <p className="mb-3 text-[11px] leading-5 text-amber-500">
            <strong>Öncelik sırası:</strong> <code>database (db.adminKey)</code> &gt; <code>env (ADMIN_KEY)</code> &gt; <code>default</code>.<br/>
            <strong>PIN unutulduysa sıfırlama yolu:</strong> Render Dashboard → Environment → <code>ADMIN_KEY</code> tanımlayıp
            servisi yeniden deploy et. Bu işlem <code>/data</code> içindeki <code>db.adminKey</code> kaydını temizler;
            tanımladığınız <code>ADMIN_KEY</code> değer <strong>aktif PIN olur</strong> (varsayılan <code>kaytom-admin-2026</code> DEĞİL).
            <code>kaytom-admin-2026</code> sadece <code>db.adminKey</code> VE <code>ADMIN_KEY</code> ikisi de yokken geçerlidir.
            <strong>Önemli:</strong> <code>ADMIN_KEY</code> kullanıyorsanız UI'dan tekrar PIN değiştirmeyin;
            aksi halde <code>db.adminKey</code> yeniden oluşur ve <code>ADMIN_KEY</code>'in önüne geçer.
          </p>
          <Input label="Mevcut Sifre (Pin)" type="password" value={currentPin} onChange={setCurrentPin} />
          <Input label="Yeni Sifre (min 6 karakter)" type="password" value={newPin} onChange={setNewPin} />
          <Input label="Yeni Sifre (tekrar)" type="password" value={confirmPin} onChange={setConfirmPin} />
          <button
            type="button"
            disabled={saving || currentPin !== ownerPin || !newPin || newPin.length < 6 || newPin !== confirmPin}
            onClick={() =>
              void handle(async () => {
                const res = await adminClient().changePin(currentPin, newPin)
                if (res.status === 200) {
                  applyPin(newPin)
                  setNewPin('')
                  setConfirmPin('')
                }
                return res
              }, 'Yonetici sifresi guncellendi. Yeni PIN aktif.')
            }
            className="btn-primary w-full disabled:opacity-50"
          >
            <Save className="h-4 w-4" /> Sifreyi Degistir ve Kaydet
          </button>
        </Group>
      )}

      {/* Eski (rol tabanlı) yetenekler geri kompatibilite için küçük bir bölüm: */}
      {tab === 'security' && (
        <div className="mt-4 space-y-4">
          <Group title="Uygulama & Rol Yonetimi (geri uyumluluk)">
            <p className="mb-2 text-xs leading-5 text-muted">Cihaz sahibine özel kullanici yonetimi (Supabase profilleri).</p>
            <button type="button" disabled={saving} onClick={() => void save()} className="btn-ghost w-full border border-line">
              <Save className="h-4 w-4" /> Guvenlik ayarlarini kaydet (genel/rol sekmeleri kaldirildi)
            </button>
          </Group>
        </div>
      )}
    </Modal>
  )
}

function SummaryTab({
  summary,
  onRefresh,
  saving,
}: {
  summary: SystemSummary | null
  onRefresh: () => void
  saving: boolean
}) {
  if (!summary) {
    return (
      <div className="space-y-4">
        <p className="rounded-xl bg-hoverbg p-3 text-center text-sm text-muted">Canli sistem ozeti icin PIN dogrulayin.</p>
        <button type="button" onClick={onRefresh} className="btn-ghost w-full border border-line">
          <RefreshCw className="h-4 w-4" /> Yenile
        </button>
      </div>
    )
  }
  const cards = [
    { icon: <Server className="h-4 w-4 text-brand" />, label: 'Sunucu Durumu', value: summary.serverStatus, sub: `v${summary.version} · ${summary.uptimeSec}s ayakta` },
    { icon: <Users className="h-4 w-4 text-brand" />, label: 'Toplam Kullanicilar', value: String(summary.totalUsers), sub: `${summary.registeredPhones} kayitli numara` },
    { icon: <Smartphone className="h-4 w-4 text-brand" />, label: 'Bagli Telefon', value: String(summary.devices?.phone ?? 0), sub: `${summary.onlineUsers} cekirdek oturum` },
    { icon: <Monitor className="h-4 w-4 text-brand" />, label: 'Bagli PC', value: String(summary.devices?.pc ?? 0), sub: `${summary.onlineClients} canli WebSocket` },
    { icon: <Gift className="h-4 w-4 text-brand" />, label: 'Ucretsiz (VIP)', value: String(summary.vipCount), sub: 'her zaman + sahip' },
    { icon: <Activity className="h-4 w-4 text-brand" />, label: 'Kuyruk', value: String(summary.queued), sub: `${summary.memoryMb} MB heap` },
  ]
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-line p-3">
            <div className="mb-1 flex items-center gap-1.5 text-[11px] text-muted">{c.icon}{c.label}</div>
            <p className="text-2xl font-bold text-brand">{c.value}</p>
            <p className="mt-0.5 text-[10px] text-muted">{c.sub}</p>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted">Lisans modu: <b className="capitalize">{summary.license?.mode}</b> · Son guncelleme: {new Date(summary.now).toLocaleTimeString()}</p>
      <button type="button" disabled={saving} onClick={onRefresh} className="btn-ghost w-full border border-line">
        <RefreshCw className="h-4 w-4" /> Yenile
      </button>
    </div>
  )
}

function LicenseTab({
  license,
  saving,
  onSet,
}: {
  license: LicenseConfig | null
  saving: boolean
  onSet: (patch: Partial<LicenseConfig>) => Promise<void>
}) {
  const [mode, setMode] = useState<LicenseMode>(license?.mode ?? 'free')
  const [storeId, setStoreId] = useState(license?.storeId ?? '')
  const [productId, setProductId] = useState(license?.productId ?? '')
  const [checkoutUrl, setCheckoutUrl] = useState(license?.checkoutUrl ?? '')
  const [trialDays, setTrialDays] = useState(license?.trialDays ?? 7)

  useEffect(() => {
    setMode(license?.mode ?? 'free')
    setStoreId(license?.storeId ?? '')
    setProductId(license?.productId ?? '')
    setCheckoutUrl(license?.checkoutUrl ?? '')
    setTrialDays(license?.trialDays ?? 7)
  }, [license])

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-line p-4">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">Mod Secimi</h3>
        <div className="space-y-2">
          {MODES.map((m) => (
            <button
              key={m.value}
              type="button"
              onClick={() => setMode(m.value)}
              className={cn(
                'flex w-full items-start gap-3 rounded-xl border p-3 text-left',
                mode === m.value ? 'border-brand bg-brand/10' : 'border-line',
              )}
            >
              <span className={cn('mt-1 h-4 w-4 shrink-0 rounded-full border-2', mode === m.value ? 'border-brand bg-brand' : 'border-muted')} />
              <span>
                <span className="block text-sm font-semibold">{m.label}</span>
                <span className="block text-[11px] leading-4 text-muted">{m.hint}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl border border-line p-4">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">Lemon Squeezy Lisans Ayarlari (simdiden hazir)</h3>
        <Input label="Store ID" value={storeId} onChange={setStoreId} placeholder="örn. 123456" />
        <Input label="Product ID" value={productId} onChange={setProductId} placeholder="örn. 987654" />
        <Input label="Checkout Link" value={checkoutUrl} onChange={setCheckoutUrl} placeholder="https://kaytom.lemonsqueezy.com/buy/xxx" />
        <Input label="Deneme Gunu (trial modunda)" type="number" value={String(trialDays)} onChange={(v) => setTrialDays(Math.max(0, Math.min(365, Number(v) || 0)))} />
        <button
          type="button"
          disabled={saving}
          onClick={() => void onSet({ mode, storeId, productId, checkoutUrl, trialDays })}
          className="btn-primary w-full disabled:opacity-50"
        >
          <Save className="h-4 w-4" /> Lisans Ayarlarini Kaydet
        </button>
        <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-brand/5 p-2.5 text-[11px] text-muted">
          <Lock className="h-3.5 w-3.5 shrink-0 text-brand" />
          Simdi dogrulanan: lisans dogrulama (anahtar) altyapisi baglantida daha sonra kurulabilir; saray bu ayarlari saklar.
        </p>
      </div>
    </div>
  )
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-line p-4">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-brand">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  )
}

function Toggle({ label, hint, enabled, onChange }: { label: string; hint?: string; enabled: boolean; onChange: (value: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!enabled)} className="flex w-full items-center gap-3 rounded-xl py-2 text-left">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-[11px] leading-4 text-muted">{hint}</span>}
      </span>
      <span className={cn('relative h-6 w-11 shrink-0 rounded-full transition', enabled ? 'bg-brand' : 'bg-line')}>
        <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', enabled ? 'left-[22px]' : 'left-0.5')} />
      </span>
    </button>
  )
}

function Input({ label, value, onChange, type = 'text', placeholder }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string }) {
  return (
    <label className="block pb-1">
      <span className="mb-1 block text-xs font-semibold text-muted">{label}</span>
      <input className="input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

function Labeled({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block pt-1">
      <span className="mb-1 block text-xs font-semibold text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-4 text-muted">{hint}</span>}
    </label>
  )
}