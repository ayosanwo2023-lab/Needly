-- =====================================================================
-- Needly security test: signed-out vs pending vs approved
-- =====================================================================
-- HOW TO RUN: Supabase dashboard -> SQL Editor -> paste this whole file -> Run.
-- It creates fake users/listings, switches into each role the same way the
-- API does (anon / authenticated + a JWT "sub"), tries each action, then
-- ROLLS BACK. Nothing is kept. It never touches your real rows.
--
-- RESULT: the last query shows one row per check. Every row should say PASS.
--   "blocked" = the database refused it, or it returned/changed 0 rows.
--   "allowed" = at least one row was returned/changed.
--
-- Run it AFTER schema.sql + marketplace-security.sql (and, once you have it,
-- security-hardening.sql). Run it against a staging project if you have one;
-- on production it is still safe because of the rollback.
-- =====================================================================
begin;

create temp table t_results(
  n serial, who text, test text, expect text, got text, ok boolean, detail text
);
grant all on t_results to public;
grant usage on sequence t_results_n_seq to public;

create or replace function pg_temp.t(who text, rl text, uid uuid, test text, stmt text, expect text)
returns void language plpgsql as $$
declare got text; n bigint; err text := '';
begin
  perform set_config('role', rl, true);
  perform set_config('request.jwt.claims',
    case when uid is null then json_build_object('role', rl)::text
         else json_build_object('sub', uid, 'role', rl)::text end, true);
  begin
    execute stmt;
    get diagnostics n = row_count;
    got := case when n = 0 then 'blocked' else 'allowed' end;
  exception when others then
    got := 'blocked'; err := sqlerrm;
  end;
  execute 'reset role';
  insert into t_results(who, test, expect, got, ok, detail)
  values (who, test, expect, got, got = expect, err);
end $$;

-- ---------- fake data (inserted as admin, rolled back at the end) ----------
-- P pending | A approved | B approved seller | C approved outsider
-- X new account with no profile yet | U email NOT confirmed (pending profile)
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-0000000000a1','pending.test@stu.ui.edu.ng',now()),
 ('00000000-0000-0000-0000-0000000000a2','alice.test@stu.ui.edu.ng',now()),
 ('00000000-0000-0000-0000-0000000000a3','bob.test@stu.ui.edu.ng',now()),
 ('00000000-0000-0000-0000-0000000000a4','carol.test@stu.ui.edu.ng',now()),
 ('00000000-0000-0000-0000-0000000000a5','newuser.test@stu.ui.edu.ng',now()),
 ('00000000-0000-0000-0000-0000000000a6','unconfirmed.test@stu.ui.edu.ng',null);
insert into profiles(id,full_name,university,verification_status) values
 ('00000000-0000-0000-0000-0000000000a1','Pending Pat','University of Ibadan','pending'),
 ('00000000-0000-0000-0000-0000000000a2','Alice Approved','University of Ibadan','verified'),
 ('00000000-0000-0000-0000-0000000000a3','Bob Seller','University of Ibadan','verified'),
 ('00000000-0000-0000-0000-0000000000a4','Carol Outsider','University of Ibadan','verified'),
 ('00000000-0000-0000-0000-0000000000a6','Una Unconfirmed','University of Ibadan','pending');
insert into listings(id,owner_id,owner_name,title,mode,category,university,status) values
 ('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-0000000000a3','Bob Seller','Bob active item','Give','Other','University of Ibadan','active'),
 ('00000000-0000-0000-0000-0000000001a2','00000000-0000-0000-0000-0000000000a3','Bob Seller','Bob sold item','Give','Other','University of Ibadan','sold'),
 ('00000000-0000-0000-0000-0000000001a3','00000000-0000-0000-0000-0000000000a2','Alice Approved','Alice active item','Give','Other','University of Ibadan','active');
insert into listing_photos(listing_id,storage_path) values
 ('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a1/p.jpg'),
 ('00000000-0000-0000-0000-0000000001a2','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a2/p.jpg');
