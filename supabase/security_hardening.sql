-- =====================================================================
-- KAYTOM — GÜVENLİK SERTLEŞTİRME MİGRASYONU (Supabase)
-- Uygulama: supabase\supabase_schema.sql ∈ ÜSTÜNE çalıştırın.
-- Hedef:
--   1) Anonim/yetkisiz okuma ve yazma tamamen kapatılır.
--   2) her kullanıcı yalnızca üyesi olduğu sohbet odasının mesajlarına,
--      ses/dosya kayıtlarına ve makbuzlarına erişebilir.
--   3) E2EE için ortak anahtar alanı eklenir (özel anahtar asla sunucuya gönderilmez).
--   4) Kaba kuvvet / taşma için veritabanı seviyesinde rate limit eklenir.
-- Bu dosya idempotenttir (birden çok kez çalıştırılabilir).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) E2EE ortak anahtar alanı
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists public_key text;

comment on column public.profiles.public_key is
  'X25519 ortak anahtar (base64url). Özel anahtar yalnızca cihazda saklanır.';

create index if not exists idx_profiles_public_key
  on public.profiles (public_key) where public_key is not null;

-- ---------------------------------------------------------------------
-- 2) Anonim erişimi kapat (tablo + fonksiyon seviyesi)
-- ---------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'conversations', 'conversation_members', 'messages',
    'message_receipts', 'typing', 'contacts', 'app_settings',
    'call_signals', 'blocked_users'
  ]
  loop
    execute format('revoke all on table public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', 'deny_anonymous', t);
    execute format(
      'create policy %I on public.%I for all to anon using (false) with check (false)',
      'deny_anonymous', t
    );
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Public şemadaki tüm tablolar için anon yetkilerini geri al (RLS yine de açık kalsın).
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;

-- Yardımcı fonksiyonlar yalnızca giriş yapmış kullanıcılara açık.
revoke all on function public.is_conversation_member(uuid) from anon;
revoke all on function public.is_conversation_admin(uuid) from anon;
revoke all on function public.is_app_admin() from anon;

-- ---------------------------------------------------------------------
-- 3) Mesaj / makbuz / yazma durumu: yalnızca oda üyeleri
-- ---------------------------------------------------------------------
drop policy if exists "messages_select_member" on public.messages;
create policy "messages_select_member" on public.messages
  for select to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists "messages_insert_member" on public.messages;
create policy "messages_insert_member" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and public.is_conversation_member(conversation_id));

drop policy if exists "messages_update_member" on public.messages;
create policy "messages_update_member" on public.messages
  for update to authenticated
  using (public.is_conversation_member(conversation_id))
  with check (public.is_conversation_member(conversation_id));

drop policy if exists "messages_delete_sender" on public.messages;
create policy "messages_delete_sender" on public.messages
  for delete to authenticated
  using (sender_id = auth.uid());

drop policy if exists "receipts_select_member" on public.message_receipts;
create policy "receipts_select_member" on public.message_receipts
  for select to authenticated
  using (
    exists (
      select 1 from public.messages m
      where m.id = message_id and public.is_conversation_member(m.conversation_id)
    )
  );

drop policy if exists "typing_select_member" on public.typing;
create policy "typing_select_member" on public.typing
  for select to authenticated
  using (public.is_conversation_member(conversation_id));

drop policy if exists "call_signals_delete_own" on public.call_signals;
create policy "call_signals_delete_own" on public.call_signals
  for delete to authenticated
  using (sender_id = auth.uid() or receiver_id = auth.uid());

-- Eski sinyal kayıtlarını temizleme (pg_cron varsa: cron.schedule ile günlük çağrılabilir).
create or replace function public.cleanup_call_signals()
returns void language sql security definer set search_path = public as $$
  delete from public.call_signals where created_at < now() - interval '1 day';
$$;
grant execute on function public.cleanup_call_signals() to authenticated;

-- ---------------------------------------------------------------------
-- 4) Storage: message-media özel bucket + oda üyeliği RLS
--    (avatarlar görünürlük için public kalır; mesaj ortamı asla public olmaz)
-- ---------------------------------------------------------------------
do $$
begin
  update storage.buckets
     set public = false,
         file_size_limit = 524288000,
         allowed_mime_types = array[
           'image/jpeg','image/png','image/webp','image/gif','image/heic',
           'audio/webm','audio/mp4','audio/mpeg','audio/ogg','audio/wav',
           'video/mp4','video/webm','application/pdf','application/octet-stream'
         ]
   where id = 'message-media';
exception when undefined_column then
  update storage.buckets
     set public = false, file_size_limit = 524288000
   where id = 'message-media';
end $$;

