// Ported from <upstream> scripts/ops/lib/factory-repos.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l2) are listed in docs/rozhodnuti/T2l2-vyber-prace.md
// scripts/ops/lib/factory-repos.mjs — TOVARNA-REPA-1 (#1497): registr repozitářů Teamwain (dispatch.factoryRepos).
// Nové repo = nový záznam, ne nový kód. Validátor (prompt-issue.mjs) a brána (issue-gate*.mjs) z něj berou cílovou větev a pravidla repa.
// 🔴 FAIL CLOSED: neznámé pole, neplatný mode / merge, defaultBase mimo baseBranches, neznámé repo, větev s `..` = výjimka / chyba.
// POUCENI(#1497): pro defaultRepo (web) vrací rulesFor tentýž objekt work-queue.json a bez pole `base` se registr ani nečte → web beze změny.
// Port changes (T2l2): the registry is PROJECT DATA (`files.dispatch` › `factoryRepos`, same shape as upstream deploy/factory-repos.json), not a file of the code; the teamwain repo itself
// is not in it. `loadFactoryRepos(root)` throws when the project has no registry (callers that need it fail closed). The default base branch of a registry-less repo is no longer
// the literal `master`: `baseFor` / `repoMetaErrors` take `defaultBranch` (project.defaultBranch). Everything else 1:1.

import { loadProjectConfig, loadProjectFile, projectRoot } from '#core/config/index.mjs';

const TOP_KEYS = new Set(['$comment', 'schemaVersion', 'defaultRepo', 'repos']);
const ENTRY_KEYS = new Set(['projectId', 'enabled', 'mode', 'baseBranches', 'defaultBase', 'merge', 'routinesAttached', 'riskDefault', 'repoCheck']);
const RULE_KEYS = new Set(['opusOnlyTouches', 'haikuForbiddenTouches']);
const MODES = ['shadow', 'live'];
const MERGES = ['kapitan', 'chat'];
const RISKS = ['A', 'B'];
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Segment větve: písmena, číslice, `_`, `-`, `.`; nesmí začínat `.` ani `-` (žádné `..`, žádný přepínač gitu).
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** Bezpečné jméno větve: segmenty oddělené `/`, žádné `..`, prázdný segment ani úvodní `-` / `.`; max 100 znaků. */
export function safeBranch(branch) {
  return typeof branch === 'string' && branch.length <= 100 && !branch.includes('..') && branch.split('/').every((s) => SEGMENT_RE.test(s));
}

/** Vzor z baseBranches: přesné jméno, nebo `prefix/*` (`*` jen jako celý poslední segment). */
const safePattern = (p) => typeof p === 'string' && (p.endsWith('/*') ? safeBranch(p.slice(0, -2)) : safeBranch(p));

/** Je větev povolená pro repo? `release/*` pokryje právě jeden další segment (`release/1.4.1` ano, `release/a/b` ne). */
export function baseAllowed(entry, branch) {
  if (!safeBranch(branch)) return false;
  return (entry?.baseBranches ?? []).some((p) => (p.endsWith('/*')
    ? branch.startsWith(p.slice(0, -1)) && !branch.slice(p.length - 1).includes('/') && branch.length > p.length - 1
    : branch === p));
}

const strList = (a) => Array.isArray(a) && a.length > 0 && a.every((s) => typeof s === 'string' && s !== '' && !s.includes('..') && !s.startsWith('/'));

/** Schéma registru; chyba = výjimka s popisem (nic se nespustí proti nejasnému registru).
 * T94m: `err.field` = the place in the registry, `err.unknownKey` = the name of a field there that nobody reads; both are language neutral, so a translated message (core/config/dispatch-shape.mjs) never quotes the Czech text. */
