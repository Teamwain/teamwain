// Test helper of the batch gate (not a test file): a "mini GitHub" over real git and the orchestration of the whole flow with the same libraries as the workflow.
// Ported from <upstream> scripts/release/__tests__/batch-sim.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); the default branch of the world is `master`, the project allowlist is passed in (SIM_ALLOWLIST).

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { readyPr, blockPr } from '#core/train/captain.mjs';
import { buildBatch } from '#core/train/batch-build.mjs';
import { buildManifest, prefixOf, verifyTests } from '#core/train/batch-manifest.mjs';
import { bisect } from '#core/train/batch-bisect.mjs';
import { finishBatch } from '#core/train/batch-finish.mjs';

export const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
export const ZAP_HEAD = '# Registr\n\n## 1. NEZAPOJENO-PLÁN\n\n| # | Kus |\n|---|---|\n| Z1 | první |\n';
/** The core allowlist is empty by default; the project rules of the simulated project (upstream PM data) are passed in like a real project config would. */
export const SIM_ALLOWLIST = [
  { pattern: 'deploy/fingerprints/**', strategy: 'master' },
  { pattern: 'docs/audit/docs-skip-log.jsonl', strategy: 'master' },
  { pattern: 'docs/platform/zapojeni.md', strategy: 'union' },
  { pattern: 'pk_docs/**/*.md', strategy: 'generated' },
  { pattern: 'docs/architecture/**/*.md', strategy: 'generated' },
];
export const cfg = {
  labels: { ready: 'ready-to-ship', blocked: 'ship-blocked', hotfix: 'hotfix' },
};

export class World {
  constructor(baseFiles = {}) {
    this.root = mkdtempSync(join(tmpdir(), 'batch-sim-'));
    this.origin = join(this.root, 'origin.git');
    this.seedDir = join(this.root, 'seed');
    makeGit(this.root, ID)(['init', '-q', '--bare', '-b', 'master', this.origin]);
    this.o = makeGit(this.origin, ID);
    mkdirSync(this.seedDir);
    this.s = makeGit(this.seedDir, ID);
    this.s(['init', '-q', '-b', 'master']);
    this.s(['remote', 'add', 'origin', this.origin]);
    this.write({ 'README.md': 'x\n', 'docs/platform/zapojeni.md': ZAP_HEAD, 'svc/src/a.ts': 'export const a = 1;\n', '.github/workflows/ci.yml': 'name: ci\n', ...baseFiles });
    this.s(['add', '-A']); this.s(['commit', '-q', '-m', 'base']);
    this.s(['push', '-q', 'origin', 'master']);
    this.pulls = new Map(); // n -> { branch, title, draft, labels:Set, state }
    this.events = []; // zápisy do GitHubu (labels, comments, issues, merges, refs)
    this.issues = [];
    this.faults = {};
    this.nextIssue = 900;
  }

  cleanup() { rmSync(this.root, { recursive: true, force: true }); }

  write(files) {
    for (const [p, c] of Object.entries(files)) {
      if (c === null) { rmSync(join(this.seedDir, p), { force: true }); continue; }
      mkdirSync(dirname(join(this.seedDir, p)), { recursive: true });
      writeFileSync(join(this.seedDir, p), c);
    }
  }

  /** Větev z `from` (výchozí master) s jedním commitem; push na origin. */
  branch(name, files, { from = 'master', msg = `commit ${name}` } = {}) {
    this.s(['fetch', '-q', 'origin']);
    this.s(['checkout', '-q', '-f', '-B', name, `origin/${from}`]);
    this.write(files);
    this.s(['add', '-A']); this.s(['commit', '-q', '--allow-empty', '-m', msg]);
    this.s(['push', '-q', '-f', 'origin', name]);
    return this.s(['rev-parse', 'HEAD']).stdout.trim();
  }

  /** Další commit na existující větev (nový push do PR). */
  pushTo(name, files, msg = `další commit ${name}`) {
    this.s(['fetch', '-q', 'origin']);
    this.s(['checkout', '-q', '-f', '-B', name, `origin/${name}`]);
    this.write(files);
    this.s(['add', '-A']); this.s(['commit', '-q', '-m', msg]);
    this.s(['push', '-q', 'origin', name]);
    return this.s(['rev-parse', 'HEAD']).stdout.trim();
  }

