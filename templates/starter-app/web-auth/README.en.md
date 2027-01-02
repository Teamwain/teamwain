# __APP_NAME__

A small web app (PWA) with **sign-in by e-mail link** and **lists shared between people**, on top of a Supabase database. Open it from a link, add it to the home screen.

- Without a database connection the app runs in **demo mode** (a notice and a list that stays on the device); the build never fails because of it.
- `src/core/` — the logic (no browser, no framework, no network); it has its own tests: `npm test`
- `src/ui/` — what you see (Preact); `src/ui/backend.ts` is the only place that creates the connection
- `backend/` — the database: tables, the rules who sees what (row level security), demo data, tests of the rules. See `backend/README.en.md`
- `npm run dev` to try it, `npm run build` to build it, `npm run check:manifest` checks the installation of the app

## Connect it to your database (once)

1. Create the database. Only GitHub adds the tables to it (do not use the SQL editor of Supabase: it does not record what ran, and the next run then fails).
   1. Create a free project at supabase.com. Choose a database password and save it.
   2. On GitHub, in your repository, open **Settings → Environments → New environment** and name it `supabase-production`.
   3. In it turn on **Required reviewers**, add yourself and save.
   4. In the same place use **Add environment secret** to add `SUPABASE_ACCESS_TOKEN`: you create the token on the **Access Tokens** page of your Supabase account (supabase.com/dashboard/account/tokens).
   5. Add `SUPABASE_DB_PASSWORD` the same way: it is the password from item 1.
   6. In **Settings → Secrets and variables → Actions → Variables** add `SUPABASE_PROJECT_REF`: the 20 characters of the project address (`https://<those 20 characters>.supabase.co`).
   7. Open **Actions → Backend · Migrate → Run workflow**.
   8. The run waits for approval: open it, click **Review deployments**, tick `supabase-production` and confirm with **Approve and deploy**.
   - **Private repository:** GitHub offers the approval of a run only on Enterprise, so on Pro and Team the run does not wait and changes the tables at once. On the free plan the environment cannot hold secrets at all; there ask someone from IT to run `npx supabase@3.6.0 db push --workdir backend --remote="<Session pooler string>"`.
2. In Supabase open **Authentication → URL configuration** and add the address of your app to the allowed redirect addresses (the link in the e-mail leads back there).
3. Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (the **publishable** key; Project settings → API keys).
4. `npm run dev`.

## Backups: on the Free plan your data is not backed up

Supabase does not back up the database on the Free plan and Teamwain does not either yet (the paid plans of Supabase back up daily). What you delete or lose cannot be brought back.

After every important change make a copy by hand: in Supabase open the **Table Editor**, export the tables `lists`, `list_members`, `list_invites` and `items` as CSV (the button may be named differently) and keep the files **outside this repository** (they hold people's data). The copy does not contain the user accounts or the rules, and we have not tried a restore from it.

## Keys

Only the project address and the **public** key belong into the app. The secret key (`sb_secret_…`, older name `service_role`) and access tokens (`sbp_…`) skip all the rules: never put them into the app, `.env`, this repository or a chat. The app refuses a secret key, and the secret scan of the factory fails when one appears.

- Errors: an unhandled error shows a message with a **Report the error** button (prefilled GitHub issue, nothing is sent by the app). Set `REPORT_REPO` in `src/ui/config.ts`.
- Payments: set `PAYMENT_LINK` in `src/ui/config.ts` to a Stripe Payment Link to show a **Pay** button (no server, no secret key).
- **The preview of a change and the database:** a preview never gets the `SUPABASE_URL` or `SUPABASE_PUBLISHABLE_KEY` of the live app. It runs in demo mode and signing in does not work there. Want to try it in a preview? Create a second, trial Supabase project and on GitHub in **Settings → Secrets and variables → Actions → Variables** set `PREVIEW_SUPABASE_URL` and `PREVIEW_SUPABASE_PUBLISHABLE_KEY`. If the app calls another service, a preview works with real data.
- **Sign-in on a shared address:** the browser keeps the sign-in of each person. At the address `<owner>.github.io` all your apps and every preview of a change (`/preview/pr-7/`, code nobody has approved yet) can read it and act as that person. Before real people sign in, put the app on [its own domain](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#english) and switch previews off (`"app": { "previews": false }` in `teamwain.config.json`).
