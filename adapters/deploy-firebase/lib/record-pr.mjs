// Ported from <upstream> scripts/deploy/lib/record-pr.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// AUTO-1, path B: `record --pr`. After the fingerprints are written it opens a record branch, commits ONLY the named files, pushes,
// opens a PR into the default branch and merges it - but never on its own: the merge goes through `requireApproval(<step>)` and is locked
// to the head the checks saw. Without approval the PR stays open.
//
// Generalised: no `gh` CLI. Git operations are injected (`git`, implemented in git/record-git.mjs - this folder starts no process) and
// GitHub is an injected client (`gh`: `call`/`paginate` of core/github/gh.mjs, or the fake of core/fixtures/fake-github.mjs). The PR is
// inspected by an own check of the PR shape (only the named files, data JSON only) PLUS the upstream content guard of `inspectRecordsPr`
// (lib/records-guard.mjs: file content, `mergeable === true` with waiting, head = the commit this run pushed) - review of PR #56.
import { stampGate } from '#core/gate/gate-status.mjs';
import { MERGEABLE_WAIT_MS, mergeableProblems, recordContentProblems } from './records-guard.mjs';

export const RECORDS_BRANCH_PREFIX = 'deploy-records/';
/** Approval step (a key of the project's approval tiers) that merging a record PR is checked against. */
export const RECORDS_APPROVAL_STEP = 'merge-records-pr';
const CODEBASE_RE = /^[a-z][a-z0-9-]*$/;
const SHA_RE = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
const FILE_STATUSES = new Set(['added', 'modified']);

/** Paths for git always with "/" (on Windows they come from path.relative with "\\"). */
export const gitPath = (p) => String(p).split('\\').join('/');

const pad = (n) => String(n).padStart(2, '0');
/** `deploy-records/local-<codebase>-YYYYMMDD-HHMMSS` (UTC). The prefix is watched by the deploy workflow and the window (an unmerged PR = waiting). */
export function recordBranchName(codebase, date = new Date()) {
  const d = date;
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  return `${RECORDS_BRANCH_PREFIX}local-${String(codebase).replace(/[^A-Za-z0-9_.-]/g, '-')}-${stamp}`;
}

export const recordCommitMessage = (codebase) => `deploy(${codebase}): fingerprints after deploy`;

/**
 * Files a record PR may carry: `<fingerprintsDir>/<codebase>.json` of a valid codebase name, nothing else (data from the CLI/config
 * goes into git argv and into the PR check). @returns error texts (empty = fine)
 */
export function recordFileErrors(files, fingerprintsDir, codebase) {
  const errors = [];
  if (!CODEBASE_RE.test(String(codebase))) errors.push(`codebase "${codebase}" is not a valid codebase name`);
  if (!files.length) errors.push('no file to commit');
  const allowed = new RegExp(`^${String(fingerprintsDir).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[a-z][a-z0-9-]*\\.json$`);
  for (const f of files.map(gitPath)) if (!allowed.test(f)) errors.push(`${JSON.stringify(f.slice(0, 80))} is not a record file (<${fingerprintsDir}>/<codebase>.json)`);
  return errors;
}

/** The PR carries exactly the committed files, as plain additions / modifications, on the expected branches. @returns reasons it must wait (empty = fine) */
export function inspectRecordPr({ pr, prFiles, paths, branch, base, repo }) {
  const reasons = [];
  if (!pr || pr.merged || pr.state !== 'open') reasons.push('the PR is not open');
  if (pr?.draft) reasons.push('the PR is a draft');
  if (pr?.head?.ref !== branch) reasons.push(`the head branch is ${JSON.stringify(String(pr?.head?.ref).slice(0, 80))}, expected ${branch}`);
  if (pr?.base?.ref !== base) reasons.push(`the base branch is ${JSON.stringify(String(pr?.base?.ref).slice(0, 80))}, expected ${base}`);
  if (String(pr?.head?.repo?.full_name ?? '').toLowerCase() !== repo.toLowerCase()) reasons.push('the head is not in this repository');
  if (!SHA_RE.test(pr?.head?.sha ?? '')) reasons.push('the head sha is unreadable');
  const want = new Set(paths);
  const got = prFiles.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
  for (const f of got) if (!want.has(f)) reasons.push(`file outside the allowed list: ${JSON.stringify(String(f).slice(0, 120))}`);
  for (const f of prFiles) if (!FILE_STATUSES.has(f.status)) reasons.push(`${JSON.stringify(String(f.filename).slice(0, 120))}: status ${f.status} (only added / modified)`);
  if (!reasons.length && want.size !== new Set(prFiles.map((f) => f.filename)).size) reasons.push('the PR does not carry all the committed files');
  return reasons;
}

const PUSH_ATTEMPTS = 4;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** DLUH-2B (16) upstream: push with retries like the workflows' `gitpush` - 4 attempts, delay 5/10/20 s. The last error is thrown. */
export async function pushWithRetry(git, branch, { sleep = defaultSleep, log = console.log } = {}) {
  let wait = 5000;
  for (let n = 1; ; n += 1) {
    try { return await git.push(branch); } catch (err) {  // await: an injected async git must be retried too (port review #98)
      if (n >= PUSH_ATTEMPTS) throw err;
      log(`git push failed (attempt ${n}), retrying in ${wait / 1000} s.`);
      await sleep(wait);
      wait *= 2;
    }
  }
}

