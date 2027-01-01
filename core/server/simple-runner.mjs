// core/server/simple-runner.mjs — T69c (#640): renders ONE bash script that installs a plain self-hosted GitHub Actions runner (CI only, no secrets).
// Pure: no I/O, no network. The human runs the script as root on the server. The registration token is never an argument: the script reads it with `read -rs`.
// T24g (#736): root never executes or reads anything from the runner directory (the runner user owns it, PR code runs as that user). Root writes the systemd unit itself.

import { githubAddresses } from '#core/github/host.mjs';

/** Single source of the roles (T69l): the CI runner (no secrets) and the separate deploy runner (holds the cloud login; PR code never runs on it). */
export const ROLES = Object.freeze({
  ci: Object.freeze({ label: 'teamwain-ci', user: 'twci', dir: 'actions-runner', script: 'install-runner.sh', mode: '0755' }),
  deploy: Object.freeze({ label: 'teamwain-deploy', user: 'twdeploy', dir: 'actions-runner-deploy', script: 'install-deploy-runner.sh', mode: '0700' }),
});

/** Single source of defaults. `label` / `user` are the defaults of the default role `ci`; other roles derive theirs from ROLES. */
export const DEFAULTS = Object.freeze({
  role: 'ci',
  label: ROLES.ci.label,
  user: ROLES.ci.user,
  ciUser: ROLES.ci.user,
  cpuWeight: 50,
  memoryMax: '2G',
  // Runner release: `src/runnerversion` on the default branch of actions/runner. The SHA-256 of the packages is published only in the release notes
  // (releaseNote.md in git holds placeholders), so there is NO default hash: the caller passes it (`--runner-sha256-x64|arm64`) and the script refuses to run without it.
  runnerVersion: '2.339.0',
});

/** systemd unit rules of actions/runner (src/Runner.Listener/Configuration/SystemdControlManager.cs + ServiceControlManager.cs). */
const UNIT_DIR = '/etc/systemd/system';
const UNIT_NAME_MAX = 150; // longer names get a random suffix upstream, so they cannot be derived

const RESERVED_USERS = new Set(['root']);
const RE = { repo: /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, label: /^[a-z0-9-]+$/, user: /^[a-z_][a-z0-9_-]*$/, memoryMax: /^\d+[MG]$/, version: /^\d+\.\d+\.\d+$/, sha: /^[0-9a-f]{64}$/ };

const hasToken = (label, t) => typeof label === 'string' && label.split('-').includes(t);

/** Role-specific script fragments. The `ci` ones are empty or the historical text, so the default script stays byte-identical. */
function fragments(o) {
  const r = ROLES[o.role];
  if (o.role === 'ci') return {
    intro: `Plain CI runner for ${o.repo}; CI without secrets only.`, sn: r.script, extra: '', guard: '', groupGuard: '', chmodHome: '', useradd: '', labelsFlag: '', mode: r.mode, uninstallNote: 'Also delete the repository variable CI_RUNS_ON.',
    tail: `say 'Runner installed. Now set the repository variable (Settings > Secrets and variables > Actions > Variables):'
say "  CI_RUNS_ON=[\\"self-hosted\\",\\"$LABEL\\"]"
say 'This script does not set it. Undo: sudo bash install-runner.sh --uninstall, then delete the variable.'`,
  };
  return {
    intro: `Separate DEPLOY runner for ${o.repo}; holds the cloud login. PR code must never run here (keep runners.gate on another label).`, sn: r.script,
    extra: `\nCI_USER='${o.ciUser}'`, mode: r.mode, uninstallNote: 'Also remove "deploy" from runners in teamwain.config.json.',
    guard: `
[ "$RUNNER_USER" != "$CI_USER" ] || die "the deploy user must differ from the CI user ($CI_USER)"`,
    groupGuard: `
if id "$CI_USER" >/dev/null 2>&1; then # the deploy user must not share the group of the CI user
  CI_GROUP="$(id -gn "$CI_USER")"
  if id -nG "$RUNNER_USER" 2>/dev/null | tr ' ' '\\n' | grep -qxF "$CI_GROUP"; then die "$RUNNER_USER is in the group $CI_GROUP of the CI user $CI_USER"; fi
fi`,
    chmodHome: `
if [ "$USER_EXISTS" = 1 ]; then say "Note: $RUNNER_USER already existed; its home $HOME_DIR was NOT changed. Make sure it is chmod 700 yourself."; else run chmod 700 "$HOME_DIR"; fi`, // never touch the rights of a pre-existing home
    useradd: ' -U', labelsFlag: '--no-default-labels ', // drops ALL defaults incl. self-hosted (actions/runner ConfigurationManager) → only the deploy label; a generic runs-on never lands here
    tail: `say 'Deploy runner installed (own user, own directory, own unit; home is chmod 700). Add to teamwain.config.json:'
say '  "runners": { "deploy": ["'"$LABEL"'"] }   (no self-hosted: --no-default-labels removed it)'
say 'CI runner user assumed: '"$CI_USER"' — pass --ci-user if yours differs.'
say 'Put this runner in a runner group limited to protected branches / an environment with rules; otherwise a PR with runs-on: '"$LABEL"' can still reach it.'
say 'runners.gate must stay a DIFFERENT label, otherwise doctor reports gate-runner-separate. Undo: sudo bash ${r.script} --uninstall.'`,
  };
}

