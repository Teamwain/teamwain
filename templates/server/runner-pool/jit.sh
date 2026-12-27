#!/usr/bin/env bash
#
# deploy/server/runner-pool/jit.sh — one job of the floating runner pool (SRV-RUNNER-POOL-2, #1570). Pattern: deploy/server/ctl-runner/jit.sh.
# Called by pool.mjs (root) — never by hand on a busy server:
#
#   prepare <slot> <repo> <labels-json>   (root)          new system user @JOB_USER@-<slot> (no shell, no sudo, only group @JOB_USER@), one-shot dir,
#                                                         fresh runner copy, egress jump into the fixed-runner egress chains for that uid, JIT config from the API
#   run <slot>                            (@JOB_USER@-<slot>)   started by `systemd-run --slice=@SLICE@` (pool.mjs): ./run.sh takes exactly one job
#   cleanup <slot>                        (root)          deregister the runner, kill leftovers, drop egress jumps, delete dir, user and its cron/at
#
# Token (Administration: write on the factory repos only) lives in $CONFIG/factory-token (root:600). Only prepare/cleanup read it, it goes to curl
# on stdin (-K -), never in argv or in the runner's environment. The job user can never read $CONFIG (700 root + InaccessiblePaths in the unit).
set -euo pipefail

PREFIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE="${TEAMWAIN_POOL_STATE:-@POOL_STATE@}"
CONFIG="${TEAMWAIN_POOL_CONFIG:-@POOL_CONFIG@}"
API="${TEAMWAIN_POOL_API:-https://api.github.com}"
RUNTIME="${TEAMWAIN_POOL_RUNTIME:-@RUNTIME_DIR@}"
GROUP=@JOB_USER@
TOKEN_FILE="$CONFIG/factory-token"
# Factory repos only (no wider token scope). Labels the pool may register; the control and deploy labels never.
REPO_RE='@REPO_RE@'
LABEL_RE='^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'
DENIED_LABELS=" @DENIED_LABELS@ "
# Groups a job user must never be in (root rights, docker = root, logs, other runners' homes).
FORBIDDEN_GROUPS=(sudo admin wheel docker lxd adm systemd-journal @FORBIDDEN_GROUPS@)

die() { echo "jit.sh: $*" >&2; exit 1; }

slot_ok() { [[ "${1:-}" =~ ^[a-z0-9]{4,20}$ ]] || die "invalid slot id"; }

# POUCENI(#685): `local -; set +x` first — under `bash -x` the token would leak to stderr (t=…, [[ =~ ]], printf).
read_token() {
  local -; set +x
  local t
  t="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  [[ "$t" =~ ^github_pat_[A-Za-z0-9_]+$ ]] || die "$TOKEN_FILE is not a github_pat_… token (value never printed)"
  printf '%s' "$t"
}

