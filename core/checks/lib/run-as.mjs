// Ported from <upstream> scripts/lib/gateMode.mjs (the `--run-as` part, DLUH-163B / #1288) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// `local-checks --gate --root <clone> --run-as=<user>`: EVERY check of the gate runs through `sudo -n -u <user> -- /usr/bin/env -i ...`.
//
// POUCENI(#1288): under the uid of the caller (the merge account: passwordless sudo, the owner's `gh` login) PR code can read anything that account owns -
// checkEnv() and an isolated HOME do not change that. With `--run-as` the probe runs before the first check; a failed probe = exit 2 without any check,
// never a run without the isolation. Test: core/checks/__tests__/run-as.test.mjs (fake `sudo`, no network, no real second user needed).
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { absolutePath } from './check-env.mjs';
import { homeEnv, withoutCredentialPaths } from './isolated-home.mjs';

const RUN_AS_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const matches = (a, flag) => a === flag || a.startsWith(`${flag}=`);

/** Validated user name, else throws (root, `/`, a space, capitals, > 32 characters). */
export function checkRunAsUser(user) {
  if (typeof user !== 'string' || !RUN_AS_RE.test(user) || user === 'root') throw new Error(`--run-as: neplatný uživatel „${user}“ (^[a-z_][a-z0-9_-]{0,31}$, ne root)`);
  return user;
}

/** `--run-as=<name>` from argv, or null. Only the `=` form (a bare `--run-as` is an error), exactly once. */
export function parseRunAs(argv) {
  const hits = argv.filter((a) => matches(a, '--run-as'));
  if (hits.length === 0) return null;
  if (hits.length > 1 || hits[0] === '--run-as') throw new Error('--run-as vyžaduje právě jednu hodnotu: --run-as=<uživatel>');
  return checkRunAsUser(hits[0].slice('--run-as='.length));
}

/** HOME and TMPDIR of check no. `slot` - in the directory above `--root` (the clone of <user>), not in the TMPDIR of the caller. */
export function runAsDirs(root, slot) {
  const home = join(dirname(root), '.gate-run', String(slot));
  return { home, tmp: join(home, '.tmp') };
}

// POUCENI(#1288): argv is public (`/proc/*/cmdline` of every user, the sudo log) -> only an ALLOWLIST of variables goes to <user> (a fixed list + the `extraKeys` of the
// check), never a blocklist: the caller's `*_API_KEY` / `*_SECRET` / `*_PASSWORD` would leak. Test: run-as.test.mjs (g).
const RUN_AS_ENV_ALLOW = /^(LANG|LANGUAGE|LC_[A-Z_]+|TZ|TERM|CI|FORCE_COLOR|NO_COLOR|FORCE_FULL|NODE_ENV|NODE_NO_WARNINGS)$/;

/** Environment of the subprocess under <user>: allowlist only (+ `extraKeys`), HOME / XDG_* / TMPDIR in the clone of <user>, PATH of absolute entries. Pure. */
export function runAsEnv(env, { user, root, slot, extraKeys = [] }) {
  const { home, tmp } = runAsDirs(root, slot);
  const allowed = {};
  for (const [k, v] of Object.entries(env)) if (RUN_AS_ENV_ALLOW.test(k) || extraKeys.includes(k)) allowed[k] = v;
  return { ...withoutCredentialPaths(allowed), ...homeEnv(home), TMPDIR: tmp, USER: user, LOGNAME: user, PATH: absolutePath(env.PATH) };
}

/** Wrapper of a check inside the subprocess: creates HOME and TMPDIR (0700, as <user>) and `exec`s the command - no value is pasted into the script. */
export const RUN_AS_SH = '(umask 077; mkdir -p "$HOME/.config" "$HOME/.cache" "$TMPDIR") && exec "$@"';

/** `[ 'sudo', argv ]` for `file argv` under <user> with exactly `env` (env -i: nothing from the environment of sudo or the caller). Pure. */
export function runAsArgv(user, env, file, argv) {
  checkRunAsUser(user);
  if (String(file).includes('=')) throw new Error(`--run-as: příkaz „${file}“ obsahuje „=“`);
  const vars = Object.entries(env).filter(([k, v]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && v !== undefined).map(([k, v]) => `${k}=${v}`);
  return ['sudo', ['-n', '-u', user, '--', '/usr/bin/env', '-i', ...vars, '/bin/sh', '-c', RUN_AS_SH, 'sh', file, ...argv]];
}

/** Environment of `sudo` itself (an absolute PATH only; `secure_path` then changes nothing - the PATH of the check travels through env -i). */
export const sudoEnv = (env = process.env) => ({ PATH: absolutePath(env.PATH) });

/** Probe: `sudo -n -u <user> /usr/bin/id -u` must pass and return a uid that is not 0 and not the uid of the caller. -> { ok, uid } | { ok: false, why }. */
export function probeRunAs(user, { spawnFn = spawnSync, ownUid = process.getuid?.(), env = process.env } = {}) {
  checkRunAsUser(user);
  const r = spawnFn('sudo', ['-n', '-u', user, '--', '/usr/bin/env', '-i', `PATH=${absolutePath(env.PATH)}`, '/usr/bin/id', '-u'],
    { encoding: 'utf8', env: sudoEnv(env), stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 });
  const out = String(r.stdout ?? '').trim();
  if (r.status !== 0) return { ok: false, why: `sudo -n -u ${user} /usr/bin/id -u selhalo (exit ${r.status ?? r.error?.code}): ${String(r.stderr ?? '').trim().split('\n').pop()}` };
  if (!/^\d+$/.test(out)) return { ok: false, why: `sudo -n -u ${user} /usr/bin/id -u vrátilo „${out.slice(0, 40)}“` };
  const uid = Number(out);
  if (uid === 0 || uid === ownUid) return { ok: false, why: `--run-as=${user} běží pod uid ${uid} (root nebo stejný uid jako runner) — izolace by nic neoddělila` };
  return { ok: true, uid };
}

/** Wrapper for runCheck(): `(file, argv, env, extraKeys) -> { file, argv, env }`, every call gets a new HOME (slot). */
export function runAsWrapper(user, root) {
  checkRunAsUser(user);
  let slot = 0;
  return (file, argv, env, extraKeys = []) => {
    const [cmd, args] = runAsArgv(user, runAsEnv(env, { user, root, slot: ++slot, extraKeys }), file, argv);
    return { file: cmd, argv: args, env: sudoEnv() };
  };
}