export function validateFactoryRepos(reg) {
  const need = (cond, msg, field, unknownKey) => { if (!cond) throw Object.assign(new Error(`factory repos: ${msg}`), { field, unknownKey }); };
  need(reg && typeof reg === 'object' && !Array.isArray(reg), 'není objekt', 'factoryRepos');
  for (const k of Object.keys(reg)) need(TOP_KEYS.has(k), `neznámé pole „${k}“`, 'factoryRepos', k);
  need(reg.schemaVersion === 1, 'schemaVersion musí být 1', 'schemaVersion');
  need(reg.repos && typeof reg.repos === 'object' && !Array.isArray(reg.repos), 'chybí repos', 'repos');
  for (const [repo, e] of Object.entries(reg.repos)) {
    const p = `repos["${repo}"]`;
    need(REPO_RE.test(repo), `${p}: klíč není owner/repo`, 'repos');
    need(e && typeof e === 'object' && !Array.isArray(e), `${p}: není objekt`, p);
    for (const k of Object.keys(e)) need(ENTRY_KEYS.has(k), `${p}: neznámé pole „${k}“`, p, k);
    need(typeof e.projectId === 'string' && /^[a-z0-9-]+$/.test(e.projectId), `${p}: projectId`, `${p}.projectId`);
    need(typeof e.enabled === 'boolean' && typeof e.routinesAttached === 'boolean', `${p}: enabled / routinesAttached musí být bool`, `${p}.${typeof e.enabled === 'boolean' ? 'routinesAttached' : 'enabled'}`);
    need(MODES.includes(e.mode), `${p}: mode musí být ${MODES.join(' | ')}`, `${p}.mode`);
    need(MERGES.includes(e.merge), `${p}: merge musí být ${MERGES.join(' | ')}`, `${p}.merge`);
    need(Array.isArray(e.baseBranches) && e.baseBranches.length > 0 && e.baseBranches.every(safePattern), `${p}: baseBranches`, `${p}.baseBranches`);
    need(safeBranch(e.defaultBase) && baseAllowed(e, e.defaultBase), `${p}: defaultBase musí být v baseBranches`, `${p}.defaultBase`);
    need(e.riskDefault === undefined || RISKS.includes(e.riskDefault), `${p}: riskDefault musí být A | B`, `${p}.riskDefault`);
    if (e.repoCheck !== undefined) {
      need(e.repoCheck && typeof e.repoCheck === 'object' && !Array.isArray(e.repoCheck), `${p}: repoCheck není objekt`, `${p}.repoCheck`);
      for (const [k, v] of Object.entries(e.repoCheck)) need(RULE_KEYS.has(k) && strList(v), `${p}: repoCheck.${k} (povolené ${[...RULE_KEYS].join(', ')}; neprázdný seznam cest bez ..)`, `${p}.repoCheck${RULE_KEYS.has(k) ? `.${k}` : ''}`, RULE_KEYS.has(k) ? undefined : k);
    }
  }
  need(typeof reg.defaultRepo === 'string' && Object.hasOwn(reg.repos, reg.defaultRepo), 'defaultRepo chybí v repos', 'defaultRepo');
  const d = reg.repos[reg.defaultRepo];
  need(d.enabled === true, 'defaultRepo není enabled', `repos["${reg.defaultRepo}"].enabled`);
  // Pravidla defaultRepo žijí ve work-queue.json (dnešní stav) — vlastní repoCheck / riskDefault by je tiše měnil.
  need(d.repoCheck === undefined && d.riskDefault === undefined, 'defaultRepo nesmí mít repoCheck ani riskDefault (pravidla jsou ve work-queue.json)', `repos["${reg.defaultRepo}"].${d.repoCheck === undefined ? 'riskDefault' : 'repoCheck'}`);
  return reg;
}

/** The project's registry of factory repos (`dispatch.factoryRepos`), validated; none / invalid = exception. */
export function loadFactoryRepos(root = projectRoot()) {
  if (!loadProjectConfig(root).files.dispatch) throw new Error('files.dispatch is not set (no registry of factory repos)');
  const reg = loadProjectFile('dispatch', root)?.factoryRepos;
  if (reg === undefined) throw new Error('dispatch data has no factoryRepos');
  return validateFactoryRepos(reg);
}

