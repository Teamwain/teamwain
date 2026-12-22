# runner-pool — one-shot self-hosted runners on your own server

Rendered by `teamwain init` / `teamwain sync` from the `servers.runnerPool` section of `teamwain.config.json` (see `docs/servery.md` for the whole guide).
Nothing here runs by itself: `install.sh` is run by a person with `sudo`, `--dry-run` first.

| File | Installed as | Role |
|---|---|---|
| `pool.mjs`, `pool-github.mjs`, `decide.mjs` | `@PREFIX@/` (root, 644) | the manager: polls the queue of the listed repositories, decides how many one-shot runners start (`decide.mjs`, pure), never runs job code itself |
| `jit.sh` | `@PREFIX@/jit.sh` (root, 755) | `prepare` (job user, own directory, egress jump, JIT config), `run` (one job), `cleanup` |
| `pool.config.json` | `@PREFIX@/pool.config.json` | rendered from `servers.runnerPool`; `mode: shadow` only logs what it would start |
| `twci-runner-pool.service` | `/etc/systemd/system/` | the manager unit (root, sandboxed, `KillMode=process`) |
| `install.sh` | — | verifies the files against the git blob ids of a commit (`--sha`, `--expected`), installs, enables |

Safety floor (not configuration): the pool never registers a runner for the control label (`twci-ctl`) or the deploy label (`twci-deploy`),
for a label outside the repository's pool labels, or without the egress firewall (`twci-firewall` must run — fail closed). Every job runs as its own one-shot user `twjob-<slot>`
in a transient unit `twci-pool-<slot>` in the slice `twci.slice`.

Token: `/etc/twci-runner-pool/factory-token` (root, 600) — a fine-grained token with *Administration: write* (JIT runners) and *Actions: read* on the listed repositories only.
Start in `shadow`, read `journalctl -u twci-runner-pool`, then switch `servers.runnerPool.mode` to `live` and run `teamwain sync` + `install.sh` again.
Rollback: `sudo ./install.sh --uninstall`, then point `runners.*` back at GitHub-hosted labels.
