#!/usr/bin/env bash
#
# deploy/server/ctl-runner/install.sh — idempotentní instalace runneru @CTL_LABEL@ (WEB-007, řídicí joby release trainu).
# Sdílený server (běží na něm i jiné služby): sahá JEN na uživatele @CTL_USER@, jednotku @UNIT_PREFIX@-ctl-runner.service a složky $PREFIX, $STATE, $CONFIG.
#
#   sudo ./install.sh --runner-tarball <actions-runner-linux-arm64-*.tar.gz> --runner-sha256 <hex> [--dry-run]
#   sudo ./install.sh [--dry-run]                     opakování (runner už je v $PREFIX/runner)
#   sudo ./install.sh --uninstall [--dry-run]         odinstalace (token v $CONFIG a uživatel @CTL_USER@ zůstanou)
#
# Uživatel je VŽDY @CTL_USER@ (systémový, bez shellu, bez sudo, bez dockeru, v žádné cizí skupině). Ne uživatel pevných runnerů s kódem z PR a ne uživatel nasazení.
# Volby: --prefix DIR (výchozí @CTL_PREFIX@)  --state-dir DIR (@CTL_STATE@)  --config-dir DIR (@CTL_CONFIG@)
#        --unit-dir DIR (/etc/systemd/system)  --tools-path DIR (@TOOLS_DIR@; node, gh a git musí být v PATH jednotky)
#        --no-systemctl (jen soubory, bez daemon-reload/enable)  --dry-run (jen vypíše, co by udělal; nic nemění)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RUN_USER=@CTL_USER@
PREFIX=@CTL_PREFIX@
STATE=@CTL_STATE@
CONFIG=@CTL_CONFIG@
UNIT_DIR=/etc/systemd/system
TOOLS_PATH=@TOOLS_DIR@
TARBALL=""
SHA256=""
DRY=0
UNINSTALL=0
SYSTEMCTL=1
UNIT=@UNIT_PREFIX@-ctl-runner.service
# Skupiny, ve kterých @CTL_USER@ být nesmí (root práva, docker = root, čtení logů, cizí runnery).
FORBIDDEN_GROUPS=(sudo admin wheel docker lxd adm systemd-journal @FORBIDDEN_GROUPS@)

die() { echo "install.sh: $*" >&2; exit 1; }
say() { echo "install.sh: $*"; }
run() { if [ "$DRY" = 1 ]; then echo "  [dry-run] $*"; else "$@"; fi; }
sctl() { if [ "$SYSTEMCTL" = 1 ]; then run systemctl "$@"; else echo "  [bez systemctl] systemctl $*"; fi; }

while [ $# -gt 0 ]; do
  case "$1" in
    --runner-tarball) TARBALL="${2:-}"; shift 2 ;;
    --runner-sha256) SHA256="${2:-}"; shift 2 ;;
    --prefix) PREFIX="${2:-}"; shift 2 ;;
    --state-dir) STATE="${2:-}"; shift 2 ;;
    --config-dir) CONFIG="${2:-}"; shift 2 ;;
    --unit-dir) UNIT_DIR="${2:-}"; shift 2 ;;
    --tools-path) TOOLS_PATH="${2:-}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --no-systemctl) SYSTEMCTL=0; shift ;;
    -h|--help) sed -n '2,14p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) die "neznámá volba: $1 (viz --help)" ;;
  esac
done

# Hodnoty jdou do unit souboru (sed) a do cest → jen bezpečné znaky, nikdy /.
for v in "$PREFIX" "$STATE" "$CONFIG" "$UNIT_DIR" "$TOOLS_PATH"; do
  [[ "$v" =~ ^/[A-Za-z0-9_./-]+$ ]] || die "nepovolená cesta: $v"
  [ "$v" != / ] || die "cesta nesmí být /"
