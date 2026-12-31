// Ported from <upstream> scripts/local-checks.mjs (run section) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// Generalised: checks come only from the project's checks file, are spawned WITHOUT a shell (argv), cwd stays inside the project root.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkEnv } from './lib/check-env.mjs';
import { gateEnv } from './lib/gate-mode.mjs';
import { probeRunAs, runAsWrapper } from './lib/run-as.mjs';
import { createIsolatedHome, homeEnv, isolatedEnv } from './lib/isolated-home.mjs';
import { areasLabel } from './lib/check-skip.mjs';
import { formatTapFailure } from './lib/tap-failures.mjs';
import { NO_CHECKS_MESSAGE, isPlaceholderOutput } from './lib/no-checks.mjs';
import { TRUSTED_ROOT_ENV } from '#core/config/index.mjs';
import { resolveCwd } from './checks-file.mjs';
import { withTeamwain } from './lib/teamwain-root.mjs';
import { isSelectedByAreas } from './select.mjs';
import { flakyLine, runWithRetry } from './lib/check-retry.mjs';

// Gate mode (#1287): the check subprocess gets no GitHub Actions command files / runtime URLs (gate-mode.mjs). Set once per process by main().
let gateRun = false;
let trustedRoot = null;
/** Gate mode on/off; `trusted` = TRUSTED copy of the project data (T12a3), handed to checks as TEAMWAIN_TRUSTED_ROOT (never the PR tree). */
export const setGateRun = (on = true, trusted = null) => { gateRun = on; trustedRoot = on ? trusted : null; };

// POUCENI(#1288): `--run-as=<U>` (only with --gate) wraps EVERY check in `sudo -n -u <U> -- /usr/bin/env -i ...` (lib/run-as.mjs). The probe runs before the first check;
// a failed probe leaves no wrapper and the caller exits 2. Set once per process by main(). `root` = the clone of <U> (HOME / TMPDIR of the checks live next to it).
let runAsWrap = null;
/** Probe + wrapper (exported for the test). -> { ok, uid } | { ok: false, why }; the wrapper is set only after a successful probe. */
export function setRunAs(user, root, opts) {
  const p = probeRunAs(user, opts);
  runAsWrap = p.ok ? runAsWrapper(user, root) : null;
  return p;
}

/** Sibling repos are looked up RELATIVE to the project root, never by absolute path. Missing = null (reported loudly by the caller). */
export function findSiblings(root, siblings = {}) {
  return Object.fromEntries(Object.entries(siblings).map(([name, { path, marker }]) => {
    const dir = resolve(root, path);
    return [name, existsSync(marker ? join(dir, marker) : dir) ? dir : null];
  }));
}

/** `extraEnv` value: a string, or `{ append }` merged with the current value (e.g. NODE_OPTIONS). Input is not mutated. */
export function mergeEnv(base, extraEnv = {}) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extraEnv)) out[k] = typeof v === 'object' ? [base[k], v.append].filter(Boolean).join(' ') : v;
  return out;
}

/** `node --test …` check (tool tests): run under an unprivileged user and with the TAP reporter. */
export function isNodeTestCheck(cmd, args) {
  return cmd === 'node' && args.includes('--test');
}

/**
 * GATE-PARITY-1: the captain's gate runs as a non-root user, a cloud session as root, so permission-dependent bugs surface late.
 * Under root, outside CI and outside Windows, tool tests therefore run as uid 65534 (nobody).
 */
export const UNPRIVILEGED_UID = 65534;
export function shouldDropPrivileges({ uid = process.getuid?.(), env = process.env, platform = process.platform } = {}) {
  return platform !== 'win32' && uid === 0 && !env.GITHUB_ACTIONS;
}

/** Can `setpriv` run and may `nobody` execute this `node`? Verified by an actual attempt, not by searching PATH. */
export function probeDropPrivileges(spawnFn = spawnSync) {
  const r = spawnFn('setpriv', ['--reuid=' + UNPRIVILEGED_UID, '--regid=' + UNPRIVILEGED_UID, '--clear-groups', process.execPath, '-e', 'process.exit(process.getuid()===' + UNPRIVILEGED_UID + '?0:1)'], { stdio: 'ignore' });
  return r.status === 0;
}

/** State for the whole run: `null` = no drop, else { tmp } (writable tmpdir for nobody). Decided once. */
let dropState;
function getDropState() {
  if (dropState !== undefined) return dropState;
  dropState = null;
  if (!shouldDropPrivileges()) return dropState;
  if (!probeDropPrivileges()) {
    console.log('⚠️  check:full: běžím jako root, ale drop práv (setpriv → uid 65534) nejde — testy nástrojů poběží jako root (bez parity s uživatelem brány)');
    return dropState;
  }
  const tmp = mkdtempSync(join(tmpdir(), 'check-nobody-'));
  chmodSync(tmp, 0o777); // nobody writes tmpdir and HOME here; root removes it afterwards
  dropState = { tmp };
  process.on('exit', () => { try { rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup must not fail a check */ } });
  console.log('check:full: root → testy nástrojů pod uid ' + UNPRIVILEGED_UID + ' (parita s uživatelem brány)');
  return dropState;
}

