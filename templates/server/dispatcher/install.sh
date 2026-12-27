#!/usr/bin/env bash
#
# deploy/server/dispatcher/install.sh - idempotent installation of the Dispatcher (@UNIT_PREFIX@-dispatch.timer, 15 min) as a SNAPSHOT of the default branch.
# Template rendered by `teamwain init` (placeholders @…@ are replaced from `server.*` of teamwain.config.json; install.sh substitutes only @NODE@ in the units).
# Touches ONLY the units @UNIT_PREFIX@-dispatch.* (incl. -dispatch-bot, -dispatch-update, -dispatch-usage), the directory $PREFIX, $CONFIG_DIR/routines and $CONFIG_DIR/dispatch-mode.
#
#   sudo ./install.sh --sha <SHA of the default branch> --expected <file> [--dry-run] [--no-systemctl] [--node PATH] [--unit-dir DIR]
#   sudo ./install.sh --uninstall [--dry-run]
#   sudo ./install.sh --sign --sha <SHA> --expected <file> [--dry-run]   ONLY by hand: the signing daemon of the B reviewer
#        (user @SIGN_USER@, pinned copy @SIGN_PREFIX@/<sha>, key → @SIGN_CONFIG_DIR@, units @UNIT_PREFIX@-recenzent-sign.*). update.sh never calls it.
#
# The source = a directory owned by root with the paths of the default branch ($HERE/../../..; README § Installation).
# --expected = the output of `git ls-tree -r <SHA> -- <the snapshot paths>` (lines "<mode> blob <id>\t<path>") from a clone at the SHA:
#   every copied file AND deploy/server/dispatcher/* (units and this script) must have the same git blob id (`git hash-object`), otherwise STOP.
# The snapshot (the package code without __tests__ and the project data files) is copied to $PREFIX (root, 755/644) - the Dispatcher never runs code
# straight from GitHub or from a home directory. The user is @USER@, NEVER @FORBIDDEN_USER@ nor the owner of the runner (the code of PRs runs under it).
# The mode file $CONFIG_DIR/dispatch-mode is created as `shadow` ONLY if it does not exist (the live mode is switched by a person).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$HERE/../../.." && pwd)"
PREFIX=@PREFIX@
CONFIG_DIR=@CONFIG_DIR@
STATE_DIR=@STATE_DIR@
STATE_REL=@STATE_REL@
USAGE_DIR=@USAGE_DIR@
UNIT_DIR=/etc/systemd/system
RUN_USER=@USER@
USAGE_USER=@USAGE_USER@
FORBIDDEN_USER=@FORBIDDEN_USER@
RUNNER_LABEL=@RUNNER_LABEL@
# The snapshot: code directories and files of the package, then the project data (teamwain.config.json + the files it names).
CODE_DIRS=(@CODE_DIRS@)
CODE_FILES=(@CODE_FILES@)
DATA_PATHS=(@DATA_PATHS@)
NODE_BIN=""
SHA=""
EXPECTED=""
DRY=0
UNINSTALL=0
SYSTEMCTL=1
SIGN=0
UNITS=(@UNIT_PREFIX@-dispatch.service @UNIT_PREFIX@-dispatch.timer @UNIT_PREFIX@-dispatch-bot.service @UNIT_PREFIX@-dispatch-bot.timer @UNIT_PREFIX@-dispatch-usage.service @UNIT_PREFIX@-dispatch-usage.timer @UNIT_PREFIX@-dispatch-update.service @UNIT_PREFIX@-dispatch-update.timer)

die() { echo "install.sh: $*" >&2; exit 1; }
say() { echo "install.sh: $*"; }
run() { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else "$@"; fi; }

while [ $# -gt 0 ]; do
  case "$1" in
    --sha) SHA="${2:-}"; shift 2 ;;
    --expected) EXPECTED="${2:-}"; shift 2 ;;
    --unit-dir) UNIT_DIR="${2:-}"; shift 2 ;;
    --node) NODE_BIN="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --sign) SIGN=1; shift ;;
    --no-systemctl) SYSTEMCTL=0; shift ;;
    -h|--help) sed -n '2,15p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

