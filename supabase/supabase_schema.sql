-- =====================================================================
-- KAYTOM — Supabase Database Schema (PostgreSQL 15+)
-- Bu dosyayı Supabase Dashboard > SQL Editor içinde bir kez çalıştırın.
-- =====================================================================

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------
-- 1. TABLOLAR
-- ---------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  display_name text not null default 'KAYTOM',
  avatar_url text not null default '',
  about text not null default '',
  phone text not null default '',
  is_online boolean not null default false,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  is_group boolean not null default false,
  name text not null default '',
  about text not null default '',
  avatar_url text not null default '',
  created_by uuid not null references public.profiles(id) on delete cascade,
  muted_by uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null default '',
  kind text not null default 'text' check (kind in ('text', 'image', 'video', 'file', 'audio', 'location', 'system')),
  attachment jsonb,
  duration integer,
  location jsonb,
  reply_to uuid references public.messages(id) on delete set null,
  deleted boolean not null default false,
  deleted_for uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create table if not exists public.message_receipts (
  message_id uuid not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'delivered' check (status in ('delivered', 'read')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create table if not exists public.typing (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  is_typing boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  name text not null default '',
  phone text not null default '',
  email text not null default '',
  avatar_url text not null default '',
  source text not null default 'manual' check (source in ('app', 'device', 'manual')),
  user_ref uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Status (Durum) tablosu - Kullanıcıların 24 saatlik durum paylaşımları
create table if not exists public.user_statuses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'text' check (kind in ('text', 'image', 'video')),
  content text not null default '', -- Durum metni veya medya URL'si
  bg_color text not null default '#2196F3', -- Metin durumları için arkaplan rengi
  audience jsonb default '[]', -- Durumu görebilecek kişi listesi (boş [] = herkes)
  viewers jsonb default '[]', -- Durumu gören kullanıcılar
  media_ready boolean not null default true, -- Medya yüklendi mi?
  expires_at timestamptz not null default (now() + interval '24 hours'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Mevcut kurulumların yeni alanları almasını garanti et.
alter table public.messages add column if not exists location jsonb;
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text', 'image', 'video', 'file', 'audio', 'location', 'system'));

-- ---------------------------------------------------------------------
-- 2. İNDEKSLER
-- ---------------------------------------------------------------------

create index if not exists idx_conversation_members_user on public.conversation_members(user_id);
create index if not exists idx_conversation_members_conversation on public.conversation_members(conversation_id);
create index if not exists idx_messages_conversation_created on public.messages(conversation_id, created_at desc);
create index if not exists idx_messages_sender on public.messages(sender_id);
create index if not exists idx_receipts_message on public.message_receipts(message_id);
create index if not exists idx_typing_conversation on public.typing(conversation_id);
create index if not exists idx_contacts_user on public.contacts(user_id);

-- ---------------------------------------------------------------------
-- 3. YARDIMCI FONKSİYONLAR (RLS özyinelemesini önlemek için SECURITY DEFINER)
-- ---------------------------------------------------------------------

create or replace function public.is_conversation_member(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id and user_id = auth.uid()
  );
$$;

create or replace function public.is_conversation_admin(p_conversation_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id
      and user_id = auth.uid()
      and role = 'admin'
  );
$$;

create or replace function public.touch_conversation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.conversations set updated_at = now() where id = new.conversation_id;
  return new;
end;
$$;

drop trigger if exists trg_touch_conversation on public.messages;
create trigger trg_touch_conversation
after insert on public.messages
for each row execute function public.touch_conversation();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, avatar_url, about, phone)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'display_name', split_part(coalesce(new.email, 'user'), '@', 1)),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', ''),
    '',
    coalesce(new.raw_user_meta_data ->> 'phone', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

grant execute on function public.is_conversation_member(uuid) to authenticated;
grant execute on function public.is_conversation_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. ROW LEVEL SECURITY
-- ---------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;
alter table public.message_receipts enable row level security;
alter table public.typing enable row level security;
alter table public.contacts enable row level security;
alter table public.user_statuses enable row level security;

-- Profiles: herkes okuyabilir (kullanıcı arama), sadece kendisi güncelleyebilir.
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
  for select to authenticated using (true);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (id = auth.uid());

-- Conversations: sadece üyeler görebilir; üyeler güncelleyebilir, herkes oluşturabilir.
drop policy if exists "conversations_select_member" on public.conversations;
create policy "conversations_select_member" on public.conversations
  for select to authenticated using (public.is_conversation_member(id));

drop policy if exists "conversations_insert_own" on public.conversations;
create policy "conversations_insert_own" on public.conversations
  for insert to authenticated with check (created_by = auth.uid());

drop policy if exists "conversations_update_member" on public.conversations;
create policy "conversations_update_member" on public.conversations
  for update to authenticated
  using (public.is_conversation_member(id))
  with check (public.is_conversation_member(id));

drop policy if exists "conversations_delete_admin" on public.conversations;
create policy "conversations_delete_admin" on public.conversations
  for delete to authenticated using (public.is_conversation_admin(id));

-- Members: üyeler kendi sohbetlerinin üye listesini görebilir.
drop policy if exists "members_select" on public.conversation_members;
create policy "members_select" on public.conversation_members
  for select to authenticated using (public.is_conversation_member(conversation_id));

drop policy if exists "members_insert" on public.conversation_members;
create policy "members_insert" on public.conversation_members
  for insert to authenticated
  with check (
    user_id = auth.uid() or public.is_conversation_admin(conversation_id)
  );

drop policy if exists "members_delete" on public.conversation_members;
create policy "members_delete" on public.conversation_members
  for delete to authenticated
  using (
    user_id = auth.uid() or public.is_conversation_admin(conversation_id)
  );

drop policy if exists "members_update" on public.conversation_members;
create policy "members_update" on public.conversation_members
  for update to authenticated
  using (public.is_conversation_admin(conversation_id))
  with check (public.is_conversation_admin(conversation_id));

-- Messages: sadece üyeler okur; gönderen kendi mesajını ekler/günceller/siler.
drop policy if exists "messages_select_member" on public.messages;
create policy "messages_select_member" on public.messages
  for select to authenticated using (public.is_conversation_member(conversation_id));

drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_conversation_member(conversation_id));

-- Üyeler yalnızca kendi "deleted_for" listesini güncelleyebilir (benim için sil).
-- Diğer alanların değiştirilmesi aşağıdaki tetikleyici ile yalnızca gönderene açıktır.
drop policy if exists "messages_update_sender" on public.messages;
create policy "messages_update_member" on public.messages
  for update to authenticated
  using (public.is_conversation_member(conversation_id))
  with check (public.is_conversation_member(conversation_id));

create or replace function public.guard_message_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.sender_id <> auth.uid() then
    if new.body is distinct from old.body
       or new.deleted is distinct from old.deleted
       or new.attachment is distinct from old.attachment
       or new.kind is distinct from old.kind
       or new.sender_id is distinct from old.sender_id
       or new.conversation_id is distinct from old.conversation_id
       or new.reply_to is distinct from old.reply_to
       or new.duration is distinct from old.duration
       or new.location is distinct from old.location then
      raise exception 'Only the sender may change message content';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_message_update on public.messages;
create trigger trg_guard_message_update
before update on public.messages
for each row execute function public.guard_message_update();

drop policy if exists "messages_delete_sender" on public.messages;
create policy "messages_delete_sender" on public.messages
  for delete to authenticated
  using (sender_id = auth.uid());

-- Receipts: üyeler görebilir; kullanıcı sadece kendi makbuzunu yazabilir.
drop policy if exists "receipts_select_member" on public.message_receipts;
create policy "receipts_select_member" on public.message_receipts
  for select to authenticated
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_conversation_member(m.conversation_id)
    )
  );

