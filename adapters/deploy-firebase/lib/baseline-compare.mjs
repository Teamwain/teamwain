// Ported from <upstream> scripts/deploy/fingerprint-baseline.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Comparison of the stored fingerprints with reality (FP-1, FP-2): the body of the upstream CLI as a function. NOTHING is deployed and
// nothing is read from GCP. Everything that starts a process is injected (`git`, `loadEndpoints`, `ts`), so this file only reads project files.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { hashesOnly, computeFingerprints } from './fingerprint.mjs';
import { indexCore, resolveImport, transitiveFiles } from './graph.mjs';
import { packagesForCodebase } from './packages.mjs';
import { STATUS, planDeploy } from './plan.mjs';
import { analyzeImpact, describeHits } from './impact.mjs';
import { diffModule, parseModule } from './symbols.mjs';
import { STATE, anchorsFromHistory, bareImports, classifyFunction, depsImpact, groupNeedsDeploy, summarize } from './baseline.mjs';
import { projectRootOf, readData, resolveOptions } from './options.mjs';
import { checkRegistry } from './registry.mjs';
import { secretsUsedByFunction } from './secrets-used.mjs';

const posix = (p) => p.split(sep).join('/');
const listN = (xs, n = 3) => (xs.length <= n ? xs.join(', ') : `${xs.slice(0, n).join(', ')} ... (+${xs.length - n})`);
const HUB_TOP = 6;