  /** Posun masteru mimo dávku (cizí sloučení). */
  moveMaster(files, msg = 'cizí commit na masteru') {
    return this.branchMaster(files, msg);
  }

  branchMaster(files, msg) {
    this.s(['fetch', '-q', 'origin']);
    this.s(['checkout', '-q', '-f', '-B', 'master', 'origin/master']);
    this.write(files);
    this.s(['add', '-A']); this.s(['commit', '-q', '-m', msg]);
    this.s(['push', '-q', 'origin', 'master']);
    return this.s(['rev-parse', 'HEAD']).stdout.trim();
  }

  openPr(n, branch, { title = `PR ${n}`, draft = false, labels = ['ready-to-ship'] } = {}) {
    this.pulls.set(n, { branch, title, draft, labels: new Set(labels), state: 'open' });
  }

  rev(ref) { return this.o(['rev-parse', ref]).stdout.trim(); }
  masterSha() { return this.rev('refs/heads/master'); }
  treeOf(sha) { return this.o(['rev-parse', `${sha}^{tree}`]).stdout.trim(); }
  files(sha) { return this.o(['ls-tree', '-r', '--name-only', sha]).stdout.split('\n').filter(Boolean); }
  show(sha, path) { return this.o(['show', `${sha}:${path}`], { allowFail: true }).stdout; }
  isAncestor(a, b) { return this.o(['merge-base', '--is-ancestor', a, b], { allowFail: true }).code === 0; }

  /** Klon kapitána (jako batch-prepare.mjs): remote = origin, načtené master a větve PR. */
  clone() {
    const dir = mkdtempSync(join(this.root, 'work-'));
    const git = makeGit(dir, ID);
    git(['init', '-q']);
    git(['remote', 'add', 'origin', this.origin]);
    const refs = ['master', ...[...this.pulls.values()].map((p) => p.branch)];
    git(['fetch', '-q', 'origin', ...[...new Set(refs)].map((r) => `+refs/heads/${r}:refs/remotes/origin/${r}`)]);
    return { git, dir };
  }

