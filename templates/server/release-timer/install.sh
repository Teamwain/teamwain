#!/usr/bin/env bash
#
# deploy/server/release-timer/install.sh - idempotent installation of the server timer of the release train (TRAIN-TIMER-1).
# Template rendered by `teamwain init` from `servers.releaseTimer` (placeholders @…@); install.sh substitutes only @NODE@ in the units.
# Shared server: touches ONLY the units @UNIT_PREFIX@-release-* and the directory $CONFIG_DIR. The CODE of the timer is not copied: it runs from the Dispatcher snapshot
# (@OPS_DIR@/release-timer-cli.mjs, installed by deploy/server/dispatcher/install.sh), so there is one verified copy of the code on the server.
#
#   sudo ./install.sh [--dry-run] [--no-systemctl] [--node PATH] [--unit-dir DIR] [--runner-units-dir DIR]   install (a repeated run is safe)
#   sudo ./install.sh --uninstall [--dry-run]                                                               uninstall (the token in $CONFIG_DIR stays)
#
# User: @USER@ (set in the config); NEVER @FORBIDDEN_USER@ (the code of PRs runs under it) nor the owner of a runner with the label @RUNNER_LABEL@ -> exit 1.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR=@CONFIG_DIR@
OPS_DIR=@OPS_DIR@
UNIT_DIR=/etc/systemd/system
RUN_USER=@USER@
FORBIDDEN_USER=@FORBIDDEN_USER@
RUNNER_LABEL=@RUNNER_LABEL@
NODE_BIN=""
RUNNER_UNITS_DIR=""
DRY=0
UNINSTALL=0
SYSTEMCTL=1

# SAMOCHOD-10 (#1161): @UNIT_PREFIX@-release-captain-event = the captain on event; switch off: systemctl disable --now @UNIT_PREFIX@-release-captain-event.timer
TIMERS=(@UNIT_PREFIX@-release-captain.timer @UNIT_PREFIX@-release-window.timer @UNIT_PREFIX@-release-captain-event.timer)
UNITS=(@UNIT_PREFIX@-release-captain.service @UNIT_PREFIX@-release-captain.timer @UNIT_PREFIX@-release-window.service @UNIT_PREFIX@-release-window.timer @UNIT_PREFIX@-release-captain-event.service @UNIT_PREFIX@-release-captain-event.timer '@UNIT_PREFIX@-release-notify@.service')

die() { echo "install.sh: $*" >&2; exit 1; }
say() { echo "install.sh: $*"; }
# In --dry-run the commands are only printed.
run() { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else "$@"; fi; }

while [ $# -gt 0 ]; do
  case "$1" in
    --unit-dir) UNIT_DIR="${2:-}"; shift 2 ;;
    --runner-units-dir) RUNNER_UNITS_DIR="${2:-}"; shift 2 ;;
    --node) NODE_BIN="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --no-systemctl) SYSTEMCTL=0; shift ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

# The values go into unit files (sed) and into paths: safe characters only.
for v in "$CONFIG_DIR" "$UNIT_DIR" "$OPS_DIR"; do [[ "$v" =~ ^/[A-Za-z0-9_./-]+$ ]] || die "path not allowed: $v"; done
[ "$CONFIG_DIR" != / ] || die "a path must not be /"

