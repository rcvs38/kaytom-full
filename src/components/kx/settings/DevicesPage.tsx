import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QRCodeSVG } from 'qrcode.react'
import { Laptop, Link2, Monitor, QrCode, ScanLine, Smartphone, Tablet, Trash2, Unlink } from 'lucide-react'
import { verifyTwoStep } from '../../../lib/kx/accountSecurity'
import {
  cancelPairing,
  detectPlatform,
  isDeviceActive,
  MAX_LINKED_DEVICES,
  parseLinkQr,
  primaryStore,
  removeLinkedDevice,
  requestLink,
  startPairing,
  unlinkThisDevice,
  useCompanionLink,
  type DeviceType,
} from '../../../lib/kx/devices'
import { useKxPrefs } from '../../../lib/kx/prefs'
import { cn, formatDateTime } from '../../../lib/utils'
import { QrScanner, qrScanSupported } from '../QrScanner'
import { useToast } from '../../Toast'
import { Card, Field, PageHeader, Segmented, Sheet } from '../ui'
import { PinSheet } from './PinSheet'

const ICONS: Record<DeviceType, typeof Laptop> = { desktop: Monitor, web: Laptop, tablet: Tablet, phone: Smartphone }

function typeOptions(t: (key: string) => string): Array<{ value: DeviceType; label: string }> {
  return [
    { value: 'desktop', label: t('kx.devices.desktop') },
    { value: 'web', label: t('kx.devices.web') },
    { value: 'tablet', label: t('kx.devices.tablet') },
    { value: 'phone', label: t('kx.devices.phone') },
  ]
}

