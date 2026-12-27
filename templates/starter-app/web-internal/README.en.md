# __APP_NAME__

An internal app of the company. Only a person the administrator added on the page "People in the company" gets in (folder `web-internal-people`, set it up first).

- The lock `src/index.mjs` runs before every file and all data. It checks the Cloudflare sign-in and asks the list of people on **every** load.
- A setting, the sign-in or the answer of the list is missing? The app shows only "Locked".
- Write your own app in `src/app.mjs` and `public/`. Everything in `public/` is behind the lock.
- The lock overwrites these headers of every answer: `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`. So no other app of the company can load the files of the app, no cache keeps them and no frame shows them.
- Writes (everything but GET and HEAD) must come from the app's own address (header `Origin`), otherwise the lock refuses them. One write may have at most 1 MB (`MAX_BODY` in `src/index.mjs`).

## Sensitive data = an account of its own

The apps of the company share one Cloudflare account. An app with **wages, health or ratings of people** belongs in a **separate Cloudflare account**. Only a separate account really divides apps; the check below protects the other apps. Bad code can still send out the data of **its own** app and switch off its own lock.

## Setup

Set up the list of people first (`web-internal-people`). None of the values is secret. You enter them in Cloudflare, not in the repository, so that a change of the code cannot change them. This is a job for the administrator, not for an ordinary user.

1. **GitHub:** lock the main branch, so that a change gets in only after somebody approves it. A private repository needs the paid GitHub Team for that.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → choose the repository. The name must be different for every app; the same name would overwrite another app. Set:
   **In the card "Set up your application" scroll down first.** The fields Deploy command, Preview command and the variables show only then. Without them the deploy would run the default `npx wrangler deploy` without the check.
   - **Build command:** leave it empty.
   - **Build variable:** `SKIP_DEPENDENCY_INSTALL` with the value `1`.
   - **Enable Preview Builds:** turn off. Also put `exit 1` into the command for previews (Preview command). Otherwise unapproved code would run with the key to all your apps.
   - **Build cache:** turn off.
   - **Deploy command:** copy the whole line and replace the words `SET_…` (table below). `SET_ACCESS_AUD` stays for now.

```sh
V=SET_TEAMWAIN_COMMIT && APP=$PWD && cd "$(mktemp -d)" && git init -q tw && git -C tw fetch -q --depth 1 https://github.com/teamwain/teamwain "$V" && git -C tw checkout -q "$V" && node tw/core/security/bin/internal-guard.mjs --app "$APP" --out ready --name SET_APP_SLUG --team SET_TEAM_DOMAIN --aud SET_ACCESS_AUD && cd ready && npx --cache "$(mktemp -d)" --yes wrangler@4.177.0 deploy
```

| Word | What to put there |
|---|---|
| `SET_TEAMWAIN_COMMIT` | the long code (40 characters) of the Teamwain version, from the page of the release on GitHub; the name of a version (`v1.2.3`) does not work |
| `SET_APP_SLUG` | the name of the app from step 2 |
| `SET_TEAM_DOMAIN` | the name of the company in Cloudflare, i.e. `company.cloudflareaccess.com` |
| `SET_ACCESS_AUD` | the number of the app, see step 4 |

3. Deploy. In Zero Trust the login method **One-time PIN** must be on (Integrations → Identity providers → Add new identity provider). Assign the rule "People" to the app with the scope **All traffic**. The preselected "Previews only" is not enough. **Every app has its own application in Access with only its own address**, and so its own number. Not a shared application and not `*.company.workers.dev`: with the same number the list of people cannot tell the apps apart.
4. **Only now** copy the number of the app (64 characters), it changes with the rule. Put it into the deploy command instead of `SET_ACCESS_AUD` and run the deploy again.
5. Add the same number to the apps on the page "People in the company" and let people in.

**The app needs a database or file storage?** The administrator creates it (a database in the EU) and adds it to the deploy command right after the number of the app: `--d1 database-number`, for storage `--r2 name` (in the EU `--r2 eu/name`). Never add the database `people` or the database of another app. The app names the same one in `wrangler.toml`.

**The deploy stopped?** The log in Cloudflare says why on the line `internal-guard`. Nothing was deployed, the version before keeps running. Do not go around the check: do not deploy from your computer and do not shorten the command. The app may not have its own build or npm packages. Its main folder may not hold files that set the versions of tools either: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare reads them before the check, and the check cannot prevent that, it only refuses to deploy the app. So put in real data only after the live trial that examines this is finished.

Before you put in real data, open the app in a private window. It must show nothing of its content.

The reason for "Locked" is in the logs of the Worker: `no-valid-sign-in` (sign-in or settings), `not-on-the-list` (the person was not added, or the gate and the app have different versions), `apps-closed` (the administrator closed all apps), `list-unavailable` (the list does not answer).

After an update of the gate (`web-internal-people`) deploy all apps again at once, and the other way round. Until then they show "Locked".