/** Stored fingerprint file of a codebase: `<files.fingerprintsDir>/<codebase>.json` (relative to the project root). */
export function fingerprintRel(ctx, codebase) {
  const dir = ctx.config?.files?.fingerprintsDir;
  if (!dir) throw new Error('files.fingerprintsDir is not configured - nowhere to read the stored fingerprints from (fail closed)');
  if (!/^[a-z][a-z0-9-]*$/.test(codebase)) throw new Error(`codebase name "${codebase}" is not valid for a fingerprint file name`);
  return `${dir}/${codebase}.json`;
}
export const fingerprintPath = (ctx, codebase) => join(projectRootOf(ctx), fingerprintRel(ctx, codebase));
export function readBaseline(file) {
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Inputs of the fingerprints relative to the project root (for the "inputs == HEAD" check and the changed-file lists). */
export function fingerprintInputs(ctx, codebases) {
  const opts = resolveOptions(ctx);
  const reg = ctx.config?.files?.functionsRegistry;
  return [...codebases.flatMap((cb) => [`${cb.rel}/src`, `${cb.rel}/package.json`, `${cb.rel}/package-lock.json`, `${cb.rel}/tsconfig.json`, `${cb.rel}/vendor`]),
    ...Object.values(opts.localPackages), ...(reg ? [reg] : [])];
}

/** Fingerprints of the current tree (or of the tree at `ctx.root`): every codebase built and hashed with the SAME file set as the adapter. */
export function fingerprintProject({ ctx, loadCodebases, loadEndpoints, endpointsOf = null }) {
  const opts = resolveOptions(ctx);
  const root = projectRootOf(ctx);
  const registry = readData(ctx, 'functionsRegistry');
  const scans = loadCodebases(ctx);
  const owners = new Map();
  const fingerprints = {};
  const endpoints = {};
  for (const s of scans) {
    const ep = endpointsOf ? endpointsOf(s) : loadEndpoints(s.dir);
    Object.assign(endpoints, ep);
    Object.assign(fingerprints, computeFingerprints({ repoRoot: root, functionsDir: s.dir, endpoints: ep, registry, codebase: s.codebase, localPackages: opts.localPackages }));
    for (const name of s.exports.keys()) owners.set(name, [...(owners.get(name) ?? []), s.codebase]);
  }
  // Review of PR #44: like upstream loadAndFingerprint, the registry is checked against the code (exports, owners, codebases, declarations,
  // reachable secrets) and any error stops the run. Module ids are PM data upstream; here the registry's own modules are the known set.
  const reachable = {};
  for (const s of scans) Object.assign(reachable, secretsUsedByFunction({ srcDir: s.src, exports: s.exports, forward: s.forward, extraFiles: [...indexCore(s.src, s.forward).files] }));
  const regErrors = checkRegistry({
    reg: registry ?? { functions: [] }, exportNames: [...owners.keys()], modules: new Set((registry?.functions ?? []).map((f) => f.module).filter((m) => typeof m === 'string' && m && m !== 'legacy')), reachable, endpoints,
    pathExists: (p) => existsSync(join(root, p)), codebases: scans.map((s) => s.codebase), owners, extraCodebases: opts.extraCodebases,
  });
  const errors = regErrors.map((e) => `${e.fn}: ${e.msg}`);
  return { scans, registry, fingerprints, endpoints, errors, currentCodebase: Object.fromEntries([...owners].map(([n, cbs]) => [n, cbs[0]])) };
}

/** Compare the stored fingerprints with HEAD. Returns the table rows and everything the report prints; throws `Error` with `.exitCode` 2 for unmet preconditions. */
export function compareBaseline({ ctx, git, loadCodebases, loadEndpoints, ts = null, flags = {}, explain = () => {} }) {
  const fail = (m) => Object.assign(new Error(m), { exitCode: 2 });
  const root = projectRootOf(ctx);
  const opts = resolveOptions(ctx);
  const symbolAware = Boolean(flags.symbolAware);
  if (symbolAware && !ts) throw fail('--symbol-aware needs the project TypeScript compiler (typescript not loaded)');
  if (git.isShallow()) throw fail('the clone is shallow - the history of the fingerprint records is missing and the comparison would lie (unshallow the clone first)');

  const codebases = loadCodebases(ctx);
  const dirty = git.dirty(fingerprintInputs(ctx, codebases));
  if (dirty) throw fail(`fingerprint inputs differ from HEAD - the result could not be reproduced on the commit:\n${dirty}`);
  const fp = fingerprintProject({ ctx, loadCodebases, loadEndpoints });
  if (fp.errors.length) throw Object.assign(new Error(fp.errors.join('\n')), { exitCode: 1 });
  const { fingerprints, endpoints, currentCodebase } = fp;
  const registry = fp.registry ?? { functions: [] };
  const head = hashesOnly(fingerprints);
  const headCommit = git.head();
  const localNames = Object.keys(opts.localPackages);

  // 2. plan against the stored fingerprints (same as the plan)
  const stored = {}; const storedCodebase = {};
  for (const cb of codebases) {
    const data = readBaseline(fingerprintPath(ctx, cb.codebase));
    for (const [n, h] of Object.entries(data?.functions ?? {})) { stored[n] = h; storedCodebase[n] = cb.codebase; }
  }
  const plan = planDeploy({ current: head, baseline: stored, registry, currentCodebase, baselineCodebase: storedCodebase, options: opts });

  // 3. recording commit of every function from the git history
  const anchors = {};
  for (const cb of codebases) Object.assign(anchors, anchorsFromHistory(git.readHistory(fingerprintRel(ctx, cb.codebase))));
  // Verifier of PR #44: record commits are data (old records may hold a short or upper-case sha) - resolve to the full sha once;
  // an unresolvable one stays as it is and the function falls to `unknown` (commitExists = false), never an exception.
  for (const a of Object.values(anchors)) if (a?.recCommit) a.recCommit = git.recordSha?.(a.recCommit) ?? a.recCommit;

  // 4. fingerprints of the source at the recording commits (a temporary worktree, no build). The declaration (`config`) comes from TODAY's
  // build: a match with the stored fingerprint proves the declaration did not change either.
  const changed = plan.rows.filter((r) => r.status === STATUS.changed);
  const anchorCommits = [...new Set(changed.map((r) => anchors[r.name]?.recCommit).filter((c) => git.commitExists(c)))];
  const stub = new Proxy({}, { get: (_, n) => endpoints[n] ?? {} });
  const atCommit = new Map();
  for (const sha of anchorCommits) {
    try {
      atCommit.set(sha, git.withWorktree(sha, (wt) => fingerprintProject({ ctx: { ...ctx, root: wt }, loadCodebases, loadEndpoints, endpointsOf: () => stub }).fingerprints));
    } catch (e) { atCommit.set(sha, { __error: e.message }); }
  }

  // 5. closure of the function today, its package imports, dependency analysis
  const closureOf = {}; const scanByCodebase = {};
  for (const s of codebases) {
    scanByCodebase[s.codebase] = s;
    const core = indexCore(s.src, s.forward);
    for (const [n, f] of s.exports) closureOf[n] = [...new Set([...transitiveFiles(f, s.forward), ...core.files])];
  }
  const importsCache = new Map();
  const importsOfFile = (f) => {
    if (!importsCache.has(f)) importsCache.set(f, f.endsWith('.json') ? new Set() : bareImports(readFileSync(f, 'utf8'), localNames));
    return importsCache.get(f);
  };
  const importsOf = (name) => new Set((closureOf[name] ?? []).flatMap((f) => [...importsOfFile(f)]));

  const depsCache = new Map();
  const depsFor = (cbName, sha) => {
    const key = `${cbName}@${sha}`;
    if (depsCache.has(key)) return depsCache.get(key);
    const dir = codebases.find((c) => c.codebase === cbName).rel;
    const state = (ref) => {
      const j = (p) => (ref ? git.showJson(ref, p) : (existsSync(join(root, p)) ? JSON.parse(readFileSync(join(root, p), 'utf8')) : null));
      const t = (p) => (ref ? git.showText(ref, p) : (existsSync(join(root, p)) ? readFileSync(join(root, p), 'utf8') : null));
      const core = {};
      for (const [name, pdir] of Object.entries(opts.localPackages)) {
        const pj = j(`${pdir}/package.json`);
        core[name] = { dependencies: pj?.dependencies ?? null, peerDependencies: pj?.peerDependencies ?? null, tsconfig: t(`${pdir}/tsconfig.json`) };
      }
      return { pkg: j(`${dir}/package.json`), lock: j(`${dir}/package-lock.json`), tsconfig: t(`${dir}/tsconfig.json`), core };
    };
    const a = state(sha); const b = state(null);
    const res = depsImpact({ pkgBefore: a.pkg, pkgAfter: b.pkg, lockBefore: a.lock, lockAfter: b.lock, tsconfigBefore: a.tsconfig, tsconfigAfter: b.tsconfig,
      coreBefore: a.core, coreAfter: b.core, localPackages: localNames });
    depsCache.set(key, res);
    return res;
  };

  const diffCache = new Map();
  const diffOf = (sha) => { if (!diffCache.has(sha)) diffCache.set(sha, git.changedNames(sha)); return diffCache.get(sha); };
  const relOf = (abs) => posix(relative(root, abs));
  const baseOf = (rel) => rel.split('/').pop();
  const changedFilesOf = (name, sha) => (closureOf[name] ?? []).map(relOf).filter((f) => diffOf(sha).has(f)).sort();

  // 5b. FP-2: analysis by symbols (only `--symbol-aware`). A file in the closure changed != the function uses the changed part.
  const resolverCache = {};
  const resolverFor = (cb) => {
    if (resolverCache[cb]) return resolverCache[cb];
    const sc = scanByCodebase[cb];
    const fileSet = new Set(sc.forward.keys());
    const pkgs = packagesForCodebase(root, sc.dir, opts.localPackages);
    return (resolverCache[cb] = (from, spec) => {
      if (spec.startsWith('.')) return resolveImport(from, spec, fileSet);
      for (const [pkg, src] of Object.entries(pkgs)) {
        if (spec !== pkg && !spec.startsWith(`${pkg}/`)) continue;
        const base = join(src, spec === pkg ? 'index' : spec.slice(pkg.length + 1));
        for (const c of [`${base}.ts`, join(base, 'index.ts')]) if (fileSet.has(c)) return c;
      }
      return null;
    });
  };
  const beforeCache = new Map();
  const textBefore = (sha, abs) => { const k = `${sha}|${abs}`; if (!beforeCache.has(k)) beforeCache.set(k, git.showText(sha, relOf(abs))); return beforeCache.get(k); };
  const textAfter = (abs) => (existsSync(abs) ? readFileSync(abs, 'utf8') : null);
  const changedAbsCache = new Map();
  const changedAbs = (sha) => { if (!changedAbsCache.has(sha)) changedAbsCache.set(sha, new Set([...diffOf(sha)].map((p) => resolve(root, p)))); return changedAbsCache.get(sha); };
  const pairDiffCache = new Map();
  const symbolDiffOf = (abs, sha) => {
    const k = `${sha}|${abs}`;
    if (!pairDiffCache.has(k)) {
      const b = textBefore(sha, abs); const a = textAfter(abs);
      let d;
      if (!abs.endsWith('.ts')) d = { isNew: b == null, runtime: [], types: [], effects: false, loads: false, imports: [], exports: [], data: true };
      else if (a == null) d = { isNew: false, runtime: [], types: [], effects: true, loads: true, imports: [], exports: [], removed: true };
      else d = diffModule(b == null ? null : parseModule(ts, b, abs), parseModule(ts, a, abs));
      pairDiffCache.set(k, d);
    }
    return pairDiffCache.get(k);
  };
  const summaryOfChanges = (files, sha) => listN(files.map((rel) => {
    const d = symbolDiffOf(resolve(root, rel), sha);
    const items = d.isNew ? ['new file'] : [...d.runtime, ...d.types.map((t) => `type ${t}`)];
    return `${items.length ? listN(items, 4) : 'comments/formatting only'} (${baseOf(rel)})`;
  }), 3);
  const symbolImpactFor = (name, cb, sha, changedFiles) => () => {
    const sc = scanByCodebase[cb];
    const res = analyzeImpact({ ts, entry: { file: join(sc.src, 'index.ts'), name }, readAfter: textAfter, readBefore: (f) => textBefore(sha, f), changed: changedAbs(sha), resolve: resolverFor(cb) });
    if (flags.explain === name) explain(name, res, relOf);
    if (res.affected) {
      const files = [...new Set(res.hits.map((h) => relOf(h.file)))].sort();
      return { affected: true, hits: res.hits.map((h) => ({ ...h, file: relOf(h.file) })), files, describe: describeHits(res.hits, (f) => baseOf(relOf(f))) };
    }
    if (!changedFiles.length) return { affected: true, hits: [], files: [], describe: 'the code differs, but no file in the closure changed - cannot be proven' };
    return { affected: false, unusedSummary: `the function does not use the changed symbols: ${summaryOfChanges(changedFiles, sha)}` };
  };

  // 6. decision (uncertainty never leads to baseline-safe)
  const rows = [];
  for (const r of plan.rows) {
    if (r.status === STATUS.same || r.status === STATUS.baselineOnly || r.status === STATUS.liveOnly) continue;
    const base = { name: r.name, codebase: r.codebase, class: r.class };
    if (r.status === STATUS.new || r.status === STATUS.moved) {
      rows.push({ ...base, state: STATE.needs, reason: r.status === STATUS.new ? 'new function - not in the records' : `moved from codebase '${r.from}'` });
      continue;
    }
    const anchor = anchors[r.name];
    const at = anchor ? atCommit.get(anchor.recCommit) : undefined;
    const atFn = at && !at.__error ? at[r.name] : undefined;
    const res = classifyFunction({
      name: r.name, anchor, anchorFound: Boolean(at) && !at.__error,
      atAnchor: atFn ? { hash: atFn.hash, parts: atFn.parts } : undefined,
      head: { hash: fingerprints[r.name].hash, parts: fingerprints[r.name].parts },
      changedFiles: anchor && atFn ? changedFilesOf(r.name, anchor.recCommit) : [],
      deps: anchor && atFn && atFn.parts.deps !== fingerprints[r.name].parts.deps ? depsFor(r.codebase, anchor.recCommit) : null,
      imports: importsOf(r.name),
      symbolImpact: symbolAware && anchor && atFn ? symbolImpactFor(r.name, r.codebase, anchor.recCommit, changedFilesOf(r.name, anchor.recCommit)) : undefined,
    });
    rows.push({ ...base, ...res, anchor: anchor?.recCommit ?? null, tags: anchor && git.commitExists(anchor.recCommit) ? git.deployTags(anchor.recCommit) : [] });
  }
  rows.sort((a, b) => (a.state === b.state ? (a.codebase + a.name < b.codebase + b.name ? -1 : 1) : a.state < b.state ? -1 : 1));

  // 6b. FP-2 step 1: changed symbols in the most common shared files (from ALL functions changed by FP-1)
  let symbolDiffs = []; let hubSymbols = [];
  if (symbolAware) {
    const perFile = new Map();
    for (const r of plan.rows.filter((x) => x.status === STATUS.changed)) {
      const a = anchors[r.name];
      if (!a || !atCommit.get(a.recCommit) || atCommit.get(a.recCommit).__error) continue;
      for (const f of changedFilesOf(r.name, a.recCommit)) {
        if (!perFile.has(f)) perFile.set(f, new Map());
        const m = perFile.get(f);
        if (!m.has(a.recCommit)) m.set(a.recCommit, new Set());
        m.get(a.recCommit).add(r.name);
      }
    }
    const ranked = [...perFile].map(([f, m]) => [f, new Set([...m.values()].flatMap((x) => [...x])).size, m]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, HUB_TOP);
    symbolDiffs = ranked.flatMap(([f, , m]) => [...m].map(([sha, fns]) => ({ file: f, anchor: sha, functions: fns.size, ...symbolDiffOf(resolve(root, f), sha) })));
    const bySym = {};
    for (const r of rows) for (const h of r.hits ?? []) { const k = `${h.symbol} - ${h.file}`; (bySym[k] ??= new Set()).add(r.name); }
    hubSymbols = Object.entries(bySym).map(([k, v]) => [k, v.size]).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  }
  return { headCommit, head, anchors, plan, rows, summary: summarize(rows), groups: groupNeedsDeploy(rows), symbolDiffs, hubSymbols, HUB_TOP,
    baselineOnly: plan.rows.filter((r) => r.status === STATUS.baselineOnly).map((r) => r.name), codebases: codebases.map((c) => c.codebase) };
}
