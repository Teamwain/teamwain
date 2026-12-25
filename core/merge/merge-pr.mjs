// Ported from <upstream> scripts/pr/merge-pr.sh @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md), bash -> Node, same steps and exit codes.
//
// Manual merge of ONE PR:  approval -> ready -> default branch into the PR branch (server side, update-branch) -> full gate over the resulting tree
//   (cache by tree) -> push -> verify head -> gate stamp `brana/check-full` + wait for the other required checks -> squash merge.
// Env switches: NOMERGE=1 everything but the merge (needs no approval); FORCE_FULL=1 gate without cache; KEEP_BRANCH=1 keep the branch after the merge.
//
// DLUH-163 / POUCENI(#1287) (ported, review of PR #84 round 2): the gate runs with TRUSTED project data. Before the checkout leaves the verified default
// branch, `teamwain.config.json` + `files.*` are unpacked from `refs/remotes/origin/<default>` (`trusted-project`) into a private temp dir, digested (kept in memory
// only) and the digest is verified right before the gate and right before the stamp (token) is written. The gate is `local-checks --full --gate --root <PR checkout>`:
// the check list comes from the trusted copy, stamps of the PR tree are neither read nor written (the verdict is the exit code). The teamwain code itself is the
// teamwain package, not the PR tree.
//
// DLUH-163B / POUCENI(#1288) (T4d, docs/rozhodnuti/T4d-bezpecnost-brany.md): when the file GATE_RUN_AS_FILE exists (root-owned, one line = a user <U>), PR code runs ONLY
// as <U> in a separate clone (`core/gate/sandbox.mjs`): the runner gets `--root <clone of <U>> --run-as=<U>`, every git of this script runs with hooks off, and after the
// runner started this script runs no git in the clone of <U>. Anything failing = exit 14 / 5, nothing is pushed or merged (fail closed). No file = the old behaviour
// and a "⚠️" line. The path is a constant: no variable and no switch changes it.
//
// NOT ported (PM specific, see docs/rozhodnuti/T2c4d-github.md): regeneration of docs blocks (`pk_docs`, GEN_WEB) and re-stamping of doc anchors.
// POUCENI(#208): a script that commits refuses a dirty tree and adds only files it names - this one commits nothing.
//
// Exit codes: 0 ok - 1 dirty tree - 2 cannot reach an up-to-date default branch - 3 local branch - 4 update-branch failed - 5 gate failed
//   6 push failed - 7 head mismatch - 8 leftover changes - 9 usage / environment - 10 stamp not written - 11 approval missing / diff unreadable
//   12 PR changed since approval - 13 merge refused - 14 gate isolation (--run-as clone) invalid / not created.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { loadAdapters } from '#core/adapters/load.mjs';
import { requireApproval as realRequireApproval } from '#core/approval/require.mjs';
import { loadProjectConfig, projectRoot } from '#core/config/index.mjs';
import { cleanGateEnv } from '#core/checks/lib/clean-gate-env.mjs';
import { stampGate } from '#core/gate/gate-status.mjs';
import { GATE_RUN_AS_FILE, GATE_RUN_AS_OWNER_UID, createGateSandbox, isolationConfigured, planSandbox, readGateConf } from '#core/gate/sandbox.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { ghToken } from '#core/github/token.mjs';

/** `trusted-project` is a teamwain script (outside core): it is used as a child process, like the gate itself. */
export const TRUSTED_PROJECT_BIN = join(import.meta.dirname, '..', '..', 'scripts', 'workflows', 'trusted-project.mjs');
export const LOCAL_CHECKS_BIN = join(import.meta.dirname, '..', 'checks', 'bin', 'local-checks.mjs');
/** A PR touching anything under this prefix (workflows, actions) needs the stricter approval step. */
export const WORKFLOW_PREFIX = '.github/';
export const STEP_PLAIN = 'merge-pr';
export const STEP_WORKFLOW = 'merge-workflow-pr';
export const UPDATE_BRANCH_POLLS = 30;
export const UPDATE_BRANCH_POLL_MS = 2000;
const BRANCH_RE = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]+$/;
const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));

