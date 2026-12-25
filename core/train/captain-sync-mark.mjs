// Ported from <upstream> scripts/release/lib/captain-sync-mark.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — PUSHWF-STITEK-1 (#2113): captain's commit into a PR branch (tree of the tested batch) keeps `ready-to-ship`.
// `syncHead` (moved here from batch-finish.mjs, 350-line limit; in the port it lived in batch-merge-wait.mjs) writes commit status `release-train/captain-sync` on the new commit BEFORE moving the PR
// branch; `verifyCaptainSyncMark` (ready-on-push.mjs) trusts the push only when the status is from github-actions[bot], points to a captain run
// from the default branch and the commit is exactly [approved head, default-branch commit] with the marked tree. Anything missing / API error = not a captain commit.
// Port generalisation: the captain workflow path is `.github/workflows/<names.captainWorkflow>` (the top-level caller of the project; its name is project data, not the literal `release-captain.yml`),
// `master` → the project's `defaultBranch`. Tests: __tests__/captain-sync-mark.test.mjs, __tests__/ready-on-push.test.mjs.

export const CAPTAIN_SYNC_CONTEXT = 'release-train/captain-sync';
// GITHUB_RUN_ID in the batch finish job is the run of the top-level caller (the captain workflow of the project → the batch workflow).
/** Path of the captain workflow run (`run.path`): the file of the top-level caller of the project (`names.captainWorkflow`); a bad name = null (nothing is trusted). */
export const captainWorkflowPath = (name) => (typeof name === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*\.ya?ml$/.test(name) ? `.github/workflows/${name}` : null);
export const CAPTAIN_EVENTS = ['schedule', 'workflow_dispatch'];
const STATUS_BOT = 'github-actions[bot]';
const SHA40 = /^[0-9a-f]{40}$/;
const DESC = /^from=([0-9a-f]{40}) tree=([0-9a-f]{40})$/;

export const refPath = (ref) => ref.split('/').map(encodeURIComponent).join('/');
export const markDescription = (from, tree) => `from=${from} tree=${tree}`;

/** Writes the captain marker (token of the run, never the workflows PAT). Never throws: `{ ok: false, reason }` = do not move the branch. */
export async function writeCaptainSyncMark(gh, { sha, from, tree, runUrl }) {
  if (![sha, from, tree].every((s) => SHA40.test(s ?? ''))) return { ok: false, reason: 'značka kapitána: neplatné SHA' };
  if (!runUrlRunId(gh.repo, runUrl)) return { ok: false, reason: 'značka kapitána: chybí odkaz na běh kapitána (GITHUB_RUN_ID)' };
  try {
    const r = await gh.raw('POST', `/statuses/${sha}`, { state: 'success', context: CAPTAIN_SYNC_CONTEXT, description: markDescription(from, tree), target_url: runUrl });
    return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, reason: `značka kapitána se nezapsala (HTTP ${r.status})` };
  } catch (err) {
    return { ok: false, reason: `značka kapitána se nezapsala (${String(err?.message ?? err).slice(0, 120)})` };
  }
}

/** Run id from `https://github.com/<repo>/actions/runs/<id>` of THIS repo, else null. */
function runUrlRunId(repo, url) {
  const m = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/([0-9]+)$/.exec(String(url ?? ''));
  return m && repo && m[1].toLowerCase() === String(repo).toLowerCase() ? m[2] : null;
}

/**
 * Is `head` the captain's sync commit of the approved head `before`? GETs: statuses, commit (returned as `headCommit` for resolveRealHead), compare, run.
 * @returns {Promise<{ ok: boolean, reason: string, headCommit?: object }>}  never throws
 */
