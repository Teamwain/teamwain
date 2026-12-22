# ctl-runner — one control runner for the jobs that never run PR code

Rendered by `teamwain init` / `teamwain sync` from the `servers.ctlRunner` section of `teamwain.config.json` (guide: `docs/servery.md`).
Nothing here runs by itself: `install.sh` is run by a person with `sudo`, `--dry-run` first.

| File | Installed as | Role |
|---|---|---|
| `jit.sh` | `@CTL_PREFIX@/jit.sh` | `prepare` / `run` / `cleanup` of ONE job (one start = one JIT runner = one job; `Restart=always` makes the next one) |
| `hook-job-started.sh` | `@CTL_PREFIX@/hook-job-started.sh` (root, 755) | `ACTIONS_RUNNER_HOOK_JOB_STARTED`: an allow-list (repository, `@BRANCH@`, workflow file + event) before every job; a PR event is never allowed |
| `@UNIT_PREFIX@-ctl-runner.service` | `/etc/systemd/system/` | the runner unit: own user `@CTL_USER@`, sandbox, CPU / memory limits |
| `install.sh` | — | idempotent install / `--uninstall` |

The runner carries the labels `@CTL_LABELS_JSON@`: put them in `runners.control` (`teamwain.config.json`). Jobs that must stay GitHub-hosted
(environment secrets, PR objects) have their own keys `runners.light` / `runners.hosted`, which `teamwain doctor` accepts only with GitHub-hosted labels.
Token: `@CTL_CONFIG@/factory-token` (root, 600), *Administration: write* on `@CTL_REPO@` only; the runner user never sees it.
Extra workflow / event pairs for the allow-list: `servers.ctlRunner.extraAllow` (`["file.yml:event"]`).
