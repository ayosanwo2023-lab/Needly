# Needly

## Local development

1. Run `npm install`.
2. Create a Supabase project.
3. In the Supabase SQL Editor, run `supabase/schema.sql`, then `supabase/marketplace-security.sql`.
4. The confirmed student email domain is `stu.ui.edu.ng`; `schema.sql` adds it to `public.university_email_domains`:

	```sql
	select domain, university, enabled
	from public.university_email_domains
	where university='University of Ibadan';
	```

5. In Supabase Auth, enable email confirmation and the email OTP/magic-link provider. In URL Configuration, set the local site URL to `http://localhost:5173` and add it to the redirect allow list. Configure production email delivery before inviting real users.
6. Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. The email domain is already set to `stu.ui.edu.ng`. Never put a Supabase secret/service-role key in the frontend or commit `.env`.
7. Run `npm run dev`.

Users must confirm a University of Ibadan email and have their student ID manually approved before entering the marketplace. The ID bucket is private. Use `supabase/verification-admin.sql` from the Supabase SQL Editor to inspect ID submissions and reports. Delete ID images after review according to the retention policy you publish.

## Current implementation boundary

Sign-in, email-domain checks, private ID submission, manual approval, listings and photos, Want List requests, saved listings, reports, conversations, and messages are wired to Supabase. Want List suggestions use campus, budget, and keyword overlap. Realtime refresh is enabled for listings, wants, conversations, and messages by the SQL migration.

These flows have only been build-checked; they have not been exercised against a configured Supabase project. Before public launch, configure the confirmed university email domain and email delivery, run both SQL files, test the full flow with separate student/admin accounts, publish privacy/terms and an ID retention policy, and add account deletion plus any admin screens you need. The current review process is manual in the Supabase dashboard.
"# Needly" 
"# Needly" 