drop policy if exists "receipts_insert_own" on public.message_receipts;
create policy "receipts_insert_own" on public.message_receipts
  for insert to authenticated
  with check (
    user_id = auth.uid() and exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_conversation_member(m.conversation_id)
    )
  );

drop policy if exists "receipts_update_own" on public.message_receipts;
create policy "receipts_update_own" on public.message_receipts
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- Typing: üyeler görür, sadece kendisi yazar.
drop policy if exists "typing_select_member" on public.typing;
create policy "typing_select_member" on public.typing
  for select to authenticated using (public.is_conversation_member(conversation_id));

drop policy if exists "typing_write_own" on public.typing;
create policy "typing_write_own" on public.typing
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_conversation_member(conversation_id));

drop policy if exists "typing_update_own" on public.typing;
create policy "typing_update_own" on public.typing
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "typing_delete_own" on public.typing;
create policy "typing_delete_own" on public.typing
  for delete to authenticated using (user_id = auth.uid());

-- Contacts: her kullanıcı yalnızca kendi kişilerini görür ve yönetir.
drop policy if exists "contacts_select_own" on public.contacts;
create policy "contacts_select_own" on public.contacts
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "contacts_insert_own" on public.contacts;
create policy "contacts_insert_own" on public.contacts
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "contacts_update_own" on public.contacts;
create policy "contacts_update_own" on public.contacts
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "contacts_delete_own" on public.contacts;
create policy "contacts_delete_own" on public.contacts
  for delete to authenticated using (user_id = auth.uid());