insert into wanted_items(id,user_id,owner_name,title,university,status) values
 ('00000000-0000-0000-0000-0000000002a1','00000000-0000-0000-0000-0000000000a3','Bob Seller','Bob wants a fan','University of Ibadan','active');
insert into conversations(id,listing_id,buyer_id,seller_id,buyer_name,seller_name,item_title) values
 ('00000000-0000-0000-0000-0000000003a1',null,'00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a3','Alice Approved','Bob Seller',''),
 -- P is a participant here to prove the *verified* check works, not just "are you in the chat"
 ('00000000-0000-0000-0000-0000000003a2',null,'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a3','Pending Pat','Bob Seller','');
insert into messages(id,conversation_id,sender_id,body) values
 ('00000000-0000-0000-0000-0000000004a1','00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hello from Alice'),
 ('00000000-0000-0000-0000-0000000004a2','00000000-0000-0000-0000-0000000003a2','00000000-0000-0000-0000-0000000000a1','hello from Pat');
insert into verification_requests(id,user_id,storage_path) values
 ('00000000-0000-0000-0000-0000000005a1','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1/id.jpg');
insert into storage.objects(bucket_id,name) values
 ('student-id-documents','00000000-0000-0000-0000-0000000000a1/id.jpg'),
 ('student-id-documents','00000000-0000-0000-0000-0000000000a2/id.jpg'),
 ('listing-photos','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a1/p.jpg'),
 ('listing-photos','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a2/p.jpg');

-- =====================================================================
-- 1. SIGNED-OUT VISITOR (anon key, no login)   -> everything blocked
-- =====================================================================
select pg_temp.t('signed-out','anon',null,'read listings','select * from listings','blocked');
select pg_temp.t('signed-out','anon',null,'read wanted items','select * from wanted_items','blocked');
select pg_temp.t('signed-out','anon',null,'read listing photos','select * from listing_photos','blocked');
select pg_temp.t('signed-out','anon',null,'read profiles','select * from profiles','blocked');
select pg_temp.t('signed-out','anon',null,'read conversations','select * from conversations','blocked');
select pg_temp.t('signed-out','anon',null,'read messages','select * from messages','blocked');
select pg_temp.t('signed-out','anon',null,'read saved items','select * from saved_items','blocked');
select pg_temp.t('signed-out','anon',null,'read reports','select * from reports','blocked');
select pg_temp.t('signed-out','anon',null,'read verification requests','select * from verification_requests','blocked');
select pg_temp.t('signed-out','anon',null,'read allowed-email-domain table','select * from university_email_domains','blocked');
select pg_temp.t('signed-out','anon',null,'create listing',
 $q$insert into listings(owner_id,owner_name,title,mode,category,university) values('00000000-0000-0000-0000-0000000000a3','Bob Seller','x','Give','Other','University of Ibadan')$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'send message',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi')$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'list files in listing-photos bucket',$q$select 1 from storage.objects where bucket_id='listing-photos'$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'list files in student-id-documents bucket',$q$select 1 from storage.objects where bucket_id='student-id-documents'$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'look up a student''s name via function',
 $q$select 1 where public.student_display_name('00000000-0000-0000-0000-0000000000a3') is not null$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'call is_verified_student()',
 $q$select 1 where public.is_verified_student('00000000-0000-0000-0000-0000000000a3')$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'call delete_my_account()','select public.delete_my_account()','blocked');

