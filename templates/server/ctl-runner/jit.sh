#!/usr/bin/env bash
#
# deploy/server/ctl-runner/jit.sh — životní cyklus JEDNOHO jobu runneru @CTL_LABEL@ (WEB-007). Volá ho @UNIT_PREFIX@-ctl-runner.service:
#
#   prepare  (ExecStartPre=+, root)  čistý adresář $TEAMWAIN_CTL_STATE/run, čerstvá kopie runneru, JIT konfigurace z GitHub API
#   run      (ExecStart, @CTL_USER@)       ./run.sh (konfigurace v ACTIONS_RUNNER_INPUT_JITCONFIG) → runner vezme právě jeden job a skončí
#   cleanup  (ExecStopPost=+, root)   odregistrovat runner (když ještě visí) a smazat $TEAMWAIN_CTL_STATE/run
#
# Restart=always v jednotce = po každém jobu nový čistý runner (ephemeral runner).
# Token s Administration: write (generate-jitconfig) čte JEN prepare/cleanup pod rootem; @CTL_USER@ ho nikdy nevidí.
# Token jde do curl přes stdin (-K -), ne v argumentech (hidepid, ProtectProc).
set -euo pipefail

PREFIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STATE="${TEAMWAIN_CTL_STATE:-@CTL_STATE@}"
CONFIG="${TEAMWAIN_CTL_CONFIG:-@CTL_CONFIG@}"
REPO="${TEAMWAIN_CTL_REPO:-@CTL_REPO@}"
RUN_USER="${TEAMWAIN_CTL_USER:-@CTL_USER@}"
API="${TEAMWAIN_CTL_API:-https://api.github.com}"
LABELS='@CTL_LABELS_JSON@'
RUN="$STATE/run"
TOKEN_FILE="$CONFIG/factory-token"
ID_FILE="$STATE/runner-id"

die() { echo "jit.sh: $*" >&2; exit 1; }

# Token bez VŠECH bílých znaků (prázdný řádek na začátku z `install /dev/stdin` rozbil hlavičku: curl 92 PROTOCOL_ERROR).
# Tvar se kontroluje, hodnota se nikdy nevypisuje (ani do chyby).
# POUCENI(#685): `local -; set +x` jako první řádek — při `bash -x` jinak token prosákne do stderr 4× (t=…, [[ =~ ]], printf, token=…).
read_token() {
  local -; set +x
  local t
  t="$(tr -d '[:space:]' < "$TOKEN_FILE")"
  [[ "$t" =~ ^github_pat_[A-Za-z0-9_]+$ ]] || die "$TOKEN_FILE nemá tvar github_pat_… (prázdný soubor, špatný token nebo cizí znaky)"
  printf '%s' "$t"
}

api() { # api <metoda> <cesta> [tělo] — token přes stdin, nikdy v argv; trasování vypnuté (token je v `token=` i v here-stringu)
  local -; set +x
  local method="$1" path="$2" body="${3:-}"
  local args=(-fsS --max-time 30 -K - -X "$method" -H 'Accept: application/vnd.github+json' -H 'X-GitHub-Api-Version: 2022-11-28')
  [ -n "$body" ] && args+=(-H 'Content-Type: application/json' --data "$body")
  local token; token="$(read_token)" || return 1
  curl "${args[@]}" "$API/repos/$REPO$path" <<<"header = \"Authorization: Bearer $token\""
}

case "${1:-}" in
  prepare)
    [ "$(id -u)" = 0 ] || die "prepare jen jako root (ExecStartPre=+)"
    [ -s "$TOKEN_FILE" ] || die "chybí $TOKEN_FILE (README, krok 2)"
    [ "$(stat -c '%U:%a' "$TOKEN_FILE")" = "root:600" ] || die "$TOKEN_FILE musí být root:root 600"
    [ -x "$PREFIX/runner/run.sh" ] || die "chybí runner v $PREFIX/runner (install.sh --runner-tarball)"
    rm -rf -- "$RUN" "$ID_FILE"
    install -d -m 700 -o "$RUN_USER" -g "$RUN_USER" "$RUN" "$RUN/home" "$RUN/tmp"
    cp -a "$PREFIX/runner/." "$RUN/runner/"
    chown -R "$RUN_USER:$RUN_USER" "$RUN/runner"
    name="@CTL_LABEL@-$(date -u +%Y%m%d-%H%M%S)-$$"
    resp="$(api POST /actions/runners/generate-jitconfig \
      "{\"name\":\"$name\",\"runner_group_id\":1,\"labels\":$LABELS,\"work_folder\":\"_work\"}")" \
      || die "generate-jitconfig selhal (token, síť, oprávnění Administration: write)"
    printf '%s' "$resp" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["runner"]["id"])' > "$ID_FILE"
    chmod 600 "$ID_FILE"
    ( umask 077; printf '%s' "$resp" | python3 -c 'import json,sys; print(json.load(sys.stdin)["encoded_jit_config"])' > "$RUN/jit" )
    chown "$RUN_USER:$RUN_USER" "$RUN/jit"
    echo "jit.sh: runner $name (id $(<"$ID_FILE")) připraven"
    ;;
  run)
    # POUCENI(#1228): konfigurace jen v prostředí, nikdy v argv — `ps` / /proc/<pid>/cmdline vidí ostatní uživatelé, environ jen @CTL_USER@ a root
    # Runner proměnnou po načtení odstraní ze svého prostředí; set +x, aby cfg neprosákla pod `bash -x`.
    set +x
    [ "$(id -un)" = "$RUN_USER" ] || die "run jen jako $RUN_USER"
    [ -s "$RUN/jit" ] || die "chybí JIT konfigurace (prepare neproběhl)"
    cfg="$(<"$RUN/jit")"
    rm -f -- "$RUN/jit"
    [ -n "$cfg" ] || die "prázdná JIT konfigurace"
    cd "$RUN/runner"
    export HOME="$RUN/home" TMPDIR="$RUN/tmp"
    export ACTIONS_RUNNER_HOOK_JOB_STARTED="$PREFIX/hook-job-started.sh"
    export ACTIONS_RUNNER_INPUT_JITCONFIG="$cfg"
    unset cfg
    exec ./run.sh
    ;;
  cleanup)
    [ "$(id -u)" = 0 ] || die "cleanup jen jako root (ExecStopPost=+)"
    if [ -s "$ID_FILE" ] && [ -s "$TOKEN_FILE" ]; then
      # JIT runner se po jobu odregistruje sám; tohle uklidí runner zastavený bez jobu (404 = už pryč, v pořádku).
      api DELETE "/actions/runners/$(<"$ID_FILE")" >/dev/null 2>&1 || true
    fi
    rm -rf -- "$RUN" "$ID_FILE"
    ;;
  *)
    die "použití: jit.sh prepare|run|cleanup"
    ;;
esac
