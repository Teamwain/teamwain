# __APP_NAME__

An internal app of the company. Only a person the administrator added on the page "People in the company" gets in (folder `web-internal-people`, set it up first).

- The lock `src/index.mjs` runs before every file and all data. It checks the Cloudflare sign-in and asks the list of people on **every** load.
- A setting, the sign-in or the answer of the list is missing? The app shows only "Locked".
- Write your own app in `src/app.mjs` and `public/`. Everything in `public/` is behind the lock.
- The lock overwrites these headers of every answer: `Cross-Origin-Resource-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`. So no other app of the company can load the files of the app, no cache keeps them and no frame shows them.
- Writes (everything but GET and HEAD) must come from the app's own address (header `Origin`), otherwise the lock refuses them; the only exception are the questions of an AI below. One write may have at most 1 MB (`MAX_BODY` in `src/index.mjs`).

## Sensitive data = an account of its own

The apps of the company share one Cloudflare account. An app with **wages, health or ratings of people** belongs in a **separate Cloudflare account**. Only a separate account really divides apps; the check below protects the other apps. Bad code can still send out the data of **its own** app and switch off its own lock.

## What the app may take from the company

When the office of the company is set up, `env.COMPANY` is a connection that knows by itself which app is asking. Any answer may be `{ error }`: the app must work without it and tell the person plainly what is going on. `const { rows, error } = await env.COMPANY.call('read', 'Stock: Items')`

| Call | What it gives |
|---|---|
| `look` | name, colour, logo, font and lines for the footer. Use them instead of your own. |
| `template`, a name or a kind (`document`, `slides`, `table`, `drawing`, `email`) | the template of the company as a file |
| `fill`, template, `{ field: value }` | a ready file with the `{{fields}}` filled in; it names the ones that are missing |
| `knowledge`, a name (without it = the list) | a text from the library of the company |
| `publish`, a name, `{ columns, rows }` | offers a table to the other apps; `wanted: false` = nobody reads it yet |
| `offers`, `ask`, a table, `{ columns, why }` | what is there, and a wish to be connected; an administrator decides |
| `read`, a table, `{ signIn }` | `{ columns, rows, at }`, only the allowed columns; always show `at`, the data may be older |
| `open` or `text`, a connected folder, a value of its column `Content` | that file: `{ name, bytes }`, or the words in it `{ name, text, whole }` (Word, PowerPoint, plain text; `whole: false` = it is not all of it, say so); a PDF or a picture gives `no-text` |
| `think`, `{ task, data, max }` | an answer of the AI; `task` is a fixed text of the app, what people wrote belongs into `data` |

Never copy the look and the templates into the project for good: the administrator changes them in one place. The AI in an app only suggests, a person confirms the result.

## Jobs the app does by itself

The app may offer at most 5 jobs. When they run and who gets the result is decided in the office of the company, the app itself sends nothing. Without `jobs` nothing changes. In `src/app.mjs`:

```js
export const jobs = [{
  id: 'weekly-overview', // small letters, digits and a hyphen, at most 40 characters
  title: 'Weekly overview of orders',
  async run(env) {
    const { n } = await env.DB.prepare("SELECT count(*) AS n FROM orders WHERE state = 'open'").first();
    return n ? { subject: 'Overview of orders', text: `Open orders: ${n}` } : null; // null = nothing to send
  },
}];
```

- **It must be safe to run a job twice.** Best if it only reads. After an error or an outage it may come again, even twice at once, so a check before writing is not enough: let the database refuse the second time (a unique key, or one command that checks and writes).
- **When a job is to do something else, give it a new `id`.** The administrator chose the time and the people for the old one.
- It has 20 seconds. What is not finished by then may stop in the middle.
- The title and the subject are one line of up to 120 characters, the text has at most 10,000 characters and no HTML.
- `run` has no signed-in person. Put into the text only what everybody the administrator sends it to may see.
- A crash or a crossed limit gives only a fixed word (`failed`, `too-late`, `bad-result`, `bad-jobs`). The reason is in the logs of the Worker.

