// Ported from <upstream> scripts/security/deps-audit.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/deps-audit.mjs - SEC-GATE-1: vulnerable production dependencies (`npm audit --omit=dev --audit-level=high`).
//
//   node core/security/bin/deps-audit.mjs [--root=<project dir>] [--today=YYYY-MM-DD] [--strict | --no-strict] [--fail-on-skip] [--web-only] [--allow-empty] [--self-test]
// Exit: 0 = clean / warnings only, 1 = red, 2 = tool error (config / data file / allowlist cannot be loaded, no folder with a lockfile).
//
// The folders come from `files.depsAudit` (NOT hard-coded); the exceptions from `auditAllowlist` of `files.publicEndpoints`
// ({ dir, ghsa, package, reason, added, expires }, at most 30 days). High and critical = a finding; an exception is bound to the ADVISORY.
// npm runs with a fixed registry and without user config (`--userconfig`): a PR must not redirect the registry or leak an `_authToken`.
//
// STRICTNESS (decision of Chat): the audit is BINDING (a finding and "skipped" are red) when the run is not a PR with unchanged dependencies:
// the default branch, a PR changing package*.json / lockfile / .npmrc, `AUDIT_STRICT=1`, or the diff against origin/<default branch> is unknown.
// Otherwise warnings only, so an expiring exception or a new advisory does not block an unrelated PR.
// T206: a new library with a licence that is not common is a notice for a person (`::warning` + the run summary); it never changes the exit code (licences.mjs).
// `--fail-on-skip` (starter projects, T88e): an audit that did not run (network, registry) is red even in an informative run, it must not look like "clean".

import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { devNull } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { projectRoot, loadProjectConfig, trustedDataRoot } from '#core/config/index.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { explainLicence } from '#core/human/errors.mjs';
import { pickLanguage, t } from '#core/i18n/index.mjs';
import { loadAuditAllowlist } from './registry.mjs';
import { loadDepsAuditData, auditDirs } from './gate-data.mjs';
import { evaluateAudit, allowEntryProblems, decideStrictness } from './deps-audit-eval.mjs';
import { runSelfTest } from './deps-audit-selftest.mjs';
import { skippedByProfile } from './web-only.mjs';
import { isPythonList, newLicences, shown } from './licences.mjs';

export { auditDirs };
const opt = (args, n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);

/** Pevný registr: PR, který by přesměroval npm jinam (`registry=` v konfiguraci), by jinak vyrobil chybu sítě, nebo by poslal `_authToken` cizímu serveru. */
export const NPM_REGISTRY = 'https://registry.npmjs.org/';
export const AUDIT_TIMEOUT_MS = 120_000;

/** Prostředí pro `npm audit` bez uživatelské konfigurace z `npm_config_*` (registr, tokeny, cesty ke konfiguraci); proxy a certifikáty zůstávají. */
export function auditEnv(env = process.env) {
  const out = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^npm_config_/i.test(k) && !/proxy|cafile|ca$|strict[-_]ssl|fetch[-_]/i.test(k)) continue;
    out[k] = v;
  }
  return out;
}

export const auditArgs = ['audit', '--omit=dev', '--audit-level=high', '--json', `--userconfig=${devNull}`, `--registry=${NPM_REGISTRY}`];

/** Real `npm audit` in `cwd` (network). Tests inject `audit` into `main` instead; they never reach this. */
export function npmAudit(cwd) {
  return new Promise((res) => {
    const p = spawn('npm', auditArgs, { cwd, env: auditEnv(), shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { p.kill(); res({ json: null, err: `timeout (${AUDIT_TIMEOUT_MS / 1000} s)` }); }, AUDIT_TIMEOUT_MS);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); res({ json: null, err: `npm se nepodařilo spustit: ${e.message}` }); });
    p.on('close', () => {
      clearTimeout(timer);
      try { res({ json: JSON.parse(out), err }); } catch { res({ json: null, err }); }
    });
  });
}

/** Rozdíl proti základní větvi (`origin/<base>`) pro rozhodnutí o přísnosti. */
export function gitContext(root, base = 'main') {
  const ref = `origin/${base}`;
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: cleanGitEnv() }).trim();
  try {
    git('rev-parse', '--verify', ref);
  } catch { return { hasBase: false, ahead: false, changedFiles: null }; }
  try {
    const mergeBase = git('merge-base', 'HEAD', ref);
    const ahead = mergeBase !== git('rev-parse', 'HEAD') || git('status', '--porcelain', '--untracked-files=no') !== '';
    const changedFiles = git('diff', '--name-only', mergeBase).split('\n').filter(Boolean);
    return { hasBase: true, ahead, changedFiles };
  } catch { return { hasBase: true, ahead: true, changedFiles: null }; }
}