for v in "$PREFIX" "$CONFIG_DIR" "$UNIT_DIR" "$STATE_DIR"; do [[ "$v" =~ ^/[A-Za-z0-9_./-]+$ ]] || die "path not allowed: $v"; done
[ "$PREFIX" != / ] && [ "$CONFIG_DIR" != / ] || die "a path must not be /"

# ── user guards: the FIRST thing (the Routine tokens must not lie where the code of a PR can reach) ──
if [ "$UNINSTALL" = 0 ]; then
  [[ "$RUN_USER" =~ ^[a-z_][a-z0-9_-]*$ ]] || die "user name not allowed: $RUN_USER"
  [ "$RUN_USER" != "$FORBIDDEN_USER" ] || die "user $FORBIDDEN_USER is forbidden: the code of PRs runs under it and would read the Routine tokens. Nothing was installed."
  for unit in "$UNIT_DIR"/actions.runner.*.service; do
    [ -f "$unit" ] || continue
    u="$(sed -n 's/^User=//p' "$unit" | head -n1)"; wd="$(sed -n 's/^WorkingDirectory=//p' "$unit" | head -n1)"
    for f in "$wd/.runner" "$wd/.env" "$wd/.labels"; do
      if [ -n "$u" ] && [ -f "$f" ] && grep -q "$RUNNER_LABEL" "$f" && [ "$u" = "$RUN_USER" ]; then die "user $RUN_USER owns the runner $RUNNER_LABEL (the code of PRs). Nothing was installed."; fi
    done
  done
fi
if [ "$DRY" = 0 ] && [ "$SYSTEMCTL" = 1 ] && [ "$(id -u)" != 0 ]; then die "run through sudo (or --dry-run / --no-systemctl)"; fi
sctl() { if [ "$SYSTEMCTL" = 1 ]; then run systemctl "$@"; else echo "  [no systemctl] systemctl $*"; fi; }

if [ "$UNINSTALL" = 1 ]; then
  say "uninstall (units @UNIT_PREFIX@-dispatch.* and $PREFIX; the state $STATE_DIR and the secrets stay)"
  sctl disable --now @UNIT_PREFIX@-dispatch.timer || true
  sctl disable --now @UNIT_PREFIX@-dispatch-bot.timer || true
  sctl disable --now @UNIT_PREFIX@-dispatch-update.timer || true
  sctl disable --now @UNIT_PREFIX@-dispatch-usage.timer || true
  for u in "${UNITS[@]}"; do [ -e "$UNIT_DIR/$u" ] && run rm -f "$UNIT_DIR/$u"; done
  sctl daemon-reload
  [ -d "$PREFIX" ] && run rm -rf "$PREFIX"
  say "done."
  exit 0
fi

