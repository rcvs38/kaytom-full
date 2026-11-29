import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Check, Search } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import type { AppUser, Conversation } from '../lib/types'
import { cn, readFileAsDataUrl } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  editing?: Conversation | null
  onCreated?: (id: string) => void
}

export function GroupModal({ open, onClose, editing, onCreated }: Props) {
  const { t } = useTranslation()
  const { users, me, createGroup, updateConversation, searchUsers, settings } = useApp()
  const { show } = useToast()
  const [name, setName] = useState('')
  const [about, setAbout] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<AppUser[]>([])
  const [avatar, setAvatar] = useState<File | null>(null)
  const [avatarPreview, setAvatarPreview] = useState('')
  const [busy, setBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setName(editing?.name ?? '')
    setAbout('')
    setSelected([])
    setQuery('')
    setFound([])
    setAvatar(null)
    setAvatarPreview(editing?.avatarUrl ?? '')
  }, [editing, open])

  useEffect(() => {
    if (!open || editing || query.trim().length < 2) {
      setFound([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchUsers(query).then((items) => {
        if (!cancelled) setFound(items)
      })
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [editing, open, query, searchUsers])

  const candidates = query.trim() && !editing ? found : users.filter((user) => user.id !== me?.id)
  const visible = candidates.filter((user) => !selected.includes(user.id))

  const pickAvatar = async (file: File | undefined) => {
    if (!file) return
    setAvatar(file)
    setAvatarPreview(await readFileAsDataUrl(file))
  }

  const submit = async () => {
    if (!name.trim()) return show(t('group.groupNameRequired'), 'error')
    if (!editing && !settings.allowGroupCreation) return show(t('admin.groupsDisabled'), 'error')
    if (!editing && selected.length < 2) return show(t('group.needTwoMembers'), 'error')
    if (!editing && selected.length + 1 > settings.maxGroupMembers) return show(t('admin.groupFull', { count: settings.maxGroupMembers }), 'error')
    setBusy(true)
    try {
      if (editing) {
        await updateConversation(editing.id, { name: name.trim(), avatarUrl: avatar ? avatarPreview : editing.avatarUrl })
        show(t('common.saved'))
        onClose()
        return
      }
      const id = await createGroup(name.trim(), about.trim(), selected, avatar ?? undefined)
      if (!id) return show(t('group.createFailed'), 'error')
      show(t('common.success'))
      onCreated?.(id)
      onClose()
    } catch {
      show(editing ? t('settings.profileFailed') : t('group.createFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t(editing ? 'group.editTitle' : 'group.newGroupTitle')}
      wide
      footer={
        <button type="button" disabled={busy} onClick={() => void submit()} className="btn-primary w-full">
          <Check className="h-4 w-4" />
          {busy ? t('common.loading') : t(editing ? 'group.saveButton' : 'group.createButton')}
        </button>
      }
    >
      <div className="mb-5 flex flex-col items-center gap-2">
        <button type="button" className="relative" onClick={() => fileRef.current?.click()}>
          <Avatar src={avatarPreview || undefined} name={name || 'K'} size="xl" />
          <span className="absolute bottom-0 right-0 flex h-9 w-9 items-center justify-center rounded-full border-2 border-surface bg-brand text-white">
            <Camera className="h-4 w-4" />
          </span>
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => void pickAvatar(event.target.files?.[0])}
        />
        <span className="text-xs text-muted">{t('settings.avatarHint')}</span>
      </div>

      <label className="mb-3 block">
        <span className="mb-1.5 block text-xs font-semibold text-muted">{t('group.groupNameLabel')}</span>
        <input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder={t('group.groupNamePlaceholder')} />
      </label>

      {!editing && (
        <>
          <label className="mb-4 block">
            <span className="mb-1.5 block text-xs font-semibold text-muted">{t('group.groupAboutLabel')}</span>
            <input className="input" value={about} onChange={(event) => setAbout(event.target.value)} placeholder={t('group.groupAboutPlaceholder')} />
          </label>

          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-muted">
              {t('group.membersLabel')} · {selected.length}
            </span>
          </div>
          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input className="input pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('group.searchUsers')} />
          </div>

          {selected.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {selected.map((id) => {
                const user = users.find((item) => item.id === id)
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSelected((previous) => previous.filter((item) => item !== id))}
                    className="flex items-center gap-1.5 rounded-full bg-brand/10 px-2.5 py-1 text-xs font-medium text-brand"
                  >
                    {user?.displayName ?? id}
                    <span className="text-sm leading-none">×</span>
                  </button>
                )
              })}
            </div>
          )}

          <div className="max-h-56 space-y-1 overflow-y-auto rounded-2xl border border-line p-1.5">
            {visible.length === 0 && <p className="py-4 text-center text-sm text-muted">{t('group.noUsers')}</p>}
            {visible.map((user) => (
              <button
                key={user.id}
                type="button"
                onClick={() => setSelected((previous) => [...previous, user.id])}
                className={cn('flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-hoverbg')}
              >
                <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{user.displayName}</span>
                <span className="flex h-5 w-5 items-center justify-center rounded-full border border-line text-brand">+</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Modal>
  )
}
