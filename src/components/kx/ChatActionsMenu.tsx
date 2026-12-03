import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Archive, ArchiveRestore, BellOff, Bell, Lock, LockOpen, Pin, PinOff, Star, StarOff, Trash2 } from 'lucide-react'
import { useApp } from '../../lib/AppContext'
import { getChatMeta, MAX_PINNED, patchChatMeta, pinnedCount, useChatMeta } from '../../lib/kx/chatMeta'
import { useKxPrefs } from '../../lib/kx/prefs'
import type { Conversation } from '../../lib/types'
import { conversationAvatar, conversationTitle } from '../../lib/utils'
import { Avatar } from '../Avatar'
import { useToast } from '../Toast'
import { ChatLockSecretDialog } from './ChatLockDialogs'
import { Sheet } from './ui'

interface Props {
  conversation: Conversation
  onClose: () => void
  /** "Sohbeti sil" seçildiğinde mevcut silme menüsünü açar. */
  onDelete: (conversation: Conversation) => void
}

/** Sohbet satırı eylemleri: sabitle, arşivle, favori, kilitle, sessize al, sil. */
export function ChatActionsMenu({ conversation, onClose, onDelete }: Props) {
  const { t } = useTranslation()
  const { users, me, toggleMute } = useApp()
  const { show } = useToast()
  const prefs = useKxPrefs()
  const meta = useChatMeta()[conversation.id] ?? {}
  const [lockDialog, setLockDialog] = useState<null | 'create'>(null)
  const title = conversationTitle(conversation, users, me?.id ?? '')
  const muted = conversation.mutedBy.includes(me?.id ?? '')

  const togglePin = () => {
    if (!meta.pinned && pinnedCount() >= MAX_PINNED) return show(t('kx.chatActions.pinLimit', { count: MAX_PINNED }), 'error')
    patchChatMeta(conversation.id, { pinned: meta.pinned ? 0 : Date.now() })
    show(t(meta.pinned ? 'kx.chatActions.unpinned' : 'kx.chatActions.pinned'), 'success')
    onClose()
  }

  const toggleArchive = () => {
    patchChatMeta(conversation.id, { archived: !meta.archived, pinned: 0 })
    show(t(meta.archived ? 'kx.chatActions.unarchived' : 'kx.chatActions.archived'), 'success')
    onClose()
  }

  const toggleFavorite = () => {
    patchChatMeta(conversation.id, { favorite: !meta.favorite })
    show(t(meta.favorite ? 'kx.chatActions.unfavorited' : 'kx.chatActions.favorited'), 'success')
    onClose()
  }

  const applyLock = (locked: boolean) => {
    patchChatMeta(conversation.id, { locked, pinned: 0, archived: false })
    show(t(locked ? 'kx.chatActions.locked' : 'kx.chatActions.unlocked'), 'success')
    onClose()
  }

  const toggleLock = () => {
    if (meta.locked) return applyLock(false)
    if (!prefs.account.chatLockSecretSet) {
      setLockDialog('create')
      return
    }
    applyLock(true)
  }

  const items = [
    { id: 'pin', icon: meta.pinned ? PinOff : Pin, label: t(meta.pinned ? 'kx.chatActions.unpin' : 'kx.chatActions.pin'), run: togglePin },
    { id: 'archive', icon: meta.archived ? ArchiveRestore : Archive, label: t(meta.archived ? 'kx.chatActions.unarchive' : 'kx.chatActions.archive'), run: toggleArchive },
    { id: 'favorite', icon: meta.favorite ? StarOff : Star, label: t(meta.favorite ? 'kx.chatActions.unfavorite' : 'kx.chatActions.favorite'), run: toggleFavorite },
    { id: 'lock', icon: meta.locked ? LockOpen : Lock, label: t(meta.locked ? 'kx.chatActions.unlock' : 'kx.chatActions.lock'), run: toggleLock },
    {
      id: 'mute',
      icon: muted ? Bell : BellOff,
      label: t(muted ? 'kx.chatActions.unmute' : 'kx.chatActions.mute'),
      run: () => {
        void toggleMute(conversation.id)
        onClose()
      },
    },
  ]

  return (
    <>
      <Sheet open onClose={onClose} z={85}>
        <div className="-mt-1 mb-3 flex items-center gap-3 border-b border-line pb-3">
          <Avatar src={conversationAvatar(conversation, users, me?.id ?? '')} name={title} />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{title}</p>
            <p className="text-xs text-muted">{t('kx.chatActions.title')}</p>
          </div>
        </div>
        <div className="-mx-2">
          {items.map(({ id, icon: Icon, label, run }) => (
            <button
              key={id}
              type="button"
              data-testid={`chat-action-${id}`}
              onClick={run}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition hover:bg-hoverbg"
            >
              <Icon className="h-5 w-5 text-brand" />
              {label}
            </button>
          ))}
          <button
            type="button"
            data-testid="chat-action-delete"
            onClick={() => {
              onClose()
              onDelete(conversation)
            }}
            className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold text-rose-500 transition hover:bg-rose-500/10"
          >
            <Trash2 className="h-5 w-5" />
            {t('kx.chatActions.delete')}
          </button>
        </div>
      </Sheet>
      <ChatLockSecretDialog
        open={lockDialog === 'create'}
        mode="create"
        onClose={() => setLockDialog(null)}
        onDone={() => {
          setLockDialog(null)
          if (!getChatMeta(conversation.id).locked) applyLock(true)
        }}
      />
    </>
  )
}
