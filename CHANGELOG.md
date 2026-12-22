# Changelog

## Unreleased

### Backend migrations of new `web-auth` projects are found (T41b, #809)
**Existing projects** get the fix only after `teamwain sync --ref v0.4.0`. With `*.sql` in both `backend/supabase/migrations` and `supabase/migrations` the run is red: merge them ([how](docs/backend.md#two-migration-folders)). Applied a migration in the SQL editor? [Record it](docs/backend.md#migration-already-run-in-the-sql-editor).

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