export function DevicesPage({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const prefs = useKxPrefs()
  const state = primaryStore.use()
  const companion = useCompanionLink()
  const [pairOpen, setPairOpen] = useState(false)
  const [pinOpen, setPinOpen] = useState(false)
  const [type, setType] = useState<DeviceType>('desktop')
  const [pairing, setPairing] = useState<{ code: string; qr: string; expiresAt: number } | null>(null)
  const [now, setNow] = useState(Date.now())
  const [linkOpen, setLinkOpen] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [deviceType, setDeviceType] = useState<DeviceType>(() => detectPlatform().type)
  const [deviceName, setDeviceName] = useState(() => detectPlatform().name)
  const [busy, setBusy] = useState(false)
  const linkedCount = state.linked.length
  const full = linkedCount >= MAX_LINKED_DEVICES

  // Eşleştirme süresi ve cihaz canlılığı için saniyelik yenileme.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Bir cihaz bağlanınca eşleştirme penceresi kapanır.
  useEffect(() => {
    if (pairing && !state.pairing) {
      setPairing(null)
      setPairOpen(false)
      show(t('kx.devices.linkedOk'), 'success')
    }
  }, [pairing, show, state.pairing, t])

  useEffect(() => {
    if (pairing && pairing.expiresAt <= now) {
      cancelPairing()
      setPairing(null)
      show(t('kx.devices.codeExpired'), 'error')
    }
  }, [now, pairing, show, t])

  const generate = () => setPairing(startPairing(type))

  const beginPairing = () => {
    if (full) return show(t('kx.devices.limit', { count: MAX_LINKED_DEVICES }), 'error')
    if (prefs.account.twoStepEnabled) setPinOpen(true)
    else generate()
  }

  const handleScan = useCallback(
    (value: string) => {
      const parsed = parseLinkQr(value)
      if (!parsed) return
      setScanning(false)
      setPhone(parsed.phone)
      setCode(parsed.code)
    },
    [],
  )

  const submitLink = async () => {
    setBusy(true)
    try {
      await requestLink({ phone, code, type: deviceType, name: deviceName.trim() || detectPlatform().name })
      show(t('kx.devices.companionDone'), 'success')
      setLinkOpen(false)
    } catch (error) {
      const reason = error instanceof Error ? error.message : ''
      const known = ['expired', 'code', 'limit', 'invalid_phone', 'same_phone', 'timeout', 'already_linked']
      show(t(`kx.devices.errors.${known.includes(reason) ? reason : 'generic'}`), 'error')
    } finally {
      setBusy(false)
    }
  }

  const remaining = pairing ? Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000)) : 0

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="settings-devices">
      <PageHeader title={t('kx.settings.devices')} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto w-full max-w-2xl">
          {companion && (
            <Card title={t('kx.devices.thisDevice')}>
              <p className="text-sm font-semibold">{companion.name}</p>
              <p className="mt-1 text-xs leading-5 text-muted">{t('kx.devices.companionInfo', { name: companion.primaryName, phone: companion.primaryPhone })}</p>
              <p className="mt-1 text-[11px] text-muted">{formatDateTime(companion.linkedAt)}</p>
              <button
                type="button"
                className="btn-ghost mt-3 w-full border border-rose-500/40 text-rose-500"
                data-testid="device-unlink-self"
                onClick={() => {
                  if (window.confirm(t('kx.devices.unlinkConfirm'))) void unlinkThisDevice(true)
                }}
              >
                <Unlink className="h-4 w-4" /> {t('kx.devices.unlink')}
              </button>
            </Card>
          )}

          {!companion && (
            <Card title={t('kx.devices.linkedTitle', { count: linkedCount, max: MAX_LINKED_DEVICES })}>
              <p className="mb-3 text-xs leading-5 text-muted">{t('kx.devices.linkedHint')}</p>
              {state.linked.length === 0 ? (
                <p className="rounded-xl bg-hoverbg py-5 text-center text-xs text-muted" data-testid="devices-empty">{t('kx.devices.none')}</p>
              ) : (
                <div className="space-y-2" data-testid="devices-list">
                  {state.linked.map((device) => {
                    const Icon = ICONS[device.type] ?? Laptop
                    const active = isDeviceActive(device) && now > 0
                    return (
                      <div key={device.id} className="flex items-center gap-3 rounded-xl border border-line p-3" data-testid="device-row">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
                          <Icon className="h-5 w-5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{device.name}</span>
                          <span className="flex items-center gap-1.5 text-[11px] text-muted">
                            <span className={cn('h-2 w-2 rounded-full', active ? 'bg-emerald-500' : 'bg-slate-400')} />
                            {active ? t('kx.devices.active') : t('kx.devices.lastActive', { time: formatDateTime(device.lastActive) })}
                          </span>
                          <span className="block text-[10px] text-muted">{t(`kx.devices.${device.type}`)} · {device.platform} · {formatDateTime(device.linkedAt)}</span>
                        </span>
                        <button
                          type="button"
                          className="icon-btn h-9 w-9 text-rose-500"
                          aria-label={t('kx.devices.remove')}
                          data-testid="device-remove"
                          onClick={() => {
                            if (window.confirm(t('kx.devices.removeConfirm', { name: device.name }))) {
                              removeLinkedDevice(device.id)
                              show(t('kx.devices.removed'), 'success')
                            }
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
              <button type="button" className="btn-primary mt-3 w-full" disabled={full} onClick={() => { setPairOpen(true); setPairing(null) }} data-testid="device-add">
                <Link2 className="h-4 w-4" /> {full ? t('kx.devices.limit', { count: MAX_LINKED_DEVICES }) : t('kx.devices.add')}
              </button>
            </Card>
          )}

          {!companion && (
            <Card title={t('kx.devices.thisAsCompanion')}>
              <p className="mb-3 text-xs leading-5 text-muted">{t('kx.devices.thisAsCompanionHint')}</p>
              <button type="button" className="btn-ghost w-full border border-line" onClick={() => setLinkOpen(true)} data-testid="device-link-here">
                <QrCode className="h-4 w-4" /> {t('kx.devices.linkHere')}
              </button>
            </Card>
          )}
        </div>
      </div>

      <Sheet
        open={pairOpen}
        onClose={() => {
          cancelPairing()
          setPairing(null)
          setPairOpen(false)
        }}
        title={t('kx.devices.add')}
        wide
      >
        {!pairing ? (
          <>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.devices.pairHint')}</p>
            <Field label={t('kx.devices.deviceType')}>
              <Segmented<DeviceType> value={type} onChange={setType} options={typeOptions(t)} columns={2} />
            </Field>
            <button type="button" className="btn-primary w-full" onClick={beginPairing} data-testid="device-generate">
              <QrCode className="h-4 w-4" /> {t('kx.devices.generate')}
            </button>
          </>
        ) : (
          <div className="text-center" data-testid="pairing-view">
            <div className="mx-auto mb-3 inline-block rounded-2xl bg-white p-3">
              <QRCodeSVG value={pairing.qr} size={176} />
            </div>
            <p className="font-mono text-2xl font-bold tracking-[0.25em]" data-testid="pairing-code">{pairing.code}</p>
            <p className="mt-2 text-xs text-muted">
              {t('kx.devices.expiresIn', { time: `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` })}
            </p>
            <p className="mt-3 text-xs leading-5 text-muted">{t('kx.devices.pairInstructions')}</p>
          </div>
        )}
      </Sheet>

      <PinSheet
        open={pinOpen}
        title={t('kx.devices.add')}
        hint={t('kx.devices.pinHint')}
        onClose={() => setPinOpen(false)}
        onSubmit={async (pin) => {
          const ok = await verifyTwoStep(pin)
          if (ok) {
            setPinOpen(false)
            generate()
          }
          return ok
        }}
      />

      <Sheet
        open={linkOpen}
        onClose={() => {
          setLinkOpen(false)
          setScanning(false)
        }}
        title={t('kx.devices.linkHere')}
        wide
        footer={
          <button type="button" className="btn-primary w-full" disabled={busy || !phone.trim() || !code.trim()} onClick={() => void submitLink()} data-testid="device-link-submit">
            {busy ? t('kx.devices.linking') : t('kx.devices.linkNow')}
          </button>
        }
      >
        <p className="mb-3 text-xs leading-5 text-muted">{t('kx.devices.companionHint')}</p>
        {scanning ? (
          <div className="mb-3">
            <QrScanner onResult={handleScan} onClose={() => setScanning(false)} />
          </div>
        ) : (
          qrScanSupported() && (
            <button type="button" className="btn-ghost mb-3 w-full border border-line" onClick={() => setScanning(true)}>
              <ScanLine className="h-4 w-4" /> {t('kx.devices.scan')}
            </button>
          )
        )}
        <Field label={t('kx.devices.primaryPhone')}>
          <input className="input" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+49 …" data-testid="link-phone" />
        </Field>
        <Field label={t('kx.devices.code')}>
          <input className="input font-mono uppercase tracking-widest" value={code} onChange={(event) => setCode(event.target.value)} placeholder="XXXX-XXXX" data-testid="link-code" />
        </Field>
        <Field label={t('kx.devices.deviceType')}>
          <Segmented<DeviceType> value={deviceType} onChange={setDeviceType} options={typeOptions(t)} columns={2} />
        </Field>
        <Field label={t('kx.devices.deviceName')}>
          <input className="input" value={deviceName} maxLength={40} onChange={(event) => setDeviceName(event.target.value)} />
        </Field>
        <p className="text-[11px] leading-4 text-amber-600">{t('kx.devices.companionWarning')}</p>
      </Sheet>
    </div>
  )
}