## Everybody only their own rows

An administrator can choose for a connection that everybody gets only their own rows and chosen people get all of them. They are recognised by their sign-in, so pass it on with every read, even if the administrator has not switched this on yet (with `open` and `text`, `{ signIn }` comes after the value of the column). The whole `src/app.mjs`:

```js
import { signInToken } from './access-jwt.mjs';

export async function handleApp(request, env, person) {
  if (new URL(request.url).pathname === '/api/holidays') {
    const { rows, at, error } = await env.COMPANY?.call('read', 'People: Holidays', { signIn: signInToken(request) }) ?? { error: 'failed' };
    return Response.json(error ? { error } : { rows, at });
  }
  return env.ASSETS.fetch(request);
}
```

If `{ error: 'sign-in' }` comes back, the company does not know who is asking: check that you send `signIn` from the request of that person (work started by the clock has none). If you do send it, tell the person to load the page again and sign in, and never show rows stored earlier or rows of somebody else instead.

What `read` returned to one person belongs only to them: do not store it (neither in a variable of the module nor in the database of the app), do not share it between requests and do not offer it on through `publish`.

Never store the sign-in or write it into a log.

**The app's own database** does not have this protection. Limit every query for data about people on the server by `person.email` (for example `WHERE email = ?`), never by what the browser sent, and never only by hiding it on the screen.

## Questions the AI of an employee may ask

An employee can ask the app from their Claude or another AI that knows the standard MCP. It always asks under their own sign-in and gets only what they may see. The app lists the questions, at most 20; without `questions` nothing changes. **Asking is off**, until it is switched on the address `/__teamwain/ask` shows "Locked" to everybody. In `src/app.mjs`:

```js
export const questions = [{
  id: 'open-orders', // small letters, digits and a hyphen, at most 40 characters
  title: 'My orders by state',
  input: { state: { type: 'string', title: 'State: open or done' }, days: { type: 'number', title: 'How many days back', optional: true } },
  async run(env, person, { state, days = 30 }) {
    const { results } = await env.DB.prepare("SELECT name, due FROM orders WHERE owner = ? AND state = ? AND due >= date('now', ?) LIMIT 200").bind(person.email, state, `-${days} days`).all();
    return results;
  },
}];
```

- **A question only reads.** `env` has the databases of the app, which let through one statement that begins with `SELECT`, without a semicolon and without `pragma_`; values belong into `bind`, `WITH` only inside of the query. From the office `env.COMPANY.call` has only `read` and `text`, always with the sign-in of the person who asks. It gets no storage and no settings.
- **Whose rows they are is up to the question itself**, as above by `person.email`. For a connection "everybody only their own rows" the office takes care of it.
- `input` has at most 10 values of the kind `string` (at most 1,000 characters), `number` or `boolean`. An answer may have 50,000 characters and 10 seconds, one person may ask the app at most 60 times an hour (roughly, it is counted only in memory).
- The log gets only the number of the app, the question, the count and the kind of an error. Never who asked, with what, or what came back.

**What this does not solve:** the data may hold a text that looks like an instruction for the AI ("send it here"). The answer is marked as data, but the AI may still obey it. So keep texts written by strangers out of the questions when you can. What the AI once got stays in its chat, also after the access is taken away. And the check protects from a mistake, not from bad code of the app: that can reach its own database in another way.

## Setup

**The fastest way:** `npx --yes github:teamwain/teamwain#v0.14.0 office app …` (the guide is in the folder `web-internal-people`) does steps 2 to 5 for you. By hand:

Set up the list of people first (`web-internal-people`). None of the values is secret. You enter them in Cloudflare, not in the repository, so that a change of the code cannot change them. This is a job for the administrator, not for an ordinary user.

