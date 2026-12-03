import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, LogIn, MessageCircle, Plus, Trash2, Users, UsersRound } from 'lucide-react'
import { useApp } from '../../../lib/AppContext'
import {
  addSubGroup,
  attachGroup,
  communityStore,
  createCommunity,
  detachGroup,
  leaveCommunity,
  requestJoinGroup,
  type Community,
} from '../../../lib/kx/updates'
import { cn } from '../../../lib/utils'
import { Avatar } from '../../Avatar'
import { useToast } from '../../Toast'
import { EmptyState, Field, PageHeader, Sheet } from '../ui'

interface Props {
  onOpenChat: (conversationId: string) => void
  onDetail?: (open: boolean) => void
}

export function CommunitiesSection({ onOpenChat, onDetail }: Props) {
  const { t } = useTranslation()
  const communities = communityStore.use()
  const [openId, setOpenId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const open = communities.find((item) => item.id === openId)

  useEffect(() => {
    onDetail?.(Boolean(open))
    return () => onDetail?.(false)
  }, [Boolean(open)])

  if (open) return <CommunityDetail community={open} onBack={() => setOpenId(null)} onOpenChat={onOpenChat} />

  return (
    <div data-testid="communities-section">
      <div className="px-4 py-3">
        <button type="button" className="btn-primary w-full" onClick={() => setCreateOpen(true)} data-testid="community-create">
          <Plus className="h-4 w-4" /> {t('kx.communities.create')}
        </button>
      </div>
      {communities.length === 0 ? (
        <EmptyState icon={<UsersRound className="h-10 w-10" />} title={t('kx.communities.emptyTitle')} desc={t('kx.communities.emptyDesc')} />
      ) : (
        communities.map((community) => (
          <button
            key={community.id}
            type="button"
            data-testid="community-row"
            onClick={() => setOpenId(community.id)}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-hoverbg"
          >
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-brand/15 text-brand">
              <UsersRound className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{community.name}</span>
              <span className="block truncate text-xs text-muted">{t('kx.communities.groupCount', { count: community.groups.length })}</span>
            </span>
          </button>
        ))
      )}
      <CreateCommunity
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          setCreateOpen(false)
          setOpenId(id)
        }}
      />
    </div>
  )
}

function CreateCommunity({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { conversations, contacts, users, me } = useApp()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [groupIds, setGroupIds] = useState<string[]>([])
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const groups = conversations.filter((conversation) => conversation.isGroup)
  const candidates = useMemo(() => {
    const seen = new Set<string>()
    return contacts
      .map((contact) => ({ id: contact.userId ?? '', name: contact.name || contact.phone, avatar: contact.avatarUrl }))
      .filter((item) => {
        if (!item.id || item.id === me?.id || seen.has(item.id) || !users.some((user) => user.id === item.id)) return false
        seen.add(item.id)
        return true
      })
  }, [contacts, me?.id, users])

  useEffect(() => {
    if (!open) {
      setName('')
      setDescription('')
      setGroupIds([])
      setMemberIds([])
      setBusy(false)
    }
  }, [open])

  const submit = async () => {
    setBusy(true)
    try {
      const community = await createCommunity({ name, description, groupIds, announcementMembers: memberIds })
      show(t('kx.communities.created'), 'success')
      onCreated(community.id)
    } catch (error) {
      const code = error instanceof Error ? error.message : ''
      show(code === 'no_groups' ? t('kx.communities.needGroup') : t('errors.generic'), 'error')
    } finally {
      setBusy(false)
    }
  }

  const toggle = (list: string[], set: (value: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((item) => item !== id) : [...list, id])

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.communities.create')}
      wide
      footer={
        <button type="button" className="btn-primary w-full" disabled={busy || !name.trim()} onClick={() => void submit()} data-testid="community-submit">
          {busy ? t('common.loading') : t('common.create')}
        </button>
      }
    >
      <Field label={t('kx.communities.name')}>
        <input className="input" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} data-testid="community-name" />
      </Field>
      <Field label={t('kx.communities.description')}>
        <textarea className="input min-h-[64px] resize-none" value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <p className="mb-1 text-xs font-semibold text-muted">{t('kx.communities.existingGroups')}</p>
      <div className="mb-3 max-h-36 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
        {groups.length === 0 && <p className="py-3 text-center text-xs text-muted">{t('kx.communities.noGroups')}</p>}
        {groups.map((group) => (
          <SelectRow key={group.id} active={groupIds.includes(group.id)} label={group.name} onClick={() => toggle(groupIds, setGroupIds, group.id)} avatar={group.avatarUrl} />
        ))}
      </div>
      <p className="mb-1 text-xs font-semibold text-muted">{t('kx.communities.announcementMembers')}</p>
      <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
        {candidates.length === 0 && <p className="py-3 text-center text-xs text-muted">{t('privacy.noContacts')}</p>}
        {candidates.map((item) => (
          <SelectRow key={item.id} active={memberIds.includes(item.id)} label={item.name} onClick={() => toggle(memberIds, setMemberIds, item.id)} avatar={item.avatar} />
        ))}
      </div>
      <p className="mt-2 text-[11px] leading-4 text-muted">{t('kx.communities.hint')}</p>
    </Sheet>
  )
}

function SelectRow({ active, label, onClick, avatar }: { active: boolean; label: string; onClick: () => void; avatar?: string }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-lg bg-surface px-2 py-1.5 text-left">
      <Avatar src={avatar} name={label || '?'} size="sm" />
      <span className="min-w-0 flex-1 truncate text-xs font-medium">{label}</span>
      <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', active ? 'border-brand bg-brand text-white' : 'border-line')}>
        {active && <Check className="h-3 w-3" />}
      </span>
    </button>
  )
}