/** T88e: does the folder's package.json ask for any library the app uses? No package.json = no; an unreadable one = yes (fail closed). */
export function hasDependencies(dir) {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return false;
  try {
    const pkg = JSON.parse(readFileSync(file, 'utf8'));
    return Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies }).length > 0 || Boolean(pkg.workspaces);
  } catch { return true; }
}

/** Lockfiles `npm audit` cannot read. */
const OTHER_LOCKS = Object.freeze({ 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' });
/** T88e: the package manager when EVERY audited folder with libraries is locked by another one, else null (no lockfile at all stays an error). */
export function otherPackageManager(root, dirs) {
  const found = dirs.filter((d) => hasDependencies(join(root, d))).map((d) => Object.entries(OTHER_LOCKS).find(([f]) => existsSync(join(root, d, f)))?.[1]);
  return found.length > 0 && found.every(Boolean) ? found[0] : null;
}

/** T88e: is `<dir>/package-lock.json` on the default branch? `null` = the branch cannot be read (the caller fails closed). */
export function lockOnBase(root, base, dir) {
  try {
    return execFileSync('git', ['ls-tree', '--name-only', `origin/${base}`, '--', join(dir, 'package-lock.json')], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: cleanGitEnv() }).trim() !== '';
  } catch { return null; }
}

/** T88e: libraries package.json asks for that the npm lockfile does not know in the same version range (npm audits the lockfile only, so it would report them clean). */
export function unlockedDependencies(dir) {
  const read = (f) => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')) ?? {}; } catch { return {}; } }; // unreadable = npm itself reports it
  const lock = read('package-lock.json');
  const locked = lock.packages ? { ...lock.packages['']?.dependencies, ...lock.packages['']?.optionalDependencies } : null; // lockfile v1 keeps names only
  const pkg = read('package.json');
  return Object.entries({ ...pkg.dependencies, ...pkg.optionalDependencies }).filter(([name, range]) => (locked ? locked[name] !== range : !lock.dependencies?.[name])).map(([name]) => name);
}

/** T88e (`--allow-empty`): why a change switches the audit of a folder off, or null. */
function auditSwitchedOff(root, data, base, onBase) {
  for (const dir of data.dirs) {
    if (!hasDependencies(join(root, dir))) continue;
    if (existsSync(join(root, dir, 'package-lock.json'))) {
      const extra = unlockedDependencies(join(root, dir));
      if (extra.length > 0) return `${dir}: package-lock.json nezná ${extra.slice(0, 5).join(', ')} z package.json, audit by je neviděl. Spusť \`npm install\` a přidej i package-lock.json.`;
      continue;
    }
    const had = onBase(root, base, dir);
    if (had === null) return `${dir}: chybí package-lock.json a větev origin/${base} nejde přečíst, takže nevíme, jestli ho změna nesmazala.`;
    if (had) return `${dir}: větev ${base} má package-lock.json, ale tady chybí, takže knihovny by nikdo nezkontroloval. Vrať ho (\`npm install\`); přechod na jiný správce balíčků musí schválit člověk.`;
  }
  return null;
}

/**
 * T206: text of `<dir>/package-lock.json` where the change left the base branch; `null` = the file is not there, `undefined` = the base cannot be read.
 * A shallow clone does not know where the change left: there only a list identical to the tip of the base branch counts as read (= nothing changed).
 */
export function baseLock(root, base, dir) {
  const file = posix.join(dir, 'package-lock.json');
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: MAX_LOCK_BYTES, stdio: ['ignore', 'pipe', 'ignore'], env: cleanGitEnv() });
  let from;
  try { from = git('merge-base', 'HEAD', `origin/${base}`).trim(); } catch {
    try {
      const tip = git('show', `origin/${base}:./${file}`);
      return tip === readFileSync(join(root, file), 'utf8') ? tip : undefined;
    } catch { return undefined; }
  }
  try {
    return git('ls-tree', '--name-only', from, '--', file).trim() === '' ? null : git('show', `${from}:./${file}`);
  } catch { return undefined; }
}
/** A changed npm lockfile in the output of `git diff --name-only` (git puts an unusual path in quotes). */
const isNpmLock = (file) => /(?:^|[/"])package-lock\.json"?$/.test(file);
const MAX_LOCK_BYTES = 256 * 1024 * 1024;
/** GitHub shows ten notices of one step and the runner lets ten through (core/checks/run.mjs): the notes always fit, the libraries get the rest. */
export const MAX_LICENCE_LINES = 10;

/** T206: tells a person about new licences. Only a notice: whatever goes wrong here must not change the result of the audit. */
function noticeLicences({ root, config, dirs, changedFiles, readBase, env, out, warn }) {
  try {
    const lang = pickLanguage({ config });
    const found = new Map();
    let noBase = false;
    let unread = false;
    for (const dir of dirs) {
      try {
        const before = readBase(root, config.project.defaultBranch, dir);
        if (before === undefined) { noBase = true; continue; }
        for (const l of newLicences(readFileSync(join(root, dir, 'package-lock.json'), 'utf8'), before)) found.set(JSON.stringify([l.name, l.licence]), l);
      } catch { unread = true; }
    }
    const lines = [...found.values()].map((l) => explainLicence({ ...l, name: shown(l.name), licence: l.licence && (shown(l.licence) || '?') }, lang));
    const notes = [];
    if ((changedFiles ?? []).some(isPythonList)) notes.push(t('human.licence.python', {}, lang));
    const manager = Object.entries(OTHER_LOCKS).find(([lock]) => (changedFiles ?? []).some((f) => posix.basename(f) === lock))?.[1];
    if (manager) notes.push(t('human.licence.otherManager', { manager }, lang));
    if (!changedFiles || changedFiles.some(isNpmLock)) { // the libraries did not change = nothing to say
      if (noBase) notes.push(t('human.licence.notCompared', {}, lang));
      if (unread) notes.push(t('human.licence.notRead', {}, lang));
    }
    const room = MAX_LICENCE_LINES - notes.length;
    const named = lines.length > room ? room - 1 : lines.length; // one line of the room says how many more there are
    const more = lines.length > named ? [t('human.licence.more', { count: lines.length - named }, lang)] : [];
    const notices = [...lines.slice(0, named), ...more, ...notes];
    for (const n of notices) warn(`${env.GITHUB_ACTIONS === 'true' ? '::warning::' : '⚠️  '}${n}`);
    for (const l of lines.slice(named)) out(`  ${l}`);
    if (env.GITHUB_STEP_SUMMARY && notices.length > 0) appendFileSync(env.GITHUB_STEP_SUMMARY, `### ${t('human.licence.heading', {}, lang)}\n\n${notices.map((l) => `- ${l}`).join('\n')}\n`);
  } catch (e) { out(`deps-audit: the licences were not checked (${e.code ?? e.name})`); }
}

/** CLI body; returns the exit code. `deps.audit(cwd)` and `deps.git(root, base)` are injectable (tests never touch the network). */
export async function main(args = process.argv.slice(2), { out = console.log, err = console.error, warn = console.warn, env = process.env, cwd = process.cwd(), audit = npmAudit, git = gitContext, onBase = lockOnBase, readBase = baseLock } = {}) {
  if (args.includes('--self-test')) {
    const results = runSelfTest();
    for (const r of results) out(`  ${r.ok ? '✅' : '❌'} ${r.label}${r.ok ? '' : ` — ${r.detail}`}`);
    const bad = results.filter((r) => !r.ok).length;
    out(`\nsebetest deps-audit: ${results.length - bad}/${results.length}`);
    return bad === 0 ? 0 : 1;
  }
  const root = opt(args, '--root') ? resolve(opt(args, '--root')) : projectRoot(env, cwd);
  const today = opt(args, '--today') ?? new Date().toISOString().slice(0, 10);
  let data;
  let allowlist;
  let config;
  let base;
  // T12a4: config, audited folders and the exceptions (auditAllowlist) come from the trusted copy in the gate (TEAMWAIN_TRUSTED_ROOT), never from the PR tree;
  // the PR tree is only audited (lockfiles). Locally = the project itself. A broken trusted configuration fails closed (exit 2).
  const dataRoot = trustedDataRoot(env, root);
  try {
    config = loadProjectConfig(dataRoot);
    base = config.project.defaultBranch;
    if (skippedByProfile(args, dataRoot)) {
      out('deps-audit: the project is not a web app, nothing to check');
      noticeLicences({ root, config, dirs: [], changedFiles: git(root, base).changedFiles, readBase, env, out, warn });
      return 0;
    }
    data = loadDepsAuditData(dataRoot);
    allowlist = loadAuditAllowlist(dataRoot).allowlist;
  } catch (e) {
    err(`❌ deps-audit: the configuration cannot be loaded — ${e.message}`);
    return 2;
  }
  const dirs = auditDirs(root, data);
  const change = git(root, base);
  noticeLicences({ root, config, dirs, changedFiles: change.changedFiles, readBase, env, out, warn });
  if (dirs.length === 0 && args.includes('--allow-empty') && data.dirs.every((d) => !hasDependencies(join(root, d)))) { out('✅ deps-audit: the project installs no libraries, nothing to check'); return 0; }
  const off = args.includes('--allow-empty') && (dirs.length > 0 || otherPackageManager(root, data.dirs)) ? auditSwitchedOff(root, data, base, onBase) : null;
  if (off) { err(`🔴 deps-audit: kontrola knihoven NEPROBĚHLA — ${off}`); return 1; }
  const manager = dirs.length === 0 && args.includes('--allow-empty') ? otherPackageManager(root, data.dirs) : null;
  if (manager) {
    warn(`${env.GITHUB_ACTIONS === 'true' ? '::warning::' : '⚠️  '}deps-audit: kontrola knihoven NEPROBĚHLA, protože projekt používá ${manager} a kontrola umí jen npm (package-lock.json). Knihovny nikdo nehlídá; přejdi na npm, nebo je kontroluj jinak.`);
    return 0;
  }
  if (dirs.length === 0) { err('❌ deps-audit: nenalezena ANI JEDNA složka s package-lock.json — kontrola oslepla'); return 2; }

  let mode = decideStrictness({ ...change, envStrict: env.AUDIT_STRICT === '1' });
  if (args.includes('--strict')) mode = { strict: true, why: '--strict' };
  if (args.includes('--no-strict')) mode = { strict: false, why: '--no-strict' };
  out(`deps-audit: ${mode.strict ? 'ZÁVAZNÝ (červená)' : 'INFORMATIVNÍ (žlutá)'} — ${mode.why}`);
  const say = mode.strict ? err : warn;
  const mark = mode.strict ? '🔴' : '⚠️ ';

  for (const a of allowlist) {
    const p = allowEntryProblems(a, today);
    if (p.length > 0) warn(`⚠️  auditAllowlist ${a?.dir}:${a?.ghsa ?? a?.package}: ${p.join(', ')}`);
  }
  const outcomes = await Promise.all(dirs.map(async (dir) => {
    const { json, err: npmErr } = await audit(join(root, dir));
    const ev = evaluateAudit(dir, json, allowlist, today);
    if (ev.status === 'skipped' && npmErr && !ev.notes.length) ev.notes.push(npmErr.slice(0, 120));
    if (ev.status === 'skipped' && npmErr && /timeout|nepodařilo spustit/.test(npmErr)) ev.notes.push(npmErr.slice(0, 120));
    return { dir, ...ev };
  }));
  let problems = 0;
  let skipped = 0;
  for (const o of outcomes) {
    if (o.status === 'skipped') { skipped += 1; say(`${mark} ${o.dir}: audit závislostí NEPROBĚHL — ${o.notes.join('; ')}`); continue; }
    for (const n of o.notes) warn(`⚠️  ${o.dir}: ${n}`);
    if (o.status === 'red') {
      problems += o.findings.length;
      for (const f of o.findings) say(`  ${mark} ${o.dir}: ${f.package} (${f.severity}) ${f.advisory}`);
    } else out(`  ✅ ${o.dir}: bez high/critical${o.allowed.length ? ` (výjimek z auditAllowlist: ${o.allowed.length})` : ''}`);
  }
  const skipIsRed = args.includes('--fail-on-skip') && skipped > 0;
  if ((mode.strict && (problems > 0 || skipped > 0)) || skipIsRed) {
    err(`\n❌ deps-audit: ${problems} nálezů high/critical, ${skipped} složek bez výsledku (v závazném běhu je i „přeskočeno“ červená)`);
    err('Oprava: zvedni verzi balíčku, nebo zapiš krátkou výjimku do datového souboru `files.publicEndpoints` → auditAllowlist (dir, ghsa, package, reason, added, expires — nejvýš 30 dní).');
    return 1;
  }
  if (problems > 0 || skipped > 0) warn(`\n⚠️  deps-audit: ${problems} nálezů, ${skipped} složek bez výsledku — informativní běh (PR nemění závislosti), plný audit běží na výchozí větvi`);
  else out(`✅ deps-audit: ${dirs.length} složek zkontrolováno`);
  return 0;
}