done
case "$STATE" in /hom[e]/*|/root*) die "--state-dir nesmí být v /home ani /root (ProtectHome=yes by ho jednotce skryl)";; esac
[ -z "$SHA256" ] || [[ "$SHA256" =~ ^[0-9a-f]{64}$ ]] || die "--runner-sha256 musí být 64 hex znaků"
[ -z "$TARBALL" ] || [ -n "$SHA256" ] || die "--runner-tarball bez --runner-sha256 (kontrolní součet z release stránky actions/runner)"

if [ "$DRY" = 0 ] && [ "$(id -u)" != 0 ]; then die "spusť přes sudo (nebo použij --dry-run)"; fi

# ── odinstalace ─────────────────────────────────────────────────────────────────────────────────────
if [ "$UNINSTALL" = 1 ]; then
  say "odinstalace (jen $UNIT a soubory v $PREFIX a $STATE)"
  sctl disable --now "$UNIT"
  [ -e "$UNIT_DIR/$UNIT" ] && run rm -f "$UNIT_DIR/$UNIT"
  sctl daemon-reload
  [ -d "$PREFIX" ] && run rm -rf -- "$PREFIX"
  [ -d "$STATE" ] && run rm -rf -- "$STATE"
  say "hotovo. Zůstalo: $CONFIG/factory-token (smaž ručně a zruš PAT na GitHubu) a uživatel $RUN_USER (sudo userdel $RUN_USER)."
  say "Workflowy s `runners.control` na self-hosted štítku bez runneru čekají ve frontě — štítek vrať na GitHub-hosted v `teamwain.config.json` (teamwain sync) PŘED odinstalací, případně smaž PŘED odinstalací (README § Rollback)."
  exit 0
fi

# ── uživatel @CTL_USER@ ──────────────────────────────────────────────────────────────────────────────────────
if id "$RUN_USER" >/dev/null 2>&1; then
  say "uživatel $RUN_USER existuje"
else
  run useradd --system --user-group --no-create-home --home-dir "$STATE" --shell /usr/sbin/nologin "$RUN_USER"
fi
if [ "$DRY" = 0 ] || id "$RUN_USER" >/dev/null 2>&1; then
  groups=" $(id -nG "$RUN_USER") "
  for g in "${FORBIDDEN_GROUPS[@]}"; do
    case "$groups" in *" $g "*) die "uživatel $RUN_USER je ve skupině $g — odeber ho (sudo gpasswd -d $RUN_USER $g). Nic dalšího se neinstalovalo.";; esac
  done
  [ "$(id -u "$RUN_USER")" != 0 ] || die "$RUN_USER má uid 0"
  if [ -e "/etc/sudoers.d/$RUN_USER" ] || grep -qsE "^[[:space:]]*$RUN_USER[[:space:]]" /etc/sudoers; then die "$RUN_USER má záznam v sudoers — odeber ho"; fi
fi

# ── soubory ─────────────────────────────────────────────────────────────────────────────────────────────
changed=0
put() { # put <zdroj> <cíl> <režim>
  if [ -f "$2" ] && cmp -s "$1" "$2"; then echo "  beze změny: $2"; else run install -o root -g root -m "$3" "$1" "$2"; changed=1; fi
}
run install -d -o root -g root -m 755 "$PREFIX" "$STATE"
run install -d -o root -g root -m 700 "$CONFIG"
put "$HERE/hook-job-started.sh" "$PREFIX/hook-job-started.sh" 755
put "$HERE/jit.sh" "$PREFIX/jit.sh" 755

# Runner: jen z ověřeného archivu (sha256 z https://github.com/actions/runner/releases). Stejný součet = beze změny.
if [ -n "$TARBALL" ]; then
  [ -f "$TARBALL" ] || die "archiv nenalezen: $TARBALL"
  got="$(sha256sum "$TARBALL" | cut -d' ' -f1)"
  [ "$got" = "$SHA256" ] || die "sha256 nesedí: $got ≠ $SHA256"
  if [ -f "$PREFIX/runner/.tarball-sha256" ] && [ "$(cat "$PREFIX/runner/.tarball-sha256")" = "$SHA256" ]; then
    echo "  beze změny: $PREFIX/runner ($SHA256)"
  else
    run rm -rf -- "$PREFIX/runner"
    run install -d -o root -g root -m 755 "$PREFIX/runner"
    run tar -xzf "$TARBALL" -C "$PREFIX/runner" --no-same-owner
    run chown -R root:root "$PREFIX/runner"
    if [ "$DRY" = 1 ]; then echo "  [dry-run] zapsat $PREFIX/runner/.tarball-sha256"; else echo "$SHA256" > "$PREFIX/runner/.tarball-sha256"; fi
    changed=1
  fi
elif [ ! -x "$PREFIX/runner/run.sh" ]; then
  [ "$DRY" = 1 ] && say "VAROVÁNÍ: $PREFIX/runner chybí — ostrá instalace potřebuje --runner-tarball a --runner-sha256" \
                 || die "$PREFIX/runner chybí: --runner-tarball <archiv> --runner-sha256 <hex>"
fi

# Unit: dosadit hodnoty do dočasného souboru a porovnat s nainstalovaným.
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
sed -e "s|@PREFIX@|$PREFIX|g" -e "s|@STATE@|$STATE|g" -e "s|@CONFIG@|$CONFIG|g" -e "s|@TOOLS_PATH@|$TOOLS_PATH|g" \
  "$HERE/$UNIT" > "$tmp/$UNIT"
grep -q '@[A-Z_]*@' "$tmp/$UNIT" && die "v $UNIT zůstal nedosazený zástupný symbol"
put "$tmp/$UNIT" "$UNIT_DIR/$UNIT" 644
sctl daemon-reload

# Bez tokenu se jednotka nezapne (prepare by padal a StartLimit by ji zastavil).
TOKEN_FILE="$CONFIG/factory-token"
if [ "$DRY" = 0 ] && [ ! -s "$TOKEN_FILE" ]; then
  say "VAROVÁNÍ: $TOKEN_FILE chybí → $UNIT se NEZAPNE. Ulož token (README, krok 2) a spusť install.sh znovu."
else
  # Žádný restart: běžící job (třeba sloučení kapitána) se nepřerušuje. Nový hook, jit.sh i runner platí od dalšího jobu
  # (Restart=always = každý job nový start, prepare kopíruje runner znovu).
  sctl enable --now "$UNIT"
fi
if [ "$DRY" = 1 ]; then say "dry-run: nic se nezměnilo."; elif [ "$changed" = 1 ]; then say "hotovo (soubory aktualizovány)."; else say "hotovo (vše už bylo aktuální, beze změny)."; fi
