begin;

alter table public.listings add column if not exists owner_name text not null default 'Student';
alter table public.listings add column if not exists want text not null default '';
alter table public.wanted_items add column if not exists owner_name text not null default 'Student';
alter table public.conversations add column if not exists wanted_item_id uuid references public.wanted_items(id) on delete set null;
alter table public.conversations add column if not exists buyer_name text not null default 'Student';
alter table public.conversations add column if not exists seller_name text not null default 'Student';
alter table public.conversations add column if not exists item_title text not null default 'Marketplace conversation';

create or replace function public.is_verified_student(student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles
    where id = student_id
      and verification_status = 'verified'
  );
$$;
revoke all on function public.is_verified_student(uuid) from public;
grant execute on function public.is_verified_student(uuid) to authenticated;

create or replace function public.student_display_name(student_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select full_name from public.profiles where id=student_id;
$$;
revoke all on function public.student_display_name(uuid) from public;
grant execute on function public.student_display_name(uuid) to authenticated;

create table if not exists public.saved_items(
  user_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid not null references public.listings(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key(user_id, listing_id)
);

create table if not exists public.reports(
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  listing_id uuid references public.listings(id) on delete set null,
  reason text not null,
  status text not null default 'pending' check(status in('pending','reviewed','dismissed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

alter table public.saved_items enable row level security;
alter table public.reports enable row level security;

grant usage on schema public to authenticated;
grant select, insert on public.profiles to authenticated;
grant select, insert, update, delete on public.listings to authenticated;
grant select, insert, delete on public.listing_photos to authenticated;
grant select, insert, update, delete on public.wanted_items to authenticated;
grant select, insert on public.conversations to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert, delete on public.saved_items to authenticated;
grant select, insert on public.reports to authenticated;
grant select, insert on public.verification_requests to authenticated;

drop policy if exists "users create own listings" on public.listings;
drop policy if exists "users update own listings" on public.listings;
drop policy if exists "users view active listings" on public.listings;
drop policy if exists "verified students view active listings" on public.listings;
drop policy if exists "verified students create own listings" on public.listings;
drop policy if exists "verified students update own listings" on public.listings;
drop policy if exists "verified students delete own listings" on public.listings;
create policy "verified students create own listings" on public.listings
  for insert to authenticated
  with check(owner_id=auth.uid() and owner_name=public.student_display_name(auth.uid()) and public.is_verified_student(auth.uid()));
drop policy if exists "email confirmed students view active listings" on public.listings;
create policy "email confirmed students view active listings" on public.listings
  for select to authenticated using(status='active');
create policy "verified students update own listings" on public.listings
  for update to authenticated
  using(owner_id=auth.uid() and public.is_verified_student(auth.uid()))
  with check(owner_id=auth.uid() and owner_name=public.student_display_name(auth.uid()) and public.is_verified_student(auth.uid()));
create policy "verified students delete own listings" on public.listings
  for delete to authenticated
  using(owner_id=auth.uid() and public.is_verified_student(auth.uid()));

drop policy if exists "users view own profile" on public.profiles;
drop policy if exists "users create own pending profile" on public.profiles;
drop policy if exists "users update own profile" on public.profiles;
create policy "users view own profile" on public.profiles
  for select to authenticated using(id=auth.uid());
create policy "users create own pending profile" on public.profiles
  for insert to authenticated
  with check(id=auth.uid() and verification_status='pending');

drop policy if exists "verified students read wanted items" on public.wanted_items;
drop policy if exists "verified students create wanted items" on public.wanted_items;
drop policy if exists "verified students update own wanted items" on public.wanted_items;
drop policy if exists "verified students delete own wanted items" on public.wanted_items;
drop policy if exists "email confirmed students read wanted items" on public.wanted_items;
create policy "email confirmed students read wanted items" on public.wanted_items
  for select to authenticated using(status='active');
create policy "verified students create wanted items" on public.wanted_items
  for insert to authenticated
  with check(user_id=auth.uid() and owner_name=public.student_display_name(auth.uid()) and public.is_verified_student(auth.uid()));
create policy "verified students update own wanted items" on public.wanted_items
  for update to authenticated
  using(user_id=auth.uid() and public.is_verified_student(auth.uid()))
  with check(user_id=auth.uid() and owner_name=public.student_display_name(auth.uid()) and public.is_verified_student(auth.uid()));
create policy "verified students delete own wanted items" on public.wanted_items
  for delete to authenticated
  using(user_id=auth.uid() and public.is_verified_student(auth.uid()));

drop policy if exists "verified students read listing photos" on public.listing_photos;
drop policy if exists "verified students add listing photos" on public.listing_photos;
drop policy if exists "verified students delete listing photos" on public.listing_photos;
drop policy if exists "email confirmed students read listing photos" on public.listing_photos;
create policy "email confirmed students read listing photos" on public.listing_photos
  for select to authenticated using(exists(
    select 1 from public.listings l
    where l.id=listing_id and l.status='active'
  ));
create policy "verified students add listing photos" on public.listing_photos
  for insert to authenticated
  with check(exists(
    select 1 from public.listings l
    where l.id=listing_id and l.owner_id=auth.uid()
      and public.is_verified_student(auth.uid())
  ));
create policy "verified students delete listing photos" on public.listing_photos
  for delete to authenticated
  using(exists(
    select 1 from public.listings l
    where l.id=listing_id and l.owner_id=auth.uid()
      and public.is_verified_student(auth.uid())
  ));

create unique index if not exists one_buyer_conversation_per_listing
  on public.conversations(listing_id,buyer_id) where listing_id is not null;
create unique index if not exists one_seller_conversation_per_want
  on public.conversations(wanted_item_id,seller_id) where wanted_item_id is not null;
drop policy if exists "verified students read own conversations" on public.conversations;
drop policy if exists "verified students start conversations" on public.conversations;
drop policy if exists "verified students read conversation messages" on public.messages;
drop policy if exists "verified students send conversation messages" on public.messages;
create policy "verified students read own conversations" on public.conversations
  for select to authenticated
  using((buyer_id=auth.uid() or seller_id=auth.uid()) and public.is_verified_student(auth.uid()));
create policy "verified students start conversations" on public.conversations
  for insert to authenticated
  with check(
    public.is_verified_student(auth.uid())
    and public.is_verified_student(buyer_id)
    and public.is_verified_student(seller_id)
    and buyer_name=public.student_display_name(buyer_id)
    and seller_name=public.student_display_name(seller_id)
    and (
      (buyer_id=auth.uid() and seller_id<>auth.uid() and listing_id is not null
       and exists(select 1 from public.listings l where l.id=listing_id and l.owner_id=seller_id and l.status='active'))
      or
      (seller_id=auth.uid() and buyer_id<>auth.uid() and wanted_item_id is not null
       and exists(select 1 from public.wanted_items w where w.id=wanted_item_id and w.user_id=buyer_id and w.status='active'))
    )
  );
create policy "verified students read conversation messages" on public.messages
  for select to authenticated
  using(public.is_verified_student(auth.uid()) and exists(
    select 1 from public.conversations c
    where c.id=conversation_id and (c.buyer_id=auth.uid() or c.seller_id=auth.uid())
  ));
create policy "verified students send conversation messages" on public.messages
  for insert to authenticated
  with check(sender_id=auth.uid() and length(trim(body))>0 and public.is_verified_student(auth.uid()) and exists(
    select 1 from public.conversations c
    where c.id=conversation_id and (c.buyer_id=auth.uid() or c.seller_id=auth.uid())
  ));

drop policy if exists "verified students save own listings" on public.saved_items;
drop policy if exists "verified students remove own saved listings" on public.saved_items;
drop policy if exists "verified students read own saved listings" on public.saved_items;
create policy "verified students read own saved listings" on public.saved_items
  for select to authenticated using(user_id=auth.uid() and public.is_verified_student(auth.uid()));
create policy "verified students save own listings" on public.saved_items
  for insert to authenticated
  with check(user_id=auth.uid() and public.is_verified_student(auth.uid()));
create policy "verified students remove own saved listings" on public.saved_items
  for delete to authenticated using(user_id=auth.uid() and public.is_verified_student(auth.uid()));

drop policy if exists "verified students submit reports" on public.reports;
drop policy if exists "reporters view own reports" on public.reports;
create policy "verified students submit reports" on public.reports
  for insert to authenticated
  with check(reporter_id=auth.uid() and public.is_verified_student(auth.uid()));
create policy "reporters view own reports" on public.reports
  for select to authenticated using(reporter_id=auth.uid());

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('listing-photos','listing-photos',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','image/webp'];
drop policy if exists "verified students upload listing photos" on storage.objects;
drop policy if exists "verified students view active listing photos" on storage.objects;
drop policy if exists "verified students delete own listing photos" on storage.objects;
create policy "verified students upload listing photos" on storage.objects
  for insert to authenticated
  with check(bucket_id='listing-photos' and (storage.foldername(name))[1]=auth.uid()::text and public.is_verified_student(auth.uid()) and exists(
    select 1 from public.listings l
    where l.id=((storage.foldername(name))[2])::uuid and l.owner_id=auth.uid()
  ));
drop policy if exists "email confirmed students view active listing photos" on storage.objects;
create policy "email confirmed students view active listing photos" on storage.objects
  for select to authenticated
  using(bucket_id='listing-photos' and exists(
    select 1 from public.listing_photos p
    join public.listings l on l.id=p.listing_id
    where p.storage_path=name and l.status='active'
  ));
create policy "verified students delete own listing photos" on storage.objects
  for delete to authenticated
  using(bucket_id='listing-photos' and (storage.foldername(name))[1]=auth.uid()::text and public.is_verified_student(auth.uid()) and exists(
    select 1 from public.listings l
    where l.id=((storage.foldername(name))[2])::uuid and l.owner_id=auth.uid()
  ));

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path=public,auth
as $$
begin
  delete from auth.users where id=auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array['listings','wanted_items','conversations','messages'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname='supabase_realtime' and schemaname='public' and tablename=table_name
    ) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end;
$$;

commit;