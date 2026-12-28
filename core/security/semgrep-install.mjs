// Ported from <upstream> scripts/security/lib/semgrep-install.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/semgrep-install.mjs - where Semgrep comes from (preinstalled under root, persistent cache, fresh install from a hash-pinned lockfile). Verification logic 1:1;
// generalisation: the preinstall dir and the hint come from `files.semgrep` (no default location in core), cache / temp names are `teamwain-*`.

import { existsSync, lstatSync, mkdirSync, readdirSync, statSync, accessSync, constants } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { PIP_INDEX, TIMEOUTS, bin, exe, isTimeout, run, tempDir } from './semgrep-proc.mjs';
import * as core from './semgrep-core.mjs';

// ── Semgrep mimo checkout ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Trvalá cache `~/.cache/teamwain-semgrep` (mimo repo); bez zapisovatelného domova dočasná složka procesu (mkdtemp, ne předvídatelná cesta v /tmp). */
let persistentBase = null;
export function venvBase() {
  if (persistentBase) return persistentBase;
  const home = join(homedir(), '.cache', 'teamwain-semgrep');
  try { mkdirSync(home, { recursive: true }); accessSync(home, constants.W_OK); persistentBase = home; } catch { persistentBase = tempDir('teamwain-semgrep-'); }
  return persistentBase;
}
export const venvDir = (version) => join(venvBase(), version);
export const pyOf = (dir) => join(dir, bin, exe('python'));
export const semgrepBin = (dir) => join(dir, bin, exe('semgrep'));

/** Cesta k Semgrepu požadované verze ve venv `dir`, nebo null. Verze se čte z metadat balíčku (`semgrep --version` bez sítě čeká ~100 s). */
export function findSemgrep(version, dir = venvDir(version)) {
  if (!existsSync(semgrepBin(dir)) || !existsSync(pyOf(dir))) return null;
  const r = run(pyOf(dir), ['-c', "import importlib.metadata as m;print(m.version('semgrep'))"], TIMEOUTS.version);
  return r.status === 0 && r.stdout.trim() === version ? semgrepBin(dir) : null;
}

/** Diagnostika při selhání instalace: verze Pythonu a pipu ve venv a dosažitelnost indexu (egress allowlist serveru, proxy). Jen hlášení, nic se nemění. */
export function diagnoseInstallEnv(dir) {
  const py = run(pyOf(dir), ['--version'], 10_000);
  const pip = run(pyOf(dir), ['-m', 'pip', '--version'], 20_000);
  const probe = run(pyOf(dir), ['-c', `import urllib.request as u;u.urlopen('${PIP_INDEX}/semgrep/', timeout=8).close();print('ok')`], 20_000);
  const reach = probe.status === 0 ? 'PyPI dosažitelné' : `PyPI NEDOSAŽITELNÉ (${(probe.stderr || '').trim().split('\n').pop().slice(0, 160) || 'timeout'}) — zkontroluj egress allowlist runneru (pypi.org, files.pythonhosted.org)`;
  return `${(py.stdout || py.stderr || '?').trim()}; ${(pip.stdout || '?').trim().split(' from ')[0]}; ${reach}`;
}

/** Instalace jen z lockfile s hashi do venv `dir`. Vrací { ok } nebo { ok: false, why }. */
export function installSemgrep(version, requirementsFile, dir = venvDir(version)) {
  // POUCENI(#714): chybějící lockfile končí HNED, před venv, pipem i diagnostikou — jinak test s neexistující cestou dělal na pmci při každém checku dotaz na pypi.org (28×/h v logu firewallu).
  if (!existsSync(requirementsFile)) return { ok: false, why: `chybí lockfile ${requirementsFile}; nic se neinstaluje` };
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const v = run(py, ['-m', 'venv', '--clear', dir], TIMEOUTS.venv);
  if (v.status !== 0) return { ok: false, why: `python -m venv: ${isTimeout(v) ? 'timeout' : (v.error?.code ?? v.status)} ${(v.stderr || '').trim().split('\n').pop()}` };
  const p = run(pyOf(dir), ['-m', 'pip', 'install', '--isolated', '--disable-pip-version-check', '--no-deps', '--require-hashes', '--only-binary=:all:', '--index-url', PIP_INDEX, '--quiet', '-r', requirementsFile], TIMEOUTS.pip);
  if (p.status !== 0) return { ok: false, why: `pip install: ${isTimeout(p) ? 'timeout' : p.status} ${core.describePipFailure(p.stderr)} || ${diagnoseInstallEnv(dir)}` };
  return findSemgrep(version, dir) ? { ok: true } : { ok: false, why: 'po instalaci nesedí verze balíčku semgrep' };
}