  gh() {
    const w = this;
    const log = (...a) => w.events.push(a);
    const pullView = (n) => {
      const p = w.pulls.get(n);
      return {
        number: n, state: p.state, merged: p.state === 'merged', draft: p.draft, node_id: `N${n}`, title: p.title,
        head: { sha: w.rev(`refs/heads/${p.branch}`), ref: p.branch, repo: { full_name: 'o/r' } }, base: { ref: 'master' },
        labels: [...p.labels].map((name) => ({ name })), mergeable: true, mergeable_state: 'clean',
      };
    };
    async function raw(method, path, body) {
      let m;
      if (method === 'GET' && (m = path.match(/^\/pulls\/(\d+)$/))) return { status: 200, ok: true, data: pullView(Number(m[1])) };
      if (method === 'PATCH' && (m = path.match(/^\/pulls\/(\d+)$/))) { w.pulls.get(Number(m[1])).title = body.title; return { status: 200, ok: true, data: {} }; }
      if (method === 'GET' && path === '/git/ref/heads/master') return { status: 200, ok: true, data: { object: { sha: w.masterSha() } } };
      if (method === 'GET' && (m = path.match(/^\/git\/commits\/([0-9a-f]{40})$/))) return { status: 200, ok: true, data: { sha: m[1], tree: { sha: w.treeOf(m[1]) } } };
      if (method === 'GET' && (m = path.match(/^\/compare\/([0-9a-f]{40})\.\.\.([0-9a-f]{40})$/))) return { status: 200, ok: true, data: { behind_by: w.isAncestor(m[1], m[2]) ? 0 : 1 } };
      if (method === 'POST' && path === '/git/commits') {
        const sha = w.o(['commit-tree', body.tree, ...body.parents.flatMap((p) => ['-p', p]), '-m', body.message]).stdout.trim();
        log('create-commit', sha);
        return { status: 201, ok: true, data: { sha } };
      }
      if (method === 'PATCH' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) {
        const ref = decodeURIComponent(m[1]);
        const old = w.rev(`refs/heads/${ref}`);
        if (!body.force && !w.isAncestor(old, body.sha)) return { status: 422, ok: false, data: { message: 'Update is not a fast forward' } };
        w.o(['update-ref', `refs/heads/${ref}`, body.sha]);
        log('update-ref', ref, body.sha);
        return { status: 200, ok: true, data: {} };
      }
      if (method === 'PUT' && (m = path.match(/^\/pulls\/(\d+)\/merge$/))) {
        const n = Number(m[1]);
        const p = w.pulls.get(n);
        const head = w.rev(`refs/heads/${p.branch}`);
        if (body.sha !== head) return { status: 409, ok: false, data: { message: 'Head branch was modified. Review and try the merge again.' } };
        const mt = w.o(['merge-tree', '--write-tree', w.masterSha(), head], { allowFail: true });
        if (mt.code !== 0) return { status: 405, ok: false, data: { message: 'Pull Request is not mergeable' } };
        const tree = w.faults.squashTree?.[n] ?? mt.stdout.split('\n')[0].trim();
        const sha = w.o(['commit-tree', tree, '-p', w.masterSha(), '-m', body.commit_title]).stdout.trim();
        w.o(['update-ref', 'refs/heads/master', sha]);
        p.state = 'merged';
        log('merge', n, sha);
        return { status: 200, ok: true, data: { sha } };
      }
      if (method === 'DELETE' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) {
        const ref = decodeURIComponent(m[1]);
        w.o(['update-ref', '-d', `refs/heads/${ref}`], { allowFail: true });
        log('delete-ref', ref);
        return { status: 204, ok: true, data: null };
      }
      if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/labels$/))) { w.pulls.get(Number(m[1])).labels.add(body.labels[0]); log('label+', Number(m[1]), body.labels[0]); return { status: 200, ok: true, data: [] }; }
      if (method === 'DELETE' && (m = path.match(/^\/issues\/(\d+)\/labels\/(.+)$/))) { w.pulls.get(Number(m[1])).labels.delete(decodeURIComponent(m[2])); log('label-', Number(m[1]), decodeURIComponent(m[2])); return { status: 200, ok: true, data: [] }; }
      if (method === 'POST' && (m = path.match(/^\/issues\/(\d+)\/comments$/))) { log('comment', Number(m[1]), body.body); return { status: 201, ok: true, data: {} }; }
      // #2113: captain marker (release-train/captain-sync) on the sync commit before the PR branch moves.
      if (method === 'POST' && (m = path.match(/^\/statuses\/([0-9a-f]{40})$/))) { log('status', m[1], body.context); return { status: 201, ok: true, data: {} }; }
      if (method === 'POST' && path === '/issues') { const issue = { number: w.nextIssue++, ...body }; w.issues.push(issue); log('issue', issue.number, body.title); return { status: 201, ok: true, data: issue }; }
      throw new Error(`falešný GitHub: neznámé volání ${method} ${path}`);
    }
    return {
      repo: 'o/r',
      raw,
      async call(method, path, body) { const r = await raw(method, path, body); if (!r.ok) { const e = new Error(`${method} ${path} → ${r.status}`); e.status = r.status; throw e; } return r.data; },
      async paginate(path) { const m = path.match(/^\/pulls\/(\d+)\/commits$/); if (m) return [{ commit: { message: 'commit' } }]; return []; },
      async graphql() { const e = new Error('graphql'); e.noop = true; return {}; },
    };
  }

  labelsOf(n) { return [...this.pulls.get(n).labels]; }
  eventsOf(kind) { return this.events.filter((e) => e[0] === kind); }
}

/**
 * Celý tok jako ve workflow, ale in-process: prepare → brány (půlení) → finish. Brána je funkce `gate(commitSha, world) -> 'success'|'failure'|…`.
 * @param hooks.beforeFinish(world, ctx)  zásah „za běhu brány“ (cizí push, posun masteru) mezi bránami a sloučením
 * @returns { manifest, excluded, gatesRun, decision, finish, stamps } (manifest = null, když nebylo co testovat)
 */
