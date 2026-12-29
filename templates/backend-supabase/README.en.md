# Backend template: Supabase (shared list)

This folder gives your app a database and sign-in. It is an example of a **shared list**: several people, and each person sees only the lists they belong to.

## What is inside

- `supabase/migrations/` – the database tables (`lists`, `list_members`, `items`) and the rules who may see what.
- `supabase/seed.sql` – made-up demo data (Anna, Ben, Cara) for trying things out locally.

## Why the rules are in the database

The rules are called **row level security** (RLS). They are checked by the database itself on every request, so a mistake in the app code cannot open someone else's data. Every table here has RLS switched on and at least one rule. A test in this repo fails if you add a table without them. Not signed in = no access at all.

## Run it on your computer

1. Install Docker and the [Supabase CLI](https://supabase.com/docs/guides/local-development).
2. In the folder that contains `supabase/`, run `supabase start`. It creates a local database with the tables and the demo data.
3. `supabase db reset` throws away the local data and builds it again from the files. This only touches your computer.

## Tests of the rules (RLS) against a real database

The tests prove that a stranger really cannot read someone else's list (`tests/rls.sql`). One command:

- `node templates/backend-supabase/tests/run-rls.mjs` – starts a throw-away local Postgres (no Docker, unix socket only, no network port), applies the migrations and the seed, runs the tests and deletes everything. Needs a Postgres installation (`initdb`, `pg_ctl`, `psql`).
- `supabase start`, then `node templates/backend-supabase/tests/run-rls.mjs --url postgresql://postgres:postgres@127.0.0.1:54322/postgres` – runs the tests against your local Supabase. Any host other than your own computer is refused; a remote project is never used. The tests run in a transaction that is rolled back.
- `npm test` in this repo runs them too; without Postgres these tests are skipped.

## Keys: what may go into the app

- The **public** key (`sb_publishable_…`, older name `anon`) and the project URL are meant for the app. They are safe **because** of the rules above.
- The **secret** key (`sb_secret_…`, older name `service_role`) skips all rules. It must **never** go into the app, into this repository or into a chat. The app does not need it.
- `.env.example` lists public values only (`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`). The secret-scan gate fails when a secret key (`sb_secret_…`, a `service_role` key) or an access token (`sbp_…`) appears in the repository or in the app build (`dist/`); a public (`anon` / `sb_publishable_…`) key is fine.

## Data protection

The operator of the app is responsible for the users' data (see [docs/backend.md](https://github.com/teamwain/teamwain/blob/main/docs/backend.md)).
