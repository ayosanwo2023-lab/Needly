-- =====================================================================
-- Needly security hardening
-- Run AFTER schema.sql and marketplace-security.sql. Safe to re-run.
-- Then run security-tests.sql: every row should say PASS.
--
-- What this fixes (all found by running your policies in a real Postgres):
--   1. Signed-out visitors could still call 3 database functions
--      (look up a student's name, check verification, delete_my_account).
--   2. Supabase auto-grants broad table rights to anon/authenticated.
--      RLS was blocking misuse, but the rights themselves should not exist.
--   3. A pending student could point their ID-review request at ANOTHER
--      student's ID file, so the reviewer would open the wrong person's ID.
--   4. A listing's photo row could point at any file path, not just its own.
--   5. Chat "item title" was free text, so a student could fake a title
--      such as "URGENT: Needly Admin" in the other student's inbox.
--   6. No size limits: a 1 MB chat message was accepted.
--   7. "Email confirmed" was only a dashboard setting; the database itself
--      never checked it.
-- =====================================================================
begin;

-- ---------- 1 + 2. Least privilege ----------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon;

-- the trigger function never needs to be callable by app users
revoke all on function public.require_approved_university_email() from public, anon, authenticated;

-- re-grant exactly what the app uses (same list as marketplace-security.sql)
grant usage on schema public to authenticated;
grant select, insert         on public.profiles              to authenticated;
grant select, insert, update, delete on public.listings      to authenticated;
grant select, insert, delete on public.listing_photos        to authenticated;
grant select, insert, update, delete on public.wanted_items  to authenticated;
grant select, insert         on public.conversations         to authenticated;
grant select, insert         on public.messages              to authenticated;
grant select, insert, delete on public.saved_items           to authenticated;
grant select, insert         on public.reports               to authenticated;
grant select, insert         on public.verification_requests to authenticated;
grant execute on function public.is_verified_student(uuid)   to authenticated;
grant execute on function public.student_display_name(uuid)  to authenticated;
grant execute on function public.delete_my_account()         to authenticated;

-- ---------- 7. Make "email confirmed" real inside the database -------
create or replace function public.is_email_confirmed()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select exists(select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null);
$$;
revoke all on function public.is_email_confirmed() from public, anon;
grant execute on function public.is_email_confirmed() to authenticated;

drop policy if exists "email confirmed students view active listings" on public.listings;
create policy "email confirmed students view active listings" on public.listings
  for select to authenticated
  using(status='active' and (select public.is_email_confirmed()));

drop policy if exists "email confirmed students read wanted items" on public.wanted_items;
create policy "email confirmed students read wanted items" on public.wanted_items
  for select to authenticated
  using(status='active' and (select public.is_email_confirmed()));

drop policy if exists "email confirmed students read listing photos" on public.listing_photos;
create policy "email confirmed students read listing photos" on public.listing_photos
  for select to authenticated
  using((select public.is_email_confirmed()) and exists(
    select 1 from public.listings l where l.id=listing_id and l.status='active'
  ));

drop policy if exists "email confirmed students view active listing photos" on storage.objects;
create policy "email confirmed students view active listing photos" on storage.objects
  for select to authenticated
  using(bucket_id='listing-photos' and (select public.is_email_confirmed()) and exists(
    select 1 from public.listing_photos p
    join public.listings l on l.id=p.listing_id
    where p.storage_path=name and l.status='active'
  ));

-- ---------- 3. ID request must point at the student's OWN folder ------
drop policy if exists "users submit own verification request" on public.verification_requests;
create policy "users submit own verification request" on public.verification_requests
  for insert to authenticated
  with check(
    user_id=auth.uid() and status='pending'
    and review_note is null and reviewed_at is null
    and storage_path like auth.uid()::text || '/%'
  );

-- ---------- 4. Photo rows must point at that listing's own folder -----
drop policy if exists "verified students add listing photos" on public.listing_photos;
create policy "verified students add listing photos" on public.listing_photos
  for insert to authenticated
  with check(exists(
    select 1 from public.listings l
    where l.id=listing_id and l.owner_id=auth.uid()
      and public.is_verified_student(auth.uid())
      and storage_path like l.owner_id::text || '/' || l.id::text || '/%'
  ));

-- ---------- 5. Chat title can't be faked ------------------------------
drop policy if exists "verified students start conversations" on public.conversations;
create policy "verified students start conversations" on public.conversations
  for insert to authenticated
  with check(
    public.is_verified_student(auth.uid())
    and public.is_verified_student(buyer_id)
    and public.is_verified_student(seller_id)
    and buyer_name=public.student_display_name(buyer_id)
    and seller_name=public.student_display_name(seller_id)
    and (
      (buyer_id=auth.uid() and seller_id<>auth.uid() and listing_id is not null and wanted_item_id is null
       and exists(select 1 from public.listings l
                  where l.id=listing_id and l.owner_id=seller_id and l.status='active' and l.title=item_title))
      or
      (seller_id=auth.uid() and buyer_id<>auth.uid() and wanted_item_id is not null and listing_id is null
       and exists(select 1 from public.wanted_items w
                  where w.id=wanted_item_id and w.user_id=buyer_id and w.status='active'
                    and item_title='Want: '||w.title))
    )
  );

-- ---------- 6. Size limits (NOT VALID = old rows are left alone) ------
do $$
declare c record;
begin
  for c in select * from (values
    ('messages','messages_body_len','char_length(body) <= 4000'),
    ('reports','reports_reason_len','char_length(reason) <= 2000'),
    ('listings','listings_title_len','char_length(title) <= 150'),
    ('listings','listings_desc_len','description is null or char_length(description) <= 3000'),
    ('wanted_items','wanted_title_len','char_length(title) <= 150'),
    ('wanted_items','wanted_desc_len','description is null or char_length(description) <= 3000'),
    ('conversations','conv_title_len','char_length(item_title) <= 200')
  ) as v(tbl,name,expr) loop
    execute format('alter table public.%I drop constraint if exists %I', c.tbl, c.name);
    execute format('alter table public.%I add constraint %I check (%s) not valid', c.tbl, c.name, c.expr);
  end loop;
end $$;

commit;