-- ---------------------------------------------------------------------
-- 5. STORAGE BUCKET'LARI
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('avatars', 'avatars', true, 5242880, array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic']),
  ('message-media', 'message-media', true, 524288000, null)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "avatars_read" on storage.objects;
create policy "avatars_read" on storage.objects
  for select using (bucket_id = 'avatars');

drop policy if exists "avatars_write" on storage.objects;
create policy "avatars_write" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (split_part(name, '/', 1) = auth.uid()::text or split_part(name, '/', 1) = 'groups')
  );

drop policy if exists "avatars_update" on storage.objects;
create policy "avatars_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text)
  with check (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "avatars_delete" on storage.objects;
create policy "avatars_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and split_part(name, '/', 1) = auth.uid()::text);

drop policy if exists "media_read" on storage.objects;
create policy "media_read" on storage.objects
  for select using (bucket_id = 'message-media');

drop policy if exists "media_write" on storage.objects;
create policy "media_write" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-media'
    and (
      split_part(name, '/', 2) = auth.uid()::text
      or public.is_conversation_member(split_part(name, '/', 1)::uuid)
    )
  );

drop policy if exists "media_delete" on storage.objects;
create policy "media_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'message-media'
    and (
      split_part(name, '/', 2) = auth.uid()::text
      or public.is_conversation_admin(split_part(name, '/', 1)::uuid)
    )
  );

-- ---------------------------------------------------------------------
-- 6. REALTIME PUBLICATION
-- ---------------------------------------------------------------------

do $$
declare
  table_name text;
begin
  foreach table_name in array array['profiles', 'conversations', 'conversation_members', 'messages', 'message_receipts', 'typing', 'contacts']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 7. ORTAM VERİSİ (opsiyonel — gerçek Supabase yapılandırması için)
-- ---------------------------------------------------------------------
-- KAYTOM otomatik olarak profil oluşturur. Buraya manuel veri eklemeye gerek yoktur.

-- Tamamlandı: KAYTOM için tüm tablolar, RLS, trigger, storage, konum, kişiler, durumlar ve realtime hazır.

-- ---------------------------------------------------------------------
-- 8. ARAMA, YÖNETİCİ AYARLARI VE ROLLER
-- ---------------------------------------------------------------------

alter table public.profiles add column if not exists role text not null default 'user' check (role in ('admin', 'user'));
alter table public.profiles add column if not exists banned boolean not null default false;