-- storage.objects üzerindeki eski, bucket genelinde okuma veren politikaları kaldır.
drop policy if exists "media_read" on storage.objects;
drop policy if exists "media_write" on storage.objects;
drop policy if exists "media_update" on storage.objects;
drop policy if exists "media_delete" on storage.objects;
drop policy if exists "media_select_public" on storage.objects;

-- Path: <conversation_id>/<uploader_user_id>/<dosya>. Bozuk path güvenli şekilde null olur.
create or replace function public.storage_path_conversation(object_name text)
returns uuid language plpgsql immutable strict as $$
declare
  raw text;
begin
  raw := nullif(split_part(object_name, '/', 1), '');
  if raw is null then return null; end if;
  return raw::uuid;
exception when others then
  return null;
end $$;

revoke all on function public.storage_path_conversation(text) from anon;
grant execute on function public.storage_path_conversation(text) to authenticated;
grant execute on function public.storage_path_conversation(text) to service_role;

create policy "media_read_members" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'message-media'
    and public.is_conversation_member(public.storage_path_conversation(name))
  );

create policy "media_write_uploader_member" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'message-media'
    and lower(split_part(name, '/', 2)) = lower(auth.uid()::text)
    and public.is_conversation_member(public.storage_path_conversation(name))
  );

create policy "media_update_uploader" on storage.objects
  for update to authenticated
  using (bucket_id = 'message-media' and lower(split_part(name, '/', 2)) = lower(auth.uid()::text))
  with check (bucket_id = 'message-media' and lower(split_part(name, '/', 2)) = lower(auth.uid()::text));

create policy "media_delete_uploader_or_admin" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'message-media'
    and (
      lower(split_part(name, '/', 2)) = lower(auth.uid()::text)
      or public.is_conversation_admin(public.storage_path_conversation(name))
    )
  );

-- Avatar bucket'ı yalnızca görsel MIME ile sınırlı (herkese açık kalır).
do $$
begin
  update storage.buckets
     set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/heic'],
         file_size_limit = 5242880
   where id = 'avatars';
exception when undefined_column then null;
end $$;

-- ---------------------------------------------------------------------
-- 5) Sunucu tarafı doğrulama ve rate limiting (kaba kuvvet engeli)
-- ---------------------------------------------------------------------
create or replace function public.guard_message_length()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Şifreli zarf düz metinden daha büyük olduğu için üst sınır geniş tutuldu.
  if length(coalesce(new.body, '')) > 100000 then
    raise exception 'Message too large';
  end if;
  if new.kind not in ('text','image','video','file','audio','location','system') then
    raise exception 'Invalid message kind';
  end if;
  return new;
end $$;

drop trigger if exists trg_guard_message_length on public.messages;
create trigger trg_guard_message_length
  before insert or update on public.messages
  for each row execute function public.guard_message_length();

create or replace function public.rate_limit_messages()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recent_count integer;
begin
  select count(*) into recent_count
    from public.messages
   where sender_id = auth.uid()
     and created_at > now() - interval '1 minute';
  if recent_count >= 60 then
    raise exception 'Rate limit exceeded: too many messages';
  end if;
  return new;
end $$;

drop trigger if exists trg_rate_limit_messages on public.messages;
create trigger trg_rate_limit_messages
  before insert on public.messages
  for each row execute function public.rate_limit_messages();

create or replace function public.rate_limit_call_signals()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  recent_count integer;
begin
  select count(*) into recent_count
    from public.call_signals
   where sender_id = auth.uid()
     and created_at > now() - interval '1 minute';
  if recent_count >= 30 then
    raise exception 'Rate limit exceeded: too many call signals';
  end if;
  return new;
end $$;

drop trigger if exists trg_rate_limit_call_signals on public.call_signals;
create trigger trg_rate_limit_call_signals
  before insert on public.call_signals
  for each row execute function public.rate_limit_call_signals();

grant execute on function public.guard_message_length() to authenticated;
grant execute on function public.rate_limit_messages() to authenticated;
grant execute on function public.rate_limit_call_signals() to authenticated;

-- ---------------------------------------------------------------------
-- 6) Doğrulama notları
-- ---------------------------------------------------------------------
-- * Supabase Dashboard > Authentication > Providers:
--     - "Allow anonymous sign-ins" KAPALI olmalı.
--     - Email confirmation AÇIK olmalı (requireEmailVerification ayarıyla uyumlu).
-- * Service role anahtarı ASLA istemciye / .env dosyasına konulmamalı.
-- * profiles_select to authenticated using (true) kullanıcı araması için gereklidir;
--   email/phone alanlarını gizlemek isterseniz public view kullanın:
--     create view public.public_profiles as
--       select id, display_name, avatar_url, about, is_online, last_seen from public.profiles;
-- * message-media bucket'ı artık private: istemci createSignedUrl() ile 1 saatlik
--   imzalı URL üretir (src/lib/mediaUrl.ts).
-- =====================================================================
