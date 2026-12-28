// Ported from <upstream> scripts/release/master-health-skip.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// CHECKFULL-DEDUP-1 (#914): may the default-branch health watcher skip check:full because exactly this tree has just been tested by the captain's gate?
//   GH_TOKEN=… GITHUB_REPOSITORY=owner/repo SHA=<push> BEFORE=<default branch before the push> EVENT_NAME=push|workflow_dispatch ACTOR=<github.actor> GATE_KIND=code|docs node core/train/bin/master-health-skip.mjs
// Outputs (GITHUB_OUTPUT): skip=true|false, reason, gate_run (link to the gate run), before. Exit always 0 — the output `skip` decides.
//
// SKIPS only when ALL hold (proof = GitHub records, never a commit text or a PR description):
//   1. event `push`, or `workflow_dispatch` by `github-actions[bot]` (a dispatch from after_merge after the captain / a batch, CI-KAPACITA-1 #2091); a manual run by a person = always the full gate,
//   2. the push is ONE commit: the only parent of the pushed commit == state before the push (BEFORE). For a dispatch `findDispatchBefore` computes `before` (a first-parent walk, max 8 commits,
//      the same `target_url` of the stamp = the same gate run) and it must equal the BEFORE of the workflow,
//   3. the commit is the squash commit of exactly one merged PR into the DEFAULT BRANCH (`merge_commit_sha` == SHA),
//   4. the tree of the PR head == the tree of the pushed commit (Git Data API, full tree SHA),
//   5. the LATEST status `brana/check-full` on the PR head is `success`, written by `github-actions[bot]`, its description is the captain's stamp (or, for a dispatch only, the batch stamp) with a link to a run in THIS repo.
// Anything else (the branch moved meanwhile, conflict, manual push, missing / foreign stamp, API error) = the full gate as before (FAIL-SAFE).
// POUCENI(#914): never skip by a matching head or commit message — only by the full tree SHA and the stamp from github-actions[bot].
// Port: `defaultBranch` replaces master (missing = full gate); config from the default branch (cli/context.mjs).
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { clientOf, outputsTo, summaryTo } from './common.mjs';

const SHA_RE = /^[0-9a-f]{40}$/;
const BOT = 'github-actions[bot]';
// Three shapes from gateStatusPayload: the captain's old `kapitán · hlava X`, the captain's new `kapitán · strom T, hlava X`, a batch `dávka T · hlava X`.
const STAMP_RE = /^✅ check:full( --docs-only)? · (?:kapitán · (?:strom ([0-9a-f]{8}), )?|(dávka) ([0-9a-f]{8}) · )hlava ([0-9a-f]{8})$/;
const MAX_WALK = 8; // max size of a batch = max steps of the walk over the first-parent history
const short = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 160);

/** Plná brána s důvodem. */
const full = (reason) => ({ skip: false, reason });

/** The only merged PR into the DEFAULT BRANCH whose squash commit is `sha`; otherwise `{ reason }`. */
async function mergedPr(gh, sha, defaultBranch) {
  const pulls = await gh.call('GET', `/commits/${sha}/pulls`);
  const merged = (Array.isArray(pulls) ? pulls : []).filter((p) => p?.merged_at && p?.merge_commit_sha === sha && p?.base?.ref === defaultBranch);
  if (merged.length !== 1) return { reason: merged.length ? 'commitu odpovídá víc sloučených PR' : 'commit není sloučení PR (ruční push?)' };
  return { pr: merged[0] };
}

/** The latest gate status on the PR head (statuses are newest first; only the last write of the context counts). */
async function gateStamp(gh, head) {
  const statuses = await gh.call('GET', `/commits/${head}/statuses?per_page=100`);
  return (Array.isArray(statuses) ? statuses : []).find((s) => s?.context === GATE_CONTEXT);
}

