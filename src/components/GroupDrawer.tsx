import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BellOff, Crown, Pencil, Search, UserMinus, UserPlus } from 'lucide-react'
import { useApp } from '../lib/AppContext'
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
  const { users, me, addMember, removeMember, toggleAdmin, toggleMute, leaveGroup } = useApp()
  const { show } = useToast()
  const [addOpen, setAddOpen] = useState(false)
  const [query, setQuery] = useState('')

  const members = conversation.memberIds
    .map((id) => users.find((user) => user.id === id))
    .filter((user): user is AppUser => Boolean(user))
  const candidates = users.filter(
    (user) => user.id !== me?.id && !conversation.memberIds.includes(user.id) && user.displayName.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  )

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

  return (
    <Modal open={open} onClose={onClose} title={conversation.isGroup ? t('chat.groupInfo') : t('sidebar.profile')}>
      <div className="mb-5 flex flex-col items-center text-center">
        <Avatar src={conversation.avatarUrl} name={conversation.name || members[0]?.displayName || 'K'} size="xl" online={!conversation.isGroup && members[0]?.isOnline} />
        <h3 className="mt-3 text-lg font-bold">{conversation.name || members[0]?.displayName}</h3>
        <p className="text-xs text-muted">
          {conversation.isGroup ? t('chat.membersCount', { count: members.length }) : members[0]?.about || members[0]?.email}
        </p>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2">
        {conversation.isGroup && admin && (
          <button type="button" className="btn-ghost border border-line" onClick={onEdit}>
            <Pencil className="h-4 w-4" /> {t('common.edit')}
          </button>
        )}
        <button type="button" className="btn-ghost border border-line" onClick={() => void toggleMute(conversation.id)}>
          <BellOff className="h-4 w-4" />
          {conversation.mutedBy.includes(me?.id ?? '') ? t('chat.unmute') : t('chat.mute')}
        </button>
        {conversation.isGroup && admin && (
          <button type="button" className="btn-ghost border border-line text-brand" onClick={() => setAddOpen(true)}>
            <UserPlus className="h-4 w-4" /> {t('chat.addMember')}
          </button>
        )}
      </div>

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