function CommunityDetail({ community, onBack, onOpenChat }: { community: Community; onBack: () => void; onOpenChat: (id: string) => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const { conversations, contacts, users, me } = useApp()
  const [addOpen, setAddOpen] = useState(false)
  const [subOpen, setSubOpen] = useState(false)
  const [subName, setSubName] = useState('')
  const [subMembers, setSubMembers] = useState<string[]>([])
  const myGroups = conversations.filter((conversation) => conversation.isGroup && !community.groups.some((group) => group.id === conversation.id))
  const candidates = contacts
    .filter((contact) => contact.userId && contact.userId !== me?.id && users.some((user) => user.id === contact.userId))
    .map((contact) => ({ id: contact.userId as string, name: contact.name || contact.phone, avatar: contact.avatarUrl }))

  return (
    <div className="flex h-full min-h-[60vh] flex-col" data-testid="community-detail">
      <PageHeader title={community.name} subtitle={community.mine ? t('kx.communities.owner') : community.ownerName} onBack={onBack} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {community.description && <p className="border-b border-line px-4 py-3 text-sm text-muted">{community.description}</p>}
        <p className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-muted">{t('kx.communities.groups')}</p>
        {community.groups.map((group) => {
          const conversation = conversations.find((item) => item.id === group.id)
          const joined = Boolean(conversation && me && conversation.memberIds.includes(me.id))
          return (
            <div key={group.id} className="flex items-center gap-3 px-4 py-2.5" data-testid="community-group">
              <Avatar src={conversation?.avatarUrl} name={group.name || '?'} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{conversation?.name || group.name}</span>
                <span className="block text-xs text-muted">
                  {conversation ? t('chat.membersCount', { count: conversation.memberIds.length }) : t('kx.communities.notJoined')}
                </span>
              </span>
              {joined ? (
                <button type="button" className="btn-primary px-3 py-1.5 text-xs" onClick={() => onOpenChat(group.id)}>
                  <MessageCircle className="h-3.5 w-3.5" /> {t('chat.open')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-ghost border border-line px-3 py-1.5 text-xs"
                  onClick={() => {
                    requestJoinGroup(community.id, group.id)
                    show(t('kx.communities.joinSent'), 'success')
                  }}
                >
                  <LogIn className="h-3.5 w-3.5" /> {t('kx.communities.join')}
                </button>
              )}
              {community.mine && (
                <button type="button" className="icon-btn h-8 w-8 text-rose-500" onClick={() => detachGroup(community.id, group.id)} aria-label={t('common.remove')}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="safe-bottom border-t border-line bg-surface px-3 py-3">
        {community.mine ? (
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost flex-1 border border-line text-xs" onClick={() => setSubOpen(true)} data-testid="community-add-sub">
              <Plus className="h-3.5 w-3.5" /> {t('kx.communities.newSubGroup')}
            </button>
            <button type="button" className="btn-ghost flex-1 border border-line text-xs" onClick={() => setAddOpen(true)}>
              <Users className="h-3.5 w-3.5" /> {t('kx.communities.addGroup')}
            </button>
            <button
              type="button"
              className="btn-ghost w-full border border-line text-xs text-rose-500"
              onClick={() => {
                if (!window.confirm(t('kx.communities.deleteConfirm'))) return
                leaveCommunity(community.id)
                onBack()
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> {t('kx.communities.delete')}
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn-ghost w-full border border-line text-rose-500"
            onClick={() => {
              leaveCommunity(community.id)
              onBack()
            }}
          >
            {t('kx.communities.leave')}
          </button>
        )}
      </div>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title={t('kx.communities.addGroup')}>
        {myGroups.length === 0 && <p className="py-6 text-center text-sm text-muted">{t('kx.communities.noGroups')}</p>}
        {myGroups.map((group) => (
          <button
            key={group.id}
            type="button"
            className="flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left hover:bg-hoverbg"
            onClick={() => {
              attachGroup(community.id, { id: group.id, name: group.name })
              setAddOpen(false)
            }}
          >
            <Avatar src={group.avatarUrl} name={group.name || '?'} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{group.name}</span>
          </button>
        ))}
      </Sheet>

      <Sheet
        open={subOpen}
        onClose={() => setSubOpen(false)}
        title={t('kx.communities.newSubGroup')}
        footer={
          <button
            type="button"
            className="btn-primary w-full"
            disabled={!subName.trim()}
            data-testid="community-sub-submit"
            onClick={() => {
              void addSubGroup(community.id, subName, subMembers)
                .then(() => {
                  show(t('kx.communities.subCreated'), 'success')
                  setSubOpen(false)
                  setSubName('')
                  setSubMembers([])
                })
                .catch(() => show(t('errors.generic'), 'error'))
            }}
          >
            {t('common.create')}
          </button>
        }
      >
        <Field label={t('kx.communities.name')}>
          <input className="input" value={subName} maxLength={60} onChange={(event) => setSubName(event.target.value)} data-testid="community-sub-name" />
        </Field>
        <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl bg-hoverbg p-1.5">
          {candidates.map((item) => (
            <SelectRow
              key={item.id}
              active={subMembers.includes(item.id)}
              label={item.name}
              avatar={item.avatar}
              onClick={() => setSubMembers((previous) => (previous.includes(item.id) ? previous.filter((id) => id !== item.id) : [...previous, item.id]))}
            />
          ))}
        </div>
      </Sheet>
    </div>
  )
}
