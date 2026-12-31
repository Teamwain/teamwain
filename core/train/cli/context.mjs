// Shared context of the captain CLI commands (T2c2b2). Every piece of configuration that decides trust, risk, names or what may be merged
// (teamwain.config.json, release-train data, conflict allowlist, risk rules, runtime service accounts) is read from the DEFAULT BRANCH through the
// GitHub contents API (`?ref=<defaultBranch>`), never from the checkout of a PR. A copy in the local checkout that differs from the default
// branch is reported in `mismatch`; commands that merge refuse to continue then (`mergeBlocked`). Unreadable data = the context throws (fail closed).
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONFIG_FILE, parseProjectConfig, loadProjectConfig, projectRoot, protectedPathsOf } from '#core/config/index.mjs';
import { normalizeRiskB } from '#core/config/risk-b.mjs';
import { validateRisk } from '#core/risk/risk.mjs';
import { trainNames, validBranch, withInstalledNames } from '#core/train/names.mjs';

/** Sorted-key JSON text: two copies of the same data compare equal whatever the key order or whitespace. */
export const canonJson = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** Reader of a file at the tip of the default branch through the contents API. @returns async (path) => text */
export function makeRefReader(gh, defaultBranch) {
  return async (path) => {
    const enc = String(path).split('/').map(encodeURIComponent).join('/');
    const r = await gh.call('GET', `/contents/${enc}?ref=${encodeURIComponent(defaultBranch)}`);
    if (!r || r.encoding !== 'base64' || typeof r.content !== 'string') throw new Error(`${path}: nečitelné z větve ${defaultBranch}`);
    return Buffer.from(r.content, 'base64').toString('utf8');
  };
}

const parse = (text, what) => { try { return JSON.parse(text); } catch (e) { throw new Error(`${what}: není platný JSON (${e.message.slice(0, 60)})`); } };

/**
 * Normalised conflict-allowlist data. No data file configured = `allowlist: undefined` (the core default: a same-patch head gets NO relief, fail closed — T2r2),
 * `stavPaths: []`. A configured file gives the rule list (an explicit empty list is a project decision). Invalid shape throws.
 */
export function normalizeAllowlistData(data) {
  const d = data ?? {};
  // Port fix (review PR #71): only an explicit `rules` array turns same-patch relief on; a file without `rules` = no relief (fail closed, T2r2).
  const rules = d.rules ?? [];
  const stavPaths = d.stavPaths ?? [];
  const okRule = (r) => r && typeof r.pattern === 'string' && r.pattern && typeof r.strategy === 'string';
  if (!Array.isArray(rules) || !rules.every(okRule) || !Array.isArray(stavPaths) || !stavPaths.every((g) => typeof g === 'string' && g)) throw new Error('conflictAllowlist: očekává { rules: [{pattern, strategy}], stavPaths: [glob] }');
  return { allowlist: data && Array.isArray(d.rules) ? rules : undefined, stavPaths };
}

/**
 * @param {object} p { gh, root, env, readRef } — `readRef` (async path → text) is injected in tests; default = contents API of `gh` on the default branch.
 * @returns {{ project, repo, defaultBranch, cfg, names, allowlist, stavPaths, riskConfig, runtimeSa, mismatch: string[], mergeBlocked: string|null }}
 */
export async function loadTrainContext({ gh, env = process.env, root = projectRoot(env), readRef, repoInfo } = {}) {
  const local = loadProjectConfig(root);
  const defaultBranch = validBranch(local.project.defaultBranch);
  if (!defaultBranch) throw new Error('project.defaultBranch není platná větev');
  // Port fix (review PR #71): `defaultBranch` comes from the checkout, so a PR could point every "default branch" read at its own branch.
  // Upstream had `master` hard-coded; here the branch must equal the repository's real default branch (GitHub API) and the client repo
  // must be the configured repo. `repoInfo` is injectable for tests; without an injected reader the API is always asked.
  if (gh?.repo && gh.repo !== local.project.repo) throw new Error(`repo klienta ${gh.repo} ≠ project.repo ${local.project.repo}`);
  const info = repoInfo ?? (readRef ? null : await gh.call('GET', ''));
  if (info !== null && info?.default_branch !== defaultBranch) throw new Error(`project.defaultBranch ${defaultBranch} ≠ výchozí větev repa ${info?.default_branch ?? '?'}`);
  const read = readRef ?? makeRefReader(gh, defaultBranch);
  const project = parseProjectConfig(parse(await read(CONFIG_FILE), CONFIG_FILE));
  const mismatch = [];
  if (project.project.defaultBranch !== defaultBranch || project.project.repo !== local.project.repo) mismatch.push(CONFIG_FILE);
  const names = project.files;
  const train = parse(await read(names.releaseTrain), names.releaseTrain);
  const optional = async (path) => (path ? parse(await read(path), path) : null);
  const allowData = await optional(names.conflictAllowlist);
  const risk = await optional(names.risk);
  const runtimeSa = await optional(names.runtimeSa);
  // Local checkout copies must equal the default branch (a PR checkout may carry its own, e.g. trust.actors or riskB).
  const sources = [[CONFIG_FILE, parse(await read(CONFIG_FILE), CONFIG_FILE)], [names.releaseTrain, train], [names.conflictAllowlist, allowData], [names.risk, risk], [names.runtimeSa, runtimeSa]];
  for (const [path, remote] of sources) {
    const file = path ? resolve(root, path) : null;
    if (!file || !existsSync(file)) continue;
    let here;
    try { here = parse(readFileSync(file, 'utf8'), path); } catch { here = Symbol('unreadable'); }
    if (typeof here === 'symbol' || canonJson(here) !== canonJson(remote)) mismatch.push(path);
  }
  const tn = trainNames(train);
  if (!tn.ok) throw new Error(`release-train: ${tn.reason}`);
  const { allowlist, stavPaths } = normalizeAllowlistData(allowData);
  let riskConfig = null;
  if (risk) {
    validateRisk(risk);
    // T94m: the same list as everywhere else (protectedPathsOf); the Semgrep data only say where the rules are - a file that is not there = the default folder, any other failure stops the captain
    let semgrepDir;
    try { semgrepDir = (await optional(names.semgrep))?.configDir; } catch (e) { if (e?.status !== 404) throw e; }
    riskConfig = { ...risk, b: { ...risk.b, paths: [...new Set([...risk.b.paths, ...protectedPathsOf(project, { semgrepDir })])] } };
  }
  const cfg = { ...withInstalledNames(train, tn.names), trust: train.trust ?? { actors: project.trust?.actors ?? [], ...(project.trust?.roles ? { roles: project.trust.roles } : {}) }, riskB: normalizeRiskB(train) };
  return { project, repo: project.project.repo, defaultBranch, cfg, names: tn.names, allowlist, stavPaths, riskConfig, runtimeSa, mismatch, mergeBlocked: mismatch.length ? `konfigurace v checkoutu se liší od větve ${defaultBranch}: ${mismatch.join(', ')}` : null };
}
