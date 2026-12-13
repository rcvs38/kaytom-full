import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BellOff, Bell, Crown, Pencil, Phone, Search, ShieldOff, Trash2, UserMinus, UserPlus, Video, Ban } from 'lucide-react'
import { useApp } from '../lib/AppContext'
import { useCall } from '../lib/CallContext'
import { canSeePeer } from '../lib/kx/privacy'
import type { AppUser, Conversation } from '../lib/types'
import { cn } from '../lib/utils'
import { Avatar } from './Avatar'
import { Modal } from './Modal'
import { useToast } from './Toast'

interface Props {
  open: boolean
  onClose: () => void
  conversation: Conversation
  admin: boolean
  onEdit: () => void
  onLeave: () => void
}

export function GroupDrawer({ open, onClose, conversation, admin, onEdit, onLeave }: Props) {
  const { t } = useTranslation()
  const {
    users,
    me,
    settings,
    addMember,
    removeMember,
    toggleAdmin,
    toggleMute,
    leaveGroup,
    isBlocked,
    toggleBlock,
    deleteChatContact,
    getPeerStatus,
  } = useApp()
  const { startCall } = useCall()
  const { show } = useToast()
  const [addOpen, setAddOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  const members = conversation.memberIds
    .map((id) => users.find((user) => user.id === id))
    .filter((user): user is AppUser => Boolean(user))
  // 1:1 sohbette karşı taraf, grup sohbetinde ilk üye başlıkta gösterilir.
  const peer = conversation.isGroup
    ? members[0]
    : members.find((member) => member.id !== me?.id) ?? members[0]
  const candidates = users.filter(
    (user) => user.id !== me?.id && !conversation.memberIds.includes(user.id) && user.displayName.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  )

  const muted = conversation.mutedBy.includes(me?.id ?? '')
  const blocked = !conversation.isGroup && Boolean(peer && isBlocked(peer.id))

  const confirmRemove = (user: AppUser) => {
    if (window.confirm(t('group.removeConfirm', { name: user.displayName }))) {
      void removeMember(conversation.id, user.id)
      show(t('common.success'))
    }
  }

  const confirmRole = (user: AppUser) => {
    const isAdmin = conversation.admins.includes(user.id)
    const key = isAdmin ? 'group.revokeAdminConfirm' : 'group.setAdminConfirm'
    if (window.confirm(t(key, { name: user.displayName }))) void toggleAdmin(conversation.id, user.id)
  }

  const toggleBlockPeer = async () => {
    if (!peer) return
    const confirmKey = blocked ? 'privacy.unblockConfirm' : 'privacy.blockConfirm'
    if (!window.confirm(t(confirmKey, { name: peer.displayName }))) return
    setBusy(true)
    try {
      await toggleBlock(peer.id, !blocked)
      show(t('privacy.blockedChanged'), 'success')
    } catch {
      show(t('common.error'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const deletePeerContact = async () => {
    if (!peer) return
    if (!window.confirm(t('chatMenu.confirmContact'))) return
    setBusy(true)
    try {
      await deleteChatContact(conversation.id)
      show(t('chatMenu.doneContact'), 'success')
      onClose()
    } catch {
      show(t('chatMenu.failed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const presenceText = () => {
    if (!peer) return ''
    const status = getPeerStatus(peer.id || peer.phone)
    const state = status.state
    if (!state) return ''
    if (state === 'online') return canSeePeer(peer.phone, 'online') ? t('status.online') : ''
    if (state === 'background') return t('status.available')
    if (state === 'unregistered') return t('status.unregistered')
    if (!canSeePeer(peer.phone, 'lastSeen')) return ''
    const at = status.lastSeen || (peer.lastSeen ? new Date(peer.lastSeen).getTime() : 0)
    if (!at) return t('status.offline')
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000))
    if (minutes < 1) return t('common.justNow')
    if (minutes < 60) return t('status.lastSeenMinutes', { count: minutes })
    if (minutes < 1440) return t('status.lastSeenHours', { count: Math.floor(minutes / 60) })
    return t('status.lastSeenDate', { date: new Date(at).toLocaleDateString() })
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={conversation.isGroup ? t('chat.groupInfo') : t('chat.contactInfo')}
    >
      <div className="mb-5 flex flex-col items-center text-center">
        <Avatar
          src={conversation.isGroup ? conversation.avatarUrl : peer?.avatarUrl}
          name={conversation.name || peer?.displayName || 'K'}
          size="xl"
          online={!conversation.isGroup && peer?.isOnline}
        />
        <h3 className="mt-3 text-lg font-bold">{conversation.name || peer?.displayName}</h3>
        {conversation.isGroup ? (
          <p className="text-xs text-muted">{t('chat.membersCount', { count: members.length })}</p>
        ) : (
          <>
            <p className="text-sm font-medium text-brand">{presenceText()}</p>
            {peer?.phone && <p className="mt-1 text-xs text-muted">{peer.phone}</p>}
          </>
        )}
      </div>

      {!conversation.isGroup && (
        <div className="mb-4 grid grid-cols-2 gap-2">
          {settings.allowCalls && !blocked && (
            <button type="button" className="btn-ghost border border-line text-emerald-500" onClick={() => void startCall(conversation.id, 'audio')}>
              <Phone className="h-4 w-4" /> {t('call.startAudio')}
            </button>
          )}
          {settings.allowCalls && settings.allowVideoCalls && !blocked && (
            <button type="button" className="btn-ghost border border-line text-brand" onClick={() => void startCall(conversation.id, 'video')}>
              <Video className="h-4 w-4" /> {t('call.startVideo')}
            </button>
          )}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-2">
        {conversation.isGroup && admin && (
          <button type="button" className="btn-ghost border border-line" onClick={onEdit}>
            <Pencil className="h-4 w-4" /> {t('common.edit')}
          </button>
        )}
        <button type="button" className="btn-ghost border border-line" onClick={() => void toggleMute(conversation.id)}>
          {muted ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />}
          {muted ? t('chat.unmute') : t('chat.mute')}
        </button>
        {conversation.isGroup && admin && (
          <button type="button" className="btn-ghost border border-line text-brand" onClick={() => setAddOpen(true)}>
            <UserPlus className="h-4 w-4" /> {t('chat.addMember')}
          </button>
        )}
        {!conversation.isGroup && (
          <button
            type="button"
            disabled={busy}
            className={cn('btn-ghost border border-line', blocked ? 'text-emerald-500' : 'text-rose-500')}
            onClick={() => void toggleBlockPeer()}
          >
            {blocked ? <ShieldOff className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
            {blocked ? t('privacy.unblock') : t('privacy.block')}
          </button>
        )}
      </div>

      {!conversation.isGroup && (
        <button
          type="button"
          disabled={busy}
          className="mb-1 flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 py-2.5 text-sm font-semibold text-rose-500 hover:bg-rose-500/10 disabled:opacity-50"
          onClick={() => void deletePeerContact()}
        >
          <Trash2 className="h-4 w-4" /> {t('chatMenu.deleteContact')}
        </button>
      )}

      {conversation.isGroup && (
        <>
          <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">
            {t('chat.members')} · {members.length}
          </div>
          <div className="space-y-1">
            {members.map((member) => {
              const isAdmin = conversation.admins.includes(member.id)
              return (
                <div key={member.id} className="flex items-center gap-3 rounded-xl p-2 hover:bg-hoverbg">
                  <Avatar src={member.avatarUrl} name={member.displayName} size="sm" online={member.isOnline} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">{member.displayName}</span>
                      {member.id === me?.id && <span className="text-[10px] text-muted">({t('chat.you')})</span>}
                      {isAdmin && <Crown className="h-3.5 w-3.5 text-amber-500" />}
                    </div>
                    <div className="truncate text-[11px] text-muted">{member.about || member.email}</div>
                  </div>
                  {admin && member.id !== me?.id && (
                    <div className="flex gap-0.5">
                      <button type="button" className="icon-btn" title={isAdmin ? t('chat.revokeAdmin') : t('chat.makeAdmin')} onClick={() => confirmRole(member)}>
                        <Crown className={cn('h-4 w-4', isAdmin ? 'text-amber-500' : 'text-muted')} />
                      </button>
                      <button type="button" className="icon-btn text-rose-500" title={t('chat.removeMember')} onClick={() => confirmRemove(member)}>
                        <UserMinus className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {admin && (
            <button type="button" className="mt-4 w-full rounded-xl border border-rose-500/40 py-2.5 text-sm font-semibold text-rose-500 hover:bg-rose-500/10" onClick={() => {
              if (window.confirm(t('group.leaveConfirm'))) {
                void leaveGroup(conversation.id)
                onLeave()
                onClose()
              }
            }}>
              {t('chat.leaveGroup')}
            </button>
          )}
        </>
      )}

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={t('group.addMemberTitle')}>
        <div className="relative mb-3">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input className="input pl-9" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('group.searchUsers')} />
        </div>
        <div className="space-y-1">
          {candidates.length === 0 && <p className="py-4 text-center text-sm text-muted">{t('group.noUsers')}</p>}
          {candidates.map((user) => (
            <button
              key={user.id}
              type="button"
              className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-hoverbg"
              onClick={() => {
                void addMember(conversation.id, user.id)
                setAddOpen(false)
                show(t('common.success'))
              }}
            >
              <Avatar src={user.avatarUrl} name={user.displayName} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{user.displayName}</span>
              <UserPlus className="h-4 w-4 text-brand" />
            </button>
          ))}
        </div>
      </Modal>
    </Modal>
  )
}