-- =====================================================================
-- 2. EMAIL-CONFIRMED STUDENT, ID STILL PENDING  -> browse yes, act no
-- =====================================================================
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','browse active listings',$q$select * from listings where status='active'$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','browse wanted items',$q$select * from wanted_items where status='active'$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','see photo rows of active listings','select * from listing_photos','allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','download photo file of an active listing',
 $q$select 1 from storage.objects where bucket_id='listing-photos' and name like '%1a1/p.jpg'$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT see a sold/inactive listing',$q$select * from listings where id='00000000-0000-0000-0000-0000000001a2'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT download photo of an inactive listing',
 $q$select 1 from storage.objects where bucket_id='listing-photos' and name like '%1a2/p.jpg'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','read own profile',$q$select * from profiles where id='00000000-0000-0000-0000-0000000000a1'$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT read another student''s profile',$q$select * from profiles where id='00000000-0000-0000-0000-0000000000a3'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT post a listing',
 $q$insert into listings(owner_id,owner_name,title,mode,category,university) values('00000000-0000-0000-0000-0000000000a1','Pending Pat','x','Give','Other','University of Ibadan')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT post a want',
 $q$insert into wanted_items(user_id,owner_name,title,university) values('00000000-0000-0000-0000-0000000000a1','Pending Pat','x','University of Ibadan')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT save a listing',
 $q$insert into saved_items(user_id,listing_id) values('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000001a1')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT start a chat',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a3','Pending Pat','Bob Seller')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT read a chat they are in',$q$select * from conversations where id='00000000-0000-0000-0000-0000000003a2'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT read messages in a chat they are in',$q$select * from messages where conversation_id='00000000-0000-0000-0000-0000000003a2'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT send a message',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a2','00000000-0000-0000-0000-0000000000a1','hi')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT report a listing',
 $q$insert into reports(reporter_id,listing_id,reason) values('00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000001a1','spam')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT upload a listing photo',
 $q$insert into storage.objects(bucket_id,name) values('listing-photos','00000000-0000-0000-0000-0000000000a1/00000000-0000-0000-0000-0000000001a1/x.jpg')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT edit someone''s listing',$q$update listings set title='hacked' where id='00000000-0000-0000-0000-0000000001a1'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT delete someone''s listing',$q$delete from listings where id='00000000-0000-0000-0000-0000000001a1'$q$,'blocked');
-- self-approval attempts (the big one)
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT approve self: update profiles.verification_status',
 $q$update profiles set verification_status='verified' where id='00000000-0000-0000-0000-0000000000a1'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT approve self: update verification_requests.status',
 $q$update verification_requests set status='approved' where user_id='00000000-0000-0000-0000-0000000000a1'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT delete own profile and re-create it',$q$delete from profiles where id='00000000-0000-0000-0000-0000000000a1'$q$,'blocked');
select pg_temp.t('new user','authenticated','00000000-0000-0000-0000-0000000000a5','NOT create profile as already verified',
 $q$insert into profiles(id,full_name,university,verification_status) values('00000000-0000-0000-0000-0000000000a5','New','University of Ibadan','verified')$q$,'blocked');
select pg_temp.t('new user','authenticated','00000000-0000-0000-0000-0000000000a1','NOT create a profile for someone else',
 $q$insert into profiles(id,full_name,university,verification_status) values('00000000-0000-0000-0000-0000000000a5','New','University of Ibadan','pending')$q$,'blocked');
select pg_temp.t('new user','authenticated','00000000-0000-0000-0000-0000000000a5','CAN create own pending profile',
 $q$insert into profiles(id,full_name,university,verification_status) values('00000000-0000-0000-0000-0000000000a5','New','University of Ibadan','pending')$q$,'allowed');
select pg_temp.t('new user','authenticated','00000000-0000-0000-0000-0000000000a5','NOT submit an already-approved verification request',
 $q$insert into verification_requests(user_id,storage_path,status) values('00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-0000000000a5/x.jpg','approved')$q$,'blocked');
select pg_temp.t('new user','authenticated','00000000-0000-0000-0000-0000000000a5','NOT point a request at another student''s ID file',
 $q$insert into verification_requests(user_id,storage_path) values('00000000-0000-0000-0000-0000000000a5','00000000-0000-0000-0000-0000000000a2/id.jpg')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a6','CAN submit a request pointing at own ID file',
 $q$insert into verification_requests(user_id,storage_path) values('00000000-0000-0000-0000-0000000000a6','00000000-0000-0000-0000-0000000000a6/id.jpg')$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','CAN upload own ID file',
 $q$insert into storage.objects(bucket_id,name) values('student-id-documents','00000000-0000-0000-0000-0000000000a1/id2.jpg')$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT upload ID into another student''s folder',
 $q$insert into storage.objects(bucket_id,name) values('student-id-documents','00000000-0000-0000-0000-0000000000a2/evil.jpg')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','CAN view own ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a1/id.jpg'$q$,'allowed');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','NOT view another student''s ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a2/id.jpg'$q$,'blocked');
