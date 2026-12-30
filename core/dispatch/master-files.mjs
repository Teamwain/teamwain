// Ported from <upstream> scripts/ops/lib/master-files.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); port changes (T2l1b) are listed in docs/rozhodnuti/T2l1b-model-tokeny.md
// master-files.mjs — NEEDS-CHAT-EXISTS-1 (#1593): file existence for the Dispatcher from the master tree (GitHub API, read only),
// plus the parts of the Dispatcher snapshot that do not depend on open PRs (open prompt issues, recent PRs, captain runs).
// Port change: the project root is `projectRoot()` (not the code location); the master tree ref is a parameter `ref` (the project's default branch).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';
import { loadMasterTree } from '#core/queue/issue-gate-api.mjs';
import { depsOf, loadClosedOrMerged } from '#core/queue/night-queue.mjs';
import { ADVISOR_LABEL, IDEA_LABEL } from '#core/human/constants.mjs';

const labelsOf = (x) => (x?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));

/** Today's behaviour: existence in the local checkout (the server snapshot holds only part of the tree). */
export const localExists = (f, root = projectRoot()) => existsSync(join(root, f));

/**
 * Master blobs once per tick → `{ masterFiles: Set | null, masterFilesError: string | null }`. Never throws: truncated tree, API error
 * or an empty tree = `masterFiles: null` and a journal note; the caller then falls back to `localExists`.
 */
// POUCENI(#1593): the server snapshot holds only part of the tree → existsSync said „missing“ for every other
// path in `mimo-touches:` and needs-chat never resolved (#1589). Existence comes from the master tree; fallback = local. Test: opravar-k-chatu.test.mjs.
export async function loadMasterFiles(gh, { loadTree = loadMasterTree, ref } = {}) {
  try {
    const files = await loadTree(gh, ref);
    if (!Array.isArray(files) || files.length === 0) throw new Error('strom masteru je prázdný');
    return { masterFiles: new Set(files), masterFilesError: null };
  } catch (err) {
    return { masterFiles: null, masterFilesError: `strom masteru nejde použít (${String(err?.message ?? err).slice(0, 120)}) — existence cest lokálně` };
  }
}

/** `fileExists` for opravarCandidates: path in the master tree; without a tree (fallback) the local check. */
export function fileExistsOf(snap, fallback = localExists) {
  return snap?.masterFiles instanceof Set ? (f) => snap.masterFiles.has(f) : fallback;
}

/** Open prompt issues (comments only for active states) and closed / merged dependencies. */
export async function loadOpenIssues(gh, wq) {
  const issues = (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(wq.labels.prompt)}`)).filter((i) => !i.pull_request);
  const active = [wq.labels.state.pripraveno, wq.labels.state.bezi, wq.labels.state.navrh]; // navrh: STOP waiting for Hlídka (#1294)
  for (const i of issues) i.comments = labelsOf(i).some((l) => active.includes(l)) ? await gh.paginate(`/issues/${i.number}/comments`) : [];
  const closedOrMerged = await loadClosedOrMerged(gh, wq, [...new Set(issues.flatMap((i) => depsOf(i.body, wq)))]);
  return { issues, closedOrMerged };
}

/** Recently closed PRs, captain facts and master files (end of the snapshot). Captain runs unreadable = `captain.error`, not an exception. */
export async function loadSnapshotTail(gh, { cfg, train, prs, loadTree, ref } = {}) {
  const recentPrs = ((await gh.call('GET', '/pulls?state=closed&sort=updated&direction=desc&per_page=30')) ?? []).map((p) => ({ number: p.number, body: p.body ?? '', created_at: p.created_at, merged_at: p.merged_at ?? null, labels: labelsOf(p), head: { sha: p.head?.sha }, comments: [] }));
  const captain = { readyCount: prs.filter((p) => p.labels.includes(train.labels.ready)).length, lastRunAt: null, error: null };
  try {
    captain.lastRunAt = (await gh.call('GET', `/actions/workflows/${cfg.captain.workflow}/runs?per_page=1`))?.workflow_runs?.[0]?.created_at ?? null;
  } catch (err) { captain.error = `běhy kapitána nejde přečíst (HTTP ${err?.status ?? '?'}; PAT potřebuje Actions: Read)`; }
  return { recentPrs, captain, ...(await loadMasterFiles(gh, { ref, ...(loadTree ? { loadTree } : {}) })) };
}

/** At most this many open ideas are read per tick (the oldest first); the rest waits for the next ones (a form cannot flood the API). */
export const MAX_IDEAS = 50;

/**
 * T10h (#281): open idea issues (label `teamwain:idea`) with their comments, for the role `zadavatel`. Never throws: an unreadable list = `ideas: []` and `ideasError`
 * (a note in `stav`), because the rest of the Dispatcher must keep working without the optional role. Only the status number goes to the note, never a text.
 */
export async function loadIdeas(gh) {
  try {
    const all = (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(IDEA_LABEL)}&sort=created&direction=asc`)).filter((i) => !i.pull_request).slice(0, MAX_IDEAS);
    for (const i of all) i.comments = await gh.paginate(`/issues/${i.number}/comments`);
    return { ideas: all, ideasError: null, ...(await loadAdvisorIssues(gh)) };
  } catch (err) { return { ideas: [], ideasError: `HTTP ${err?.status ?? '?'}` }; }
}

/** T14n (#357): open issues with the label `teamwain:poradce` + comments (the role `poradce` rides the Routine of the Zadavatel). Never throws; an error = `advisors: []` + `advisorsError`. */
export async function loadAdvisorIssues(gh) {
  try {
    const all = (await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(ADVISOR_LABEL)}&sort=created&direction=asc`)).filter((i) => !i.pull_request).slice(0, MAX_IDEAS);
    for (const i of all) i.comments = await gh.paginate(`/issues/${i.number}/comments`);
    return { advisors: all, advisorsError: null };
  } catch (err) { return { advisors: [], advisorsError: `HTTP ${err?.status ?? '?'}` }; }
}
