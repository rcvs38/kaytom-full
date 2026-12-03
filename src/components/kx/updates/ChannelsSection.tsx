import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Copy, Link2, Megaphone, Plus, Radio, Send, Share2, Trash2, Users, Image as ImageIcon, BellRing, LogOut } from 'lucide-react'
import {
  announceChannel,
  channelLink,
  channelMediaKey,
  channelStore,
  createChannel,
  deleteChannel,
  followChannel,
  markChannelRead,
  parseChannelLink,
  postToChannel,
  unfollowChannel,
  type Channel,
  type ChannelPost,
} from '../../../lib/kx/updates'
import { useKxBlobUrl } from '../../../lib/kx/media'
import { isShareCancelled, shareText } from '../../../lib/share'
import { cn, formatTime } from '../../../lib/utils'
import { Avatar } from '../../Avatar'
import { useToast } from '../../Toast'
import { EmptyState, Field, PageHeader, Sheet } from '../ui'

export function ChannelsSection({ onDetail }: { onDetail?: (open: boolean) => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const channels = channelStore.use()
  const [openId, setOpenId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)

  const mine = channels.filter((item) => item.mine)
  const following = channels.filter((item) => !item.mine && item.following)
  const discover = channels.filter((item) => !item.mine && !item.following && item.discovered)
  const open = channels.find((item) => item.id === openId)

  useEffect(() => {
    onDetail?.(Boolean(open))
    return () => onDetail?.(false)
  }, [Boolean(open)])

  if (open) return <ChannelDetail channel={open} onBack={() => setOpenId(null)} />

  return (
    <div data-testid="channels-section">
      <div className="flex gap-2 px-4 py-3">
        <button type="button" className="btn-primary flex-1" onClick={() => setCreateOpen(true)} data-testid="channel-create">
          <Plus className="h-4 w-4" /> {t('kx.channels.create')}
        </button>
        <button type="button" className="btn-ghost flex-1 border border-line" onClick={() => setLinkOpen(true)} data-testid="channel-follow-link">
          <Link2 className="h-4 w-4" /> {t('kx.channels.followByLink')}
        </button>
      </div>

      {channels.length === 0 && <EmptyState icon={<Megaphone className="h-10 w-10" />} title={t('kx.channels.emptyTitle')} desc={t('kx.channels.emptyDesc')} />}

      {mine.length > 0 && <Group title={t('kx.channels.mine')} channels={mine} onOpen={setOpenId} />}
      {following.length > 0 && <Group title={t('kx.channels.following')} channels={following} onOpen={setOpenId} />}
      {discover.length > 0 && (
        <>
          <p className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-muted">{t('kx.channels.discover')}</p>
          {discover.map((channel) => (
            <div key={channel.id} className="flex items-center gap-3 px-4 py-2.5">
              <Avatar name={channel.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{channel.name}</span>
                <span className="block truncate text-xs text-muted">{channel.ownerName}</span>
              </span>
              <button
                type="button"
                className="btn-primary px-4 py-1.5 text-xs"
                onClick={() => {
                  followChannel({ id: channel.id, name: channel.name, description: channel.description, phone: channel.ownerPhone, owner: channel.ownerName })
                  show(t('kx.channels.followed'), 'success')
                }}
              >
                {t('kx.channels.follow')}
              </button>
            </div>
          ))}
        </>
      )}

      <CreateChannel
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(id) => {
          setCreateOpen(false)
          setOpenId(id)
        }}
      />
      <FollowByLink open={linkOpen} onClose={() => setLinkOpen(false)} onFollowed={(id) => { setLinkOpen(false); setOpenId(id) }} />
    </div>
  )
}

function Group({ title, channels, onOpen }: { title: string; channels: Channel[]; onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation()
  return (
    <>
      <p className="px-4 pb-1 pt-3 text-[11px] font-bold uppercase tracking-wide text-muted">{title}</p>
      {channels.map((channel) => {
        const last = channel.posts[channel.posts.length - 1]
        return (
          <button
            key={channel.id}
            type="button"
            data-testid="channel-row"
            onClick={() => onOpen(channel.id)}
            className="flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-hoverbg"
          >
            <Avatar name={channel.name} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">{channel.name}</span>
                {last && <span className="shrink-0 text-[10px] text-muted">{formatTime(last.createdAt, i18n.language)}</span>}
              </span>
              <span className="mt-0.5 flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-xs text-muted">
                  {last ? last.text || `📷 ${t('chat.image')}` : channel.mine ? t('kx.channels.followersCount', { count: channel.followers.length }) : channel.description}
                </span>
                {channel.unread > 0 && (
                  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[10px] font-bold text-white">{channel.unread}</span>
                )}
              </span>
            </span>
          </button>
        )
      })}
    </>
  )
}

function CreateChannel({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [announce, setAnnounce] = useState(true)

  useEffect(() => {
    if (!open) {
      setName('')
      setDescription('')
      setAnnounce(true)
    }
  }, [open])

  const submit = () => {
    try {
      const channel = createChannel(name, description)
      if (announce) announceChannel(channel.id)
      show(t('kx.channels.created'), 'success')
      onCreated(channel.id)
    } catch {
      show(t('common.required'), 'error')
    }
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.channels.create')}
      footer={
        <button type="button" className="btn-primary w-full" disabled={!name.trim()} onClick={submit} data-testid="channel-create-submit">
          {t('common.create')}
        </button>
      }
    >
      <Field label={t('kx.channels.name')}>
        <input className="input" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} data-testid="channel-name" />
      </Field>
      <Field label={t('kx.channels.description')}>
        <textarea className="input min-h-[80px] resize-none" value={description} maxLength={300} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={announce} onChange={(event) => setAnnounce(event.target.checked)} />
        {t('kx.channels.announceContacts')}
      </label>
      <p className="mt-3 text-[11px] leading-4 text-muted">{t('kx.channels.oneWayNote')}</p>
    </Sheet>
  )
}

function FollowByLink({ open, onClose, onFollowed }: { open: boolean; onClose: () => void; onFollowed: (id: string) => void }) {
  const { t } = useTranslation()
  const { show } = useToast()
  const [value, setValue] = useState('')
  useEffect(() => {
    if (!open) setValue('')
  }, [open])
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={t('kx.channels.followByLink')}
      footer={
        <button
          type="button"
          className="btn-primary w-full"
          disabled={!value.trim()}
          data-testid="channel-follow-submit"
          onClick={() => {
            const parsed = parseChannelLink(value)
            if (!parsed) return show(t('kx.channels.invalidLink'), 'error')
            const channel = followChannel(parsed)
            show(t('kx.channels.followed'), 'success')
            onFollowed(channel.id)
          }}
        >
          {t('kx.channels.follow')}
        </button>
      }
    >
      <Field label={t('kx.channels.linkLabel')}>
        <textarea className="input min-h-[96px] resize-none text-xs" value={value} onChange={(event) => setValue(event.target.value)} data-testid="channel-link-input" />
      </Field>
    </Sheet>
  )
}

function PostMedia({ post }: { post: ChannelPost }) {
  const url = useKxBlobUrl(post.hasMedia ? channelMediaKey(post.id) : undefined, post.mediaReady ? 1 : 0)
  if (!post.hasMedia) return null
  if (!url) return <div className="mb-2 flex h-32 items-center justify-center rounded-xl bg-hoverbg text-xs text-muted">…</div>
  return <img src={url} alt="" className="mb-2 max-h-72 w-full rounded-xl object-cover" />
}

function ChannelDetail({ channel, onBack }: { channel: Channel; onBack: () => void }) {
  const { t, i18n } = useTranslation()
  const { show } = useToast()
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [followersOpen, setFollowersOpen] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    markChannelRead(channel.id)
  }, [channel.id, channel.posts.length])

  useEffect(() => {
    const list = listRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [channel.posts.length])

  const share = async () => {
    try {
      await shareText(channelLink(channel), channel.name)
    } catch (error) {
      if (isShareCancelled(error)) return
      show(t('errors.generic'), 'error')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(channelLink(channel))
      show(t('common.copied'), 'success')
    } catch {
      show(t('errors.generic'), 'error')
    }
  }

  const publish = async () => {
    setBusy(true)
    try {
      await postToChannel(channel.id, text, file)
      setText('')
      setFile(null)
    } catch {
      show(t('kx.channels.postFailed'), 'error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-full min-h-[60vh] flex-col" data-testid="channel-detail">
      <PageHeader
        title={channel.name}
        subtitle={channel.mine ? t('kx.channels.followersCount', { count: channel.followers.length }) : channel.ownerName}
        onBack={onBack}
        actions={
          <>
            <button type="button" className="icon-btn" onClick={() => void share()} aria-label={t('media.share')}>
              <Share2 className="h-4 w-4" />
            </button>
            <button type="button" className="icon-btn" onClick={() => void copy()} aria-label={t('common.copy')} data-testid="channel-copy">
              <Copy className="h-4 w-4" />
            </button>
            {channel.mine && (
              <button type="button" className="icon-btn" onClick={() => setFollowersOpen(true)} aria-label={t('kx.channels.followers')}>
                <Users className="h-4 w-4" />
              </button>
            )}
          </>
        }
      />
      {channel.description && <p className="border-b border-line bg-surface px-4 py-2 text-xs text-muted">{channel.description}</p>}

      <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-4">
        {channel.posts.length === 0 && <EmptyState icon={<Radio className="h-9 w-9" />} title={t('kx.channels.noPosts')} desc={channel.mine ? t('kx.channels.noPostsOwner') : undefined} />}
        {channel.posts.map((post) => (
          <div key={post.id} className="max-w-[88%] rounded-2xl rounded-bl-md border border-line bg-bubble px-3.5 py-2.5 text-sm shadow-sm" data-testid="channel-post">
            <PostMedia post={post} />
            {post.text && <p className="message-text">{post.text}</p>}
            <p className="mt-1 text-right text-[10px] text-muted">{formatTime(post.createdAt, i18n.language)}</p>
          </div>
        ))}
      </div>

      {channel.mine ? (
        <div className="safe-bottom border-t border-line bg-surface px-3 py-3">
          {file && (
            <div className="mb-2 flex items-center gap-2 rounded-xl bg-hoverbg px-3 py-2 text-xs">
              <ImageIcon className="h-4 w-4 text-brand" />
              <span className="min-w-0 flex-1 truncate">{file.name}</span>
              <button type="button" onClick={() => setFile(null)} aria-label={t('common.remove')}>✕</button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(event) => { const picked = event.target.files?.[0]; event.target.value = ''; if (picked) setFile(picked) }} />
            <button type="button" className="icon-btn shrink-0" onClick={() => fileRef.current?.click()} aria-label={t('chat.attachFile')}>
              <ImageIcon className="h-5 w-5" />
            </button>
            <textarea
              className="input max-h-28 min-h-[42px] flex-1 resize-none py-2.5"
              rows={1}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={t('kx.channels.postPlaceholder')}
              data-testid="channel-post-input"
            />
            <button type="button" disabled={busy || (!text.trim() && !file)} onClick={() => void publish()} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand text-white disabled:opacity-40" aria-label={t('common.send')} data-testid="channel-post-send">
              <Send className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn-ghost flex-1 border border-line text-xs" onClick={() => { announceChannel(channel.id); show(t('kx.channels.announced'), 'success') }}>
              <BellRing className="h-3.5 w-3.5" /> {t('kx.channels.announce')}
            </button>
            <button
              type="button"
              className="btn-ghost border border-line text-xs text-rose-500"
              onClick={() => {
                if (!window.confirm(t('kx.channels.deleteConfirm'))) return
                deleteChannel(channel.id)
                onBack()
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> {t('common.delete')}
            </button>
          </div>
        </div>
      ) : (
        <div className="safe-bottom border-t border-line bg-surface px-3 py-3">
          <p className="mb-2 text-center text-[11px] text-muted">{t('kx.channels.readOnly')}</p>
          <button
            type="button"
            className={cn('btn-ghost w-full border border-line text-rose-500')}
            onClick={() => {
              unfollowChannel(channel.id)
              onBack()
            }}
          >
            <LogOut className="h-4 w-4" /> {t('kx.channels.unfollow')}
          </button>
        </div>
      )}

      <Sheet open={followersOpen} onClose={() => setFollowersOpen(false)} title={t('kx.channels.followers')}>
        {channel.followers.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">{t('kx.channels.noFollowers')}</p>
        ) : (
          channel.followers.map((follower) => (
            <div key={follower.phone} className="flex items-center gap-3 py-2">
              <Avatar name={follower.name} size="sm" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{follower.name}</span>
              <span className="text-xs text-muted">{formatTime(follower.at, i18n.language)}</span>
            </div>
          ))
        )}
      </Sheet>
    </div>
  )
}