# ── user guards (T8-0): the FIRST thing at install, before the root check, the existence of the user and reading the units ──
# A token with Actions: write must not lie where the code of a PR can reach: on a runner with the label $RUNNER_LABEL the code of PRs runs under its user and a file with mode 600
# is readable for that user (it is his). Hence only the dedicated user. A forbidden user is refused always, whoever ran the script.
# Users that own an actions-runner with the label $RUNNER_LABEL (best effort: the units actions.runner.*.service -> User= and WorkingDirectory=, the label is looked up in the runner files;
# GitHub holds the label on its side too, here only what lies on the disk can be found). The fixed guard is the forbidden user name; this is the second layer.
runner_users() {
  local unit user wd f
  for unit in "${RUNNER_UNITS_DIR:-$UNIT_DIR}"/actions.runner.*.service; do
    [ -f "$unit" ] || continue
    user="$(sed -n 's/^User=//p' "$unit" | head -n1)"
    wd="$(sed -n 's/^WorkingDirectory=//p' "$unit" | head -n1)"
    [ -n "$user" ] && [ -n "$wd" ] || continue
    for f in "$wd/.runner" "$wd/.env" "$wd/.labels"; do
      if [ -f "$f" ] && grep -q "$RUNNER_LABEL" "$f"; then echo "$user"; break; fi
    done
  done
}
if [ "$UNINSTALL" = 0 ]; then
  [[ "$RUN_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "user name not allowed: $RUN_USER"
  if [ "$RUN_USER" = "$FORBIDDEN_USER" ]; then
    die "user $FORBIDDEN_USER is forbidden: the code of PRs runs under it and would read the token with Actions: write. Use a dedicated user (README, step 3). Nothing was installed."
  fi
  while IFS= read -r u; do
    [ "$u" != "$RUN_USER" ] || die "user $RUN_USER owns an actions-runner with the label $RUNNER_LABEL (the code of PRs): the token would fall into his hands. Use a dedicated user (README, step 3). Nothing was installed."
  done < <(runner_users)
fi

if [ "$DRY" = 0 ] && [ "$SYSTEMCTL" = 1 ] && [ "$(id -u)" != 0 ]; then die "run through sudo (or use --dry-run / --no-systemctl)"; fi
sctl() { if [ "$SYSTEMCTL" = 1 ]; then run systemctl "$@"; else echo "  [no systemctl] systemctl $*"; fi; }

# ── uninstall ──────────────────────────────────────────────────────────────────────────────────────
if [ "$UNINSTALL" = 1 ]; then
  say "uninstall (only the units @UNIT_PREFIX@-release-*)"
  for t in "${TIMERS[@]}"; do
    if [ "$SYSTEMCTL" = 1 ] && [ "$DRY" = 0 ] && ! systemctl cat "$t" >/dev/null 2>&1; then echo "  $t: not installed"; continue; fi
    sctl disable --now "$t"
  done
  for u in "${UNITS[@]}"; do [ -e "$UNIT_DIR/$u" ] && run rm -f "$UNIT_DIR/$u"; done
  sctl daemon-reload
  say "done. The secrets in $CONFIG_DIR stayed (delete the token by hand and revoke the PAT on GitHub)."
  exit 0
fi

# ── install ────────────────────────────────────────────────────────────────────────────────────────
id "$RUN_USER" >/dev/null 2>&1 || die "user $RUN_USER does not exist"
[ -n "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || die "node not found (--node /path/to/node, Node >= 20)"
[[ "$NODE_BIN" =~ ^/[A-Za-z0-9_./+-]+$ ]] || die "node must be an absolute path without special characters: $NODE_BIN"
[ -x "$NODE_BIN" ] || die "node is not executable: $NODE_BIN"
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || die "node $NODE_MAJOR is too old, >= 20 needed"
for u in "${UNITS[@]}"; do [ -f "$HERE/$u" ] || die "the template $HERE/$u is missing (run install.sh from the project repo, the default branch)"; done
# The timer runs the code of the Dispatcher snapshot: without it the units would fail at the first window.
if [ "$DRY" = 0 ] && [ "$SYSTEMCTL" = 1 ] && [ ! -f "$OPS_DIR/release-timer-cli.mjs" ]; then die "$OPS_DIR/release-timer-cli.mjs is missing: install the Dispatcher snapshot first (deploy/server/dispatcher/README.md)"; fi

say "user=$RUN_USER node=$NODE_BIN ops=$OPS_DIR units=$UNIT_DIR"

# The directory for the secrets: root owns it, the group of the user may enter; the tokens are created by a person (README).
run install -d -m 750 "$CONFIG_DIR"
[ "$(id -u)" = 0 ] && run chgrp "$(id -gn "$RUN_USER")" "$CONFIG_DIR"

# A copy only when the content differs (idempotence); the template files are not secret.
changed=0
put() { # put <source> <target> <mode>
  if [ -f "$2" ] && cmp -s "$1" "$2"; then echo "  unchanged: $2"; else run install -m "$3" "$1" "$2"; changed=1; fi
}
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
for u in "${UNITS[@]}"; do
  sed -e "s|@NODE@|$NODE_BIN|g" "$HERE/$u" > "$tmp/$u"
  put "$tmp/$u" "$UNIT_DIR/$u" 644
done

if [ "$SYSTEMCTL" = 1 ] || [ "$DRY" = 1 ]; then sctl daemon-reload; fi

# The timers are enabled only with the token in place; otherwise the first window would end with an error.
TOKEN_FILE="$CONFIG_DIR/github-token"
if [ "$DRY" = 0 ] && [ ! -s "$TOKEN_FILE" ]; then
  say "WARNING: $TOKEN_FILE is missing or empty -> the timers are NOT enabled. Store the token (README, step 2) and run install.sh again."
else
  for t in "${TIMERS[@]}"; do sctl enable --now "$t"; done
fi
if [ "$DRY" = 1 ]; then say "dry-run: nothing changed."; elif [ "$changed" = 1 ]; then say "done (files updated)."; else say "done (everything was up to date, no change)."; fi