export async function runFlow(world, { order, gate, hooks = {}, stampOk = true, run = '4242', generators = async () => ({ ok: true }), allowWf = false, ghWf = null, pushBatch = null, allowlist = SIM_ALLOWLIST, vetoCheck = null, afterStamp = null, defaultBranch = 'master' }) {
  const gh = world.gh();
  const prs = [];
  const results = [];
  for (const n of order) {
    const r = await readyPr(gh, cfg, n);
    if (!r.ok) { results.push({ n, status: r.quiet ? 'skipped' : 'blocked', reason: r.reason }); continue; }
    prs.push({ n, ref: r.pull.head.ref, head: r.pull.head.sha, title: r.title });
  }
  const { git, dir } = world.clone();
  const base = git(['rev-parse', 'refs/remotes/origin/master']).stdout.trim();
  const built = await buildBatch({ git, workdir: dir, baseSha: base, prs, generators, allowWf, allowlist });
  for (const x of built.excluded) {
    if (x.status === 'blocked') {
      await blockPr(gh, cfg, x.n, x.reason, '');
    }
    results.push({ n: x.n, status: x.status, reason: x.reason });
  }
  if (!built.entries.length) return { manifest: null, excluded: results, gatesRun: 0, decision: null, finish: null, stamps: [] };
  const manifest = buildManifest({ run, base, entries: built.entries });
  built.entries.forEach((e, i) => { if (e.needsWf) manifest.entries[i].needsWf = true; }); // jako batch-prepare.mjs (#1262)
  if (pushBatch) await pushBatch({ git, dir, manifest, built, base }); // #1262: bundle + push_wf místo přímého pushe
  else git(['push', '-q', 'origin', `+${built.tip}:refs/heads/${manifest.branch}`]);

  // Brány a půlení přesně jako workflow: gate0, pak decide → sonda …
  const outcomes = [];
  let prefix = manifest.entries.length;
  let state;
  for (let i = 0; i <= 3; i += 1) {
    const p = prefixOf(manifest, prefix);
    outcomes.push({ result: gate(p.commit, world), kind: 'code', tree: world.treeOf(p.commit) });
    state = bisect(manifest.entries.length, outcomes);
    if (state.state !== 'probe') break;
    prefix = state.prefix;
  }
  const gatesRun = outcomes.length;
  let decision;
  if (state.state === 'abort') decision = { merge: 0, abort: state.reason };
  else if (state.state === 'probe') decision = { merge: 0, abort: 'půlení nedoběhlo' };
  else {
    const vt = verifyTests(manifest, state.tests);
    decision = vt.ok ? { merge: state.merge, culprit: state.culprit, undecided: state.undecided, probes: Math.max(0, state.tests.length - 1) } : { merge: 0, abort: vt.reason };
  }
  await hooks.beforeFinish?.(world, { manifest, decision });
  const stamps = [];
  const ghFinish = hooks.wrapGh ? hooks.wrapGh(gh, world) : gh;
  const stampFn = async ({ sha, tree }) => { stamps.push({ sha, tree }); await afterStamp?.(world, { sha, tree }); return stampOk ? { ok: true } : { ok: false, reason: 'test: razítko nejde zapsat' }; };
  const finish = await finishBatch({ gh: ghFinish, cfg, manifest, decision, stampFn, defaultBranch, allowlist, vetoCheck, runUrl: 'https://github.com/o/r/actions/runs/1', sleepFn: async () => {}, waitMs: 0, pollMs: 0, ghWf: ghWf ? ghWf(gh) : null });
  return { manifest, excluded: results, gatesRun, decision, finish, stamps, outcomes };
}

/** Brána podle obsahu: červená, když strom commitu obsahuje soubor BAD.txt. */
export const gateByContent = (log = []) => (sha, world) => {
  log.push(sha);
  return world.files(sha).includes('BAD.txt') ? 'failure' : 'success';
};
