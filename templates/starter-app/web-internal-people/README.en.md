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

## Every day

- **Add:** e-mail → "Add" → "Let into" the app. Send the person the link to the app and this: "Sign in with exactly this e-mail. No code arrived? Ask the administrator to add you." Who is not on the list gets no code, although the page says it was sent.
- **Remove:** "Remove". The apps keep the person out on the next load, even while still signed in. Remove the person from GitHub and the Cloudflare account too, if they are there.
- The last administrator cannot be removed.

## When something does not work

- **The list does not answer:** the apps stay locked. An administrator gets into `people-admin` as a member of the Cloudflare account, the gate is not needed for that.
- **What the lock cannot guarantee:** an administrator of the Cloudflare account can switch the locks off or change the database directly. Keep them few, with two-step verification.
- The signing key is in the database too. Do not send its backup to anybody and do not put it into the repository.
- The company should be on the **paid Workers plan**. The gate is public: on the free plan a stranger can flood it, use up the daily limit and leave the apps locked.
