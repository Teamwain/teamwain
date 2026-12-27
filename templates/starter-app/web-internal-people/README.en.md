# People in the company

The list of people and the apps they may enter. All of it runs in the company's Cloudflare, nobody else sees it. Two parts over one database:

| Part | Who may open it | What it does |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | public | only tells the Cloudflare gate whether to let a person in. It refuses a question that Cloudflare did not sign. |
| `people-admin` (`wrangler.admin.toml`) | administrators only | add, remove, let into an app, history of changes |

## Setup (once)

Before you start: in Zero Trust → **Integrations → Identity providers → Add new identity provider** turn on **One-time PIN**. Without it nobody gets a code.

1. In Cloudflare create the D1 database `people` and choose the **EU**. It is not preselected and cannot be changed later. Put its number into both files `wrangler.*.toml` (`database_id`).
2. Fill in `TEAM_DOMAIN` (`company.cloudflareaccess.com`) in both files.
3. Create the tables and deploy the gate: `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, then `npx wrangler deploy -c wrangler.gate.toml`.
4. Set the gate `people-gate` as **public**. It is the only public part. It makes its signing key itself and keeps it in the database; nobody enters it.
5. In Zero Trust create the rule "People" of the type **External Evaluation**: Evaluate URL = address of the gate + `/evaluate`, Keys URL = address of the gate + `/keys`. Do not add e-mails to it.
6. Fill in `FIRST_ADMIN_EMAIL` (the first administrator) in `wrangler.admin.toml` and deploy: `npx wrangler deploy -c wrangler.admin.toml`. Allow the app `people-admin` **only to members of the Cloudflare account**, scope **All traffic**. Then put its number into `ADMIN_AUD` and deploy again.
7. Open `people-admin` and add a second administrator right away. They must be a member of the Cloudflare account too, otherwise they cannot open it. Remove yourself only after they have signed in.
8. Optional: in `wrangler.admin.toml` fill in `GITHUB_MEMBERS_URL` (the page with the members of your GitHub organization) and `APPS_URL` (the page with the apps of the company, it goes into the invitation). Both start with `https://`. Empty = the page shows only the text without a link.

## Roles

| Role | In the apps | In managing people |
|---|---|---|
| user | only the apps you let them into | no access |
| creator | the same as a user | no access; must be in the GitHub of the company too, add them there separately |
| administrator | the same as a user | changes the list of people |

## Every day

- **Add:** e-mail → "Add" → "Let into" the app. If the e-mail has another domain than the administrators, the page asks before it saves.
- **Invite:** open "Invitation" next to the person → "Copy" or "Open in my e-mail". You send it from your own e-mail, managing people sends nothing. It holds the exact e-mail and the sentence "No code arrived? Ask the administrator to add you." Who is not on the list gets no code, although the page says it was sent.
- **Remove:** "Remove". The apps keep the person out on the next load, even while still signed in. For a creator or an administrator the page reminds you where else to remove them: from the GitHub of the company, from Cloudflare (members of the account) and from the AI account of the company. It does not do it itself. Do the same for somebody who was a creator or an administrator earlier.
- **Bring back somebody removed by mistake:** "Recently removed" → "Bring back", within 30 days. The access to the apps comes back too. An administrator comes back as a user; you have to make them an administrator again.
- The last administrator cannot be removed.

## How long things are kept

The cleaning runs by itself once a day in `people-admin`, so once the period is over, the data is deleted the following day at the latest. It writes "old records deleted" into the history, without names and e-mails.

| What | How long | Then |
|---|---|---|
| a removed person: e-mail, role, apps and the time of the removal | 30 days | deleted, the person cannot be brought back |
| the history of changes, with the e-mails of removed people too | 12 months | deleted |

- The periods are in one place, `src/retention.mjs`. **Have the lawyer of the company confirm them before you start.**
- Deleted data stay in the history of the database that Cloudflare keeps: 30 days, 7 days on the free plan.
- Cloudflare keeps its own record of changes in the account of the company for 18 months. The cleaning does not touch it.
- **A company that has the list already:** run the three commands of the part "Close all apps" in the given order. Without the change of the database removing works, but nobody can be brought back, the cleaning does not run and no creator can be added. The people, their access and the history go through the change as they are.

## Close all apps

A stolen notebook or a suspicion: in `people-admin` press "Close all apps for people" and confirm. From the next request nobody gets into any app, not even an administrator. Then try to open any app and reload the page in a minute: it should show "The gate confirmed it". The confirmation holds for 10 minutes. The data stay, managing people keeps working and the history shows who closed them and when. Remove the people you do not trust and press "Open the apps".

- **What it does not do:** it does not stop automatic jobs inside the apps, signs nobody out of Cloudflare, and a connection that is already open may last a little longer.
- **A company that has the list already:** in this order `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.admin.toml`. Until the first step is done the apps work as before and the button is missing. With the old gate the button would close nothing. **Do not deploy the gate gradually by percentage:** with two versions at once the older one lets people in while the page says closed. Then deploy all apps again, so that they tell people "The apps of the company are closed now". Who is only signing in sees just the refusal of Cloudflare.
- **"The closing cannot be confirmed, the apps may be open":** the gate has not reported since the closing or in the last 10 minutes, or an older version runs that does not know the button. Try to open any app and reload the page in a minute. The message stays? 1. In Zero Trust → **Access controls → Applications** remove the rule "People" from every app and press **Revoke existing tokens**; leave `people-admin` as it is. 2. Run the three commands of the previous point. 3. Give the rule "People" back to one app and try to open it. Once the page confirms the closing, give it back to the others. After a return to an older gate the page may show the old confirmation for 10 more minutes.
- **"It cannot be found out whether the apps are closed":** the table `stop` is missing in the database or has another shape. If it has another shape, delete it first: `npx wrangler d1 execute people --remote -c wrangler.gate.toml --command "DROP TABLE stop"`. `npx wrangler d1 execute people --remote -c wrangler.gate.toml --file migrations/0002_stop.sql` makes a new one; the apps are open then. **If the suspicion lasts, close them again at once.**
- **After the database went back in time (Time Travel):** the old state of the apps and the old list of people came back too. Check at once what the page shows, close the apps again and remove again whoever you had removed in the meantime. Deleted data came back too, the next cleaning deletes them.
- **A stolen notebook of an administrator:** the thief would open the apps again. So **another administrator** first presses "Make user" or "Remove" for the stolen account in `people-admin`, then signs it out of Cloudflare (Zero Trust → **Team & Resources → Users** → the person → **Action → Revoke**) and removes it from the members of the Cloudflare account. Only then do they close the apps.

## When something does not work

- **After an update of the gate** deploy all apps again at once, and the other way round. Until then they show "Locked" (`not-on-the-list` in the log).
- **The list does not answer:** the apps stay locked. An administrator gets into `people-admin` as a member of the Cloudflare account, the gate is not needed for that.
- **What the lock cannot guarantee:** an administrator of the Cloudflare account can switch the locks off or change the database directly. Keep them few, with two-step verification.
- The signing key is in the database too. Do not send its backup to anybody and do not put it into the repository.
- The company should be on the **paid Workers plan**. The gate is public: on the free plan a stranger can flood it, use up the daily limit and leave the apps locked.
