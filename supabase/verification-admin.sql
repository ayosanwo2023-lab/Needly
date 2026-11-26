-- Run in the Supabase SQL Editor as an administrator to inspect pending reviews.
select
  r.id as request_id,
  r.submitted_at,
  p.full_name,
  p.university,
  u.email,
  r.storage_path
from public.verification_requests r
join public.profiles p on p.id=r.user_id
join auth.users u on u.id=r.user_id
where r.status='pending'
order by r.submitted_at;

-- Review reported listings from the Supabase SQL Editor.
select
  r.id as report_id,
  r.created_at,
  r.reason,
  r.status,
  r.listing_id,
  p.full_name as reporter
from public.reports r
join public.profiles p on p.id=r.reporter_id
where r.status='pending'
order by r.created_at;

-- After reviewing the private ID image in Storage, replace the UUID and approve:
-- begin;
-- update public.verification_requests
-- set status='approved', reviewed_at=now(), review_note=null
-- where id='REVIEW_REQUEST_UUID' and status='pending';
-- update public.profiles
-- set verification_status='verified'
-- where id=(select user_id from public.verification_requests where id='REVIEW_REQUEST_UUID');
-- commit;

-- For rejection, set the request status to 'rejected' and add a brief, non-sensitive
-- explanation to review_note. Leave the profile verification_status as 'pending'.
-- After either decision, delete the ID object from the private Storage bucket once
-- your retention policy permits. Do not retain ID images longer than necessary.