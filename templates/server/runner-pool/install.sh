#!/usr/bin/env bash
#
# deploy/server/runner-pool/install.sh — idempotent install of @UNIT_PREFIX@-runner-pool (floating one-shot runners).
# Shared server (other services may run on it): touches ONLY group @JOB_USER@, unit @UNIT_PREFIX@-runner-pool.service and $PREFIX, $STATE, $CONFIG.
# Fixed runners, the deploy user, the control runner user and the repository variables of the runners stay untouched.
#
#   sudo ./install.sh --sha <master SHA> --expected <file> --runner-tarball <actions-runner-linux-arm64-*.tar.gz> --runner-sha256 <hex> [--dry-run]
#   sudo ./install.sh --sha <master SHA> --expected <file> [--dry-run]       update (runner already in $PREFIX/runner)
#   sudo ./install.sh --uninstall [--dry-run]                                 removal (token in $CONFIG stays)
#
# Source = root-owned directory with master paths (runbook 36 § 3a pattern). --expected = output of
#   git ls-tree -r <SHA> -- deploy/server/runner-pool
# every file of deploy/server/runner-pool must have the same git blob id (`git hash-object`), otherwise STOP and nothing is installed.
# Options: --prefix DIR (@POOL_PREFIX@) --state-dir DIR (@POOL_STATE@) --config-dir DIR (@POOL_CONFIG@)
#          --unit-dir DIR (/etc/systemd/system) --node PATH (absolute node ≥ 20) --no-systemctl --dry-run
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$HERE/../../.." && pwd)"
PREFIX=@POOL_PREFIX@
STATE=@POOL_STATE@
CONFIG=@POOL_CONFIG@
UNIT_DIR=/etc/systemd/system
UNIT=@UNIT_PREFIX@-runner-pool.service
GROUP=@JOB_USER@
NODE_BIN=""; SHA=""; EXPECTED=""; TARBALL=""; SHA256=""
DRY=0; UNINSTALL=0; SYSTEMCTL=1
FILES=(decide.mjs jit.sh pool.mjs pool-github.mjs pool.config.json)

die() { echo "install.sh: $*" >&2; exit 1; }
say() { echo "install.sh: $*"; }
run() { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else "$@"; fi; }
sctl() { if [ "$SYSTEMCTL" = 1 ]; then run systemctl "$@"; else echo "  [no systemctl] systemctl $*"; fi; }

while [ $# -gt 0 ]; do
  case "$1" in
    --sha) SHA="${2:-}"; shift 2 ;;
    --expected) EXPECTED="${2:-}"; shift 2 ;;
    --runner-tarball) TARBALL="${2:-}"; shift 2 ;;
    --runner-sha256) SHA256="${2:-}"; shift 2 ;;
    --prefix) PREFIX="${2:-}"; shift 2 ;;
    --state-dir) STATE="${2:-}"; shift 2 ;;
    --config-dir) CONFIG="${2:-}"; shift 2 ;;
    --unit-dir) UNIT_DIR="${2:-}"; shift 2 ;;
    --node) NODE_BIN="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --no-systemctl) SYSTEMCTL=0; shift ;;
    -h|--help) sed -n '2,16p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "unknown option: $1 (see --help)" ;;
  esac
done

for v in "$PREFIX" "$STATE" "$CONFIG" "$UNIT_DIR"; do
  [[ "$v" =~ ^/[A-Za-z0-9_./-]+$ ]] || die "path not allowed: $v"
  [ "$v" != / ] || die "path must not be /"
done
case "$STATE" in /hom[e]/*|/root*) die "--state-dir must not be under /home or /root";; esac
[ -z "$SHA256" ] || [[ "$SHA256" =~ ^[0-9a-f]{64}$ ]] || die "--runner-sha256 must be 64 hex chars"
[ -z "$TARBALL" ] || [ -n "$SHA256" ] || die "--runner-tarball without --runner-sha256"
if [ "$DRY" = 0 ] && [ "$(id -u)" != 0 ]; then die "run with sudo (or --dry-run)"; fi

# ── uninstall ──
if [ "$UNINSTALL" = 1 ]; then
  say "uninstall ($UNIT, $PREFIX, $STATE; running @UNIT_PREFIX@-pool-* units are stopped and cleaned first)"
  sctl disable --now "$UNIT" || true
  if [ -x "$PREFIX/jit.sh" ]; then
    for u in $(getent passwd | sed -n 's/^@JOB_USER@-\([a-z0-9]*\):.*/\1/p'); do
      sctl stop "@UNIT_PREFIX@-pool-$u.service" || true
      run "$PREFIX/jit.sh" cleanup "$u" || true
    done
  fi
  [ -e "$UNIT_DIR/$UNIT" ] && run rm -f "$UNIT_DIR/$UNIT"
  sctl daemon-reload
  [ -d "$PREFIX" ] && run rm -rf -- "$PREFIX"
  [ -d "$STATE" ] && run rm -rf -- "$STATE"
  say "done. Left: $CONFIG/factory-token (delete by hand and revoke the PAT) and group $GROUP (sudo groupdel $GROUP)."
  exit 0
fi

# ── verify the snapshot against master ──
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || die "missing --sha <40-char master SHA>"
[ -f "$EXPECTED" ] || die "missing --expected <output of git ls-tree -r $SHA -- deploy/server/runner-pool>"
command -v git >/dev/null || die "git missing (needed only for git hash-object)"
src_owner="$(stat -c %U "$SRC")"; [ "$DRY" = 1 ] || [ "$src_owner" = root ] || die "source $SRC is not owned by root ($src_owner)"
declare -A WANT=()
while IFS=$'\t' read -r meta path; do
  set -- $meta
  [ "${2:-}" = blob ] || continue
  WANT["$path"]="$3"