/**
 * Branch + commit + push + PR + approval + merge. Never throws: returns `{ status: 'merged' | 'waiting' | 'failed', url, branch, reasons }`.
 * `waiting` = the PR exists and waits for a human (no approval, a check failed, the merge was refused); `failed` = the PR could not even
 * be opened (the fingerprints are in the working tree, the branch may be pushed).
 * @param git               { currentRef, createBranch, commitFiles, push, switchTo } (git/record-git.mjs)
 * @param gh                GitHub client { repo, call, raw?, paginate }
 * @param requireApproval   (step, target, { sha }) -> { ok, message } (core/approval/require.mjs, bound to the adapters of the project)
 * @param files             files to commit (relative to the project root)
 * @param fingerprintsDir   `files.fingerprintsDir`
 * @param base              `config.project.defaultBranch`
 */
export async function openAndMergeRecordPr({ git, gh, requireApproval, files, fingerprintsDir, codebase, base, tag = '', date = new Date(), log = console.log, stamp = {},
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), waitMs = MERGEABLE_WAIT_MS }) {
  const paths = files.map(gitPath);
  const bad = recordFileErrors(paths, fingerprintsDir, codebase);
  if (bad.length) return { status: 'failed', url: '', branch: '', reasons: bad };
  const branch = recordBranchName(codebase, date);
  let original = '';
  try { original = git.currentRef(); } catch { /* no way back to the original branch */ }
  const reasons = [];
  let url = '';
  try {
    git.createBranch(branch);
    git.commitFiles(paths, recordCommitMessage(codebase));       // ONLY the named files (pitfall 59): never `add -u` / `-A`
    // RECORDS-AUTO-1 upstream: the PR head must be exactly the commit this run pushed (a push between opening and checking = not merged).
    const pushed = git.headSha();
    await pushWithRetry(git, branch, { sleep, log });
    const body = `Fingerprints of the deployed functions written locally (\`record --pr\`, codebase ${codebase}).${tag ? `\n\nTag: ${tag}` : ''}\n\nThe PR carries data only (${paths.join(', ')}) and is merged only after approval (${RECORDS_APPROVAL_STEP}).`;
    const created = await gh.call('POST', '/pulls', { title: `deploy(${codebase}): fingerprints after deploy (local)`, head: branch, base, body });
    const number = created?.number;
    if (!Number.isInteger(number) || number < 1) return { status: 'failed', url, branch, reasons: ['opening the PR returned no PR number'] };
    url = String(created.html_url ?? '');
    log(`PR with fingerprints: ${url || `#${number}`}`);

    let pr = await gh.call('GET', `/pulls/${number}`);
    for (let i = 0; pr?.mergeable == null && i < waitMs.length; i += 1) { await sleep(waitMs[i]); pr = await gh.call('GET', `/pulls/${number}`); }
    const prFiles = await gh.paginate(`/pulls/${number}/files`, { strict: true });
    const stop = [...inspectRecordPr({ pr, prFiles, paths, branch, base, repo: gh.repo }), ...mergeableProblems(pr?.mergeable)];
    if (!stop.length && pr.head.sha !== pushed) stop.push(`the PR head (${String(pr.head.sha).slice(0, 12)}) is not the commit pushed by this run (${String(pushed).slice(0, 12)})`);
    if (stop.length) return { status: 'waiting', url, branch, reasons: stop };
    const sha = pr.head.sha;
    const content = await recordContentProblems(gh, paths, sha, { fingerprintsDir });
    if (content.length) return { status: 'waiting', url, branch, reasons: content };

    // The merge needs the approval step of the project. Fail closed: anything but ok:true = the PR stays open.
    const approval = await requireApproval(RECORDS_APPROVAL_STEP, number, { sha });
    if (!approval.ok) return { status: 'waiting', url, branch, reasons: [`not merged, no approval: ${approval.message}`] };
    // Gate stamp for the ruleset of the default branch (kind "records"); Docs Verify is left to the run in the PR.
    const st = await stampGate(gh, { sha, result: 'success', kind: 'records', source: 'records', docsVerify: 'skip', ...stamp });
    if (!st.ok) return { status: 'waiting', url, branch, reasons: [`gate stamp not written: ${st.notes.join('; ')}`] };
    // Lock to the head the checks saw (the equivalent of `--match-head-commit`): a changed head = GitHub refuses the merge.
    const merged = await (gh.raw ?? ((m, p, b) => gh.call(m, p, b).then((data) => ({ ok: true, status: 200, data }), (e) => ({ ok: false, status: e.status ?? 0, data: null }))))('PUT', `/pulls/${number}/merge`, { merge_method: 'squash', sha });
    if (!merged.ok) return { status: 'waiting', url, branch, reasons: [`merge refused (HTTP ${merged.status})`] };
    return { status: 'merged', url, branch, reasons };
  } catch (err) {
    reasons.push(String(err.message).split('\n')[0].slice(0, 300));
    return { status: url ? 'waiting' : 'failed', url, branch, reasons };
  } finally {
    if (original) { try { git.switchTo(original); } catch { /* the working tree stays on the record branch */ } }
  }
}
