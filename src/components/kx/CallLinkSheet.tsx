import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { QRCodeSVG } from 'qrcode.react'
import { Copy, DoorOpen, Link2, Phone, Share2, Trash2, Video } from 'lucide-react'
import { useCall } from '../../lib/CallContext'
import {
  buildCallLink,
  callLinkStore,
  createCallLink,
  parseCallLink,
  removeCallLink,
  revokeCallLink,
  type CallLinkRecord,
} from '../../lib/kx/callLinks'
import { isShareCancelled, shareText } from '../../lib/share'
import type { CallKind } from '../../lib/types'
import { cn, formatDateTime } from '../../lib/utils'
import { useToast } from '../Toast'
import { Field, Segmented, Sheet } from './ui'

type Tab = 'create' | 'mine' | 'join'

interface Props {
  open: boolean
  onClose: () => void
  initialLink?: string
}

/** Arama bağlantısı: oluştur, paylaş, yönet ve bağlantıyla katıl. */
export function CallLinkSheet({ open, onClose, initialLink }: Props) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { hostLinkCall, joinLinkCall, call } = useCall()
  const records = callLinkStore.use()
  const [tab, setTab] = useState<Tab>('create')
  const [kind, setKind] = useState<CallKind>('video')
  const [title, setTitle] = useState('')
  const [created, setCreated] = useState<CallLinkRecord | null>(null)
  const [joinValue, setJoinValue] = useState('')

  useEffect(() => {
    if (!open) {
      setCreated(null)
      setTitle('')
      return
    }
    if (initialLink) {
      setTab('join')
      setJoinValue(initialLink)
    }
  }, [open, initialLink])

  const copy = async (record: CallLinkRecord) => {
    try {
      await navigator.clipboard.writeText(buildCallLink(record))
      show(t('common.copied'), 'success')
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  const share = async (record: CallLinkRecord) => {
    try {
      await shareText(buildCallLink(record), t('kx.callLink.shareTitle'))
    } catch (error) {
      if (isShareCancelled(error)) return
      show(t('errors.generic'), 'error')
    }
  }

  const enter = async (record: CallLinkRecord) => {
    if (call) return show(t('kx.callLink.busy'), 'error')
    onClose()
    await hostLinkCall(record.id, record.kind, record.title || t('kx.callLink.title'))
  }

  const join = async () => {
    const info = parseCallLink(joinValue)
    if (!info) return show(t('kx.callLink.invalid'), 'error')
    if (call) return show(t('kx.callLink.busy'), 'error')
    onClose()
    await joinLinkCall(info)
  }

  const renderRecord = (record: CallLinkRecord, showQr = false) => (
    <div key={record.id} className={cn('mb-3 rounded-2xl border border-line p-3', record.revoked && 'opacity-60')} data-testid="call-link-record">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand/10 text-brand">
          {record.kind === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{record.title || t(record.kind === 'video' ? 'calls.video' : 'calls.audio')}</span>
          <span className="block text-[11px] text-muted">
            {formatDateTime(record.createdAt)} · {t('kx.callLink.joined', { count: record.joined })}
            {record.revoked ? ` · ${t('kx.callLink.revoked')}` : ''}
          </span>
        </span>
      </div>
      <p className="mt-2 break-all rounded-lg bg-hoverbg p-2 font-mono text-[10px] leading-4 text-muted" data-testid="call-link-text">{buildCallLink(record)}</p>
      {showQr && !record.revoked && (
        <div className="mt-3 flex justify-center rounded-xl bg-white p-3">
          <QRCodeSVG value={buildCallLink(record)} size={148} />
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {!record.revoked && (
          <>
            <button type="button" className="btn-ghost flex-1 border border-line text-xs" onClick={() => void copy(record)} data-testid="call-link-copy">
              <Copy className="h-3.5 w-3.5" /> {t('common.copy')}
            </button>
            <button type="button" className="btn-ghost flex-1 border border-line text-xs" onClick={() => void share(record)}>
              <Share2 className="h-3.5 w-3.5" /> {t('media.share')}
            </button>
            <button type="button" className="btn-primary flex-1 text-xs" onClick={() => void enter(record)} data-testid="call-link-enter">
              <DoorOpen className="h-3.5 w-3.5" /> {t('kx.callLink.enter')}
            </button>
            <button type="button" className="btn-ghost border border-line text-xs text-rose-500" onClick={() => revokeCallLink(record.id)}>
              {t('kx.callLink.revoke')}
            </button>
          </>
        )}
        {record.revoked && (
          <button type="button" className="btn-ghost w-full border border-line text-xs text-rose-500" onClick={() => removeCallLink(record.id)}>
            <Trash2 className="h-3.5 w-3.5" /> {t('common.delete')}
          </button>
        )}
      </div>
    </div>
  )

  return (
    <Sheet open={open} onClose={onClose} title={t('kx.callLink.title')} wide>
      <Segmented<Tab>
        value={tab}
        onChange={setTab}
        options={[
          { value: 'create', label: t('kx.callLink.tabCreate') },
          { value: 'mine', label: t('kx.callLink.tabMine') },
          { value: 'join', label: t('kx.callLink.tabJoin') },
        ]}
      />
      <div className="mt-4">
        {tab === 'create' && (
          <>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.callLink.hint')}</p>
            <Segmented<CallKind>
              value={kind}
              onChange={setKind}
              options={[
                { value: 'audio', label: t('calls.audio') },
                { value: 'video', label: t('calls.video') },
              ]}
            />
            <div className="mt-3">
              <Field label={t('kx.callLink.name')}>
                <input className="input" value={title} maxLength={60} onChange={(event) => setTitle(event.target.value)} data-testid="call-link-title" />
              </Field>
            </div>
            <button
              type="button"
              className="btn-primary mb-4 w-full"
              data-testid="call-link-create"
              onClick={() => setCreated(createCallLink(kind, title))}
            >
              <Link2 className="h-4 w-4" /> {t('kx.callLink.create')}
            </button>
            {created && renderRecord(created, true)}
          </>
        )}
        {tab === 'mine' &&
          (records.length === 0 ? <p className="py-8 text-center text-sm text-muted">{t('kx.callLink.none')}</p> : records.map((record) => renderRecord(record)))}
        {tab === 'join' && (
          <>
            <p className="mb-3 text-xs leading-5 text-muted">{t('kx.callLink.joinHint')}</p>
            <Field label={t('kx.callLink.pasteLabel')}>
              <textarea className="input min-h-[88px] resize-none font-mono text-xs" value={joinValue} onChange={(event) => setJoinValue(event.target.value)} data-testid="call-link-join-input" />
            </Field>
            <button type="button" className="btn-primary w-full" disabled={!joinValue.trim()} onClick={() => void join()} data-testid="call-link-join">
              <DoorOpen className="h-4 w-4" /> {t('kx.callLink.join')}
            </button>
          </>
        )}
      </div>
    </Sheet>
  )
}
