// Deploy adapter `firebase`: inventory, window plan, dependency graph, secrets, HTTP checks (T2e1) and deploy steps (T2e2). Pure
// functions over project files - no network; the steps are built as argv data and never executed here. Rollback, fingerprints and records: T2e3.
// All project specifics come from the call context: `ctx = { root, config }` (config.adapterOptions['deploy-firebase'], config.files.*).
import { existsSync, readdirSync } from 'node:fs';
import { relative, resolve, join, sep } from 'node:path';
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { codebaseNameOf, projectRootOf, readData, realInside, resolveOptions } from './lib/options.mjs';
import { buildGraph, exportsFromIndex, indexCore, transitiveFiles } from './lib/graph.mjs';
import { packagesForCodebase } from './lib/packages.mjs';
import { STATUS, planDeploy } from './lib/plan.mjs';
import { buildDeploySteps } from './lib/build-steps.mjs';
import { loadHttpChecks, selectHttpChecks } from './lib/http-checks.mjs';
import { SECRETS_DEFINITION_FILES, secretsUsedByFunction } from './lib/secrets-used.mjs';
import { layoutOf, mergeRecordsPr } from './lib/records-merge.mjs';
import { RECORDS_BRANCH_PREFIX } from './lib/record-pr.mjs';
import { windowPlanFor, unitProblemsFor } from './lib/window-plan.mjs';
import { manualActions } from './lib/after-manual.mjs';
import { driftAction } from './lib/after-drift.mjs';
import { installedName } from '#core/train/names.mjs';
import { runRulesDry, DEFAULT_RULES_WORKFLOW, rulesFileMap } from './lib/rules-autodry.mjs';
import { DEFAULT_RULES_LABEL } from './lib/rules-drift.mjs';
import { endpointScanFor, probeTargetsFor } from './lib/endpoint-adapter.mjs';
import { newFunctionsAt } from './lib/new-fn-names.mjs';

/** Statuses of lib/plan.mjs -> the core's UNIT_STATUS. */
export const STATUS_MAP = {
  [STATUS.new]: UNIT_STATUS.new,
  [STATUS.moved]: UNIT_STATUS.moved,
  [STATUS.changed]: UNIT_STATUS.changed,
  [STATUS.same]: UNIT_STATUS.same,
  [STATUS.baselineOnly]: UNIT_STATUS.baselineOnly,
  [STATUS.liveOnly]: UNIT_STATUS.liveOnly,
};

const posix = (p) => p.split(sep).join('/');

/** Expand a trailing `/*` of a codebase root into its sub-directories (one codebase per module dir). */
function codebaseDirs(root, roots) {
  const label = 'adapterOptions.deploy-firebase.codebaseRoots';
  return roots.flatMap((rel) => {
    if (!rel.endsWith('/*')) { realInside(root, rel, label); return [rel]; }
    const parent = rel.slice(0, -2);
    const abs = realInside(root, parent, label);
    if (!existsSync(abs)) return [];
    const entries = readdirSync(abs, { withFileTypes: true }).filter((e) => e.name !== 'node_modules');
    // Review of PR #39: like upstream only real directories are codebases (a symlink inside the project is skipped, not a second
    // codebase); a symlink pointing out of the project is an error instead of being skipped silently.
    for (const e of entries) if (e.isSymbolicLink()) realInside(root, posix(join(parent, e.name)), label);
    return entries.filter((e) => e.isDirectory()).map((e) => posix(join(parent, e.name))).sort();
  });
}

/** Codebases of the project: the source graph, the exports and the index.ts core for every configured root with a `src/index.ts`. */
export function loadCodebases(ctx) {
  const opts = resolveOptions(ctx);
  const root = projectRootOf(ctx);
  const out = [];
  for (const rel of codebaseDirs(root, opts.codebaseRoots)) {
    const dir = resolve(root, rel);
    const src = join(dir, 'src');
    // Review of PR #39: the entry points read below (src/, src/index.ts, package.json) must not lead out of the project either.
    const label = 'adapterOptions.deploy-firebase.codebaseRoots';
    for (const f of ['src', 'src/index.ts', 'package.json', ...SECRETS_DEFINITION_FILES.map((d) => `src/${d}`)]) realInside(root, posix(join(rel, f)), label);
    let exports;
    try { exports = exportsFromIndex(src); } catch { continue; }       // a root without src/index.ts is not a codebase
    const { forward } = buildGraph(src, { packages: packagesForCodebase(root, dir, opts.localPackages) });
    // Verifier of PR #39: a JSON leaf of the graph (`../x.json`, a symlinked .json) must stay inside the project like the entry points.
    for (const f of forward.keys()) realInside(root, f, label);
    out.push({ rel, codebase: codebaseNameOf(opts, rel), dir, src, exports, forward });
  }
  return out;
}

