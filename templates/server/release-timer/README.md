# Server timer of the release train (@UNIT_PREFIX@-release-*)

Template rendered by `teamwain init` / `sync` from `servers.releaseTimer` into `deploy/server/release-timer/`. Port of the timer of the upstream factory (TRAIN-TIMER-1, SAMOCHOD-10, VLAK-HODINY-1/NOC-1).

A systemd timer on the server calls the GitHub API `workflow_dispatch` (`ref=@BRANCH@`, `dry_run=false`, `source=timer`):

| unit | when (@TIMEZONE@) | what |
|---|---|---|
| `@UNIT_PREFIX@-release-captain.timer` | every hour at :@SLOT_MINUTE@ | the merge captain (hourly slot; also the noon / evening slots of `windows.captain`) |
| `@UNIT_PREFIX@-release-window.timer` | @WINDOW_HOURS_TEXT@ | the deploy window |
| `@UNIT_PREFIX@-release-captain-event.timer` | minutes @EVENT_MINUTES@ of every hour | the captain on event: reads runs / PRs / statuses (GET only) and starts the captain only when there is something to merge |
| `@UNIT_PREFIX@-release-notify@.service` | `OnFailure=` of the three | a message through the notify adapter when a unit failed |

## Cron or timer — one switch

`servers.releaseTimer.enabled` (default `false`):

- `false` — today's behaviour: the caller workflows (`captain`, `window`) keep their `schedule:` crons; the timer units may still be rendered and run next to them (the guard of the workflow recognises a run that the timer already served by `source=timer` in the run name).
- `true` — the rendered caller workflows carry **no** `schedule:` and the GitHub minutes are not spent on the crons. `teamwain doctor` reports an error when a cron is left in `captain` / `window` next to an enabled timer. The server timer is then the ONLY trigger: keep it monitored (`servers.pulse`).

The timer starts nothing the crons do not: the crons are the noon / evening captain and the window; the timer covers the same moments (hourly slot minute = the captain slots, `windowHours` = `windows.deploy`) and adds the hourly slots and the event captain of the upstream timer.

## Where the code runs from

The units run `@OPS_DIR@/release-timer-cli.mjs` from the **Dispatcher snapshot** (`deploy/server/dispatcher/install.sh` installs it, verified against the git blob ids); `install.sh` here copies no code. Needs `server` in the config and Node ≥ 20.
Notify credentials: the environment file @NOTIFY_ENV@ (names in `adapterOptions` of the notify adapter). The release-train data (`files.releaseTrain`) and `teamwain.config.json` are part of the snapshot, so a change of `windows` / `names` reaches the timer with the next snapshot update.

## User and token (security)

- User **@USER@**; **never @FORBIDDEN_USER@** (the code of PRs runs under it and would read the token) nor an owner of a runner with the label `@RUNNER_LABEL@` — `install.sh` exits 1 and installs nothing. A dedicated system user without shell and sudo: `sudo useradd --system --create-home --shell /usr/sbin/nologin @USER@`.
- Token = a fine-grained PAT: only this repository, **Actions: read and write** + Metadata: read. Stored as `@CONFIG_DIR@/github-token`, owner @USER@, mode **600** (the timer refuses a wider mode). Expiry 90 days: after it the timer fails and the failure message arrives.
- `assume_ready=true` is never sent by the timer.

## Install (root, once; repeat is safe)

```bash
cd <project repo>/deploy/server/release-timer
sudo ./install.sh --dry-run               # prints what would be done
sudo ./install.sh --no-systemctl          # files only
sudo install -m 600 -o @USER@ /dev/null @CONFIG_DIR@/github-token   # then put the token in (paste, Ctrl-D): sudo -u @USER@ tee @CONFIG_DIR@/github-token >/dev/null
sudo ./install.sh                         # enables the timers (only with the token in place)
systemctl list-timers '@UNIT_PREFIX@-release-*'
```

Check without effect: `sudo -u @USER@ env TEAMWAIN_PROJECT_ROOT=@PREFIX@ @NODE@ @OPS_DIR@/release-timer-cli.mjs captain --test` (a dry run: `dry_run=true`, `source=manual`) and `... captain --print` (no token, no network).
Switch off one timer: `systemctl disable --now @UNIT_PREFIX@-release-captain-event.timer`. Uninstall: `sudo ./install.sh --uninstall` (the token stays).

## Behaviour (1:1 with upstream)

- Idempotence: a run of the same workflow for the same window that already runs or waits → nothing is sent. An hourly slot is not sent while the window or the merge of workflow PRs runs / waits. Exit codes: 0 sent or skipped on purpose, 1 GitHub / network failed, 2 configuration error.
- Captain on event: the self-repair of a stopped batch (cancelled run or `STOP (master|head)`, ≥ 30 min old, not in quietHours) and the repeat of an unsent approval request (≤ once per 20 min per head, 3 times, then one alert; silent in quietHours).
- Hardening of the units (`NoNewPrivileges`, `PrivateTmp`, `ProtectSystem=strict`, …) is as upstream; the only additions are `Environment=TEAMWAIN_PROJECT_ROOT` and `EnvironmentFile=-` for the notify credentials.