/** Fill defaults; returns `{ options, errors }` (errors are English one-liners, empty when valid). */
export function validateOptions(input = {}) {
  const given = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  const errors = [];
  const bad = (k, why) => errors.push(`${k}: ${why}`);
  const roleOk = Object.hasOwn(ROLES, given.role ?? DEFAULTS.role);
  if (!roleOk) bad('role', `unknown role ${JSON.stringify(given.role)}; allowed: ${Object.keys(ROLES).join(', ')}`);
  const role = roleOk ? (given.role ?? DEFAULTS.role) : DEFAULTS.role;
  const o = { ...DEFAULTS, label: ROLES[role].label, user: ROLES[role].user, ...given, role };
  if (typeof o.repo !== 'string' || !RE.repo.test(o.repo)) bad('repo', 'expected owner/name');
  if (typeof o.label !== 'string' || !RE.label.test(o.label)) bad('label', 'expected [a-z0-9-]+');
  if (typeof o.user !== 'string' || !RE.user.test(o.user) || o.user.length > 32) bad('user', 'expected [a-z_][a-z0-9_-]* (max 32)');
  if (RESERVED_USERS.has(o.user)) bad('user', 'the runner must not run as root');
  if (role === 'deploy') {
    if (typeof o.ciUser !== 'string' || !RE.user.test(o.ciUser) || o.ciUser.length > 32) bad('ciUser', 'expected [a-z_][a-z0-9_-]* (max 32)'); // the CI role does not use it // the separation the script enforces: own user, own label, never the CI ones
    if (o.user === o.ciUser || o.user === ROLES.ci.user) bad('user', `the deploy runner needs its own user, not the CI user ${o.ciUser}`);
    if (hasToken(o.label, 'ci')) bad('label', 'a deploy label must not contain the CI token "ci"');
    if (!hasToken(o.label, 'deploy')) bad('label', 'a deploy label must contain the token "deploy" (the systemd unit name carries the role)');
  } else if (o.label === ROLES.deploy.label) bad('label', `the ${role} runner must not use the deploy runner label ${ROLES.deploy.label}`); // exact label only: older labels like ci-deploy-check stay valid
  if (typeof o.memoryMax !== 'string' || !RE.memoryMax.test(o.memoryMax)) bad('memoryMax', 'expected digits + M or G, e.g. 2G');
  const w = Number(o.cpuWeight);
  if (!Number.isInteger(w) || w < 1 || w > 10000) bad('cpuWeight', 'expected an integer 1..10000');
  o.cpuWeight = w;
  if (!RE.version.test(String(o.runnerVersion))) bad('runnerVersion', 'expected x.y.z');
  const sha256 = { x64: o.sha256?.x64, arm64: o.sha256?.arm64 };
  for (const [arch, h] of Object.entries(sha256)) if (h !== undefined && !RE.sha.test(h)) bad(`sha256.${arch}`, 'expected 64 lowercase hex characters');
  if (!sha256.x64 && !sha256.arm64) bad('sha256', 'at least one of --runner-sha256-x64 / --runner-sha256-arm64 is required (from the actions/runner release notes)');
  o.sha256 = sha256;
  return { options: o, errors };
}