/** Záznam repa; neznámé repo = výjimka. */
export function repoEntry(repo, reg = loadFactoryRepos()) {
  if (typeof repo !== 'string' || !Object.hasOwn(reg.repos, repo)) throw new Error(`repo „${String(repo).slice(0, 80)}“ není v registru Teamwain (dispatch.factoryRepos)`);
  return reg.repos[repo];
}

/** Cílové repo: `--target-repo`, jinak GITHUB_REPOSITORY, jinak defaultRepo. Musí být v registru. */
export function resolveTargetRepo(flag, env, reg = loadFactoryRepos()) {
  const repo = flag ?? (env || reg.defaultRepo);
  return { repo, entry: repoEntry(repo, reg), isDefault: repo === reg.defaultRepo };
}

const union = (a, b) => [...new Set([...(a ?? []), ...(b ?? [])])];

/**
 * Pravidla pro repo: pro defaultRepo tentýž objekt `wq` (beze změny). Pro jiné repo kopie work-queue.json, kde se k
 * `repoCheck.haikuForbiddenTouches` a `limits.day.opusOnlyTouches` per-repo cesty PŘIDAJÍ (žádnou společnou neuberou), plus `factoryRepo`.
 */
export function rulesFor(repo, wq, reg = loadFactoryRepos()) {
  const entry = repoEntry(repo, reg);
  if (repo === reg.defaultRepo) return wq;
  const out = structuredClone(wq);
  const own = entry.repoCheck ?? {};
  out.repoCheck.haikuForbiddenTouches = union(wq.repoCheck.haikuForbiddenTouches, own.haikuForbiddenTouches);
  out.limits.day = out.limits.day ?? {};
  out.limits.day.opusOnlyTouches = union(wq.limits?.day?.opusOnlyTouches ?? wq.limits?.day?.forbiddenTouches, own.opusOnlyTouches);
  out.factoryRepo = { repo, entry };
  return out;
}

/** Záznam repa, pro které platí cfg: `cfg.factoryRepo` (rulesFor), jinak defaultRepo z registru. */
const entryOf = (cfg, load) => {
  if (cfg?.factoryRepo) return cfg.factoryRepo.entry;
  const reg = load();
  return reg.repos[reg.defaultRepo];
};

/**
 * Chyby hlavičky vůči repu (validateIssue): `base` mimo baseBranches; `riskDefault: B` a `risk` jiné než B.
 * Web bez `base` (cfg bez factoryRepo) = [] bez čtení registru (chování beze změny).
 */
export function repoMetaErrors(meta, cfg, load = loadFactoryRepos) {
  if (!meta || (!cfg?.factoryRepo && meta.base === undefined)) return [];
  let entry;
  try { entry = entryOf(cfg, load); } catch (err) { return [`registr repozitářů nejde načíst: ${String(err?.message ?? err).slice(0, 120)} (fail closed)`]; }
  const out = [];
  if (meta.base !== undefined && !baseAllowed(entry, meta.base)) out.push(`base „${String(meta.base).slice(0, 60)}“ není povolená větev repa (${entry.baseBranches.join(', ')})`);
  if (entry.riskDefault === 'B' && meta.risk !== undefined && meta.risk !== 'B') out.push(`repo má riskDefault B — hlavička risk: ${meta.risk} není povolená`);
  return out;
}

/** Target branch for the gate: `meta.base` (verified), else the repo's defaultBase; the default repo without `base` = `defaultBranch` without reading the registry. Invalid = exception. */
export function baseFor(meta, cfg, load = loadFactoryRepos, { defaultBranch } = {}) {
  if (!cfg?.factoryRepo && meta?.base === undefined) {
    if (typeof defaultBranch !== 'string' || !safeBranch(defaultBranch)) throw new Error('baseFor: defaultBranch (project.defaultBranch) is required');
    return defaultBranch;
  }
  const entry = entryOf(cfg, load);
  const base = meta?.base ?? entry.defaultBase;
  if (!baseAllowed(entry, base)) throw new Error(`base „${String(base).slice(0, 60)}“ není povolená větev repa (fail closed)`);
  return base;
}