api() { # api <repo> <method> <path> [body] — token on stdin only, never in argv
  local -; set +x
  local repo="$1" method="$2" path="$3" body="${4:-}"
  local args=(-fsS --max-time 30 -K - -X "$method" -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' --data "$body")
  local token; token="$(read_token)" || return 1
  curl "${args[@]}" "$API/repos/$repo$path" <<<"header = \"Authorization: Bearer $token\""
}

fw() { # fw add|del <uid> — job uid goes through exactly the fixed-runner egress chains (@FIREWALL_UNIT@-apply matches by uid-owner)
  local op="$1" uid="$2" t c
  for t in "iptables filter @CHAIN_OUT@" "iptables nat @CHAIN_NAT@" "ip6tables filter @CHAIN_OUT6@"; do
    set -- $t
    if [ "$op" = add ]; then
      "$1" -w -t "$2" -n -L "$3" >/dev/null 2>&1 || die "egress chain $3 ($1 $2) missing — @FIREWALL_UNIT@ not running, refusing (fail closed)"
      "$1" -w -t "$2" -C OUTPUT -m owner --uid-owner "$uid" -j "$3" 2>/dev/null || "$1" -w -t "$2" -I OUTPUT 1 -m owner --uid-owner "$uid" -j "$3"
    else
      c=0; while "$1" -w -t "$2" -D OUTPUT -m owner --uid-owner "$uid" -j "$3" 2>/dev/null; do c=$((c+1)); [ "$c" -lt 20 ] || break; done
    fi
  done
}

cleanup_slot() { # idempotent; safe on a half-prepared slot
  local slot="$1" user="@JOB_USER@-$1" job="$STATE/jobs/$1" idf="$STATE/ids/$1" repof="$STATE/ids/$1.repo" uid=""
  uid="$(id -u "$user" 2>/dev/null || true)"
  if [ -s "$idf" ] && [ -s "$repof" ] && [ -s "$TOKEN_FILE" ]; then
    # JIT runners deregister themselves after the job; this removes one stopped before taking a job (404 = already gone).
    api "$(<"$repof")" DELETE "/actions/runners/$(<"$idf")" >/dev/null 2>&1 || true
  fi
  if [ -n "$uid" ]; then
    pkill -KILL -u "$uid" 2>/dev/null || true
    loginctl disable-linger "$user" 2>/dev/null || true
    loginctl terminate-user "$user" 2>/dev/null || true
    fw del "$uid" || true
  fi
  # Persistence between jobs: crontab / at jobs / linger of this user (the unit blocks them, this is the second lock).
  rm -f -- "/var/spool/cron/crontabs/$user" "/var/lib/systemd/linger/$user" 2>/dev/null || true
  [ -z "$uid" ] || find /var/spool/cron/atjobs /dev/shm -maxdepth 1 -user "$uid" -delete 2>/dev/null || true
  rm -rf -- "$job" "$idf" "$repof"
  if id "$user" >/dev/null 2>&1; then userdel "$user" 2>/dev/null || die "userdel $user failed"; fi
}

case "${1:-}" in
  prepare)
    [ "$(id -u)" = 0 ] || die "prepare only as root (pool.mjs)"
    slot_ok "${2:-}"; SLOT="$2"; REPO="${3:-}"; LABELS="${4:-}"
    [[ "$REPO" =~ $REPO_RE ]] || die "repo not in the factory allow-list"
    [ -s "$TOKEN_FILE" ] || die "missing $TOKEN_FILE (README step 2)"
    [ "$(stat -c '%U:%a' "$TOKEN_FILE")" = "root:600" ] || die "$TOKEN_FILE must be root:root 600"
    [ "$(stat -c '%U:%a' "$CONFIG")" = "root:700" ] || die "$CONFIG must be root 700"
    [ -x "$PREFIX/runner/run.sh" ] || die "missing runner in $PREFIX/runner (install.sh --runner-tarball)"
    getent group "$GROUP" >/dev/null || die "group $GROUP missing (install.sh)"
    LABEL_LIST="$(printf '%s' "$LABELS" | python3 -c 'import json,sys; a=json.load(sys.stdin); assert isinstance(a,list) and a and all(isinstance(x,str) for x in a); print("\n".join(a))')" \
      || die "labels must be a non-empty JSON array of strings"
    while IFS= read -r l; do
      [[ "$l" =~ $LABEL_RE ]] || die "invalid label"
      case "$DENIED_LABELS" in *" $l "*) die "label $l is never served by the pool";; esac
    done <<<"$LABEL_LIST"
    USER_NAME="@JOB_USER@-$SLOT"; JOB="$STATE/jobs/$SLOT"
    id "$USER_NAME" >/dev/null 2>&1 && die "user $USER_NAME already exists (slot reused?)"
    # Any failure below leaves nothing behind: user, dir, firewall jump and runner registration are rolled back.
    trap 'cleanup_slot "$SLOT"' EXIT
    useradd --system --no-create-home --home-dir "$JOB/home" --gid "$GROUP" --no-user-group --shell /usr/sbin/nologin "$USER_NAME"
    UID_JOB="$(id -u "$USER_NAME")"
    [ "$UID_JOB" != 0 ] || die "uid 0"
    groups=" $(id -nG "$USER_NAME") "
    [ "$groups" = " $GROUP " ] || die "$USER_NAME has extra groups:$groups"
    for g in "${FORBIDDEN_GROUPS[@]}"; do case "$groups" in *" $g "*) die "$USER_NAME is in group $g";; esac; done
    if [ -e "/etc/sudoers.d/$USER_NAME" ] || grep -qsE "^[[:space:]]*(@JOB_USER@|%$GROUP)" /etc/sudoers /etc/sudoers.d/*; then die "sudoers entry for job users"; fi
    fw add "$UID_JOB"
    # POUCENI(#2051): the .NET runner needs read (r) on every parent dir up to $JOB/runner; 711 = runner exits
    # without taking the job. Only slot names become listable; $JOB stays 700 owned by the job user.
    install -d -m 755 -o root -g root "$STATE/jobs"
    install -d -m 700 -o root -g root "$STATE/ids"
    install -d -m 700 -o "$USER_NAME" -g "$GROUP" "$JOB" "$JOB/home" "$JOB/tmp"
    cp -a "$PREFIX/runner/." "$JOB/runner/"
    chown -R "$USER_NAME:$GROUP" "$JOB/runner"
    # Runtime env/path of the fixed runner (root-owned canonical copies), read-only for the job.
    for pair in "runner.env:.env" "runner.path:.path"; do
      src="$RUNTIME/${pair%%:*}"; [ -f "$src" ] || continue
      install -m 644 -o root -g root "$src" "$JOB/runner/${pair##*:}"
    done
    name="@UNIT_PREFIX@-pool-$SLOT"
    labels_json="$(printf '%s' "$LABELS" | python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)))')"
    printf '%s' "$REPO" > "$STATE/ids/$SLOT.repo"
    resp="$(api "$REPO" POST /actions/runners/generate-jitconfig \
      "{\"name\":\"$name\",\"runner_group_id\":1,\"labels\":$labels_json,\"work_folder\":\"_work\"}")" \
      || die "generate-jitconfig failed (token, network, Administration: write)"
    ( umask 077; printf '%s' "$resp" | python3 -c 'import json,sys; print(json.load(sys.stdin)["runner"]["id"])' > "$STATE/ids/$SLOT" )
    ( umask 077; printf '%s' "$resp" | python3 -c 'import json,sys; print(json.load(sys.stdin)["encoded_jit_config"])' > "$JOB/jit" )
    unset resp
    chown "$USER_NAME:$GROUP" "$JOB/jit"
    trap - EXIT
    echo "jit.sh: slot $SLOT runner $name (uid $UID_JOB) ready"
    ;;
  run)
    # POUCENI(#1228): JIT config only in the environment, never argv (`ps` is world-readable); set +x so it never hits stderr.
    set +x
    slot_ok "${2:-}"; SLOT="$2"; JOB="$STATE/jobs/$SLOT"
    [ "$(id -un)" = "@JOB_USER@-$SLOT" ] || die "run only as @JOB_USER@-$SLOT"
    [ -s "$JOB/jit" ] || die "missing JIT config (prepare did not run)"
    cfg="$(<"$JOB/jit")"
    rm -f -- "$JOB/jit"
    [ -n "$cfg" ] || die "empty JIT config"
    cd "$JOB/runner"
    export HOME="$JOB/home" TMPDIR="$JOB/tmp"
    export ACTIONS_RUNNER_INPUT_JITCONFIG="$cfg"
    unset cfg
    exec ./run.sh
    ;;
  cleanup)
    [ "$(id -u)" = 0 ] || die "cleanup only as root (pool.mjs)"
    slot_ok "${2:-}"
    cleanup_slot "$2"
    echo "jit.sh: slot $2 cleaned"
    ;;
  *)
    die "usage: jit.sh prepare <slot> <repo> <labels-json> | run <slot> | cleanup <slot>"
    ;;
esac