const adapter = {
  kind: 'deploy',
  name: 'firebase',

  /** Functions of the registry as deploy units; each carries its runtime account when the runtime-sa file names one. */
  async inventory(ctx = {}) {
    const registry = readData(ctx, 'functionsRegistry');
    if (!registry) return [];
    if (!Array.isArray(registry.functions)) throw new Error('files.functionsRegistry: the functions array is missing');
    const sa = readData(ctx, 'runtimeSa');
    // Upstream window-plan reports a function missing from runtime-sa as an error; never deploy it silently under a default account.
    const missing = sa ? registry.functions.filter((f) => !sa.functions?.[f.name]).map((f) => f.name) : [];
    if (missing.length) throw new Error(`files.runtimeSa: no runtime account for ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ` (+${missing.length - 5})` : ''} (fail closed)`);
    return registry.functions.map((f) => ({
      name: f.name, class: f.class ?? 'normal', codebase: f.codebase, module: f.module, trigger: f.trigger,
      ...(sa ? { runtimeAccount: sa.functions[f.name].current, accountTarget: sa.functions[f.name].target ?? null, accountStatus: sa.functions[f.name].status ?? null } : {}),
    }));
  },

  /**
   * Window plan = the upstream fingerprint plan (`ctx.current`, `ctx.baseline`: `{ name: hash }`). Without both, there is no plan:
   * upstream `plan.mjs` stops (exit 2) instead of guessing, so this returns an error and nothing to deploy (review of PR #33 — an
   * import-closure fallback invented here would silently skip changes in package.json, index.ts globals, extraInputs, templates).
   */
  async planWindow({ units = [], ctx = {} } = {}) {
    if (!ctx.current || !ctx.baseline) {
      return { rows: [], toDeploy: [], errors: ['window plan needs fingerprints (ctx.current + ctx.baseline) — nothing planned (fail closed, as upstream)'] };
    }
    const p = planDeploy({ current: ctx.current, baseline: ctx.baseline, registry: { functions: units }, live: ctx.live ?? null,
      allowFrozen: ctx.allowFrozen ?? null, currentCodebase: ctx.currentCodebase, baselineCodebase: ctx.baselineCodebase, options: resolveOptions(ctx) });
    const rows = p.rows.map((r) => ({ ...r, status: STATUS_MAP[r.status] }));
    return { rows, toDeploy: p.rows.filter((r) => [STATUS.new, STATUS.changed, STATUS.moved].includes(r.status)).map((r) => r.name), errors: p.errors };
  },

  /**
   * Deploy steps for the plan as DeployStep[] (argv data, never executed). Fail closed: a plan error, a function the automated deployer
   * must not deploy (first account move, wide rights, no actAs, not in the build-account list) or a missing mapping gives NO step; the
   * reasons ride on the array as `errors` (like `unchecked` of httpChecks - the contract returns a list, so it is not changed).
   */
  async buildSteps({ plan, ctx = {} } = {}) {
    const opts = resolveOptions(ctx);
    const registry = readData(ctx, 'functionsRegistry');
    const map = readData(ctx, 'runtimeSa');
    const mig = readData(ctx, 'buildMigrated');
    if (mig && !Array.isArray(mig.functions)) throw new Error('files.buildMigrated: the functions array is missing');
    // Review of PR #41: upstream stops the window without the build-account list; leaving the key out must not switch the check off.
    if (registry && map && !mig && opts.buildAccountCheck !== false) {
      return Object.assign([], { errors: ['files.buildMigrated is not configured - set it, or turn the check off explicitly (adapterOptions.deploy-firebase.buildAccountCheck: false)'], skipped: [] });
    }
    return buildDeploySteps({ plan: plan ?? { rows: [], errors: [] }, registry, map, buildMigrated: mig ? new Set(mig.functions) : null, opts });
  },

  /** HTTP checks from files.publicEndpoints for the given units. */
  async httpChecks({ units = [], ctx = {} } = {}) {
    const doc = readData(ctx, 'publicEndpoints');
    if (!doc) return Object.assign([], { unchecked: units.map((u) => u.name).sort() });
    const checks = loadHttpChecks(doc, resolveOptions(ctx));
    const { checks: picked, unchecked } = selectHttpChecks({ only: new Set(units.map((u) => u.name)), checks });
    // `unchecked` (upstream R1): units without a check; the contract returns HttpCheck[], so it rides on the array (like `reason` of buildSteps)
    return Object.assign(picked.map(([name, url, expectStatus, kind]) => ({ name, url, expectStatus, ...(kind ? { kind } : {}) })), { unchecked });
  },

  /** T2d1: scan of the HTTP endpoints of the project (guard before the work, or an entry in files.publicEndpoints). Fail closed: no data file = error. */
  async endpointScan(ctx = {}) { return endpointScanFor(ctx); },

  /** T2d1: what the endpoint probe may call (functions with URL, HTTP checks, allowed hosts, query strings of get-safe endpoints). */
  async probeTargets(ctx = {}) { return probeTargetsFor(ctx, (c) => this.inventory(c)); },

  /** Files (relative to the project root) in the import closure of a function: what a change could affect it through. */
  async dependenciesOf(name, ctx = {}) {
    const root = projectRootOf(ctx);
    for (const cb of loadCodebases(ctx)) {
      const file = cb.exports.get(name);
      if (!file) continue;
      const core = indexCore(cb.src, cb.forward);
      return [...new Set([...transitiveFiles(file, cb.forward), ...core.files])].map((f) => posix(relative(root, f))).sort();
    }
    return [];
  },

  /** Secret keys the functions actually read (union over all codebases), sorted. */
  async secretsUsed(ctx = {}) {
    const keys = new Set();
    for (const cb of loadCodebases(ctx)) {
      const core = indexCore(cb.src, cb.forward);
      const byFn = secretsUsedByFunction({ srcDir: cb.src, exports: cb.exports, forward: cb.forward, extraFiles: [...core.files] });
      for (const list of Object.values(byFn)) for (const k of list) keys.add(k);
    }
    return [...keys].sort();
  },

  /** AUTO-1 path A (T2c2c): merges the PR with fingerprints only when it is pure data (lib/records-merge.mjs); the fingerprint format and file layout are this adapter's data. Never throws. */
  async mergeRecords({ gh, number, ctx = {}, ...opts } = {}) {
    let layout;
    try { layout = layoutOf(ctx.config); } catch (err) { return { status: 'waiting', reasons: [String(err.message).slice(0, 200)], url: '' }; }
    return mergeRecordsPr({ gh, number, layout, ...opts });
  },

  /** T2c3a: what the server may deploy in this window (lib/window-plan.mjs): the steps within the window budget, the `manual` rest, STOP on a plan error. Never throws. */
  async windowPlan({ plan, ctx = {}, budgetMin = null, includeCritical = true } = {}) { return windowPlanFor({ plan, ctx, budgetMin, includeCritical }); },

  /** T2c3a: why a hotfix of these units must not go (runtime account, build account), fail closed. */
  async unitProblems({ names = [], ctx = {} } = {}) { return unitProblemsFor({ names, ctx }); },

  /**
   * T2g4b3 (an OPTIONAL function, not in the contract list: an adapter without it = no new-function deploy): the functions the new-function workflow may deploy, by the evidence the injected
   * `read(path) -> text` returns (a git ref, the default branch or a checkout) -> `{ candidates, migrated }` (alphabetical; `migrated` = the build-account list). Throws on a missing / broken file (fail closed).
   */
  async newFunctions({ ctx = {}, read } = {}) { return newFunctionsAt({ config: ctx.config, read }); },

  /** T2c3a: branches of PRs with the deployment records; the window waits while such a PR is open. */
  recordsBranchPrefix() { return RECORDS_BRANCH_PREFIX; },

  /** T2c3b: "by hand" items of the window plan → 🟡 lines (wording of this adapter). */
  manualActions(items, opts = {}) { return manualActions(items, opts); },

  /** T2c3b: sentences of the rules / index drift → { actions, detail } (🟡 lines; the window never deploys rules). */
  driftAction(rulesDrift, driftError, autoDry = null, ctx = {}) {
    return driftAction(rulesDrift, driftError, autoDry, { workflowLabel: ctx.config?.adapterOptions?.['deploy-firebase']?.rulesWorkflowLabel ?? DEFAULT_RULES_LABEL });
  },

  /** T2c3b: a rules / index drift after the window → a DRY RUN of the rules workflow (never real). `dispatch(gh, workflow, inputs)` is injected. Never throws. */
  async runRulesDry({ gh, dispatch, sha, now, ctx = {}, ...decision } = {}) {
    const o = ctx.config?.adapterOptions?.['deploy-firebase'] ?? {};
    let files;
    try { files = [...new Set(Object.values(rulesFileMap(o.rulesFiles)))]; } catch { files = null; }
    if (!files) return { status: '⚠️ zkouška pravidel přeskočena — neplatné rulesFiles v konfiguraci', dispatched: false, what: '' };
    return runRulesDry({ gh, dispatch, sha, now, workflow: installedName(ctx.names, o.rulesWorkflow ?? DEFAULT_RULES_WORKFLOW), files, ...decision });
  },
};

export default adapter;
