-- =====================================================================
-- Needly: ADMIN PAGE FOR ID REVIEW
--
-- Run AFTER security-hardening.sql and per-person-chats.sql.
-- Safe to run more than once.
--
-- What it adds
--  * public.admins: the list of people allowed to review IDs.
--    Nobody can read or change it from the app - only from the SQL Editor.
--  * is_admin(): the app asks this to decide whether to show the Admin page.
--  * admin_pending_requests(): list of students waiting for review.
--  * admin_review_request(): approve or reject one request.
--  * Admins (and only admins) may view and delete ID files in the private bucket.
-- Students still cannot approve themselves.
-- =====================================================================

begin;

create table if not exists public.admins(
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
revoke all on public.admins from anon, authenticated, public;
-- (no policies on purpose: the app can never read or write this table directly)

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists(select 1 from public.admins where user_id = auth.uid());
$$;

create or replace function public.admin_pending_requests()
returns table(request_id uuid, user_id uuid, submitted_at timestamptz,
              full_name text, university text, email text, storage_path text)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
    select r.id, r.user_id, r.submitted_at, p.full_name, p.university,
           u.email::text, r.storage_path
    from public.verification_requests r
    join public.profiles p on p.id = r.user_id
    join auth.users u on u.id = r.user_id
    where r.status = 'pending'
    order by r.submitted_at;
end;
$$;

create or replace function public.admin_review_request(
  p_request_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = public
as $$
declare v_user uuid; v_note text := nullif(left(trim(coalesce(p_note,'')), 300), '');
begin
  if not public.is_admin() then
    raise exception 'Not allowed' using errcode = '42501';
  end if;

  update public.verification_requests
     set status      = case when p_approve then 'approved' else 'rejected' end,
         reviewed_at = now(),
         review_note = case when p_approve then null else v_note end
   where id = p_request_id and status = 'pending'
  returning user_id into v_user;

  if v_user is null then
    raise exception 'Request not found or already reviewed' using errcode = 'P0002';
  end if;

  if p_approve then
    update public.profiles set verification_status = 'verified' where id = v_user;
  end if;
end;
$$;

revoke all on function public.is_admin()                                  from public, anon;
revoke all on function public.admin_pending_requests()                    from public, anon;
revoke all on function public.admin_review_request(uuid, boolean, text)   from public, anon;
grant execute on function public.is_admin()                                to authenticated;
grant execute on function public.admin_pending_requests()                  to authenticated;
grant execute on function public.admin_review_request(uuid, boolean, text) to authenticated;

-- Admins may open and delete ID files in the private bucket (students keep their own-file rule).
drop policy if exists "admins view ID documents" on storage.objects;
create policy "admins view ID documents" on storage.objects
  for select to authenticated
  using (bucket_id = 'student-id-documents' and public.is_admin());

drop policy if exists "admins delete ID documents" on storage.objects;
create policy "admins delete ID documents" on storage.objects
  for delete to authenticated
  using (bucket_id = 'student-id-documents' and public.is_admin());

commit;

-- ---------------------------------------------------------------------
-- ADD YOURSELF AS ADMIN (run this separately, once; use YOUR login email):
--
--   insert into public.admins(user_id)
--   select id from auth.users where email = 'your-student-email@stu.ui.edu.ng'
--   on conflict do nothing;
--
-- To add someone else later: same thing with their email.
-- To remove someone:   delete from public.admins where user_id =
--                        (select id from auth.users where email = 'their@email');
-- ---------------------------------------------------------------------