/** @returns {string} the bash script. Throws on invalid options (call `validateOptions` first for messages). */
export function renderSimpleRunnerScript(input) {
  const { options: o, errors } = validateOptions(input);
  if (errors.length) throw new Error(`invalid options: ${errors.join('; ')}`);
  const v = o.runnerVersion;
  const f = fragments(o);
  return `#!/usr/bin/env bash
# Generated by \`teamwain server script\` (T69c). ${f.intro}
# Usage: sudo bash ${f.sn} [--dry-run | --uninstall]
set -euo pipefail

REPO='${o.repo}'
LABEL='${o.label}'
RUNNER_USER='${o.user}'${f.extra}
RUNNER_VERSION='${v}'
SHA256_X64='${o.sha256.x64 ?? ''}'
SHA256_ARM64='${o.sha256.arm64 ?? ''}'
CPU_WEIGHT='${o.cpuWeight}'
MEMORY_MAX='${o.memoryMax}'
HOME_DIR=''
DRY=0
MODE=install

say() { printf '%s\\n' "$*"; }
die() { printf 'ERROR: %s\\n' "$*" >&2; exit 1; }
run() { if [ "$DRY" = 1 ]; then say "[dry-run] $*"; else "$@"; fi; }
# Non-secret commands only: sudo logs its whole command line, so the token must never be part of it.
as_user() { if [ "$DRY" = 1 ]; then say "[dry-run] (as $RUNNER_USER) $*"; else sudo -u "$RUNNER_USER" -H bash -c "$*"; fi; }
# $1 = static bash snippet using "$T" (the token), "$1" runner dir, "$2" repo, "$3" label, "$4" runner name. The token travels on stdin (printf is a builtin: no argv, no log)
# and reaches config.sh only as the environment variable ACTIONS_RUNNER_INPUT_TOKEN (read by actions/runner src/Runner.Listener/CommandSettings.cs), never as an argument.
as_user_token() {
  if [ "$DRY" = 1 ]; then say "[dry-run] (as $RUNNER_USER, token on stdin) $1"; return 0; fi
  printf '%s\\n' "$TOKEN" | sudo -u "$RUNNER_USER" -H bash -c "read -r T; $1" _ "$RUNNER_DIR" "$REPO" "$LABEL" "$NAME"
}
read_token() {
  if [ "$DRY" = 1 ]; then TOKEN='<token>'; return 0; fi
  read -rs -p "$1" TOKEN; echo
  [ -n "$TOKEN" ] || die 'empty token'
  [[ "$TOKEN" =~ ^[A-Za-z0-9]+$ ]] || die 'unexpected token format (letters and digits only)'
}

for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --uninstall) MODE=uninstall ;;
    *) die "unknown argument: $a (the registration token is never an argument)" ;;
  esac
done

[ "$(id -u)" = 0 ] || die 'run as root (sudo bash ${f.sn})'
command -v sudo >/dev/null || die 'sudo is required (install it first, e.g. apt-get install sudo); nothing was changed'
[ "$(uname -s)" = Linux ] || die 'Linux only'
if [ "$DRY" = 0 ]; then [ -d /run/systemd/system ] || die 'systemd is required'; fi

USER_EXISTS=0
if id "$RUNNER_USER" >/dev/null 2>&1; then
  USER_EXISTS=1
  [ "$(id -u "$RUNNER_USER")" != 0 ] || die "refusing to use $RUNNER_USER: it has UID 0 (the runner must not run as root)"
  HOME_DIR="$(getent passwd "$RUNNER_USER" | cut -d: -f6)"
  [ -n "$HOME_DIR" ] || die "no home directory for $RUNNER_USER"
fi
if [ -z "$HOME_DIR" ]; then # a new user: useradd -m puts the home under the system default base (useradd -D)
  HOME_BASE="$(useradd -D 2>/dev/null | sed -n 's/^HOME=//p')"
  [ -n "$HOME_BASE" ] || die 'cannot read the default home base (useradd -D)'
  HOME_DIR="\${HOME_BASE%/}/$RUNNER_USER"
fi
# No trailing slash: the unit of an older install (svc.sh) holds the normalized pwd, and WorkingDirectory is compared exactly.
HOME_DIR="\${HOME_DIR%"\${HOME_DIR##*[!/]}"}"
RUNNER_DIR="$HOME_DIR/${ROLES[o.role].dir}"
NAME="$(hostname)-$LABEL"
# Same name as actions/runner's svc.sh: actions.runner.<owner-repo>.<runner name>.service, spaces -> _. Derived here, never read from the runner directory.
UNIT="actions.runner.\${REPO//\\//-}.$NAME.service"
UNIT="\${UNIT// /_}"
[[ "$UNIT" =~ ^[A-Za-z0-9._-]+$ ]] || die "unexpected characters in the unit name: $UNIT"
UNIT_DIR='${UNIT_DIR}'
UNIT_FILE="$UNIT_DIR/$UNIT"
# Mirrors bin/actions.runner.service.template of the runner; ExecStart runs as User=, not as root.
unit_text() {
  printf '%s\\n' '[Unit]' "Description=GitHub Actions Runner (\${REPO//\\//-}.$NAME)" 'After=network-online.target' '' \\
    '[Service]' "ExecStart=$RUNNER_DIR/runsvc.sh" "User=$RUNNER_USER" "WorkingDirectory=$RUNNER_DIR" 'KillMode=process' 'KillSignal=SIGTERM' 'TimeoutStopSec=5min' '' \\
    '[Install]' 'WantedBy=multi-user.target'
}${f.guard}

remove_unit() {
  [ -n "$FOUND" ] || return 0
  run systemctl disable --now "$FOUND" || die "cannot stop $FOUND"
  run rm -f "$UNIT_DIR/$FOUND"
  run systemctl daemon-reload
}

if [ "$MODE" = uninstall ]; then
  # Find the unit by the WorkingDirectory root wrote into it, not by the derived name: the host name may have changed since the install.
  UNITS=()
  for u in "$UNIT_DIR"/actions.runner.*.service; do
    if [ -f "$u" ] && grep -qxF -- "WorkingDirectory=$RUNNER_DIR" "$u"; then UNITS+=("\${u##*/}"); fi
  done
  [ "\${#UNITS[@]}" -le 1 ] || die "several units in $UNIT_DIR use $RUNNER_DIR: \${UNITS[*]}; disable and delete the stale ones, then run this again (nothing was changed)"
  FOUND="\${UNITS[0]:-}"
  if [ ! -d "$RUNNER_DIR" ]; then
    if [ -z "$FOUND" ]; then say "Nothing to remove: $RUNNER_DIR does not exist."; exit 0; fi
    remove_unit
    say "$RUNNER_DIR does not exist, so the runner was NOT deregistered: delete it in Settings > Actions > Runners. ${f.uninstallNote}"
    exit 0
  fi
  # .runner without a unit: an earlier run removed the unit and then "config.sh remove" failed, or the install stopped before writing it.
  [ -n "$FOUND" ] || [ -e "$RUNNER_DIR/.runner" ] || die "no unit in $UNIT_DIR has WorkingDirectory=$RUNNER_DIR; nothing was changed. Check: systemctl list-units 'actions.runner.*' . If no service is left, deregister by hand: sudo -u $RUNNER_USER -H bash -c \\"cd '$RUNNER_DIR' && rm -f .service && ./config.sh remove\\""
  say "Uninstalling the runner of $REPO (the user $RUNNER_USER is kept)."
  [ -n "$FOUND" ] || say "WARNING: no unit in $UNIT_DIR has WorkingDirectory=$RUNNER_DIR; only deregistering the runner. Check that no service is left: systemctl list-units 'actions.runner.*'"
  read_token 'Removal token (Settings > Actions > Runners): '
  remove_unit
  as_user "rm -f '$RUNNER_DIR/.service'" # config.sh remove refuses to run while this marker exists
  as_user_token 'cd "$1" && ACTIONS_RUNNER_INPUT_TOKEN="$T" ./config.sh remove'
  unset TOKEN
  say 'Done. ${f.uninstallNote}'
  exit 0
fi${f.groupGuard}

if [ -e "$RUNNER_DIR/.runner" ] || [ -e "$RUNNER_DIR/.credentials" ]; then
  die "a runner is already configured in $RUNNER_DIR; run 'sudo bash ${f.sn} --uninstall' first"
fi

[ "\${#UNIT}" -le ${UNIT_NAME_MAX} ] || die "the unit name is longer than ${UNIT_NAME_MAX} characters, use a shorter --label: $UNIT"

case "$(uname -m)" in
  x86_64) ARCH=x64; SHA256="$SHA256_X64" ;;
  aarch64|arm64) ARCH=arm64; SHA256="$SHA256_ARM64" ;;
  *) die "unsupported architecture: $(uname -m) (only x64 and arm64)" ;;
esac
[ -n "$SHA256" ] || die "no SHA-256 for $ARCH in this script; regenerate it with --runner-sha256-$ARCH"

if [ "$USER_EXISTS" = 1 ]; then say "User $RUNNER_USER exists, keeping it."; else run useradd -m${f.useradd} "$RUNNER_USER"; fi${f.chmodHome}
# Directories inside the home are made by the runner user: as root, a symlink planted there would redirect the owner and rights change.
as_user "mkdir -p '$RUNNER_DIR' '$HOME_DIR/tmp' && chmod ${f.mode} '$RUNNER_DIR' '$HOME_DIR/tmp'" || die "cannot prepare $RUNNER_DIR and $HOME_DIR/tmp as $RUNNER_USER"

PKG="actions-runner-linux-$ARCH-$RUNNER_VERSION.tar.gz"
URL="https://github.com/actions/runner/releases/download/v$RUNNER_VERSION/$PKG"
if [ "$DRY" = 1 ]; then
  say "[dry-run] download $URL to $RUNNER_DIR/$PKG"
  say "[dry-run] echo \\"$SHA256  $PKG\\" | sha256sum -c -   (a mismatch stops the install)"
else
  as_user "cd '$RUNNER_DIR' && curl -fsSL --proto '=https' --proto-redir '=https' -o '$PKG' '$URL'"
  as_user "cd '$RUNNER_DIR' && echo '$SHA256  $PKG' | sha256sum -c -" || die 'SHA-256 mismatch: the package is NOT unpacked'
fi
as_user "cd '$RUNNER_DIR' && tar xzf '$PKG' && rm -f '$PKG'"

read_token 'Registration token (Settings > Actions > Runners > New runner): '
as_user_token 'cd "$1" && ACTIONS_RUNNER_INPUT_TOKEN="$T" ./config.sh --unattended --url "${githubAddresses(o.host).web}/$2" ${f.labelsFlag}--labels "$3" --name "$4" --replace'
unset TOKEN

as_user "grep -qs '^TMPDIR=' '$RUNNER_DIR/.env' || printf 'TMPDIR=%s\\\\n' '$HOME_DIR/tmp' >> '$RUNNER_DIR/.env'"
# What "svc.sh install" would do, without running anything from the runner directory as root.
as_user "cd '$RUNNER_DIR' && cp bin/runsvc.sh runsvc.sh && chmod 755 runsvc.sh"
as_user "printf '%s\\\\n' '$UNIT' > '$RUNNER_DIR/.service'" # marker for the runner itself (graceful shutdown); root never reads it
if [ "$DRY" = 1 ]; then
  say "[dry-run] write $UNIT_FILE:"
  unit_text
else
  unit_text > "$UNIT_FILE"
  chmod 644 "$UNIT_FILE"
fi
run systemctl daemon-reload
run systemctl enable --now "$UNIT"
run systemctl set-property "$UNIT" CPUWeight=$CPU_WEIGHT MemoryMax=$MEMORY_MAX

say ''
${f.tail}
`;
}
