#!/usr/bin/env bash
#
# deploy/server/dispatcher/update.sh - the Dispatcher reinstalls itself after a change of its code is merged. Template rendered by `teamwain init`.
# Started by @UNIT_PREFIX@-dispatch-update.timer (root, every 15 min outside the Dispatcher tick). Idempotent, at most one installation per run.
#
#   1. flock; a tick (@UNIT_PREFIX@-dispatch.service / @UNIT_PREFIX@-dispatch-bot.service) is running → end, try the next run.
#   2. a bare clone owned by root ($STATE/repo.git), `git fetch` ONLY the default branch; the token from $CONFIG_DIR/github-read-token is read
#      by the GIT_ASKPASS script (the token is never in argv, the URL, the environment or a log).
#   3. NEW = origin/@BRANCH@, OLD = $PREFIX/SNAPSHOT_SHA. The same → end. OLD is not an ancestor of NEW → STOP + a message, nothing is installed.
#   4. git diff OLD..NEW over the snapshot paths is empty → end without a change.
#   5. git archive NEW into a new mktemp -d (root 700) + git ls-tree NEW as --expected → install.sh --dry-run → install.sh for real
#      (install.sh verifies every file against its blob id). The old snapshot is deleted only after success.
#   6. A message through the hook $CONFIG_DIR/dispatch-notify (an executable file, the text is its only argument), if it exists; the text is only from this code.
# The modes $CONFIG_DIR/dispatch-mode and dispatch-label-mode are never read or changed by this script.
# Variables TEAMWAIN_UPDATE_* are for tests only (the unit does not set them).
#
# LESSON: this script (code from the default branch, also merged by a veto) calls install.sh always WITHOUT the option of the signing daemon - it must neither know
#   nor change the pinned copy of the daemon, its secrets or its units, otherwise merged code would sign itself. Guarded by the test "update.sh and install.sh without --sign".
# LESSON: install.sh overwrites this file while it runs. Bash reads a script incrementally → the whole body is in the function main,
#   which is loaded completely before it runs (`main "$@"; exit $?` on the last line). Guarded by the test.
set -euo pipefail

