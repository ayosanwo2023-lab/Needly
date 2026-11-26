create extension if not exists "pgcrypto";
create table if not exists profiles(id uuid primary key references auth.users(id) on delete cascade,full_name text not null,university text not null,verification_status text not null default 'pending' check(verification_status in('pending','verified','rejected')),created_at timestamptz default now());
create table if not exists listings(id uuid primary key default gen_random_uuid(),owner_id uuid references profiles(id) on delete cascade,title text not null,description text,mode text not null check(mode in('Give','Swap','Sell')),category text not null,price integer,original_price integer,university text not null,status text default 'active',created_at timestamptz default now(),constraint discounted_sale check(mode<>'Sell' or(price>0 and original_price>price)));
create table if not exists listing_photos(id uuid primary key default gen_random_uuid(),listing_id uuid references listings(id) on delete cascade,storage_path text not null,created_at timestamptz default now());
create table if not exists wanted_items(id uuid primary key default gen_random_uuid(),user_id uuid references profiles(id) on delete cascade,title text not null,description text,category text,max_price integer,university text not null,status text default 'active',created_at timestamptz default now());
create table if not exists conversations(id uuid primary key default gen_random_uuid(),listing_id uuid references listings(id) on delete set null,buyer_id uuid references profiles(id) on delete cascade,seller_id uuid references profiles(id) on delete cascade,created_at timestamptz default now());
create table if not exists messages(id uuid primary key default gen_random_uuid(),conversation_id uuid references conversations(id) on delete cascade,sender_id uuid references profiles(id) on delete cascade,body text not null,created_at timestamptz default now());
alter table profiles enable row level security; alter table listings enable row level security; alter table listing_photos enable row level security; alter table wanted_items enable row level security; alter table conversations enable row level security; alter table messages enable row level security;
create policy "users view active listings" on listings for select to authenticated using(status='active');
create policy "users create own listings" on listings for insert to authenticated with check(owner_id=auth.uid());
create policy "users update own listings" on listings for update to authenticated using(owner_id=auth.uid());
create policy "users view own profile" on profiles for select to authenticated using(id=auth.uid());
drop policy if exists "users update own profile" on profiles;
drop policy if exists "users create own pending profile" on profiles;
create policy "users create own pending profile" on profiles for insert to authenticated with check(id=auth.uid() and verification_status='pending');

create table if not exists university_email_domains(domain text primary key,university text not null,enabled boolean not null default true);
insert into university_email_domains(domain,university,enabled)
values('stu.ui.edu.ng','University of Ibadan',true)
on conflict(domain) do update set university=excluded.university,enabled=true;
alter table university_email_domains enable row level security;

create or replace function public.require_approved_university_email()
returns trigger language plpgsql security definer set search_path=public,auth as $$
begin
	if not exists(select 1 from public.university_email_domains d where d.university='University of Ibadan' and d.enabled and right(lower(new.email),length(d.domain)+1)='@'||lower(d.domain)) then
		raise exception 'Use an approved University of Ibadan email address.';
	end if;
	return new;
end;
$$;
drop trigger if exists require_approved_university_email on auth.users;
create trigger require_approved_university_email before insert or update of email on auth.users for each row execute function public.require_approved_university_email();

create table if not exists verification_requests(
	id uuid primary key default gen_random_uuid(),
	user_id uuid not null references profiles(id) on delete cascade,
	storage_path text not null unique,
	status text not null default 'pending' check(status in('pending','approved','rejected')),
	review_note text,
	submitted_at timestamptz not null default now(),
	reviewed_at timestamptz
);
create unique index if not exists one_pending_verification_per_user on verification_requests(user_id) where status='pending';
alter table verification_requests enable row level security;
drop policy if exists "users view own verification requests" on verification_requests;
drop policy if exists "users submit own verification request" on verification_requests;
create policy "users view own verification requests" on verification_requests for select to authenticated using(user_id=auth.uid());
create policy "users submit own verification request" on verification_requests for insert to authenticated with check(user_id=auth.uid() and status='pending');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('student-id-documents','student-id-documents',false,5242880,array['image/jpeg','image/png','application/pdf'])
on conflict(id) do update set public=false,file_size_limit=5242880,allowed_mime_types=array['image/jpeg','image/png','application/pdf'];
drop policy if exists "students upload own ID document" on storage.objects;
drop policy if exists "students view own ID document" on storage.objects;
create policy "students upload own ID document" on storage.objects for insert to authenticated with check(bucket_id='student-id-documents' and (storage.foldername(name))[1]=auth.uid()::text);
create policy "students view own ID document" on storage.objects for select to authenticated using(bucket_id='student-id-documents' and (storage.foldername(name))[1]=auth.uid()::text);