export async function verifyCaptainSyncMark(gh, { head, before, defaultBranch, captainWorkflow }) {
  const master = defaultBranch;
  const workflowPath = captainWorkflowPath(captainWorkflow);
  const no = (reason, headCommit) => ({ ok: false, reason, ...(headCommit ? { headCommit } : {}) });
  if (!SHA40.test(head ?? '') || !SHA40.test(before ?? '')) return no('neplatné SHA');
  if (!workflowPath || typeof master !== 'string' || !master) return no('chybí výchozí větev nebo jméno workflow kapitána (fail closed)');
  let headCommit;
  try {
    const statuses = await gh.call('GET', `/commits/${head}/statuses?per_page=100`);
    // Newest status of the context wins (GitHub semantics) — an older bot status under a newer foreign one does not count.
    const st = (Array.isArray(statuses) ? statuses : []).find((s) => s?.context === CAPTAIN_SYNC_CONTEXT);
    if (!st) return no('bez značky kapitána');
    if (st.creator?.login !== STATUS_BOT || st.state !== 'success') return no(`značku zapsal ${st.creator?.login ?? '?'} (${st.state ?? '?'}), ne ${STATUS_BOT}`);
    const d = DESC.exec(String(st.description ?? ''));
    if (!d) return no('značka kapitána bez from/tree');
    const [, from, tree] = d;
    if (from !== before) return no(`značka kapitána je od ${from.slice(0, 8)}, schválená hlava ${before.slice(0, 8)}`);
    const runId = runUrlRunId(gh.repo, st.target_url);
    if (!runId) return no('značka kapitána neodkazuje na běh v tomto repu');
    headCommit = await gh.call('GET', `/commits/${head}`);
    const parents = (headCommit?.parents ?? []).map((p) => p?.sha);
    if (headCommit?.commit?.tree?.sha !== tree) return no(`strom hlavy ≠ strom ze značky (${tree.slice(0, 8)})`, headCommit);
    if (parents.length !== 2 || parents[0] !== before || !SHA40.test(parents[1] ?? '')) return no('rodiče hlavy nejsou [schválená hlava, master]', headCommit);
    const cmp = await gh.call('GET', `/compare/${parents[1]}...${encodeURIComponent(master)}`);
    if (!['ahead', 'identical'].includes(cmp?.status) || cmp?.behind_by !== 0) return no(`2. rodič ${parents[1].slice(0, 8)} není na masteru`, headCommit);
    const run = await gh.call('GET', `/actions/runs/${runId}`);
    const okRun = String(run?.id) === runId && run?.path === workflowPath && run?.head_branch === master
      && CAPTAIN_EVENTS.includes(run?.event) && String(run?.repository?.full_name ?? '').toLowerCase() === String(gh.repo).toLowerCase();
    if (!okRun) return no(`běh ${runId} není kapitán z ${master} (${run?.path ?? '?'}, ${run?.event ?? '?'}, ${run?.head_branch ?? '?'})`, headCommit);
    return { ok: true, reason: `commit kapitána (běh ${runId}, strom ${tree.slice(0, 8)})`, headCommit };
  } catch (err) {
    return no(`značka kapitána nejde ověřit (${String(err?.message ?? err).slice(0, 120)})`, headCommit);
  }
}

/**
 * PR head that has the manifest tree and master (`expected`) in its history. Either it already is, or a commit is created and the PR branch moved.
 * @returns { ok: true, sha, pushed } | { ok: false, reason }
 */
export async function syncHead(gh, { pull, entry, expected, sleepFn, waitMs, pollMs, ghWf = null, runUrl = '' }) {
  const cmp = await gh.call('GET', `/compare/${expected}...${entry.head}`);
  const hc = await gh.call('GET', `/git/commits/${entry.head}`);
  if (cmp.behind_by === 0 && hc.tree.sha === entry.tree) return { ok: true, sha: entry.head, pushed: false };
  const msg = `captain: strom doladěn na strom otestované dávky (${entry.tree.slice(0, 8)})\n\nKapitán sloučení (dávková brána) vzal PR do dávky, otestoval strom ${entry.tree.slice(0, 8)}\ns předchozími PR dávky a vygenerovanými soubory. Tenhle commit převádí větev PR na přesně tenhle strom, aby squash merge\ndal masteru strom, který prošel bránou. Rodiče: původní hlava PR + master ${expected.slice(0, 8)}.`;
  // #1262: posun větve PR o commit, který přináší workflow z masteru, smí jen token s právem workflows (CAPTAIN_WORKFLOWS_TOKEN); jinak STOP.
  if (entry.needsWf === true && !ghWf) return { ok: false, reason: 'PR potřebuje token s právem workflows (master přinesl workflow), CAPTAIN_WORKFLOWS_TOKEN chybí' };
  const c = await gh.call('POST', '/git/commits', { message: msg, tree: entry.tree, parents: [entry.head, expected] });
  // #2113: marker before the branch moves (fail closed) — release-unblock-on-push.yml then keeps `ready-to-ship` on this head.
  const mark = await writeCaptainSyncMark(gh, { sha: c.sha, from: entry.head, tree: entry.tree, runUrl });
  if (!mark.ok) return { ok: false, reason: mark.reason };
  const upd = await (entry.needsWf === true ? ghWf : gh).raw('PATCH', `/git/refs/heads/${refPath(pull.head.ref)}`, { sha: c.sha, force: false });
  if (upd.status !== 200) return { ok: false, reason: `push do větve PR odmítnut (HTTP ${upd.status}: ${upd.data?.message ?? ''})` };
  // POUCENI(#1616): GitHub ukazuje novou hlavu PR asynchronně, až po ~2 min (23. 11. 108 s) → výchozí waitMs 300 s.
  let cur = await gh.call('GET', `/pulls/${entry.n}`);
  const t0 = Date.now();
  while (cur.head.sha !== c.sha && Date.now() - t0 < waitMs) {
    await sleepFn(pollMs);
    cur = await gh.call('GET', `/pulls/${entry.n}`);
  }
  if (cur.head.sha !== c.sha) return { ok: false, reason: `posun větve PR se do ${Math.round(waitMs / 1000)} s neprojevil` };
  return { ok: true, sha: c.sha, pushed: true };
}