/**
 * A walk over the first-parent history from `sha` (the tip of the default branch): returns the state BEFORE the batch = the parent of the oldest commit whose PR carries a green stamp from github-actions[bot]
 * with the SAME `target_url` as the tip (= the same gate run). At most MAX_WALK commits; end not found / anything does not fit = `{ reason }` (the full gate). Never throws.
 * @returns {Promise<{ before?: string, reason?: string, count?: number }>}
 */
export async function findDispatchBefore(gh, sha, defaultBranch) {
  try {
    let cur = sha;
    let url = null;
    for (let i = 0; i < MAX_WALK; i += 1) {
      const commit = await gh.call('GET', `/commits/${cur}`);
      const parents = (commit?.parents ?? []).map((p) => p?.sha);
      if (parents.length !== 1 || !SHA_RE.test(parents[0] ?? '')) {
        if (i === 0) return { reason: `vrchol má ${parents.length} rodičů — není to squash sloučení` };
        return { before: cur, count: i }; // the end: this commit (the parent of the last matching one) no longer belongs to the run
      }
      let target = null;
      const { pr } = await mergedPr(gh, cur, defaultBranch);
      if (pr && SHA_RE.test(pr.head?.sha ?? '')) {
        const stamp = await gateStamp(gh, pr.head.sha);
        if (stamp?.state === 'success' && stamp.creator?.login === BOT && stamp.target_url) target = stamp.target_url;
      }
      if (i === 0) {
        if (!target) return { reason: 'vrchol výchozí větve nenese zelené razítko brány od github-actions[bot]' };
        url = target;
      } else if (target !== url) {
        return { before: cur, count: i };
      }
      cur = parents[0];
    }
    return { reason: `konec dávky nenalezen do ${MAX_WALK} commitů` };
  } catch (err) {
    return { reason: `chyba API: ${short(err)}` };
  }
}

/**
 * Rozhodnutí z vloženého klienta (`gh.call`, `gh.repo`). Nikdy nevyhazuje — chyba = plná brána.
 * @returns {{ skip: boolean, reason: string, run?: string, pr?: number, tree?: string, before?: string }}
 */
