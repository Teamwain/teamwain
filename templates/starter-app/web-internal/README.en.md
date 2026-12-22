# __APP_NAME__

An internal app of the company. Only a person the administrator added on the page "People in the company" gets in (folder `web-internal-people`, set it up first).

- The lock `src/index.mjs` runs before every file and all data. It checks the Cloudflare sign-in and asks the list of people on **every** load.
- A setting, the sign-in or the answer of the list is missing? The app shows only "Locked".
- Write your own app in `src/app.mjs` and `public/`. Everything in `public/` is behind the lock.
- Writes (everything but GET and HEAD) must come from the app's own address (header `Origin`), otherwise the lock refuses them. One write may have at most 1 MB (`MAX_BODY` in `src/index.mjs`).

## Setup

None of this is secret. Fill in `wrangler.toml`:

1. `name`: the name of the app, different for every app. The same name would overwrite another app.
2. `TEAM_DOMAIN`: the name of the company in Cloudflare, i.e. `company.cloudflareaccess.com`.
3. Deploy the app: `npx wrangler deploy` (the gate `people-gate` must be running already). In Zero Trust the login method **One-time PIN** must be on (Integrations → Identity providers → Add new identity provider).
4. In Cloudflare assign the rule "People" to the app with the scope **All traffic**. The preselected "Previews only" is not enough.
5. `ACCESS_AUD`: the number of the app (64 characters). Copy it only **after** the rule is assigned, it changes with it.
6. Add the same number to the apps on the page "People in the company" and let people in.
7. After filling in `ACCESS_AUD` deploy again: `npx wrangler deploy`.

Before you put in real data, open the app in a private window. It must show nothing of its content.

The reason for "Locked" is in the logs of the Worker: `no-valid-sign-in` (sign-in or settings), `not-on-the-list` (the person was not added), `list-unavailable` (the list does not answer).
