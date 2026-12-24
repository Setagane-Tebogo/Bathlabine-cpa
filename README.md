# Bathlabine CPA

A community management app backed by Supabase Authentication and PostgreSQL. Administrator-approved accounts share one community workspace.

## Set up the hosted database

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
3. In the project's API settings, copy the Project URL, publishable/anon key, and `service_role` key. The service key is highly privileged: keep it only in server environment settings, never in browser code or Git.
4. Create the initial admin account in Supabase **Authentication → Users**. Copy its user UUID for `ADMIN_USER_ID` and grant it workspace access using the SQL under **Grant shared workspace access**.
5. For local testing, copy `.env.example` to `.env` and set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_USER_ID`. For Render, set the same values in the service's environment settings.
6. In Supabase Authentication → URL Configuration, set the site URL and allowed redirect URL to your app URL. Under **Sign In / Providers**, turn off **Allow new users to sign up**. The designated admin can invite users from inside the app. To invite addresses outside your Supabase organization team, configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp); Supabase's default mailer only sends to pre-authorized team addresses and is rate-limited.

## Deploy an online test app

1. Put this project in a GitHub repository. Do not commit `.env` or database credentials.
2. In Render, choose **New → Blueprint**, connect the repository, and let Render apply [`render.yaml`](./render.yaml).
3. In the Render service's environment settings, add `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `ADMIN_USER_ID`. Get the admin UUID from Supabase **Authentication → Users**. Keep the service key server-side; never expose it to the browser or commit it.
4. Deploy and wait for the service health check to pass. Sign in with the designated admin account and use **Invite user**. The app emails an invitation, adds the invited account to the shared workspace, and lets the user set a password from the email link.

The Render free web service is suitable for testing and may sleep when idle. Supabase remains the persistent hosted database.

## Run locally instead (optional)

For development only, create `.env` from `.env.example`, set the four server variables listed above, install Node.js 24 or newer, and run:

       npm install
       npm start

Open http://localhost:3000.

## Grant shared workspace access

For the initial administrator only, copy the account's user ID from Supabase Authentication → Users and grant access in the SQL Editor:

       insert into public.workspace_members(user_id)
       values ('PASTE-THE-USER-UUID-HERE')
       on conflict do nothing;

Set that same UUID as `ADMIN_USER_ID` in the server environment and sign in. The admin can invite later users in the app; their workspace access is granted automatically. Accounts without a `workspace_members` entry cannot read or change workspace data. All approved members currently have equal access to community records; only the configured admin can invite accounts.

The Node server serves the app and forwards authenticated workspace requests to Supabase. It uses the service-role key only for the protected invitation endpoint; the key is never sent to the browser. Do not open `index.html` directly; run it through the server.

The database stores members, payments, and documents in separate tables. Row-level security limits access to accounts in `workspace_members`. The app uses a revision check to reject stale saves rather than overwriting another member's newer changes.

## Included

- Separate Overview, Members, Payments, and Documents pages
- Downloadable Excel workbook with Members and Payments sheets
- Member registration, details, editing, deletion and search
- Ward breakdown and payment progress
- Paid and unpaid status, payment records and history
- ID document, affidavit and letter attachments, up to 2 MB each
- Document library and downloads

## Important

This project now uses hosted data and real account sign-in, but it is not yet a production-ready identity-document system. A single `ADMIN_USER_ID` is allowed to invite accounts; all approved users otherwise have equal access to community records, with no editor roles or audit trail. Review privacy, retention, backups, account recovery, and deployment security before storing real personal or identity information. The existing local SQLite file, if present, is not automatically imported into Supabase.

Edit `src/dashboard.ts` and run `npm run build` to regenerate `dashboard.js`.