/** Substitute `{NAME}` placeholders with sibling repo paths (`''` when the sibling is missing); `{TEAMWAIN}` = root of the teamwain code (reserved). */
export const substitute = (argv, siblings = {}) => { const map = withTeamwain(siblings); return argv.map((a) => a.replace(/\{([A-Z][A-Z0-9_]*)\}/g, (_, n) => map[n] ?? '')); };

/** Run one check. NEVER through a shell: `node` is spawned via process.execPath, metacharacters in arguments stay literal. */
export function runCheck(root, check, siblings = {}) {
  // Review of PR #32: a placeholder for a missing sibling must not silently become '' (it would turn {APP}/x into /x).
  const missing = check.argv.flatMap((a) => [...a.matchAll(/\{([A-Z][A-Z0-9_]*)\}/g)].map((m) => m[1])).filter((n) => !withTeamwain(siblings)[n]);
  if (missing.length) return Promise.resolve({ code: 1, out: `sibling not available: ${[...new Set(missing)].join(', ')} (check not run)` });
  const [cmd, ...args] = substitute(check.argv, siblings);
  if (cmd !== check.argv[0]) return Promise.resolve({ code: 1, out: 'placeholder in the command is not allowed (check not run)' });
  return new Promise((res) => {
    let cwd;
    try { cwd = resolveCwd(root, check.cwd); } catch (err) { res({ code: 1, out: err.message }); return; }
    let file = cmd === 'node' ? process.execPath : cmd;
    let argv = args;
    // POUCENI(#1257): checks and tests from a PR run with the caller's environment — without GIT_*, without *_TOKEN, PATH with absolute entries only (check-env.mjs).
    let env = mergeEnv(gateRun ? gateEnv(checkEnv()) : checkEnv(), check.env);
    // Port fix (review PR #84, round 2): in gate mode the runner's TEAMWAIN_PROJECT_ROOT is the trusted copy (list of checks); teamwain tools run as checks
    // (secret-scan, deps-audit, …) must scan the PR tree they run in, as upstream scripts do.
    // T12a3: scanner configuration (secret allowlist) comes from the trusted copy, so a PR cannot add its own exception. Outside the gate the variable never reaches a check.
    delete env[TRUSTED_ROOT_ENV];
    if (gateRun) env = { ...env, TEAMWAIN_PROJECT_ROOT: root, ...(trustedRoot ? { [TRUSTED_ROOT_ENV]: trustedRoot } : {}) };
    // POUCENI(#1275): every check gets its own empty HOME (code from a PR must not read gh / cloud CLI / npm logins); exceptions are per check in the checks file.
    let home = null;
    if (!check.homePassthrough && !runAsWrap) { // with --run-as the wrapper creates an empty HOME for <U> next to the clone
      try { home = createIsolatedHome({ copy: check.homeCopy ?? [] }); } catch (err) { res({ code: 1, out: `izolovaný HOME nejde založit: ${err.message}` }); return; }
      if (home) env = isolatedEnv(env, home);
    }
    if (isNodeTestCheck(cmd, args)) {
      // Fixed TAP reporter: the default differs by Node version and TTY; the failure printout reads `not ok` blocks.
      if (!args.some((a) => a.startsWith('--test-reporter'))) argv = ['--test-reporter=tap', ...args];
      const drop = runAsWrap ? null : getDropState(); // --run-as: another uid is already guaranteed by sudo
      if (drop) {
        argv = ['--reuid=' + UNPRIVILEGED_UID, '--regid=' + UNPRIVILEGED_UID, '--clear-groups', file, ...argv];
        file = 'setpriv';
        // Test writes go to tmpdir; HOME outside root (nobody has none). safe.directory: the repo belongs to root.
        env = { ...env, ...(home ? homeEnv(drop.tmp) : {}), TMPDIR: drop.tmp, HOME: drop.tmp, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
      }
    }
    // The teamwain tools run as checks read the project from TEAMWAIN_PROJECT_ROOT (set above in gate mode), so it must pass the allowlist of <U> as well as the `env` of the check.
    if (runAsWrap) ({ file, argv, env } = runAsWrap(file, argv, env, [...Object.keys(check.env ?? {}), 'TEAMWAIN_PROJECT_ROOT', TRUSTED_ROOT_ENV]));
    // Pitfall 62: GIT_DIR/GIT_WORK_TREE from a hook would make git inside sibling repos read THIS worktree; checks get an env without GIT_*.
    const p = spawn(file, argv, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => { home?.cleanup(); res({ code: code ?? 1, out }); });
    p.on('error', (err) => { home?.cleanup(); res({ code: 1, out: `${cmd} se nepodařilo spustit: ${err.message}${err.code === 'ENOENT' ? ' (příkaz není na PATH)' : ''}` }); });
  });
}

/**
 * Codebase a check needs but which has no `node_modules` (`npm --prefix X …`, `node X/node_modules/…`), else null.
 * Without it the failure looks like `'tsc' is not recognized` / `Cannot find module` (pitfall 64) and the cause is hunted in code.
 */
export function missingNodeModules(cmd, args, root) {
  const dirs = [];
  const i = args.indexOf('--prefix');
  if (cmd === 'npm' && i >= 0) dirs.push(args[i + 1]);
  for (const a of args) { const m = /^(.+?)\/node_modules\//.exec(a); if (m) dirs.push(m[1]); }
  return dirs.find((d) => !existsSync(join(root, d, 'node_modules'))) ?? null;
}

/** Failure printout: `node --test` → all `not ok` blocks (up to ~150 lines), other checks → last 25 lines. */
export function describeFailure(cmd, args, out) {
  const tap = isNodeTestCheck(cmd, args) ? formatTapFailure(out) : null;
  const text = tap ?? out.split('\n').slice(-25).join('\n');
  return text.split('\n').map((l) => `     ${l}`).join('\n');
}

/** T206 (#1417): the one check whose notices reach the reader of a green run, and how many of them (GitHub shows ten of one step). */
const NOTICE_CHECK = 'deps-audit';
const MAX_NOTICES = 10;
/**
 * Lines of a PASSED check to repeat in the output of the runner. Only `deps-audit`: the output of any other check may hold text of foreign code, which must not
 * write workflow commands. Outside GitHub the same notices start with `⚠️`; a check under --run-as does not know it runs on GitHub, so it writes them that way too.
 */
function noticesOf(name, out) {
  if (name !== NOTICE_CHECK) return [];
  const marks = process.env.GITHUB_ACTIONS && !runAsWrap ? ['::warning::'] : ['::warning::', '⚠️'];
  return out.split(/\r?\n|\r/).filter((l) => marks.some((m) => l.startsWith(m))).slice(0, MAX_NOTICES);
}

/**
 * Run a list of checks serially, return the failure count. `sel` = { areas, checksMap } for `--areas` selection (null areas = all),
 * `sink` = where to write (console, or a buffer of a parallel group). `retry` = { max, flaky } (DLUH-121): a failed check is re-run `max` times
 * (only with --retry-failed in --full); names that passed on the re-run are appended to `flaky`.
 */
export async function runList(root, list, label, { siblings = {}, sel = { areas: null, checksMap: null }, sink = console, retry = { max: 0, flaky: [] } } = {}) {
  sink.log(`\n── ${label} ──`);
  const selected = list.filter((c) => isSelectedByAreas(c.name, sel.areas, sel.checksMap));
  if (selected.length < list.length) sink.log(`  (výběr oblastí ${areasLabel(sel.areas)}: přeskočeno ${list.length - selected.length} z ${list.length})`);
  let failed = 0;
  for (const check of selected) {
    const argv = substitute(check.argv, siblings);
    const noDeps = missingNodeModules(argv[0], argv.slice(1), root);
    if (noDeps) {
      failed++;
      sink.error(`  ❌ ${check.name} — chybí ${noDeps}/node_modules. Oprava: npm --prefix ${noDeps} ci`);
      continue;
    }
    const { code, out, ms, flaky, firstOut, firstMs } = await runWithRetry({ name: check.name, exec: () => runCheck(root, check, siblings), max: retry.max });
    const secs = (ms / 1000).toFixed(1);
    if (code === 0) {
      if (isPlaceholderOutput(out)) { // T25-0 (#798): exit 0 without any test must not look like a passed check
        sink.log(`  ⚠️  ${check.name} — testy zatím nejsou (${secs} s)`);
        if (process.env.GITHUB_ACTIONS) sink.log(`::warning::${check.name}: `.concat(NO_CHECKS_MESSAGE));
      } else sink.log(`  ✅ ${check.name} (${secs} s)`);
      for (const line of noticesOf(check.name, out)) sink.log(line);
      if (flaky) { retry.flaky.push(check.name); sink.log(`  ${flakyLine(check.name, firstMs, ms)}`); sink.log(describeFailure(argv[0], argv.slice(1), firstOut)); }
    } else {
      if (firstOut !== null) sink.error(`  ↻ 1. běh padl, opakováno: ${check.name}\n${describeFailure(argv[0], argv.slice(1), firstOut)}`);
      failed++;
      sink.error(`  ❌ ${check.name} (${secs} s)`);
      sink.error(describeFailure(argv[0], argv.slice(1), out));
    }
  }
  return failed;
}
