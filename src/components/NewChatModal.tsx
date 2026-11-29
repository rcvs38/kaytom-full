import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MessageSquarePlus, Search, Users } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import type { AppUser } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'

interface Props {
  open: boolean
  onClose: () => void
  onGroup: () => void
}

export function NewChatModal({ open, onClose, onGroup }: Props) {
  const { t } = useTranslation()
  const { users, me, searchUsers, startDirectChat, setActiveId } = useApp()
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<AppUser[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) {
      setQuery('')
      setResults([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      void searchUsers(query).then((found) => {
        if (!cancelled) setResults(found)
      })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, query, searchUsers])

  const list = query.trim() ? results : users.filter((user) => user.id !== me?.id)

  const openChat = async (userId: string) => {
    setBusy(true)
    try {
      const id = await startDirectChat(userId)
      if (id) {
        setActiveId(id)
        onClose()
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('sidebar.newChat')}>
      <button
        type="button"
        onClick={onGroup}
        className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-brand/30 bg-brand/5 p-3.5 text-left transition hover:bg-brand/10"
      >
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand text-white">
          <Users className="h-5 w-5" />
        </span>
        <span className="flex-1">
          <span className="block text-sm font-semibold">{t('sidebar.newGroup')}</span>
          <span className="block text-xs text-muted">{t('chat.membersCount', { count: 3 })}</span>
        </span>
        <MessageSquarePlus className="h-4 w-4 text-brand" />
      </button>

      <div className="relative mb-3">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input
          className="input pl-9"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('group.searchUsers')}
          autoFocus
        />
      </div>

      <div className="space-y-1">
        {list.length === 0 && <p className="py-6 text-center text-sm text-muted">{t('group.noUsers')}</p>}
        {list.map((user) => (
          <button
            key={user.id}
            type="button"
            disabled={busy}
            onClick={() => void openChat(user.id)}
            className={cn('flex w-full items-center gap-3 rounded-xl p-2.5 text-left hover:bg-hoverbg disabled:opacity-50')}
          >
            <Avatar src={user.avatarUrl} name={user.displayName} online={user.isOnline} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{user.displayName}</span>
              <span className="block truncate text-xs text-muted">{user.about || user.email}</span>
            </span>
          </button>
        ))}
      </div>
    </Modal>
  )
}
