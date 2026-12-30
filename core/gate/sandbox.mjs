// Ported from <upstream> scripts/pr/lib/gate-sandbox.sh @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), bash -> Node, same steps - DLUH-163B (#1288).
// PR code of the merge gate (`core/merge/merge-pr.mjs`) under ANOTHER uid <U> in a separate clone: bundle of HEAD -> clone owned by <U> (`sudo -n -u <U>`, `env -i`),
// the tree verified AS <U> before the first PR code, `npm ci --ignore-scripts`; the runner then gets `--root <clone> --run-as=<U>` (core/checks/lib/run-as.mjs).
//
// POUCENI(#1288): under the merge account (passwordless sudo, the owner's `gh` login, Remote Control) PR code may do whatever that account may - even plant
// `.git/hooks` / `.git/config` in the clone the branch is pushed from. Hence: the clone of <U>, the tree verified AS <U>, and the caller starts no git and nothing that
// reads the repo configuration in the clone of <U> after PR code started. Every error = `{ ok: false }` (the caller does not merge, never a "fallback" under the caller).
//
// Switch-on: the existence of the file GATE_RUN_AS_FILE (root-owned, one line = the user). The path is a CONSTANT - no environment variable and no switch changes it or
// turns the isolation off (tests inject it through the `isolation` option of merge-pr, like every other dependency). Test: core/gate/__tests__/sandbox.test.mjs (fake sudo).
import { spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { userInfo, tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { absolutePath } from '#core/checks/lib/check-env.mjs';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { sudoEnv } from '#core/checks/lib/run-as.mjs';
import { loadChecksFile } from '#core/checks/checks-file.mjs';
import { findSiblings } from '#core/checks/run.mjs';
import { auditDirs, loadDepsAuditData } from '#core/security/gate-data.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';

/** Constants (one source): the switch-on file of the isolation and its required owner. NOT upstream's PM path (a product name does not belong to core). */
export const GATE_RUN_AS_FILE = '/etc/teamwain-gate/run-as';
export const GATE_RUN_AS_OWNER_UID = 0;
export const GATE_USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const DIR_NAME_RE = /^[A-Za-z0-9._-]+$/;
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;
/** What the home of <U> may hold: the skeleton of useradd and leftovers of clones. Anything else (.gitconfig, .npmrc, .config, ...) = fail closed. */
const UHOME_ALLOWED = /^(\.bash_logout|\.bashrc|\.profile|gate\..{8})$/;

/** Is the isolation switched on (the file exists - also a dangling symlink counts, it is then refused by readGateConf)? */
export function isolationConfigured(confFile = GATE_RUN_AS_FILE) {
  try { lstatSync(confFile); return true; } catch { return false; }
}

/**
 * The user of the gate from the configuration: a regular file (not a symlink) of the owner <uid>, not writable by group / others, exactly one line with a valid name,
 * not root and not the current user. Throws with the reason (the caller exits 14). `self` for tests.
 */
export function readGateConf(conf = GATE_RUN_AS_FILE, owner = GATE_RUN_AS_OWNER_UID, self = userInfo().username) {
  let l;
  try { l = lstatSync(conf); } catch { throw new Error(`${conf} není obyčejný soubor`); }
  if (l.isSymbolicLink() || !l.isFile()) throw new Error(`${conf} není obyčejný soubor`);
  if (l.uid !== owner) throw new Error(`${conf} nepatří uid ${owner}`);
  if ((l.mode & 0o022) !== 0) throw new Error(`${conf} je zapisovatelný pro skupinu nebo ostatní (${(l.mode & 0o777).toString(8)})`);
  const lines = readFileSync(conf, 'utf8').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length !== 1 || !GATE_USER_RE.test(lines[0])) throw new Error(`${conf}: čekám jeden řádek se jménem uživatele`);
  if (lines[0] === 'root' || lines[0] === self) throw new Error(`${conf}: uživatel brány nesmí být root ani ${self}`);
  return lines[0];
}

/**
 * What the sandbox has to clone and install, from the TRUSTED project data (`trustedRoot`) and the tree of the PR (`root`): the install trees are the root and the folders of
 * `files.depsAudit` that have their own package-lock.json (generalisation: upstream had a constant list of ten trees); the siblings of the checks file that exist
 * (a missing one is reported loudly by the runner), cloned next to the project - so their path must be `../<name>`.
 */
export function planSandbox(root, trustedRoot) {
  const trees = ['.'];
  if (loadProjectConfig(trustedRoot).files?.depsAudit) trees.push(...auditDirs(root, loadDepsAuditData(trustedRoot)));
  const siblings = [];
  const spec = loadChecksFile(trustedRoot).siblings ?? {};
  for (const [name, dir] of Object.entries(findSiblings(root, spec))) {
    if (!dir) continue;
    const m = /^\.\.\/([A-Za-z0-9._-]+)\/?$/.exec(spec[name].path);
    if (!m || m[1] === '..') throw new Error(`sibling ${name}: path ${JSON.stringify(spec[name].path)} cannot be cloned next to the project (needs ../<name>)`);
    siblings.push({ name, dir, as: m[1] });
  }
  return { trees: trees.filter((t) => existsSync(join(root, t, 'package-lock.json'))), siblings };
}

/**
 * Separate clone for <U>. `repo` = the checkout of the caller (the PR tree), `log` = file for the output of npm. Returns `{ ok, root, why, cleanup }`:
 * `root` = the project in the clone (use as `--root`), `cleanup()` is idempotent and safe to call after a failure. `spawn` / `tmp` are injectable for tests.
 */
export function createGateSandbox({ user, repo, log, defaultBranch, plan, spawn = spawnSync, tmp = tmpdir() }) {
  const st = { sb: null, bundles: null, home: null, uhome: null };
  const gatePath = absolutePath(process.env.PATH);
  const sudo = (args) => spawn('sudo', ['-n', '-u', user, '--', '/usr/bin/env', '-i', ...args], { encoding: 'utf8', env: sudoEnv(), maxBuffer: 64 * 1024 * 1024 });
  // As <U> with an empty environment: nothing from the caller (tokens, GIT_*, SSH_AUTH_SOCK ...). POUCENI(#1288): the real home of <U> is writable by PR code ->
  // untrusted between runs (.gitconfig with hooksPath, .npmrc), so HOME is a fresh empty directory of the run, global / system git and npm config are off, git hooks off.
  const as = (cmd, args) => {
    const h = st.home ?? '/nonexistent';
    const [c, a] = cmd === 'git' ? ['git', ['-c', 'core.hooksPath=/dev/null', ...args]] : [cmd, args];
    return sudo([`PATH=${gatePath}`, `HOME=${h}`, 'LANG=C.UTF-8', 'GIT_CONFIG_GLOBAL=/dev/null', 'GIT_CONFIG_NOSYSTEM=1', `XDG_CONFIG_HOME=${h}/.config`,
      'npm_config_userconfig=/dev/null', 'npm_config_globalconfig=/dev/null', c, ...a]);
  };
  const git = (...args) => spawn('git', args, { encoding: 'utf8', env: cleanGateEnv() });
  const out = (r) => String(r.stdout ?? '').trim();
  const cleanup = () => {
    if (st.sb) {
      as('chmod', ['-R', 'u+rwX', '--', st.sb]);
      const r = as('rm', ['-rf', '--', st.sb]);
      if (r.status !== 0) console.error(`⚠️ úklid ${st.sb} jako ${user} selhal`);
      st.sb = null; st.home = null;
    }
    if (st.bundles) { rmSync(st.bundles, { recursive: true, force: true }); st.bundles = null; }
  };
  const fail = (why) => ({ ok: false, why, cleanup });

  // Bundle of HEAD (and origin/<default> when present) of `src` -> a clone of <U> at `dest`, a detached checkout of HEAD. Returns the SHA or null.
  const clone = (src, dest, name) => {
    const sha = out(git('-C', src, 'rev-parse', 'HEAD'));
    if (!/^[0-9a-f]{40,64}$/.test(sha)) return null;
    const om = `refs/remotes/origin/${defaultBranch}`;
    const refs = git('-C', src, 'rev-parse', '-q', '--verify', om).status === 0 ? [om] : [];
    const bundle = join(st.bundles, `${name}.bundle`);
    if (git('-C', src, 'bundle', 'create', bundle, 'HEAD', ...refs).status !== 0) return null;
    chmodSync(bundle, 0o644);
    if (as('git', ['init', '-q', '--template=', dest]).status !== 0) return null;
    if (as('git', ['-C', dest, 'fetch', '-q', bundle, '+HEAD:refs/heads/gate-head', ...refs.map((r) => `+${r}:${r}`)]).status !== 0) return null;
    if (as('git', ['-C', dest, '-c', 'advice.detachedHead=false', 'checkout', '-q', '--detach', sha]).status !== 0) return null;
    return sha;
  };

  if (!GATE_USER_RE.test(user)) return fail('neplatný uživatel brány');
  if (!BRANCH_RE.test(defaultBranch ?? '')) return fail('neplatná výchozí větev');
  const project = basename(resolve(repo));
  if (!DIR_NAME_RE.test(project) || project === '.' || project === '..') return fail(`název adresáře projektu „${project}“ nejde použít pro klon`);
  const gd = spawn('getent', ['passwd', user], { encoding: 'utf8', env: sudoEnv() });
  const uhome = out(gd).split('\n')[0]?.split(':')[5] ?? '';
  if (gd.status !== 0 || !/^\/.+/.test(uhome)) return fail(`uživatel ${user} nemá domov (getent passwd)`);
  st.uhome = uhome;
  // A process of <U> from an earlier run could change the new clone after the tree check -> do not start with running processes of <U> (fail closed).
  const pg = spawn('pgrep', ['-u', user], { encoding: 'utf8', env: sudoEnv() });
  if (pg.status === 0) return fail(`běží procesy uživatele ${user} — ukonči je`);
  if (pg.status !== 1) return fail(`pgrep -u ${user} selhal`);
  const ls = as('ls', ['-A', '--', uhome]);
  if (ls.status !== 0) return fail(`nelze číst domov ${uhome} jako ${user}`);
  const extra = out(ls).split('\n').filter((f) => f !== '' && !UHOME_ALLOWED.test(f));
  if (extra.length) return fail(`domov ${uhome} obsahuje „${extra[0]}“ — vyčisti ho`);
  try { st.bundles = mkdtempSync(join(tmp, 'merge-pr-bundle-')); chmodSync(st.bundles, 0o755); } catch (e) { return fail(`mktemp bundle: ${e.code ?? e.message}`); }
  const mk = as('mktemp', ['-d', `${uhome}/gate.XXXXXXXX`]);
  const dir = out(mk);
  if (mk.status !== 0 || !/^\/.+\/gate\.[A-Za-z0-9]{8}$/.test(dir) || dir !== `${uhome}/${basename(dir)}`) return fail(`sudo -n -u ${user} mktemp selhal nebo vrátil neočekávaný adresář`);
  st.sb = dir;
  if (as('chmod', ['0755', dir]).status !== 0) return fail('chmod klonu');
  const home = `${dir}/.home`;
  if (as('mkdir', ['-m', '0700', '--', home, `${home}/.config`]).status !== 0) return fail(`prázdný HOME pro ${user}`);
  st.home = home;
  const sha = clone(repo, `${dir}/${project}`, 'web');
  if (!sha) return fail(`klon ${project} pro ${user}`);
  for (const s of plan.siblings) {
    if (!DIR_NAME_RE.test(s.as) || !clone(s.dir, `${dir}/${s.as}`, `sibling-${s.name}`)) return fail(`klon sourozence ${s.name} pro ${user}`);
  }
  // The tree computed AS <U> before the first PR code (npm ci reads .npmrc / package.json of the PR) = the tree that gets pushed.
  const tGate = out(git('-C', repo, 'rev-parse', 'HEAD^{tree}'));
  const tUser = out(as('git', ['-C', `${dir}/${project}`, 'rev-parse', 'HEAD^{tree}']));
  if (!tGate || tGate !== tUser) return fail(`strom klonu ${user} (${tUser.slice(0, 8)}) ≠ strom brány (${tGate.slice(0, 8)})`);
  for (const d of plan.trees) {
    const r = as('npm', ['--prefix', d === '.' ? `${dir}/${project}` : `${dir}/${project}/${d}`, 'ci', '--ignore-scripts', '--no-audit', '--no-fund']);
    try { appendFileSync(log, `${r.stdout ?? ''}${r.stderr ?? ''}`); } catch { /* the log is a convenience */ }
    if (r.status !== 0) return fail(`npm ci ${d} pod ${user} (${log})`);
  }
  return { ok: true, root: `${dir}/${project}`, why: `izolovaný klon ${dir} (uživatel ${user}, strom ${tGate.slice(0, 8)})`, cleanup };
}
