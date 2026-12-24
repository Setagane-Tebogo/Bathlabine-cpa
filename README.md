# Bathlabine CPA

A community management app backed by Supabase Authentication and PostgreSQL. Administrator-approved accounts share one community workspace.

## Set up the hosted database

1. Create a Supabase project.
2. In the Supabase SQL Editor, run [`supabase/schema.sql`](./supabase/schema.sql).
3. In the project's API settings, copy the Project URL and the publishable/anon key. Do not use or expose the `service_role` key.
4. For local testing, copy `.env.example` to `.env` and set `SUPABASE_URL` and `SUPABASE_ANON_KEY`. For Render, enter these values in the Render service's environment settings instead.
5. In Supabase Authentication → URL Configuration, set the site URL and allowed redirect URL to your Render URL after deployment. Under **Sign In / Providers**, turn off **Allow new users to sign up**; administrators add accounts in **Authentication → Users**.

## Deploy an online test app

1. Put this project in a GitHub repository. Do not commit `.env` or database credentials.
2. In Render, choose **New → Blueprint**, connect the repository, and let Render apply [`render.yaml`](./render.yaml).
3. In the Render service's environment settings, add `SUPABASE_URL` and `SUPABASE_ANON_KEY` from the Supabase project's API settings. Never use the `service_role` key.
4. Deploy and wait for the service health check to pass. An administrator adds each user in Supabase **Authentication → Users**; public sign-up in the app is disabled.
5. Grant each account access using the SQL under **Grant shared workspace access**, replacing the placeholder with its Supabase user UUID. Then the user can sign in at the Render URL.

The Render free web service is suitable for testing and may sleep when idle. Supabase remains the persistent hosted database.

## Run locally instead (optional)

For development only, create `.env` from `.env.example`, set the same two public Supabase project values, install Node.js 24 or newer, and run:

       npm start

Open http://localhost:3000.

## Grant shared workspace access

After an administrator adds an account in Supabase Authentication → Users, copy its user ID. If email confirmation is enabled, confirm the account as well. In the SQL Editor, grant access:

       insert into public.workspace_members(user_id)
       values ('PASTE-THE-USER-UUID-HERE')
       on conflict do nothing;

Sign in. Repeat the account creation and access grant for every additional person. Accounts without a `workspace_members` entry cannot read or change workspace data. All approved members currently have equal access.

The Node server serves the app and forwards authenticated workspace requests to Supabase. It needs no service-role key. Do not open `index.html` directly; run it through the server.

The database stores members, payments, and documents in separate tables. Row-level security limits access to accounts in `workspace_members`. The app uses a revision check to reject stale saves rather than overwriting another member's newer changes.

## Included

- Member registration, details, editing, deletion and search
- Ward breakdown and payment progress
- Paid and unpaid status, payment records and history
- ID document, affidavit and letter attachments, up to 2 MB each
- Document library and downloads

## Important

This project now uses hosted data and real account sign-in, but it is not yet a production-ready identity-document system. All approved users have the same permissions; there are no admin/editor roles or audit trail. Review privacy, retention, backups, account recovery, and deployment security before storing real personal or identity information. The existing local SQLite file, if present, is not automatically imported into Supabase.

Edit `src/dashboard.ts` and run `npm run build` to regenerate `dashboard.js`.