// ── Předinstalace pod rootem (server) ──────────────────────────────────────────────────────────────────────────────────────

const MAX_TREE_PROBLEMS = 10;

/** Problémy se strom: každá položka musí patřit `ownerUid` (root = 0) a nesmí mít zápis pro skupinu ani ostatní. Symlinky se nesledují (jen vlastník odkazu). */
export function trustedTreeProblems(dir, ownerUid = 0) {
  const problems = [];
  const bad = (st) => st.uid !== ownerUid || (st.mode & 0o022) !== 0;
  const note = (p, st) => { if (problems.length < MAX_TREE_PROBLEMS) problems.push(`${p} (uid ${st.uid}, práva ${(st.mode & 0o777).toString(8)})`); };
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) { if (st.uid !== ownerUid) note(p, st); continue; }
      if (bad(st)) note(p, st);
      if (st.isDirectory()) walk(p);
    }
  };
  try { const top = lstatSync(dir); if (bad(top)) note(dir, top); walk(dir); } catch (e) { problems.push(`strom nejde přečíst: ${e.code ?? e.message}`); }
  return problems;
}

/**
 * Předinstalovaný Semgrep `<base>/<verze>` (`base` = `<preinstallDir>/semgrep` z `files.semgrep`; bez něj žádná předinstalace). Použitelný jen když: nadřazené složky, celý strom, `bin/semgrep` i `bin/python`
 * (po rozvinutí symlinku) patří `ownerUid` a nemají zápis pro skupinu ani ostatní a balíček má požadovanou verzi. Vrací { binary } nebo { reason }.
 */
export function preinstalledSemgrep(version, { base, ownerUid = 0 } = {}) {
  if (!base) return { reason: 'no preinstall dir configured (files.semgrep → preinstallDir)' };
  if (process.platform === 'win32') return { reason: 'předinstalace se na Windows nepoužívá' };
  const dir = join(base, version);
  if (!existsSync(semgrepBin(dir))) return { reason: `${dir} neexistuje` };
  const bad = (st) => st.uid !== ownerUid || (st.mode & 0o022) !== 0;
  const problems = [];
  for (const p of [dirname(base), base, dir, join(dir, bin), semgrepBin(dir), pyOf(dir)]) {
    try { if (bad(statSync(p))) problems.push(p); } catch { problems.push(`${p} (chybí)`); }
  }
  problems.push(...trustedTreeProblems(dir, ownerUid));
  if (problems.length > 0) return { reason: `${dir} není důvěryhodný: ${problems.slice(0, 4).join('; ')}` };
  const found = findSemgrep(version, dir);
  return found ? { binary: found } : { reason: `${dir}: balíček semgrep nemá verzi ${version}` };
}

/** Self-hosted runner = `RUNNER_ENVIRONMENT=self-hosted` nebo existuje nastavená složka předinstalace. Tam se Semgrep neinstaluje, musí být předinstalovaný. */
export const isSelfHostedRunner = (toolsDir, env = process.env) => env.RUNNER_ENVIRONMENT === 'self-hosted' || Boolean(toolsDir && existsSync(toolsDir));
export const DEFAULT_INSTALL_HINT = 'install the pinned Semgrep under the preinstall dir as root (files.semgrep → preinstallDir; set installHint to point at your runbook)';

/**
 * Semgrep pro běh. `fresh` (závazný běh) = nová složka z `mkdtemp`, instaluje se vždy a po běhu se smaže; jinak trvalá cache.
 * Vrací { binary } nebo { error }.
 */
export function acquireSemgrep(version, requirementsFile, { fresh = false, tools = {}, selfHosted = isSelfHostedRunner(tools.dir) } = {}) {
  const hint = tools.hint ?? DEFAULT_INSTALL_HINT;
  const pre = preinstalledSemgrep(version, tools.base ? { base: tools.base, ownerUid: tools.ownerUid } : {});
  if (pre.binary) return { binary: pre.binary, source: 'předinstalovaný pod rootem' };
  if (selfHosted) return { error: `na self-hosted runneru musí být Semgrep ${version} předinstalovaný pod rootem (${pre.reason}); ${hint}` };
  const dir = fresh ? tempDir('teamwain-semgrep-run-') : venvDir(version);
  const have = fresh ? null : findSemgrep(version, dir);
  if (have) return { binary: have };
  const inst = installSemgrep(version, requirementsFile, dir);
  return inst.ok ? { binary: findSemgrep(version, dir) } : { error: inst.why };
}

