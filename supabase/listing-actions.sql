-- =====================================================================
-- Needly: "Mark as given / swapped / sold" and "I got it" need one fix.
--
-- Run AFTER security-hardening.sql. Safe to run more than once.
--
-- Why: when you close your own listing or want, the row is no longer
-- "active". Postgres then refuses the change unless you are allowed to
-- see your OWN closed rows. This lets an owner see their own rows in any
-- status. Other students still only ever see active ones.
-- =====================================================================
begin;

drop policy if exists "email confirmed students view active listings" on public.listings;
drop policy if exists "email confirmed students view listings" on public.listings;
create policy "email confirmed students view listings" on public.listings
  for select to authenticated
  using((status='active' or owner_id=auth.uid()) and (select public.is_email_confirmed()));

drop policy if exists "email confirmed students read wanted items" on public.wanted_items;
drop policy if exists "email confirmed students read wants" on public.wanted_items;
create policy "email confirmed students read wants" on public.wanted_items
  for select to authenticated
  using((status='active' or user_id=auth.uid()) and (select public.is_email_confirmed()));

commit;