select pg_temp.t('unconfirmed','authenticated','00000000-0000-0000-0000-0000000000a6','NOT browse listings with an unconfirmed email (defence in depth)','select * from listings','blocked');

-- =====================================================================
-- 3. APPROVED STUDENT  -> can post / save / chat, but only as themselves
-- =====================================================================
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','browse listings',$q$select * from listings where status='active'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN post a listing',
 $q$insert into listings(owner_id,owner_name,title,mode,category,university) values('00000000-0000-0000-0000-0000000000a2','Alice Approved','New thing','Give','Other','University of Ibadan')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT post a listing as someone else',
 $q$insert into listings(owner_id,owner_name,title,mode,category,university) values('00000000-0000-0000-0000-0000000000a3','Bob Seller','fake','Give','Other','University of Ibadan')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT post with a fake seller name',
 $q$insert into listings(owner_id,owner_name,title,mode,category,university) values('00000000-0000-0000-0000-0000000000a2','Official Admin','fake','Give','Other','University of Ibadan')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN edit own listing',$q$update listings set title='Edited' where id='00000000-0000-0000-0000-0000000001a3'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT hand own listing to another owner',$q$update listings set owner_id='00000000-0000-0000-0000-0000000000a3' where id='00000000-0000-0000-0000-0000000001a3'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT edit another student''s listing',$q$update listings set title='hacked' where id='00000000-0000-0000-0000-0000000001a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT delete another student''s listing',$q$delete from listings where id='00000000-0000-0000-0000-0000000001a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN post a want',
 $q$insert into wanted_items(user_id,owner_name,title,university) values('00000000-0000-0000-0000-0000000000a2','Alice Approved','a lamp','University of Ibadan')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT post a want as someone else',
 $q$insert into wanted_items(user_id,owner_name,title,university) values('00000000-0000-0000-0000-0000000000a3','Bob Seller','x','University of Ibadan')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN save a listing',
 $q$insert into saved_items(user_id,listing_id) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000001a1')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT save on behalf of another student',
 $q$insert into saved_items(user_id,listing_id) values('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000001a3')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','NOT read another student''s saved items',$q$select * from saved_items where user_id='00000000-0000-0000-0000-0000000000a2'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','CAN start a chat with another verified student',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a3','Carol Outsider','Bob Seller')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','NOT start a SECOND chat with the same person',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a3','Carol Outsider','Bob Seller')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a3','NOT start a duplicate chat the other way round',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a3','00000000-0000-0000-0000-0000000000a2','Bob Seller','Alice Approved')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT start a chat with a pending student',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a1','Alice Approved','Pending Pat')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT start a chat with a made-up user',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-00000000ffff','Alice Approved','Ghost')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT start a chat linked to a listing (old style)',
 $q$insert into conversations(listing_id,buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a4','Alice Approved','Carol Outsider')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT chat with themselves',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a2','Alice Approved','Alice Approved')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT start a chat pretending to be another buyer',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a4','00000000-0000-0000-0000-0000000000a3','Carol Outsider','Bob Seller')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT start a chat with a spoofed display name',
 $q$insert into conversations(buyer_id,seller_id,buyer_name,seller_name) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000000a4','Official Needly Admin','Carol Outsider')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN read own chat and its messages',$q$select * from messages where conversation_id='00000000-0000-0000-0000-0000000003a1'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','NOT read a chat they are not part of',$q$select * from messages where conversation_id='00000000-0000-0000-0000-0000000003a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','NOT see a conversation they are not part of',$q$select * from conversations where id='00000000-0000-0000-0000-0000000003a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN send a message in own chat',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','second message')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT send a message as the other person',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a3','forged')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','NOT send a message into someone else''s chat',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a4','intruder')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT send an empty message',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','   ')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT send a 1 MB message (abuse limit)',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2',repeat('x',1000000))$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT edit a sent message',$q$update messages set body='changed' where id='00000000-0000-0000-0000-0000000004a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT delete a sent message',$q$delete from messages where id='00000000-0000-0000-0000-0000000004a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN report a listing',
 $q$insert into reports(reporter_id,listing_id,reason) values('00000000-0000-0000-0000-0000000000a2','00000000-0000-0000-0000-0000000001a1','looks like a scam')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a3','NOT read another student''s reports',$q$select * from reports where reporter_id='00000000-0000-0000-0000-0000000000a2'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT edit own profile (name/status are admin-controlled)',$q$update profiles set full_name='Admin' where id='00000000-0000-0000-0000-0000000000a2'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN attach photo row to own listing',
 $q$insert into listing_photos(listing_id,storage_path) values('00000000-0000-0000-0000-0000000001a3','00000000-0000-0000-0000-0000000000a2/00000000-0000-0000-0000-0000000001a3/p.jpg')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT attach photo row to another student''s listing',
 $q$insert into listing_photos(listing_id,storage_path) values('00000000-0000-0000-0000-0000000001a1','00000000-0000-0000-0000-0000000000a2/00000000-0000-0000-0000-0000000001a1/p.jpg')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT register a photo row pointing at another student''s (inactive) file',
 $q$insert into listing_photos(listing_id,storage_path) values('00000000-0000-0000-0000-0000000001a3','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a2/p.jpg')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN upload photo to own listing folder',
 $q$insert into storage.objects(bucket_id,name) values('listing-photos','00000000-0000-0000-0000-0000000000a2/00000000-0000-0000-0000-0000000001a3/new.jpg')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT upload into another student''s listing folder',
 $q$insert into storage.objects(bucket_id,name) values('listing-photos','00000000-0000-0000-0000-0000000000a3/00000000-0000-0000-0000-0000000001a1/evil.jpg')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT upload under own id to a listing they do not own',
 $q$insert into storage.objects(bucket_id,name) values('listing-photos','00000000-0000-0000-0000-0000000000a2/00000000-0000-0000-0000-0000000001a1/evil.jpg')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT view another student''s ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a1/id.jpg'$q$,'blocked');