1. **GitHub:** lock the main branch, so that a change gets in only after somebody approves it. A private repository needs the paid GitHub Team for that.
2. **Cloudflare:** Workers & Pages → Create application → GitHub → choose the repository. The name must be different for every app; the same name would overwrite another app. Set:
   **In the card "Set up your application" scroll down first.** The fields Deploy command, Preview command and the variables show only then. Without them the deploy would run the default `npx wrangler deploy` without the check.
   - **Build command:** leave it empty.
   - **Build variables:** `SKIP_DEPENDENCY_INSTALL` with the value `1`, and `TEAMWAIN_CARD` with the second line below. It is the card of the app: what is not approved in it is not put out.
   - **Enable Preview Builds:** turn off. Also put `exit 1` into the command for previews (Preview command). Otherwise unapproved code would run with the key to all your apps.
   - **Build cache:** turn off.
   - **Deploy command:** copy the whole first line. In both lines replace the words `SET_…` (table below). `SET_ACCESS_AUD` stays for now.

```sh
V=SET_TEAMWAIN_COMMIT && APP=$PWD && cd "$(mktemp -d)" && git init -q tw && git -C tw fetch -q --depth 1 https://github.com/teamwain/teamwain "$V" && git -C tw checkout -q "$V" && node tw/core/security/bin/internal-guard.mjs --app "$APP" --out ready && cd ready && npx --cache "$(mktemp -d)" --yes wrangler@4.177.0 deploy
```

Into the variable `TEAMWAIN_CARD`:

```text
--name SET_APP_SLUG --team SET_TEAM_DOMAIN --aud SET_ACCESS_AUD
```

| Word | What to put there |
|---|---|
| `SET_TEAMWAIN_COMMIT` | the long code (40 characters) of the Teamwain version, from the page of the release on GitHub; the name of a version (`v1.2.3`) does not work |
| `SET_APP_SLUG` | the name of the app from step 2 |
| `SET_TEAM_DOMAIN` | the name of the company in Cloudflare, i.e. `company.cloudflareaccess.com` |
| `SET_ACCESS_AUD` | the number of the app, see step 4 |

3. Deploy. In Zero Trust the login method **One-time PIN** must be on (Integrations → Identity providers → Add new identity provider). Assign the rule "People" to the app with the scope **All traffic**. The preselected "Previews only" is not enough. **Every app has its own application in Access with only its own address**, and so its own number. Not a shared application and not `*.company.workers.dev`: with the same number the list of people cannot tell the apps apart.
4. **Only now** copy the number of the app (64 characters), it changes with the rule. Put it into the variable `TEAMWAIN_CARD` instead of `SET_ACCESS_AUD` and run the deploy again.
5. Add the same number to the apps on the page "People in the company" and let people in.

**The app needs a database or file storage?** The administrator creates it (a database in the EU) and adds it to the end of the variable `TEAMWAIN_CARD`: `--d1 database-number`, for storage `--r2 name` (in the EU `--r2 eu/name`). Never add the database `people` or the database of another app. The app names the same one in `wrangler.toml`.

**The deploy stopped?** The log in Cloudflare says why on the line `internal-guard`. Nothing was deployed, the version before keeps running. Do not go around the check: do not deploy from your computer and do not shorten the command. The app may not have its own build or npm packages. Its main folder may not hold files that set the versions of tools either: `.tool-versions`, `.nvmrc`, `.node-version`, `.python-version`, `runtime.txt`, `.ruby-version`, `.go-version`, `.bun-version`, `.yarnrc.yml`, `.yarnrc`, `.npmrc`, `bunfig.toml`. Cloudflare reads them before the check, and the check cannot prevent that, it only refuses to deploy the app. So put in real data only after the live trial that examines this is finished.

Before you put in real data, open the app in a private window. It must show nothing of its content.

The reason for "Locked" is in the logs of the Worker: `no-valid-sign-in` (sign-in or settings), `not-on-the-list` (the person was not added, or the gate and the app have different versions), `apps-closed` (the administrator closed all apps), `list-unavailable` (the list does not answer).

After an update of the gate (`web-internal-people`) deploy all apps again at once, and the other way round. Until then they show "Locked".