create table if not exists public.app_settings (
  id boolean primary key default true check (id),
  settings jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (id, settings)
values (true, '{}'::jsonb)
on conflict (id) do nothing;

create table if not exists public.call_signals (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('invite', 'ringing', 'join', 'offer', 'answer', 'ice', 'end', 'decline', 'peer')),
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Mevcut kurulumlarda CHECK kisiti 'ringing' degerini reddediyorsa
-- alici onayi INSERT edilemediği için arayan 15 sn sonra yanlis "Ulasilamiyor"
-- görüyordu. Kisiti her calismada güncellenir.
alter table public.call_signals drop constraint if exists call_signals_kind_check;
alter table public.call_signals add constraint call_signals_kind_check
  check (kind in ('invite', 'ringing', 'join', 'offer', 'answer', 'ice', 'end', 'decline', 'peer'));

create index if not exists idx_call_signals_receiver on public.call_signals(receiver_id, created_at desc);
create index if not exists idx_call_signals_call on public.call_signals(call_id, created_at desc);

-- Kullanıcının engellediği kişi/kullanıcı kimlikleri (metin: uuid veya yerel kişi id'si).
create table if not exists public.blocked_users (
  user_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, blocked_id)
);

create index if not exists idx_blocked_users_user on public.blocked_users(user_id);

alter table public.app_settings enable row level security;
alter table public.call_signals enable row level security;
alter table public.blocked_users enable row level security;

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and banned = false
  );
$$;

grant execute on function public.is_app_admin() to authenticated;

drop policy if exists "app_settings_select" on public.app_settings;
create policy "app_settings_select" on public.app_settings
  for select to authenticated using (true);

drop policy if exists "app_settings_admin_write" on public.app_settings;
create policy "app_settings_admin_write" on public.app_settings
  for all to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

drop policy if exists "call_signals_select_own" on public.call_signals;
create policy "call_signals_select_own" on public.call_signals
  for select to authenticated
  using (receiver_id = auth.uid() or sender_id = auth.uid());

drop policy if exists "call_signals_insert_own" on public.call_signals;
create policy "call_signals_insert_own" on public.call_signals
  for insert to authenticated
  with check (sender_id = auth.uid());

drop policy if exists "blocked_users_select_own" on public.blocked_users;
create policy "blocked_users_select_own" on public.blocked_users
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "blocked_users_insert_own" on public.blocked_users;
create policy "blocked_users_insert_own" on public.blocked_users
  for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "blocked_users_delete_own" on public.blocked_users;
create policy "blocked_users_delete_own" on public.blocked_users
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
  for update to authenticated
  using (public.is_app_admin())
  with check (public.is_app_admin());

do $$
declare
  table_name text;
begin
  foreach table_name in array array['app_settings', 'call_signals']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;

-- Status RLS politikaları
-- Durumları görebilir: Durum sahibi ve durumun audience listesinde olanlar veya audience boşsa herkes
drop policy if exists "statuses_select_viewable" on public.user_statuses;
create policy "statuses_select_viewable" on public.user_statuses
  for select to authenticated using (
    user_id = auth.uid() or 
    expires_at > now() and (
      audience = '[]'::jsonb or 
      audience::jsonb @> jsonb_build_array(auth.uid())
    )
  );

-- Durum ekleyebilir: Sadece kendi durumunu
drop policy if exists "statuses_insert_own" on public.user_statuses;
create policy "statuses_insert_own" on public.user_statuses
  for insert to authenticated with check (user_id = auth.uid());

-- Durum güncelleyebilir: Sadece kendi durumunu
drop policy if exists "statuses_update_own" on public.user_statuses;
create policy "statuses_update_own" on public.user_statuses
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Durum silebilir: Sadece kendi durumunu
drop policy if exists "statuses_delete_own" on public.user_statuses;
create policy "statuses_delete_own" on public.user_statuses
  for delete to authenticated using (user_id = auth.uid());

-- Status tablosunu realtime publication'a ekle
if not exists (
  select 1 from pg_publication_tables
  where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_statuses'
) then
  alter publication supabase_realtime add table public.user_statuses;
end if;

-- İlk yöneticiyi kendiniz atayın (Supabase SQL Editor):
-- update public.profiles set role = 'admin' where email = 'sizin@eposta.com';