-- =====================================================================
-- 4. STRUCTURAL CHECKS (run as admin)
-- =====================================================================
select pg_temp.t('system','postgres',null,'sign-up with a non-UI email is rejected by trigger',
 $q$insert into auth.users(id,email,email_confirmed_at) values(gen_random_uuid(),'someone@gmail.com',now())$q$,'blocked');
select pg_temp.t('system','postgres',null,'every public table has RLS enabled (none found without)',
 $q$select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and not c.relrowsecurity$q$,'blocked');
select pg_temp.t('system','postgres',null,'storage buckets are all private',$q$select 1 from storage.buckets where public$q$,'blocked');
select pg_temp.t('system','postgres',null,'SECURITY DEFINER functions pin search_path',
 $q$select 1 from pg_proc p where p.prosecdef and p.pronamespace='public'::regnamespace and not exists(select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')$q$,'blocked');
select pg_temp.t('system','postgres',null,'anon role has no table privileges in public (defence in depth)',
 $q$select 1 from information_schema.role_table_grants where grantee='anon' and table_schema='public'$q$,'blocked');
select pg_temp.t('system','postgres',null,'authenticated has no UPDATE on profiles (defence in depth)',
 $q$select 1 where has_table_privilege('authenticated','public.profiles','UPDATE')$q$,'blocked');
select pg_temp.t('system','postgres',null,'authenticated has no TRUNCATE on any public table',
 $q$select 1 from pg_class c where c.relnamespace='public'::regnamespace and c.relkind='r' and has_table_privilege('authenticated',c.oid,'TRUNCATE')$q$,'blocked');


-- =====================================================================
-- QUOTED CARDS (listing / want shown inside the chat)
-- =====================================================================
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN quote a real listing of the other person',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','listing','00000000-0000-0000-0000-0000000001a1','Bob active item')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a3','CAN quote own want-list entry',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a3','hi','want','00000000-0000-0000-0000-0000000002a1','Bob wants a fan')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN quote a want owned by the other person',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','want','00000000-0000-0000-0000-0000000002a1','Bob wants a fan')$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT quote a listing with a spoofed title',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','listing','00000000-0000-0000-0000-0000000001a1','URGENT: Official Needly Admin')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT quote a sold/inactive listing',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','listing','00000000-0000-0000-0000-0000000001a2','Bob sold item')$q$,'blocked');
insert into listings(id,owner_id,owner_name,title,mode,category,university,status) values('00000000-0000-0000-0000-0000000001ff','00000000-0000-0000-0000-0000000000a4','Carol Outsider','Carol thing','Give','Other','University of Ibadan','active');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT quote an item neither person owns',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','listing','00000000-0000-0000-0000-0000000001ff','Carol thing')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT quote a card with only half the fields',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','listing')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','NOT quote an unknown kind',
 $q$insert into messages(conversation_id,sender_id,body,ref_kind,ref_id,ref_title) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','hi','admin','00000000-0000-0000-0000-0000000001a1','Bob active item')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','CAN send a plain message with no card',
 $q$insert into messages(conversation_id,sender_id,body) values('00000000-0000-0000-0000-0000000003a1','00000000-0000-0000-0000-0000000000a2','plain')$q$,'allowed');