export async function decideSkip(gh, { sha, before, eventName, actor = '', gateKind = 'code', defaultBranch }) {
  if (typeof defaultBranch !== 'string' || !defaultBranch) return full('chybí výchozí větev (defaultBranch) — plná brána');
  const dispatch = eventName === 'workflow_dispatch';
  if (eventName !== 'push' && !dispatch) return full(`událost „${eventName || '?'}“ není push — plná brána`);
  // POUCENI(#2091, upstream): a dispatch by a person never skips; a batch only with a match of the full tree and the same gate run.
  if (dispatch && actor !== BOT) return full(`událost „workflow_dispatch“ od ${actor || '?'} není push — ruční spuštění = vždy plná brána`);
  if (!SHA_RE.test(sha ?? '')) return full('SHA pushnutého commitu chybí nebo nemá 40 znaků');
  if (!SHA_RE.test(before ?? '') || /^0+$/.test(before)) return full('stav výchozí větve před pushem (before) chybí');
  try {
    const commit = await gh.call('GET', `/commits/${sha}`);
    const parents = (commit?.parents ?? []).map((p) => p?.sha);
    if (parents.length !== 1) return full(`commit má ${parents.length} rodičů — není to squash sloučení`);
    const tree = commit?.commit?.tree?.sha;
    if (!SHA_RE.test(tree ?? '')) return full('strom pushnutého commitu se nepodařilo zjistit');

    if (dispatch) {
      const w = await findDispatchBefore(gh, sha, defaultBranch);
      if (!w.before) return full(w.reason);
      if (w.before !== before) return full('before z workflowu se liší od dopočteného (chůze po historii)');
    } else if (parents[0] !== before) {
      return full('push nese víc než jeden commit (rodič ≠ před pushem)');
    }

    const { pr, reason } = await mergedPr(gh, sha, defaultBranch);
    if (!pr) return full(reason);
    const head = pr?.head?.sha;
    if (!SHA_RE.test(head ?? '')) return full(`PR #${pr.number}: hlava chybí`);

    const headCommit = await gh.call('GET', `/git/commits/${head}`);
    const headTree = headCommit?.tree?.sha;
    if (headTree !== tree) return full(`PR #${pr.number}: strom hlavy ${String(headTree).slice(0, 8)} ≠ strom výchozí větve ${tree.slice(0, 8)} (výchozí větev se mezitím pohnula?)`);

    const stamp = await gateStamp(gh, head);
    if (!stamp) return full(`PR #${pr.number}: hlava nemá razítko ${GATE_CONTEXT}`);
    if (stamp.state !== 'success') return full(`PR #${pr.number}: poslední razítko brány je „${stamp.state}“`);
    if (stamp.creator?.login !== BOT) return full(`PR #${pr.number}: razítko nezapsal ${BOT}`);
    const m = STAMP_RE.exec(stamp.description ?? '');
    // The batch stamp counts only for a dispatch (a push of a batch cannot happen → the full gate as before).
    if (!m || (m[3] && !dispatch)) return full(`PR #${pr.number}: razítko není od brány kapitána („${String(stamp.description ?? '').slice(0, 60)}“)`);
    if (m[5] !== head.slice(0, 8)) return full(`PR #${pr.number}: razítko nese jinou hlavu (${m[5]})`);
    const stampTree = m[2] ?? m[4];
    if (stampTree && !tree.startsWith(stampTree)) return full(`PR #${pr.number}: razítko nese jiný strom (${stampTree})`);
    if (m[1] && gateKind !== 'docs') return full(`PR #${pr.number}: brána běžela jen --docs-only, commit výchozí větve je třídy ${gateKind || '?'}`);
    const runRe = new RegExp(`^https://github\\.com/${String(gh.repo).replace(/[.]/g, '\\.')}/actions/runs/\\d+$`);
    if (!runRe.test(stamp.target_url ?? '')) return full(`PR #${pr.number}: razítko nemá odkaz na běh brány v tomhle repu`);

    return { skip: true, reason: `strom ${tree.slice(0, 8)} otestovala brána ${stamp.target_url} (PR #${pr.number})`, run: stamp.target_url, pr: pr.number, tree, before };
  } catch (err) {
    return full(`chyba API: ${short(err)}`);
  }
}

export async function main({ argv: _argv, env, deps = {} }) {
  const clean = (v) => String(v ?? '').replace(/[\r\n]+/g, ' ');
  let r;
  try {
    const gh = clientOf(deps, env);
    // The default branch comes from the checkout's teamwain.config.json (this job runs ON the default branch; nothing here trusts a PR).
    const { loadProjectConfig, projectRoot } = await import('#core/config/index.mjs');
    const defaultBranch = loadProjectConfig(deps.root ?? projectRoot(env)).project.defaultBranch;
    r = await decideSkip(gh, { sha: env.SHA, before: env.BEFORE, eventName: env.EVENT_NAME, actor: env.ACTOR, gateKind: env.GATE_KIND, defaultBranch });
  } catch (err) {
    r = full(`klient GitHubu: ${short(err)}`);
  }
  console.log(r.skip ? `✅ check:full se přeskočí — ${r.reason}` : `🎯 plný check:full — ${r.reason}`);
  outputsTo(env)({ skip: r.skip, reason: clean(r.reason), gate_run: clean(r.run), before: clean(r.before ?? env.BEFORE) }); // key gate_run (upstream: run): a composite action output must be named like its key, and `run` reads as a step
  summaryTo(env)(r.skip ? `### ✅ Strom otestovala brána ${r.run} — check:full se nepouští\n${r.reason}` : `### Plný check:full\n${r.reason}`);
  return 0;
}