done < "$EXPECTED"
bad=0
while IFS= read -r p; do
  want="${WANT[$p]:-}"; got="$(git hash-object "$SRC/$p")"
  if [ -z "$want" ]; then echo "  NOT IN MASTER $SHA: $p"; bad=1; elif [ "$want" != "$got" ]; then echo "  MISMATCH: $p"; bad=1; fi
done < <(cd "$SRC" && find deploy/server/runner-pool -type f | sort)
[ "$bad" = 0 ] || die "snapshot does not match $SHA — STOP, nothing installed"
say "snapshot deploy/server/runner-pool verified against $SHA"

[ -n "$NODE_BIN" ] || NODE_BIN="$(command -v node || true)"
[[ "$NODE_BIN" =~ ^/[A-Za-z0-9_./+-]+$ ]] && [ -x "$NODE_BIN" ] || die "node not found or not absolute (--node)"
[ "$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')" -ge 20 ] || die "node too old, need ≥ 20"
case "$NODE_BIN" in /hom[e]/*) die "node must not live under /home (writable by a runner user): $NODE_BIN";; esac

# ── group @JOB_USER@: job users' only group; must not hold sudo rights ──
if getent group "$GROUP" >/dev/null; then say "group $GROUP exists"; else run groupadd --system "$GROUP"; fi
if grep -qsE "^[[:space:]]*%$GROUP" /etc/sudoers /etc/sudoers.d/*; then die "sudoers grants group $GROUP — remove it"; fi

# ── files ──
changed=0
put() { if [ -f "$2" ] && cmp -s "$1" "$2"; then echo "  unchanged: $2"; else run install -o root -g root -m "$3" "$1" "$2"; changed=1; fi; }
run install -d -o root -g root -m 755 "$PREFIX"
# POUCENI(#2051): the .NET runner needs read (r) on every parent dir of its work dir; 711 = runner exits
# without taking the job (pool spawned 294× in 24 h). Slot dirs, ids and config stay 700 — isolation unchanged.
run install -d -o root -g root -m 755 "$STATE" "$STATE/jobs"
run install -d -o root -g root -m 700 "$CONFIG" "$STATE/ids"
put "$HERE/jit.sh" "$PREFIX/jit.sh" 755
put "$HERE/pool.mjs" "$PREFIX/pool.mjs" 644
put "$HERE/decide.mjs" "$PREFIX/decide.mjs" 644
put "$HERE/pool-github.mjs" "$PREFIX/pool-github.mjs" 644
put "$HERE/pool.config.json" "$PREFIX/pool.config.json" 644
[ -f "$CONFIG/pool.config.json" ] && say "NOTE: $CONFIG/pool.config.json overrides $PREFIX/pool.config.json (mode lives there)"

if [ -n "$TARBALL" ]; then
  [ -f "$TARBALL" ] || die "tarball not found: $TARBALL"
  got="$(sha256sum "$TARBALL" | cut -d' ' -f1)"
  [ "$got" = "$SHA256" ] || die "sha256 mismatch: $got ≠ $SHA256"
  if [ -f "$PREFIX/runner/.tarball-sha256" ] && [ "$(cat "$PREFIX/runner/.tarball-sha256")" = "$SHA256" ]; then
    echo "  unchanged: $PREFIX/runner ($SHA256)"
  else
    run rm -rf -- "$PREFIX/runner"
    run install -d -o root -g root -m 755 "$PREFIX/runner"
    run tar -xzf "$TARBALL" -C "$PREFIX/runner" --no-same-owner
    run chown -R root:root "$PREFIX/runner"
    if [ "$DRY" = 1 ]; then echo "  [dry-run] write $PREFIX/runner/.tarball-sha256"; else echo "$SHA256" > "$PREFIX/runner/.tarball-sha256"; fi
    changed=1
  fi
elif [ ! -x "$PREFIX/runner/run.sh" ]; then
  [ "$DRY" = 1 ] && say "WARNING: $PREFIX/runner missing — a real install needs --runner-tarball and --runner-sha256" \
                 || die "$PREFIX/runner missing: --runner-tarball <archive> --runner-sha256 <hex>"
fi

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
sed -e "s|@PREFIX@|$PREFIX|g" -e "s|@STATE@|$STATE|g" -e "s|@CONFIG@|$CONFIG|g" -e "s|@NODE@|$NODE_BIN|g" "$HERE/$UNIT" > "$tmp/$UNIT"
grep -q '@[A-Z_]*@' "$tmp/$UNIT" && die "unsubstituted placeholder left in $UNIT"
put "$tmp/$UNIT" "$UNIT_DIR/$UNIT" 644
sctl daemon-reload

TOKEN_FILE="$CONFIG/factory-token"
if [ "$DRY" = 0 ] && [ ! -s "$TOKEN_FILE" ]; then
  say "WARNING: $TOKEN_FILE missing → $UNIT NOT enabled. Store the token (README step 2) and run install.sh again."
else
  # Restart is safe: running job units are separate and get adopted (pool.mjs reconcileOrphans).
  sctl enable "$UNIT"
  sctl restart "$UNIT"
fi
if [ "$DRY" = 1 ]; then say "dry-run: nothing changed."; elif [ "$changed" = 1 ]; then say "done (files updated)."; else say "done (already up to date)."; fi