-- =====================================================================
-- ADMIN ID-REVIEW PAGE  (needs admin-review.sql to have been run)
-- Carol is the only admin in this test.
-- =====================================================================
insert into public.admins(user_id) values('00000000-0000-0000-0000-0000000000a4');
insert into auth.users(id,email,email_confirmed_at) values('00000000-0000-0000-0000-0000000000a8','dana.test@stu.ui.edu.ng',now());
insert into profiles(id,full_name,university,verification_status) values('00000000-0000-0000-0000-0000000000a8','Dana Pending','University of Ibadan','pending');
insert into verification_requests(id,user_id,storage_path) values('00000000-0000-0000-0000-0000000005a2','00000000-0000-0000-0000-0000000000a8','00000000-0000-0000-0000-0000000000a8/id.jpg');
insert into storage.objects(bucket_id,name) values ('student-id-documents','00000000-0000-0000-0000-0000000000a8/id.jpg');

select pg_temp.t('signed-out','anon',null,'admin page: signed-out cannot call is_admin()',
 $q$select public.is_admin()$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'admin page: signed-out cannot list pending ID requests (admin function)',
 $q$select * from public.admin_pending_requests()$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'admin page: signed-out cannot approve an ID request',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a1',true,null)$q$,'blocked');
select pg_temp.t('signed-out','anon',null,'admin page: signed-out cannot read the admins table',
 $q$select * from public.admins$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student is not an admin',
 $q$select 1 where public.is_admin()$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student list pending ID requests (admin function)',
 $q$select * from public.admin_pending_requests()$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student approve an ID request (not even their own)',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a1',true,null)$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student read the admins table',
 $q$select * from public.admins$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student add themselves as admin',
 $q$insert into public.admins(user_id) values('00000000-0000-0000-0000-0000000000a1')$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student see another student ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a8/id.jpg'$q$,'blocked');
select pg_temp.t('pending','authenticated','00000000-0000-0000-0000-0000000000a1','admin page: pending student delete an ID file',
 $q$delete from storage.objects where bucket_id='student-id-documents' and name like '%a8/id.jpg'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student is not an admin',
 $q$select 1 where public.is_admin()$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student list pending ID requests (admin function)',
 $q$select * from public.admin_pending_requests()$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student approve an ID request (not even their own)',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a1',true,null)$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student read the admins table',
 $q$select * from public.admins$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student add themselves as admin',
 $q$insert into public.admins(user_id) values('00000000-0000-0000-0000-0000000000a2')$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student see another student ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a8/id.jpg'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved student delete an ID file',
 $q$delete from storage.objects where bucket_id='student-id-documents' and name like '%a8/id.jpg'$q$,'blocked');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin is recognised as admin',
 $q$select 1 where public.is_admin()$q$,'allowed');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin sees the pending list',
 $q$select * from public.admin_pending_requests()$q$,'allowed');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin list contains the ID path and email',
 $q$select 1 from public.admin_pending_requests() where email='pending.test@stu.ui.edu.ng' and storage_path like '%a1/id.jpg'$q$,'allowed');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin can open a student ID file',
 $q$select 1 from storage.objects where bucket_id='student-id-documents' and name like '%a1/id.jpg'$q$,'allowed');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin still cannot read the admins table directly',
 $q$select * from public.admins$q$,'blocked');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin REJECTS Pat with a note',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a1',false,'Photo is blurry, please re-upload')$q$,'allowed');