main() {
  local PREFIX="${TEAMWAIN_UPDATE_PREFIX:-@PREFIX@}"
  local CONFIG_DIR="${TEAMWAIN_UPDATE_CONFIG_DIR:-@CONFIG_DIR@}"
  local STATE="${TEAMWAIN_UPDATE_STATE_DIR:-@UPDATE_DIR@}"
  local LOCK="${TEAMWAIN_UPDATE_LOCK:-/run/@UNIT_PREFIX@-dispatch-update.lock}"
  local UNIT_DIR="${TEAMWAIN_UPDATE_UNIT_DIR:-/etc/systemd/system}"
  local REPO_URL="${TEAMWAIN_UPDATE_REPO_URL:-https://github.com/@REPO@.git}"
  local PATHS=(@SNAPSHOT_PATHS@)
  local step="start" OLD="" NEW=""

  umask 077
  export HOME="$STATE" XDG_CONFIG_HOME="$STATE" GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 LC_ALL=C

  log() { echo "update.sh: $*"; }

  # A message: the optional hook (credentials stay inside it); the text is an argument (no secrets). No hook = no message.
  notify() {
    local text="$1" hook="$CONFIG_DIR/dispatch-notify"
    [ -x "$hook" ] || { log "notify: no hook $hook"; return 1; }
    "$hook" "$text" >/dev/null 2>&1 || { log "notify: the hook failed"; return 1; }
  }

  # Reporting a failure: once per (step, OLD, NEW) so the timer does not spam every 15 min. Not sent → exit 1 (the failure unit, if configured).
  fail() {
    local what="$1" key="$1:${OLD:-?}:${NEW:-?}"
    log "❌ $what"
    if [ "$(cat "$STATE/last-failure" 2>/dev/null || true)" = "$key" ]; then log "already reported"; exit 0; fi
    if notify "❌ update of the Dispatcher failed: $what - still running ${OLD:0:7}"; then
      printf '%s\n' "$key" > "$STATE/last-failure"; exit 0
    fi
    exit 1
  }
  trap 'fail "unexpected error in the step ${step}"' ERR

  [ "$(id -u)" = 0 ] || [ -n "${TEAMWAIN_UPDATE_STATE_DIR:-}" ] || { log "run as root (@UNIT_PREFIX@-dispatch-update.service)"; exit 1; }
  install -d -m 700 "$STATE"

  if [ -e "$CONFIG_DIR/dispatch-update-off" ]; then log "switched off ($CONFIG_DIR/dispatch-update-off) - end"; exit 0; fi

  step="lock"
  exec 9>"$LOCK"
  flock -n 9 || { log "another update is running - end"; exit 0; }

  step="tick"
  if systemctl is-active --quiet @UNIT_PREFIX@-dispatch.service || systemctl is-active --quiet @UNIT_PREFIX@-dispatch-bot.service; then
    log "a tick of the Dispatcher is running - will try the next run"; exit 0
  fi

  step="installed version"
  OLD="$(cat "$PREFIX/SNAPSHOT_SHA" 2>/dev/null || true)"
  [[ "$OLD" =~ ^[0-9a-f]{40}$ ]] || fail "$PREFIX/SNAPSHOT_SHA is missing or invalid (a manual installation first, README § Installation)"

  step="fetch"
  local GIT_DIR="$STATE/repo.git"
  if [ ! -d "$GIT_DIR" ]; then git init -q --bare "$GIT_DIR"; git --git-dir="$GIT_DIR" remote add origin "$REPO_URL"; fi
  git --git-dir="$GIT_DIR" remote set-url origin "$REPO_URL"
  local ASKPASS="$STATE/askpass.sh"
  printf '#!/bin/sh\ncase "$1" in Username*) echo x-access-token ;; *) cat %s ;; esac\n' "$CONFIG_DIR/github-read-token" > "$ASKPASS"
  chmod 700 "$ASKPASS"
  GIT_ASKPASS="$ASKPASS" git --git-dir="$GIT_DIR" fetch -q --no-tags origin '+refs/heads/@BRANCH@:refs/remotes/origin/@BRANCH@' \
    || fail "git fetch @BRANCH@"

  step="comparison"
  NEW="$(git --git-dir="$GIT_DIR" rev-parse 'refs/remotes/origin/@BRANCH@^{commit}')"
  [[ "$NEW" =~ ^[0-9a-f]{40}$ ]] || fail "invalid SHA of the default branch"
  if [ "$NEW" = "$OLD" ]; then log "up to date (${OLD:0:7})"; rm -f "$STATE/last-failure"; exit 0; fi
  # Only a descendant of the installed one: a force push / rewritten history = STOP, nothing is installed.
  if ! git --git-dir="$GIT_DIR" merge-base --is-ancestor "$OLD" "$NEW" 2>/dev/null; then
    fail "STOP - ${OLD:0:7} is not an ancestor of ${NEW:0:7} (rewritten history?), nothing was installed"
  fi
  local CHANGED
  CHANGED="$(git --git-dir="$GIT_DIR" diff --name-only "$OLD" "$NEW" -- "${PATHS[@]}" | wc -l | tr -d ' ')"
  if [ "$CHANGED" = 0 ]; then log "no change of the Dispatcher code (${OLD:0:7} → ${NEW:0:7}), nothing is installed"; exit 0; fi

  step="snapshot"
  local WORK
  WORK="$(mktemp -d "$STATE/snap.XXXXXXXX")"; chmod 700 "$WORK"
  mkdir "$WORK/src"
  # Only the paths that exist at NEW (an optional data file may be absent; `git archive` would fail on it). Several archives may follow each other → tar -i.
  git --git-dir="$GIT_DIR" ls-tree -r -z --name-only "$NEW" -- "${PATHS[@]}" | xargs -0 git --git-dir="$GIT_DIR" archive "$NEW" -- | tar -x -i -C "$WORK/src" --no-same-owner
  git --git-dir="$GIT_DIR" ls-tree -r "$NEW" -- "${PATHS[@]}" > "$WORK/expected"
  local INSTALL="$WORK/src/deploy/server/dispatcher/install.sh"
  [ -f "$INSTALL" ] || { rm -rf "$WORK"; fail "install.sh is missing in the snapshot"; }
  # The node of the existing installation from the installed unit; otherwise the default of install.sh.
  local ARGS=(--sha "$NEW" --expected "$WORK/expected")
  local unit_node
  unit_node="$(sed -n 's/^ExecStart=\([^ ]*\) .*/\1/p' "$UNIT_DIR/@UNIT_PREFIX@-dispatch.service" 2>/dev/null | head -n1 || true)"
  if [ -n "$unit_node" ]; then ARGS+=(--node "$unit_node"); fi

  step="install.sh --dry-run"
  bash "$INSTALL" "${ARGS[@]}" --dry-run || { rm -rf "$WORK"; fail "install.sh --dry-run"; }
  step="install.sh"
  bash "$INSTALL" "${ARGS[@]}" || { rm -rf "$WORK"; fail "install.sh (for real)"; }

  step="cleanup"
  local d
  for d in "$STATE"/snap.*; do [ "$d" = "$WORK" ] || rm -rf "$d"; done
  rm -f "$STATE/last-failure"
  log "✅ ${OLD:0:7} → ${NEW:0:7} ($CHANGED files)"
  notify "🔧 Dispatcher updated ${OLD:0:7} → ${NEW:0:7} ($CHANGED files)" || log "no message was sent (the installation went through)"
  exit 0
}

main "$@"; exit $?
