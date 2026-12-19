-- =====================================================================
-- Needly: ONE CHAT PER PERSON (instead of one chat per item)
--
-- Run AFTER marketplace-security.sql and security-hardening.sql.
-- Safe to run more than once. Nothing is deleted except the now-empty
-- duplicate chat "shells": every message is kept and moved into the one
-- chat you have with that person.
--
-- What it does
--  1. Messages can now carry a "quoted card" (a listing or a want).
--  2. Merges old chats between the same two students into one chat.
--     The old item/want of each old chat becomes a quoted card on its
--     first message, so context is not lost.
--  3. Allows only ONE chat per pair of students.
--  4. Rewrites the rules: a verified student can open a chat with any
--     other verified student; a quoted card must be a real, active item
--     or want that belongs to one of the two people in that chat.
-- =====================================================================

begin;

-- ---------- 1. Quoted card columns on messages -----------------------
alter table public.messages add column if not exists ref_kind  text;
alter table public.messages add column if not exists ref_id    uuid;
alter table public.messages add column if not exists ref_title text;

alter table public.messages drop constraint if exists messages_ref_shape;
alter table public.messages add constraint messages_ref_shape check (
  (ref_kind is null and ref_id is null and ref_title is null)
  or (ref_kind in ('listing','want') and ref_id is not null
      and ref_title is not null and char_length(ref_title) <= 150)
);

-- ---------- 2. Merge old chats per pair ------------------------------
do $$
declare p record; canon uuid; c record; first_msg uuid; k text; t text;
begin
  for p in
    select least(buyer_id,seller_id) a, greatest(buyer_id,seller_id) b
    from public.conversations
    where buyer_id is not null and seller_id is not null
    group by 1,2
  loop
    select id into canon from public.conversations
     where least(buyer_id,seller_id)=p.a and greatest(buyer_id,seller_id)=p.b
     order by created_at, id limit 1;

    for c in
      select * from public.conversations
       where least(buyer_id,seller_id)=p.a and greatest(buyer_id,seller_id)=p.b
       order by created_at, id
    loop
      -- remember what this old chat was about, on its first message
      if c.listing_id is not null or c.wanted_item_id is not null then
        k := case when c.listing_id is not null then 'listing' else 'want' end;
        t := left(regexp_replace(c.item_title, '^Want: ', ''), 150);
        select id into first_msg from public.messages
         where conversation_id=c.id and ref_kind is null
         order by created_at, id limit 1;
        if first_msg is not null and t <> '' then
          update public.messages
             set ref_kind=k, ref_id=coalesce(c.listing_id,c.wanted_item_id), ref_title=t
           where id=first_msg;
        end if;
      end if;

      if c.id <> canon then
        update public.messages set conversation_id=canon where conversation_id=c.id;
        delete from public.conversations where id=c.id;
      end if;
    end loop;
  end loop;
end $$;

-- the chat itself is no longer "about" one item
update public.conversations
   set listing_id=null, wanted_item_id=null, item_title=''
 where listing_id is not null or wanted_item_id is not null or item_title <> '';

-- ---------- 3. One chat per pair -------------------------------------
drop index if exists public.one_buyer_conversation_per_listing;
drop index if exists public.one_seller_conversation_per_want;
create unique index if not exists one_conversation_per_pair
  on public.conversations (least(buyer_id,seller_id), greatest(buyer_id,seller_id));

-- ---------- 4. New rules ---------------------------------------------
drop policy if exists "verified students start conversations" on public.conversations;
create policy "verified students start conversations" on public.conversations
  for insert to authenticated
  with check(
    public.is_verified_student(auth.uid())
    and buyer_id=auth.uid()
    and seller_id<>auth.uid()
    and public.is_verified_student(buyer_id)
    and public.is_verified_student(seller_id)
    and buyer_name=public.student_display_name(buyer_id)
    and seller_name=public.student_display_name(seller_id)
    and listing_id is null and wanted_item_id is null
  );

drop policy if exists "verified students send conversation messages" on public.messages;
create policy "verified students send conversation messages" on public.messages
  for insert to authenticated
  with check(
    sender_id=auth.uid()
    and length(trim(body))>0
    and public.is_verified_student(auth.uid())
    and exists(
      select 1 from public.conversations c
      where c.id=conversation_id and (c.buyer_id=auth.uid() or c.seller_id=auth.uid())
        and (
          ref_kind is null
          or (ref_kind='listing' and exists(
                select 1 from public.listings l
                where l.id=ref_id and l.status='active' and l.title=ref_title
                  and l.owner_id in (c.buyer_id,c.seller_id)))
          or (ref_kind='want' and exists(
                select 1 from public.wanted_items w
                where w.id=ref_id and w.status='active' and w.title=ref_title
                  and w.user_id in (c.buyer_id,c.seller_id)))
        )
    )
  );

commit;
