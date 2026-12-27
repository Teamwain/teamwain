# Changelog

## Unreleased

### A project nobody works on costs about half the Actions minutes (T107, #1235)
Timers of a release train that is switched off (`RELEASE_TRAIN_ENABLED`) start no runner, and a good run no longer starts the workflow `help`: the issue "Something went wrong" is now closed by the nightly summary, not within minutes (without a running `night-summary.yml` close it yourself). **Existing projects** get it with the new version of the pin, no `sync` is needed. The same version fixes the merge captain (T109, #1239): it took **any** open issue for the platform brake, so a switched-on train merged nothing while an issue was open.
### A real deploy is refused when nobody would approve it, and deploys exactly the approved commit (T94q, #1008)
**Existing projects** with an approval environment (`deploy-rules`, `-new-fn`, `-admin-fn`, `-manual-gate`, `-hosting-rollback`, `-command`): before the next real run (1) `npx github:teamwain/teamwain#v0.5.0 sync` (the callers newly grant `actions: read`; dry runs work without it) and (2) let the environment accept **only the default branch** and give it required reviewers; `teamwain doctor --online` tells which one is not ready. A missing environment or one without reviewers used to let the real run through without any approval; **private repositories** on GitHub Free, Pro and Team cannot have required reviewers, so there these real runs are now always refused, **including the hosting rollback during an outage**: until a step can be approved by a tap (#1009) deploy by hand outside the workflow and roll the web back in the console of the hosting. `deploy-rules` and `deploy-hosting-rollback` used to take the newest commit, so a merge during the wait for the approval was deployed too. With `adapterOptions.deploy-firebase.frozen` set and a locked function in the registry, the deploy plan now also stops when the locked copy is broken. In a taken-over project `doctor` and `takeover plan` compare who approves each step today with Teamwain (`takeover.approvals`, `docs/workflows.md`).
### Deploy workflows can keep the file names the cloud access is bound to (T94n, #969)
`names.deploy*Workflow` in the release-train data set the installed file name of every deploy workflow of the `firebase` and `command` adapters (`docs/workflows.md`). Without them nothing changes: `sync` renders the same files. `sync --adopt <file>` now also replaces a file that is in conflict with the template, not only one listed as `own` in the manifest.
### Messages about deploys reach the project's own dashboard (T94c2, #919)
**Existing projects** with `events` get them only after `teamwain sync` to 0.5.0 (`npx github:teamwain/teamwain#v0.5.0 sync`): the caller workflows `deploy-*.yml` newly pass the optional secret `EVENT_HMAC`. Until then deploys run as before, only without these messages. `--ref` of `init` and `sync` must not be older than the Teamwain you run: the new callers would pass `EVENT_HMAC` to library workflows that do not declare it, GitHub refuses such a call and the deploy does not start. For an older version run Teamwain of that version. Every event and the `json` format of `notify: webhook` newly say `attention`: `alarm`, `waiting` (for a person) or `info` (T94o, #970); a receiver of `events` that refuses the new field gets the event again without it.
### Backend migrations of new `web-auth` projects are found (T41b, #809)
**Existing projects** get the fix only after `npx github:teamwain/teamwain#v0.4.0 sync` (run Teamwain of the same version as the target, not a newer one with `--ref v0.4.0`). With `*.sql` in both `backend/supabase/migrations` and `supabase/migrations` the run is red: merge them ([how](docs/backend.md#two-migration-folders)). Applied a migration in the SQL editor? [Record it](docs/backend.md#migration-already-run-in-the-sql-editor).

### Library workflows are `teamwain-lib-*.yml` (T63e, #622) — breaking for projects: run `teamwain migrate`

The reusable workflows that the caller templates call (`uses: teamwain/teamwain/.github/workflows/<file>@ref`) are now named `teamwain-lib-<x>.yml` (43 files, e.g. `teamwain-captain.yml` → `teamwain-lib-captain.yml`). Until now they shared their file names with the callers that `teamwain init` installs into a project, so Teamwain could not be installed into its own repository. The installed files keep their names. Only the `uses:` references change; the content of the workflows is unchanged.

**Existing projects:** first change the pin to `@v0.4.0`, then run `npx github:teamwain/teamwain#v0.4.0 migrate` (dry run) and the same with `--apply`: it repoints `uses: …/teamwain-<x>.yml@ref` to `…/teamwain-lib-<x>.yml@ref` (also in projects that are already on `teamwain-*`). `migrate` leaves a pin to `@v0` or to an exact tag older than v0.4.0 as it is (that release has no `teamwain-lib-*` files) and lists it: change the pin and run `migrate --apply` again. A project with the old name (`tovarna-*`) pinned like that is not rewritten at all until the pin is changed. `teamwain doctor` reports `lib-name-mismatch` when a name and a pinned tag do not fit.

**Release note:** v0.4.0 renames the library workflows — `v0` stays on 0.3.2, so projects on `@v0` first change it to `@v0.4.0` and only then run `teamwain migrate --apply`. A pin to a SHA keeps the old name in `migrate` (it cannot be verified offline): change it to `@v0.4.0` by hand first; `doctor` warns about both.

### `teamwain setup` adopts an existing project (T67, #616)
`setup` no longer stops at "conflict … nothing was written" in a repository that already has Teamwain (installed without AI) or parts of it (own `.claude/**`, workflows). It detects the state (`fresh` / `installed` / `foreign`), adds only the missing config keys and files, tracks files identical to the templates, and leaves differing files to the project (manifest `own`, `sync` ignores them, `doctor` reports info). New: `teamwain sync --adopt <file>`. Nothing existing is overwritten; a second run changes nothing. See INSTALL.md.

### Renamed to Teamwain (T63, #604)
The product formerly called **tovarna** is now **Teamwain** (an AI harness). Everything was renamed at once; the old names are **not** read any more:

| old | new |
|---|---|
| `tovarna.config.json`, `tovarna.*.json`, `schemas/tovarna*` | `teamwain.config.json`, `teamwain.*.json`, `schemas/teamwain*` |
| workflows `tovarna-*.yml` (and `uses: …/tovarna-*.yml`) | `teamwain-*.yml` |
| `uses: moodal-sro/tovarna/…` | `uses: teamwain/teamwain/…` |
| CLI `tovarna …`, `npx tovarna …` | `teamwain …`, `npx github:teamwain/teamwain …` |
| variables and secrets `TOVARNA_*` | `TEAMWAIN_*` |
| labels `tovarna:*`, environments `tovarna-*` | `teamwain:*`, `teamwain-*` |
| state directory `.tovarna/`, markers `<!-- tovarna-… -->` | `.teamwain/`, `<!-- teamwain-… -->` |

**How to move an existing project:**

1. In a clean checkout of your project change the pins in `.github/workflows` to `@v0.4.0`.
2. `npx github:teamwain/teamwain#v0.4.0 migrate` — a dry run: lists the files it renames and rewrites, and the `gh` commands for what git cannot change (labels, repository variables, secrets, environments).
3. `npx github:teamwain/teamwain#v0.4.0 migrate --apply` — renames and rewrites the files Teamwain owns (config, workflows, `deploy/`, `.claude/`, `.teamwain/`, agent rules). Your own code is never rewritten; files outside that list that still mention tovarna are listed for you to check.
4. Run the printed `gh` commands (secret values cannot be read: set them again from your password manager), commit, open a PR.
5. `npx github:teamwain/teamwain#v0.4.0 doctor --online`.

Open issues that carry old hidden markers (setup, idea) are not recognised any more: close and re-create them if they stall.
