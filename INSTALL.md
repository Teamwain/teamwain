# INSTALL.md — for AI agents (Claude Code, Codex, Copilot, others)

Goal: install Teamwain into the human's repository with the `teamwain setup` wizard. The human decides; you prepare and verify.

## Rules (no exceptions)

- **Secrets never go through you.** Do not ask for, read, print, log or write tokens, API keys or webhook URLs (not in chat, not in files, not in command arguments). The human enters them in a hidden prompt or runs `gh secret set <NAME>` themselves (value on stdin). The wizard only names them.
- **Never push to the default branch.** Work on a new branch, open a PR, the human merges.
- **Delete nothing.** The wizard does not overwrite existing files; on a conflict (exit 1) stop and report.
- Do not touch other repos' settings. Do not run production deploys.

## Steps

1. Prerequisites: Node 22+, `gh` logged in (the wizard checks it with the REST call `gh api user`, not `gh auth status`) with admin rights to the target repo. Run from a checkout of the target repo (`--dir .`) with Teamwain available: `npx github:teamwain/teamwain setup ...` or `node bin/teamwain.mjs setup ...` from a Teamwain checkout (add `--dir <target>`).
2. Ask the human for the choices, then write them to `answers.json` (outside the repo or git-ignored). Keys (a test keeps this table equal to the wizard's questions; a missing key gets its default):

   | Key | Values | Note |
   |---|---|---|
   | `projectLanguage` | `en`, `cs`, `de` | language of the project's texts |
   | `repo` | text | `owner/name`, required |
   | `owner` | text | GitHub login, default = owner of `repo` |
   | `approvers` | text | more approvers: logins or teams `org/team`, comma separated, empty = owner only |
   | `sessions` | `claude-routines`, `codex`, `github-copilot`, `agent-cli` | who does the work |
   | `agent` | `codex`, `opencode`, `gemini`, `aider` | only with `sessions` = `agent-cli` |
   | `run` | `server`, `actions`, `manual` | default `actions` |
   | `deploy` | `none`, `firebase`, `command`, `pages` | deployment adapter |
   | `notify` | `none`, `telegram`, `webhook` | notifications |
   | `format` | `slack`, `discord`, `teams`, `json` | only with `notify` = `webhook` |
   | `build` | `none`, `codemagic`, `eas` | mobile build (`eas` = Expo, see `docs/expo.md`) |
   | `trialIssue` | `yes`, `no` (also `ano`, `ne`) | create a trial issue, default yes |
   | `chat` | `no`, `yes` (also `ne`, `ano`) | the Chat layer, default no |
   | `language` | text | language of the Chat, only with `chat` = yes |
   | `collaborators` | `no`, `yes` (also `ne`, `ano`) | organization repos only, default no |
   | `packageJson` | `create`, `own` | only when the repo has no `package.json`: `create` (default) writes a minimal one + lockfile (scripts `build`, `check`, `check:full` print "no checks yet" and succeed) so the CI is not red after the install; `own` = another stack, then `installCommand`, `buildCommand`, `checkCommand`, `checkFullCommand` are required |
   | `installCommand` | text | only with `packageJson` = `own` |
   | `buildCommand` | text | only with `packageJson` = `own` |
   | `checkCommand` | text | only with `packageJson` = `own`: the fast check of every PR (run without a shell: no quotes) |
   | `checkFullCommand` | text | only with `packageJson` = `own`: the full check a merge needs |
   | `design` | `link`, `screenshots`, `brand`, `reference`, `none` | the design input (T19b): not asked by the terminal wizard; the form of the installation and an answers file carry it. `none` (default) = Teamwain supplies a neutral base look, there is no separate design task to approve; the first task with a screen may pick one main colour. See `docs/design.md` |
   | `designDetail` | text | the link, the brand line (`primary=#6b9080; font=Inter`), the reference or a note; one line, up to 300 characters; not with `none` |

   Exact lists of values: `docs/instalace.md`.
3. **Plan first** (changes nothing): `setup --plan --answers answers.json`. Show the plan and the list of accounts to the human. The plan ends with the installation overview (what the wizard, the AI and the human each do, and why); `teamwain overview` prints it for an installed project at any time.
4. Only after the human agrees, run the same command **without `--plan`**: `setup --answers answers.json`. (There is no `--yes` flag: running without `--plan` applies the plan.) Add `--skip-repo-check` only if offline.
5. Tell the human which secrets/accounts remain ("what remains by hand" in the output) and let them do it.
6. Verify: `teamwain doctor --online` (exit 0). Report failures verbatim, without secret values.
6a. The wizard creates the issue "Factory setup checklist" (label `teamwain:setup`) in the target repository: a task list grouped by who does each step (🤖 wizard · 🧠 AI · 👤 human) with why, URL and minutes. It ticks itself: `teamwain doctor --online --checklist` verifies the real state and rewrites it (a hand-made tick is overwritten; ⚠️ = cannot be verified, never a false ✅). From T9h the installed workflow `setup-check.yml` does it too (every push to the default branch, a label change, daily; token `issues: write` + `contents: read`): what that token cannot verify stays ⚠️ with its URL, a human's tick there is kept, and a CLOSED issue switches the check off (docs/instalace.md). `teamwain overview --status` shows the same in the terminal. Pinning the issue is a click for the human (GitHub has no REST call for it).
7. Trial: create a small issue with a `prompt-meta` header and label `prompt:pripraveno`, and confirm the factory picks it up. Commit the generated files on a branch and open a PR.

An existing `package.json` is never changed; if it lacks a script the factory commands call (`build`, `check`, `check:full`), the output lists it under "Still to do by hand". The LAST line of that list is the only mandatory click of a person: merging the installation PR (the captain does not run yet).

Exit codes of `setup`: 0 ok, 1 init conflict (nothing overwritten), 2 bad input.

## Teamwain is already in the repo / adding AI later / adopting a project

`teamwain setup` detects the state of the target (`core/setup/detect.mjs`): **fresh** (nothing there: `init` writes everything), **installed** (`teamwain.config.json` and `.teamwain/manifest.json`, e.g. installed without AI, `sessions: none`) or **foreign** (a config, manifest or `teamwain.templates.json` without the pair, or files `init` would write, e.g. your own `.claude/**` and workflows). For installed and foreign targets the wizard only adds what is missing:

- Nothing existing is overwritten; `--plan` names the state and what would be added; a second run changes nothing; the changes go into the wizard's draft PR, never the default branch.
- **Config:** only missing keys are added (`adapters.sessions`, `adapterOptions.<sessions-…>`, `dispatch`, `adapters.notify` / `deploy` / `build`, `trust.sessionBots`, `files.*`), the same for every AI provider. A different existing value stays and is listed as `kept: X (the wizard would put Y)`; an adapter set to `none` counts as not chosen.
- **Files:** missing ones are created and tracked in the manifest. An existing file identical to the rendered template is tracked (managed by `sync`). **A file that differs stays yours**: the manifest lists it under `own`, `sync` does not report it as a conflict and `teamwain doctor` shows it as info only.
- **`teamwain sync --adopt <file>`** overwrites an own file with the template and manages it from then on (explicit request only; `--check` previews it). Data files (`deploy/*.json`, `REVIEW.md`): missing ones are created, existing ones kept.

## Cloud session / behind a proxy

A cloud session of an AI agent usually reaches GitHub through a proxy and a limited token. The wizard is built for it (no workaround needed, never fake `gh`):

- The login is checked over REST (`gh api user`) and the repository over REST too (`gh api repos/<owner>/<name>`: exists + admin right); GraphQL (`gh repo view`) and `gh auth status` are not used.
- What it does there: the files, labels, the draft PR and the trial issue go through the REST API.
- What GitHub or the proxy refuses (HTTP 403, "not permitted through this proxy") does NOT stop the wizard: that step becomes **by hand** with the exact page and setting in "Still to do by hand", the other steps go on and the exit code stays 0. The summary counts `Done / unchanged / skipped / by hand / failed`; only a real error (HTTP 500, network, bad data) is `failed` (exit 3).
- Usually left by hand: the environments (`teamwain-dispatch` only for the default branch, the deploy environments with reviewers), the ruleset, Settings → Actions → Access, and the release of the Teamwain tag (`docs/vydani.md`). The online doctor at the end says when the pinned tag is missing in the Teamwain repository.
- `teamwain doctor` (offline) cannot see whether a pinned tag exists: it prints an info line, `teamwain doctor --online` checks it.