select pg_temp.t('database state','postgres',null,'admin page: after reject: request is rejected with the note',
 $q$select 1 from verification_requests where id='00000000-0000-0000-0000-0000000005a1' and status='rejected' and review_note='Photo is blurry, please re-upload' and reviewed_at is not null$q$,'allowed');
select pg_temp.t('database state','postgres',null,'admin page: after reject: Pat is still NOT verified',
 $q$select 1 from profiles where id='00000000-0000-0000-0000-0000000000a1' and verification_status='pending'$q$,'allowed');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin cannot review the same request twice',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a1',true,null)$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','admin page: approved non-admin cannot approve a pending request',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a2',true,null)$q$,'blocked');
select pg_temp.t('admin','authenticated','00000000-0000-0000-0000-0000000000a4','admin page: admin APPROVES Dana',
 $q$select public.admin_review_request('00000000-0000-0000-0000-0000000005a2',true,'ignored note')$q$,'allowed');
select pg_temp.t('database state','postgres',null,'admin page: after approve: Dana is verified',
 $q$select 1 from profiles where id='00000000-0000-0000-0000-0000000000a8' and verification_status='verified'$q$,'allowed');
select pg_temp.t('database state','postgres',null,'admin page: after approve: no note kept, request approved',
 $q$select 1 from verification_requests where id='00000000-0000-0000-0000-0000000005a2' and status='approved' and review_note is null$q$,'allowed');


-- =====================================================================
-- MARK A LISTING AS GIVEN / SWAPPED / SOLD (status = 'closed')
-- =====================================================================
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','listing: another student cannot close a listing they do not own',
 $q$update listings set status='closed' where id='00000000-0000-0000-0000-0000000001a3'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','listing: owner CAN mark own listing as finished',
 $q$update listings set status='closed' where id='00000000-0000-0000-0000-0000000001a3'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','listing: a finished listing disappears for other students',
 $q$select 1 from listings where id='00000000-0000-0000-0000-0000000001a3'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','listing: owner cannot give the listing to another owner',
 $q$update listings set owner_id='00000000-0000-0000-0000-0000000000a4' where id='00000000-0000-0000-0000-0000000001a3'$q$,'blocked');

select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','want: another student cannot close a want they do not own',
 $q$update wanted_items set status='fulfilled' where id='00000000-0000-0000-0000-0000000002a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a3','want: owner CAN close own want (I got it)',
 $q$update wanted_items set status='fulfilled' where id='00000000-0000-0000-0000-0000000002a1'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','want: a closed want disappears for other students',
 $q$select 1 from wanted_items where id='00000000-0000-0000-0000-0000000002a1'$q$,'blocked');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a3','want: owner can still see own closed want',
 $q$select 1 from wanted_items where id='00000000-0000-0000-0000-0000000002a1'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a2','listing: owner can still see own closed listing',
 $q$select 1 from listings where id='00000000-0000-0000-0000-0000000001a3'$q$,'allowed');
select pg_temp.t('approved','authenticated','00000000-0000-0000-0000-0000000000a4','listing: other students still cannot see it',
 $q$select 1 from listings where id='00000000-0000-0000-0000-0000000001a3'$q$,'blocked');

-- FINAL_SELECT  (everything below is the report you read)
select case when ok then 'PASS' else 'FAIL' end as result,
       who, test, expect as wanted, got as actual, nullif(detail,'') as database_said
from t_results
order by ok, n;   -- failures sort to the top

rollback;