/** `noHooks`: hooks of the repo (from the PR branch) would run PR code under the account of this script (POUCENI #1288) -> core.hooksPath=/dev/null for every git. */
function makeGit(root, { noHooks = false } = {}) {
  const env = noHooks ? { ...cleanGateEnv(), GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.hooksPath', GIT_CONFIG_VALUE_0: '/dev/null' } : cleanGateEnv();
  const run = (...args) => spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
  const ok = (...a) => run(...a).status === 0;
  const out = (...a) => String(run(...a).stdout ?? '').trim();
  return { run, ok, out };
}

/**
 * Default gate: `local-checks --full --gate --root <checkout of the PR>` with the project data (config + check list) from `trustedRoot`, log to `logFile`.
 * The verdict is the exit code - in gate mode stamps are not read (the PR tree is writable by PR code), so there is no `--verify-stamp` after it.
 */
export function runGateReal(root, { force = false, logFile, trustedRoot, runAs = null }) {
  if (!trustedRoot) return { ok: false, text: 'no trusted project data - the gate must not run from the PR tree\n' };
  const env = { ...cleanGateEnv(), TEAMWAIN_PROJECT_ROOT: trustedRoot, ...(force ? { FORCE_FULL: '1' } : {}) };
  const r = spawnSync(process.execPath, [LOCAL_CHECKS_BIN, '--full', '--gate', '--root', root, ...(runAs ? [`--run-as=${runAs}`] : [])], { cwd: root, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const text = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  try { writeFileSync(logFile, text, { flag: 'a' }); } catch { /* the log is a convenience */ }
  return { ok: r.status === 0, text };
}

/** Runs `trusted-project` with cwd = the checkout; returns the `digest:` line it printed (throws with its message otherwise). */
function trustedTool(root, args) {
  const r = spawnSync(process.execPath, [TRUSTED_PROJECT_BIN, ...args], { cwd: root, env: cleanGateEnv(), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(String(r.stderr || r.stdout || 'trusted-project failed').trim().split('\n')[0]);
  const m = String(r.stdout).match(/^digest: ([0-9a-f]{64})$/m);
  if (!m) throw new Error('trusted-project printed no digest');
  return m[1];
}

/** Approval step from the DIFF of the PR (not from the caller's choice). Throws when the diff cannot be read (fail closed). */
export async function prStep(gh, n) {
  const files = await gh.paginate(`/pulls/${n}/files`, { strict: true });
  const names = files.flatMap((f) => [f.filename, f.previous_filename]).filter(Boolean);
  return names.some((f) => f.startsWith(WORKFLOW_PREFIX)) ? STEP_WORKFLOW : STEP_PLAIN;
}

/**
 * @param argv  [<PR number>]
 * @param opts  root, env (NOMERGE/FORCE_FULL/KEEP_BRANCH), gh (REST client with call/raw/paginate/graphql), adapters, requireApproval, runGate, sleep,
 *              stamp {graceMs, pollMs}, log, err - everything injectable so tests never touch GitHub.
 * @returns {Promise<number>} exit code
 */
export async function main(argv = process.argv.slice(2), opts = {}) {
  const state = { tmp: null };
  try { return await mergePr(argv, opts, state); } finally {
    if (state.tmp) rmSync(state.tmp, { recursive: true, force: true });
  }
}

async function mergePr(argv, {
  root = projectRoot(), env = process.env, gh = null, adapters = null, requireApproval = realRequireApproval,
  runGate = runGateReal, sleep = sleepDefault, stamp = {}, log = console.log, err = console.error,
  isolation = { confFile: GATE_RUN_AS_FILE, ownerUid: GATE_RUN_AS_OWNER_UID }, makeSandbox = createGateSandbox,
} = {}, state) {
  const n = argv[0];
  if (!/^[1-9]\d{0,8}$/.test(n ?? '')) { err('usage: merge-pr <PR#>'); return 9; }
  let git = makeGit(root);
  let config;
  try { config = loadProjectConfig(root); } catch (e) { err(`Cannot load project config: ${e.message}`); return 9; }
  const base = config.project.defaultBranch;

  // DLUH-163B: the isolation switches on by the existence of the file. Decided FIRST (like upstream, before any git): hooks of a checkout left on a PR branch by a failed
  // run must not run PR code under this account even in the first `git switch`. An invalid file = exit 14, nothing is done.
  let runAs = null;
  if (isolationConfigured(isolation.confFile)) {
    try { runAs = readGateConf(isolation.confFile, isolation.ownerUid); } catch (e) { err(`${e.message} - invalid gate isolation configuration, doing nothing`); return 14; }
    git = makeGit(root, { noHooks: true });
    log(`gate isolation: PR code will run as ${runAs} in a separate clone`);
  } else log(`⚠️ PR code runs under ${userInfo().username} (${isolation.confFile} is missing)`);

  const dirty = git.out('status', '--porcelain');
  if (dirty) { err(`Dirty working tree - doing nothing. Clean it up or commit these files yourself:\n${dirty}`); return 1; }

  // `require` may only run from the up-to-date default branch: the gate and its classification are taken from the checkout, so after a failed
  // previous run (checkout left on a PR branch) the approved PR would steer its own gate. Hence default branch first, else stop.
  if (!(git.ok('fetch', '-q', 'origin', base) && git.ok('switch', '-q', base) && git.ok('merge', '-q', '--ff-only', `origin/${base}`))) {
    err(`Cannot switch to an up-to-date ${base} (fetch / switch / fast-forward) - doing nothing`);
    return 2;
  }
  // POUCENI(#1257): a fast-forward passes with a local default branch AHEAD of origin; the approval and the classification would then run from unreviewed code.
  // Fully qualified refs (a bare `origin/x` may be a local branch / tag) and fail closed (a failing rev-list is not "nothing ahead").
  if (git.out('rev-list', '--count', `refs/remotes/origin/${base}..refs/heads/${base}`) !== '0') {
    err(`Local ${base} has commits that are not on origin/${base} (or they cannot be counted) - doing nothing (by hand: git reset --hard origin/${base})`);
    return 2;
  }

  try { gh ??= ghClient({ token: ghToken(env), repo: config.project.repo }); } catch (e) { err(e.message); return 9; }
  // Port fix (review PR #87): upstream has `master` hardcoded; here `defaultBranch` came from the working tree, which may be a PR branch left by a failed run →
  // the PR's own config would choose the "default branch", its approval tiers and its gate data. Verify the branch on GitHub, then reload the config
  // from the verified checkout and require it to agree.
  let info;
  try { info = await gh.call('GET', ''); } catch (e) { err(`Cannot read the repository from GitHub - doing nothing (${String(e.message).split('\n')[0]})`); return 9; }
  if (info?.default_branch !== base) { err(`project.defaultBranch ${base} is not the default branch of the repository (${info?.default_branch ?? '?'}) - doing nothing`); return 2; }
  try {
    const verified = loadProjectConfig(root);
    if (verified.project.defaultBranch !== base || verified.project.repo !== config.project.repo) throw new Error('the config of the default branch differs from the one the run started with');
    config = verified;
  } catch (e) { err(`Cannot verify the project config on ${base} - doing nothing (${e.message})`); return 2; }
  let step;
  try { step = await prStep(gh, n); } catch (e) { err(`Cannot read the diff of PR #${n} - doing nothing (${String(e.message).split('\n')[0]})`); return 11; }
  // NOMERGE=1 merges nothing, so it consumes no approval (the level B approval is verified at the real merge).
  if (env.NOMERGE !== '1') {
    try { adapters ??= await loadAdapters(config); } catch (e) { err(`Cannot load adapters: ${e.message}`); return 11; }
    const gate = await requireApproval(step, n, { adapters, root, usedBy: 'merge-pr' });
    if (!gate.ok) { err(`${gate.message}\nmissing approval for step ${step} #${n} - doing nothing`); return 11; }
  }

  // Trusted project data: taken HERE, while the checkout is still the verified default branch (before `switch` to the PR branch), after `require` so that a
  // refused approval extracts nothing. The digest lives only in this process.
  let trustedRoot; let trustedSum;
  try {
    state.tmp = mkdtempSync(join(tmpdir(), 'merge-pr-trusted-'));
    chmodSync(state.tmp, 0o700);
    trustedRoot = join(state.tmp, 'project');
    trustedSum = trustedTool(root, ['--ref', `refs/remotes/origin/${base}`, '--dest', trustedRoot, '--print-digest']);
  } catch (e) { err(`Cannot take the trusted project data from origin/${base} - doing nothing (${String(e.message).split('\n')[0]})`); return 9; }
  log(`gate data from ${base} ${git.out('rev-parse', `refs/remotes/origin/${base}`).slice(0, 8)}`);
  const trustedIntact = () => { try { return trustedTool(root, ['--digest-of', trustedRoot]) === trustedSum; } catch { return false; } };

  let pr;
  try { pr = await gh.call('GET', `/pulls/${n}`); } catch (e) { err(`Cannot read PR #${n}: ${String(e.message).split('\n')[0]}`); return 9; }
  const B = pr?.head?.ref;
  if (typeof B !== 'string' || !BRANCH_RE.test(B)) { err(`PR #${n} has an unusable head branch name`); return 9; }
  if (pr?.base?.ref !== base) { err(`PR #${n} does not target ${base} (base ${pr?.base?.ref ?? '?'}) - doing nothing`); return 9; }
  if (pr.draft && pr.node_id) {
    try { await gh.graphql('mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { clientMutationId } }', { id: pr.node_id }); } catch { /* best effort, like upstream */ }
  }
  git.run('fetch', '-q', 'origin');
  const upToDate = () => git.ok('merge-base', '--is-ancestor', `origin/${base}`, `origin/${B}`);
  if (!upToDate()) {
    try { await gh.call('PUT', `/pulls/${n}/update-branch`, {}); } catch { err('update-branch failed (conflict? resolve by hand)'); return 4; }
    for (let i = 0; i < UPDATE_BRANCH_POLLS; i += 1) {
      git.run('fetch', '-q', 'origin');
      if (upToDate()) break;
      await sleep(UPDATE_BRANCH_POLL_MS);
    }
    log(`branch merged with ${base} on the server`);
  }
  if (!(git.ok('switch', '-q', B) || git.ok('switch', '-q', '-c', B, '--track', `origin/${B}`))) { err(`Cannot switch to ${B}`); return 3; }
  if (!git.ok('merge', '-q', '--ff-only', `origin/${B}`)) { err('Local branch is not a fast-forward of origin'); return 3; }

  // POUCENI(#1257): `--ff-only` passes with a local branch AHEAD ("Already up to date") and the push below would send foreign local commits into the merge unreviewed.
  if (git.out('rev-list', '--count', `refs/remotes/origin/${B}..refs/heads/${B}`) !== '0') {
    err(`Local branch ${B} has commits that are not on origin/${B} (unreviewed, or they cannot be counted) - not pushing, not merging (by hand: git switch ${base} && git branch -D ${B})`);
    return 3;
  }

  const left = git.out('status', '--porcelain');
  if (left) { err(`Uncommitted changes appeared that this script did not make - stopping:\n${left}`); return 8; }

  // THE ONLY MANDATORY GATE: the full gate over the resulting tree, BEFORE the merge, always, with the trusted project data (see the header). Always the whole
  // set (no stamp cache in gate mode). The log has a random name and mode 0600 (a predictable name in a shared tmp could be pre-planted as a symlink).
  const logFile = join(tmpdir(), `merge-pr-${n}.${randomBytes(4).toString('hex')}`);
  try { writeFileSync(logFile, '', { flag: 'wx', mode: 0o600 }); } catch (e) { err(`Cannot create the gate log - doing nothing (${e.code ?? e.message})`); return 9; }
  if (!trustedIntact()) { err('The trusted copy of the project data changed - not merging'); return 5; }
  // The clone of <U> is created only now (after all commits of this script): its tree = the tree that gets pushed. After the runner started this script runs no git in it.
  let box = null; let gate;
  try {
    if (runAs) {
      try { box = makeSandbox({ user: runAs, repo: root, log: logFile, defaultBranch: base, plan: planSandbox(root, trustedRoot) }); } catch (e) { box = { ok: false, why: e.message, cleanup() {} }; }
      if (!box.ok) { err(`isolated clone for ${runAs} was not created - not merging (${box.why})`); return 14; }
      log(box.why);
    }
    gate = await runGate(box ? box.root : root, { force: env.FORCE_FULL === '1', logFile, trustedRoot, ...(runAs ? { runAs } : {}) });
  } finally { box?.cleanup(); }
  if (!gate.ok) {
    err(`full gate failed (${logFile})`);
    for (const l of String(gate.text ?? '').split('\n').filter((x) => x.includes('❌')).slice(0, 50)) err(l);
    return 5;
  }
  const tree = git.out('rev-parse', 'HEAD^{tree}');
  log(`full gate ok (tree ${tree.slice(0, 8)})`);

  const H = git.out('rev-parse', 'HEAD');
  if (H !== git.out('rev-parse', `origin/${B}`)) {
    if (!git.ok('push', '-q', 'origin', B)) { err('push failed'); return 6; }
    log('push ok');
  }
  git.run('fetch', '-q', 'origin');
  let prHead;
  try { prHead = (await gh.call('GET', `/pulls/${n}`))?.head?.sha; } catch { prHead = ''; }
  if (H !== git.out('rev-parse', `origin/${B}`) || H !== prHead) { err('head mismatch (local / remote / PR)'); return 7; }
  log(`head ok ${H.slice(0, 8)}`);
  if (env.NOMERGE === '1') { rmSync(logFile, { force: true }); return 0; }

  // Gate stamp for the default-branch ruleset: `brana/check-full` on head H, written with the caller's token (never printed). Required checks
  // that a push from this account starts (Docs Verify) are awaited; if none appears within the grace period, stampGate writes it after the gate.
  // The stamp (and with it the caller's token) only after the trusted copy proved unchanged during the gate (PR code runs under the same uid).
  if (!trustedIntact()) { err('The trusted copy of the project data changed during the gate - the token is not handed over, not merging'); return 10; }
  const st = await stampGate(gh, { sha: H, result: 'success', kind: 'code', source: 'manual', tree, docsVerify: 'wait', sleep, ...stamp });
  for (const w of st.wrote) log(`stamp: ${w} (${H.slice(0, 8)})`);
  for (const note of st.notes) log(note);
  if (!st.ok) { err('The gate stamp (brana/check-full) was not written - not merging'); return 10; }

  // The diff may have grown meanwhile (a push to the branch): another level than at approval = stop (the approval was for other content).
  let again;
  try { again = await prStep(gh, n); } catch { again = ''; }
  if (again !== step) { err(`PR #${n} changed since the approval (another level than ${step}) - not merging`); return 12; }
  // A refused merge must not end with exit 0.
  const merged = await gh.raw('PUT', `/pulls/${n}/merge`, { merge_method: 'squash', sha: H });
  if (!merged.ok) { err(`merge of #${n} refused (HTTP ${merged.status}) - not merged`); return 13; }
  log(`#${n} MERGED ${String(merged.data?.sha ?? '').slice(0, 8)}`);
  rmSync(logFile, { force: true });

  // Review of PR #34: like `gh pr merge --delete-branch`, only a branch of this repo is deleted - never a same-named one for a fork PR.
  const ownBranch = String(pr?.head?.repo?.full_name ?? '').toLowerCase() === config.project.repo.toLowerCase();
  if (env.KEEP_BRANCH !== '1' && !ownBranch) log(`branch ${B} is in another repo (fork) - not deleted`);
  if (env.KEEP_BRANCH !== '1' && ownBranch) {
    const ref = B.split('/').map(encodeURIComponent).join('/');
    const del = await gh.raw('DELETE', `/git/refs/heads/${ref}`);
    if (!del.ok && del.status !== 422 && del.status !== 404) err(`merged, but the branch ${B} could not be deleted (HTTP ${del.status})`);
  }
  git.ok('switch', '-q', base);
  git.run('fetch', '-q', 'origin');
  git.ok('merge', '-q', '--ff-only', `origin/${base}`);
  if (env.KEEP_BRANCH !== '1') git.ok('branch', '-D', B);
  return 0;
}