# ── verification of the snapshot against the SHA ──
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "missing --sha <40 characters of the SHA>"
[ -f "$EXPECTED" ] || die "missing --expected <output of git ls-tree -r $SHA -- the snapshot paths>"
command -v git >/dev/null || die "git is missing (needed only for git hash-object)"
src_owner="$(stat -c %U "$SRC")"; [ "$DRY" = 1 ] || [ "$src_owner" = root ] || die "the source $SRC is not owned by root ($src_owner) - README § Installation"
id "$RUN_USER" >/dev/null 2>&1 || [ "$DRY" = 1 ] || die "user $RUN_USER does not exist"
[ -n "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
[[ "$NODE_BIN" =~ ^/[A-Za-z0-9_./+-]+$ ]] && [ -x "$NODE_BIN" ] || die "node not found or not an absolute path (--node)"
[ "$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')" -ge 22 ] || die "node is too old, ≥ 22 needed"

declare -A WANT=()
while IFS=$'\t' read -r meta path; do
  set -- $meta
  [ "${2:-}" = blob ] || continue
  WANT["$path"]="$3"
done < "$EXPECTED"
FILES=()
while IFS= read -r p; do FILES+=("$p"); done < <(cd "$SRC" && {
  for d in "${CODE_DIRS[@]}"; do [ -d "$d" ] && find "$d" -type f \( -name '*.mjs' -o -name '*.json' \) -not -path '*/__tests__/*'; done
  for f in "${CODE_FILES[@]}"; do [ -f "$f" ] && echo "$f"; done
  for d in "${DATA_PATHS[@]}"; do if [ -d "$d" ]; then find "$d" -type f -name '*.json'; elif [ -f "$d" ]; then echo "$d"; fi; done
} | sort -u)
[ "${#FILES[@]}" -gt 0 ] || die "no snapshot files in the source $SRC"
# The units and install.sh are not copied to $PREFIX but they are installed from: verify them too.
VERIFY=("${FILES[@]}")
while IFS= read -r p; do VERIFY+=("$p"); done < <(cd "$SRC" && find deploy/server/dispatcher -type f | sort)
bad=0
for p in "${VERIFY[@]}"; do
  want="${WANT[$p]:-}"
  got="$(git hash-object "$SRC/$p")"
  if [ -z "$want" ]; then echo "  NOT IN $SHA: $p"; bad=1; elif [ "$want" != "$got" ]; then echo "  MISMATCH: $p"; bad=1; fi
done
[ "$bad" = 0 ] || die "the snapshot does not match the SHA $SHA - STOP, nothing was installed"
say "snapshot of ${#VERIFY[@]} files (${#FILES[@]} to copy + deploy/server/dispatcher) verified against $SHA"

# ── --sign (start) - only this block may know the paths of the daemon ──
# LESSON: the pinned copy of the daemon, @SIGN_CONFIG_DIR@ and its units are changed ONLY by the manual `install.sh --sign` - never by update.sh (merged code),
#   otherwise code merged by a veto would sign itself. Guarded by the test "update.sh and install.sh without --sign".
if [ "$SIGN" = 1 ]; then
  SIGN_USER=@SIGN_USER@
  SIGN_PREFIX=@SIGN_PREFIX@
  SIGN_ETC=@SIGN_CONFIG_DIR@
  SIGN_UNITS=(@UNIT_PREFIX@-recenzent-sign.socket @UNIT_PREFIX@-recenzent-sign.service)
  OLD_KEY="$CONFIG_DIR/recenzent-b-signing.pem"
  NEW_KEY="$SIGN_ETC/recenzent-b-signing.pem"
  VETO_LOG=@VETO_LOG@
  [ "$UNINSTALL" = 0 ] || die "--sign and --uninstall do not go together (removing the daemon: README § Signing daemon)"
  if ! id "$SIGN_USER" >/dev/null 2>&1; then run useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$SIGN_USER"; fi
  # The secrets of the daemon: they exist, non-empty, 0400 owned by the daemon user - otherwise STOP with the file name (nothing was installed).
  for f in github-read-token notify-token notify-chat; do
    p="$SIGN_ETC/$f"
    [ -s "$p" ] || die "missing or empty $p (README § Signing daemon, step b) - STOP, nothing was installed"
    [ "$DRY" = 1 ] || [ "$(stat -c '%U %a' "$p")" = "$SIGN_USER 400" ] || die "$p must be $SIGN_USER 0400 - STOP, nothing was installed"
  done
  [ -s "$NEW_KEY" ] || [ -s "$OLD_KEY" ] || die "the signing key is missing ($NEW_KEY and $OLD_KEY) - STOP"
  CLOSURE=()
  while IFS= read -r p; do CLOSURE+=("$p"); done < <("$NODE_BIN" "$SRC/@SIGN_DAEMON_REL@" --closure; cd "$SRC" && for d in "${DATA_PATHS[@]}"; do if [ -d "$d" ]; then find "$d" -type f -name '*.json'; elif [ -f "$d" ]; then echo "$d"; fi; done | sort)
  [ "${#CLOSURE[@]}" -gt 10 ] || die "the closure of the daemon is empty - STOP"
  for p in "${CLOSURE[@]}"; do [ -n "${WANT[$p]:-}" ] && [ "${WANT[$p]}" = "$(git hash-object "$SRC/$p")" ] || die "closure: $p does not match the SHA $SHA - STOP"; done
  DEST="$SIGN_PREFIX/$SHA"
  run install -d -m 755 -o root -g root "$SIGN_PREFIX" "$DEST"
  for p in "${CLOSURE[@]}"; do run install -D -m 644 -o root -g root "$SRC/$p" "$DEST/$p"; done
  run ln -sfn "$DEST" "$SIGN_PREFIX/current"
  say "pinned copy of the daemon: ${#CLOSURE[@]} files → $DEST"
  run install -d -m 755 -o root -g root "$SIGN_ETC"
  if [ ! -s "$NEW_KEY" ]; then run install -m 400 -o "$SIGN_USER" -g "$SIGN_USER" "$OLD_KEY" "$NEW_KEY"; else run chown "$SIGN_USER:$SIGN_USER" "$NEW_KEY"; run chmod 400 "$NEW_KEY"; fi
  # The daemon reads the veto log of the Dispatcher through the group of the Dispatcher user (SupplementaryGroups); new lines are written by the Dispatcher with 0640.
  if [ -e "$VETO_LOG" ]; then run chmod 640 "$VETO_LOG"; fi
  # An inaccessible directory of the veto log = the daemon issues no code (fail closed) → check as the daemon user with the group of the Dispatcher user, otherwise STOP.
  VETO_DIR="$(dirname "$VETO_LOG")"
  if [ "$DRY" = 1 ]; then
    echo "  [dry-run] check: runuser -u $SIGN_USER -g $SIGN_USER -G $RUN_USER -- test -r/-x $VETO_DIR (and -r $VETO_LOG)"
  else
    say "veto log: $VETO_DIR $(stat -c '%U:%G %a' "$VETO_DIR" 2>/dev/null || echo 'missing')"
    runuser -u "$SIGN_USER" -g "$SIGN_USER" -G "$RUN_USER" -- test -r "$VETO_DIR" -a -x "$VETO_DIR" \
      || die "$SIGN_USER (group $RUN_USER) cannot enter $VETO_DIR - the daemon would issue no code; fix the group / mode of the directory - STOP"
    [ ! -e "$VETO_LOG" ] || runuser -u "$SIGN_USER" -g "$SIGN_USER" -G "$RUN_USER" -- test -r "$VETO_LOG" \
      || die "$SIGN_USER (group $RUN_USER) cannot read $VETO_LOG - STOP"
  fi
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
  for u in "${SIGN_UNITS[@]}"; do
    sed -e "s|@NODE@|$NODE_BIN|g" "$HERE/$u" > "$tmp/$u"
    run install -m 644 "$tmp/$u" "$UNIT_DIR/$u"
  done
  sctl daemon-reload
  sctl enable --now @UNIT_PREFIX@-recenzent-sign.socket
  sctl try-restart @UNIT_PREFIX@-recenzent-sign.service
  # Ping as the Dispatcher user: only after a reply with the public key may the old key leave $CONFIG_DIR.
  if [ "$DRY" = 1 ] || [ "$SYSTEMCTL" = 0 ]; then
    echo "  [dry-run] ping of the daemon as $RUN_USER, then rm -f $OLD_KEY"
  else
    out="$(TEAMWAIN_SIGN_SOCKET=@SIGN_SOCKET@ runuser -u "$RUN_USER" -- "$NODE_BIN" "$DEST/@SIGN_CLIENT_REL@" ping || true)"
    if [[ "$out" == *'"ok":true'* ]] && [[ "$out" == *'"pubKey":"'* ]]; then
      [ ! -e "$OLD_KEY" ] || rm -f "$OLD_KEY"
      say "✅ the daemon replied (${out:0:120}) - the old key $OLD_KEY was removed"
    else
      die "the daemon did not answer the ping (${out:0:120}) - the old key $OLD_KEY was kept, journalctl -u @UNIT_PREFIX@-recenzent-sign"
    fi
  fi
  say "done (--sign)."
  exit 0
fi
# ── --sign (end) ──

# ── installation ──
run install -d -m 755 -o root -g root "$PREFIX"
for p in "${FILES[@]}"; do run install -D -m 644 -o root -g root "$SRC/$p" "$PREFIX/$p"; done
# update.sh (verified above with deploy/server/dispatcher/*) - started by @UNIT_PREFIX@-dispatch-update.service as root.
run install -m 755 -o root -g root "$HERE/update.sh" "$PREFIX/update.sh"
# The usage measurement (verified above) - started by @UNIT_PREFIX@-dispatch-usage.service as the usage user.
run install -m 644 -o root -g root "$HERE/usage-probe.mjs" "$PREFIX/usage-probe.mjs"
[ "$DRY" = 1 ] || echo "$SHA" > "$PREFIX/SNAPSHOT_SHA"
# The mount point of the run state (BindPaths of the units): the project root is read-only for the service, the state directory is not.
run install -d -m 755 -o root -g root "$(dirname "$PREFIX/$STATE_REL")" "$PREFIX/$STATE_REL"
run install -d -m 750 -o root -g "$RUN_USER" "$CONFIG_DIR"
run install -d -m 750 -o root -g "$RUN_USER" "$CONFIG_DIR/routines"
if [ ! -e "$CONFIG_DIR/dispatch-mode" ]; then
  if [ "$DRY" = 1 ]; then echo "  [dry-run] shadow > $CONFIG_DIR/dispatch-mode"; else printf 'shadow\n' > "$CONFIG_DIR/dispatch-mode"; chown root:"$RUN_USER" "$CONFIG_DIR/dispatch-mode"; chmod 640 "$CONFIG_DIR/dispatch-mode"; fi
fi
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
for u in "${UNITS[@]}"; do
  sed -e "s|@NODE@|$NODE_BIN|g" "$HERE/$u" > "$tmp/$u"
  run install -m 644 "$tmp/$u" "$UNIT_DIR/$u"
done
sctl daemon-reload
if [ "$DRY" = 0 ] && [ ! -s "$CONFIG_DIR/github-read-token" ]; then
  say "WARNING: $CONFIG_DIR/github-read-token is missing → the timer is NOT enabled (the read-only PAT, README step 1)."
else
  sctl enable --now @UNIT_PREFIX@-dispatch.timer
fi
# The bot only with the environment file of the notify channel (README § Token watch); without it the timer is not enabled.
if [ "$DRY" = 0 ] && [ ! -s "$CONFIG_DIR/dispatch.env" ]; then
  say "@UNIT_PREFIX@-dispatch-bot.timer is not enabled: $CONFIG_DIR/dispatch.env is missing (the notify credentials and the Routine ids, README)."
else
  sctl enable --now @UNIT_PREFIX@-dispatch-bot.timer
fi
# Automatic update (update.sh); switching off: `systemctl disable --now @UNIT_PREFIX@-dispatch-update.timer` (README).
if [ -e "$CONFIG_DIR/dispatch-update-off" ]; then
  say "@UNIT_PREFIX@-dispatch-update.timer is not enabled: $CONFIG_DIR/dispatch-update-off exists (permanent switch-off, README § Automatic update)."
else
  sctl enable --now @UNIT_PREFIX@-dispatch-update.timer
fi
# Usage measurement only with the usage user (the logged-in CLI); the file with the % is read by the Dispatcher.
if id "$USAGE_USER" >/dev/null 2>&1; then
  run install -d -m 755 -o "$USAGE_USER" -g "$USAGE_USER" "$USAGE_DIR"
  sctl enable --now @UNIT_PREFIX@-dispatch-usage.timer
else
  say "@UNIT_PREFIX@-dispatch-usage.timer is not enabled: user $USAGE_USER does not exist (usage only by hand: /limit NN)."
fi
say "done (mode: $(cat "$CONFIG_DIR/dispatch-mode" 2>/dev/null || echo 'shadow (file missing)'))"
