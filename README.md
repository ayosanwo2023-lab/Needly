# Needly

## Local development

1. Run `npm install`.
2. Copy `.env.example` to `.env` and set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_UI_EMAIL_DOMAIN=stu.ui.edu.ng`. Never put a Supabase secret key in `.env` or source control.
3. In the Supabase SQL Editor, run `supabase/schema.sql`, then `supabase/marketplace-security.sql`.
4. In Supabase Auth, enable email confirmation and email/password sign-in. In URL Configuration, set the site URL and redirect URL to `http://localhost:5173`.
5. Run `npm run dev`.

## Production

1. Configure production Supabase email delivery and reset-email templates.
2. Set the production Site URL and redirect URLs in Supabase Auth.
3. Set the same environment variables on the hosting provider.
4. Deploy with Vercel or another static host using `npm run build`; `vercel.json` provides SPA routing.
5. Publish [privacy.html](privacy.html) and [terms.html](terms.html) as live URLs and set them as part of the account experience.

## Verification and moderation

Students create accounts with a confirmed `@stu.ui.edu.ng` email and can browse while an ID is pending or rejected. Posting, Want requests, chat, saving, and reporting require a verified profile.

Use [verification-admin.sql](supabase/verification-admin.sql) to inspect pending IDs and reports. Review private ID images in Storage, approve or reject requests, and delete reviewed IDs according to the published retention policy.

## Current status

Password sign-in, password reset, email-domain validation, private ID upload, pending browsing, verified actions, listings, photos, wants, saved items, reports, conversations, messages, account deletion, listing deletion, and Want deletion are implemented. Live Supabase testing and production moderation remain required before public launch.
