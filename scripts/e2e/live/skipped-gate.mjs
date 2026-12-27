// scripts/e2e/live/skipped-gate.mjs - T30 (#482): "a job skipped by `if:` = a green required check" proved on a real GitHub (the manual trial of docs/workflows.md, now a scenario of the live test).
// Flow in the scratch repository (never anywhere else): push a project of the profile `web-pwa` + the probe workflow -> a ruleset requires the check `work` on the default branch -> a PR changing README:
//   phase 1: `profile` runs and says "out of the list [expo]", `work` is skipped, the PR is mergeable (`clean`); phase 2: the variable TEAMWAIN_PROFILE is set, a new commit on the PR: `profile` AND `work` are skipped (no runner).
// The ruleset, the PR and the variable are removed in `finally` (a ruleset left behind would block the next push to the default branch: that is reported as an error, not hidden).
import { fillWorkflow, profileGateJob, PROFILE_GATE_JOB, PROFILE_ON_IF } from '#core/init/workflows.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { teamwainSlug } from '#core/template/bootstrap.mjs';
import { neutralWorkflows } from '#core/template/neutral.mjs';
import { BRANCH_PREFIX, E2E_DEFAULT_BRANCH, E2E_REPO, POLL, PROFILE_VARIABLE, RULESET_PREFIX, SKIPPED_GATE, SKIPPED_GATE_TIMEOUT_MS } from './constants.mjs';
import { redact } from './github.mjs';
import { clearVariable, pushProject, setVariable } from './push.mjs';
import { profileState } from './run.mjs';
import { removeDir, renderProfile, tempOut } from './render.mjs';
import { classifyJob, realSleep } from './runs.mjs';

const enc = encodeURIComponent;
const PROBE_PATH = `.github/workflows/${SKIPPED_GATE.workflow}`;
const minutesOf = (ms) => Math.round(ms / 6000) / 10;

/** The probe workflow: the gate job of the profile workflows (the real pattern, list `[expo]`) + the job `work` that the ruleset requires. @returns {string} */
export function buildProbeWorkflow({ ref = defaultRef() } = {}) {
  const slug = teamwainSlug(neutralWorkflows({ language: 'en', ref }).workflows);
  const text = [
    'name: Gate probe', 'on:', '  pull_request:', '  workflow_dispatch:', 'permissions: {}', 'jobs:',
    profileGateJob(SKIPPED_GATE.gateList, { slug }),
    `  ${SKIPPED_GATE.requiredCheck}:`, `    needs: ${PROFILE_GATE_JOB}`, `    if: \${{ ${PROFILE_ON_IF} }}`, '    runs-on: ubuntu-24.04', '    timeout-minutes: 5', '    permissions: {}', '    steps:', '      - run: echo ok', '',
  ].join('\n');
  return fillWorkflow(text, { __RUNS_ON_LIGHT__: JSON.stringify('ubuntu-24.04'), __DEFAULT_BRANCH__: E2E_DEFAULT_BRANCH, __TEAMWAIN_REF__: ref }, SKIPPED_GATE.workflow);
}

/** The project of the scenario: the profile `web-pwa` rendered like the bootstrap does + the probe workflow. Same output shape as renderProfile. */
export function renderSkippedGate({ ref = defaultRef(), repo = E2E_REPO, lockfile } = {}) {
  const tmp = tempOut();
  try {
    const { files } = renderProfile({ profile: SKIPPED_GATE.profile, out: tmp, ref, repo, ...(lockfile ? { lockfile } : {}) });
    files.set(PROBE_PATH, { data: Buffer.from(buildProbeWorkflow({ ref })), mode: 0o644 });
    return { files };
  } finally { removeDir(tmp); }
}

/** The ruleset body: the check `work` is REQUIRED on the default branch (the active ruleset makes a PR whose `work` is not green `blocked`). */
export const rulesetBody = (name) => ({
  name, target: 'branch', enforcement: 'active',
  conditions: { ref_name: { include: [`refs/heads/${E2E_DEFAULT_BRANCH}`], exclude: [] } },
  rules: [{ type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, required_status_checks: [{ context: SKIPPED_GATE.requiredCheck }] } }],
});

/**
 * Judges one phase of the PR: the expected state of the jobs `profile` and `work` and a PR that is not blocked. Pure.
 * @param {{ profile: string, work: string }} seen classifyJob states @param {{ profile: string, work: string }} want @param {string|null} mergeState `mergeable_state` of the PR
 * @returns {{ state: 'success'|'failure', reason?: string }}
 */
export function judgePhase(seen, want, mergeState) {
  const problems = [];
  for (const job of ['profile', 'work']) if (seen[job] !== want[job]) problems.push(`job ${job}: ${seen[job]} (expected ${want[job]})`);
  if (mergeState !== 'clean') problems.push(`the PR is "${mergeState}" (expected clean: the required check ${SKIPPED_GATE.requiredCheck} must not block it)`);
  return problems.length ? { state: 'failure', reason: problems.join('; ') } : { state: 'success' };
}

/** Waits until both jobs of the head commit are finished and the PR knows its merge state; null at the deadline. */
async function awaitPhase(api, repo, { number, sha }, { deadline, sleep, now }) {
  let wait = POLL.firstMs;
  let last = null;
  for (;;) {
    const runs = (await api.request('GET', `/repos/${repo}/commits/${enc(sha)}/check-runs?per_page=100`)).data?.check_runs ?? [];
    const seen = { profile: classifyJob(runs, SKIPPED_GATE.gateJob), work: classifyJob(runs, SKIPPED_GATE.requiredCheck) };
    const pr = (await api.request('GET', `/repos/${repo}/pulls/${number}`)).data ?? {};
    const mergeState = pr.mergeable_state && pr.mergeable_state !== 'unknown' ? pr.mergeable_state : null;
    const url = runs.find((r) => r.name === SKIPPED_GATE.requiredCheck)?.html_url ?? runs[0]?.html_url ?? null;
    last = { seen, mergeState, url };
    const settled = ['profile', 'work'].every((j) => seen[j] !== 'running' && seen[j] !== 'missing');
    if (settled && mergeState) return last;
    if (now() >= deadline) return { ...last, timedOut: true };
    await sleep(wait);
    wait = Math.min(Math.round(wait * POLL.factor), POLL.maxMs);
  }
}

/** Changes README on the PR branch (a new commit = a new run of the PR workflow). @returns {Promise<{ sha: string, fileSha: string }>} */
async function touchReadme(api, repo, branch, text, fileSha) {
  let sha = fileSha;
  if (!sha) sha = (await api.request('GET', `/repos/${repo}/contents/${SKIPPED_GATE.readme}?ref=${enc(branch)}`, undefined, { allow: [404] })).data?.sha;
  const r = await api.request('PUT', `/repos/${repo}/contents/${SKIPPED_GATE.readme}`, { message: `e2e: ${text.split('\n')[0]}`, content: Buffer.from(text).toString('base64'), branch, ...(sha ? { sha } : {}) });
  return { sha: r.data.commit.sha, fileSha: r.data.content?.sha };
}

/**
 * @param {{ request: Function }} api client of the SCRATCH repository
 * @param {{ files: Map<string, { data: Buffer, mode: number }>, runId: string, repo?: string, token?: string, log?: (line: string) => void, sleep?: Function, now?: () => number, timeoutMs?: number }} o
 * @returns {Promise<{ profile: 'skipped-gate', state: string, checks: object[], minutes: number, sha?: string, reason?: string }>} never throws: an error is a result with `state: 'error'`
 */
export async function runSkippedGate(api, { files, runId, repo = E2E_REPO, token, log = () => {}, sleep = realSleep, now = Date.now, timeoutMs = SKIPPED_GATE_TIMEOUT_MS }) {
  const start = now();
  const deadline = start + timeoutMs;
  const checks = [];
  const state = { ruleset: null, pr: null, variable: false };
  const done = (s, extra = {}) => ({ profile: SKIPPED_GATE.id, state: s, checks, minutes: minutesOf(now() - start), ...extra });
  const branch = `${BRANCH_PREFIX}${SKIPPED_GATE.id}-${runId}`;
  let result;
  try {
    const sha = await pushProject(api, { repo, branch, files, message: `e2e: ${SKIPPED_GATE.id} (run ${runId})` });
    await clearVariable(api, repo, PROFILE_VARIABLE);
    // The ruleset only AFTER the push: a required check on the default branch would refuse the force update of the push itself.
    const made = await api.request('POST', `/repos/${repo}/rulesets`, rulesetBody(`${RULESET_PREFIX}${runId}`), { allow: [403, 404, 422] });
    if (made.status >= 300) {
      const reason = redact(`the token cannot create a ruleset in ${repo} (HTTP ${made.status}: ${String(made.data?.message ?? '').slice(0, 120)}); the scenario needs "Administration: write" on the scratch repository`, token);
      log(`${SKIPPED_GATE.id}: skipped (${reason})`);
      return done('skipped', { sha, reason });
    }
    state.ruleset = made.data?.id ?? null;
    const readme = await touchReadme(api, repo, branch, `# e2e ${SKIPPED_GATE.id}\n\nrun ${runId}, phase 1: the profile is ${SKIPPED_GATE.profile}, the gate lists ${SKIPPED_GATE.gateList.join(', ')}\n`);
    const pr = (await api.request('POST', `/repos/${repo}/pulls`, { title: `e2e ${SKIPPED_GATE.id} ${runId}`, head: branch, base: E2E_DEFAULT_BRANCH, body: 'Probe PR of the live test: the required check must not block a PR outside the profile. Closed by the test.' })).data;
    state.pr = pr.number;
    log(`${SKIPPED_GATE.id}: PR #${pr.number}, the check ${SKIPPED_GATE.requiredCheck} is required by a ruleset`);

    const phase = async (job, head, want) => {
      const got = await awaitPhase(api, repo, { number: pr.number, sha: head }, { deadline, sleep, now });
      const judged = got.timedOut ? { state: 'timeout', reason: `no verdict in time: ${JSON.stringify(got.seen)}, PR ${got.mergeState ?? 'unknown'}` } : judgePhase(got.seen, want, got.mergeState);
      checks.push({ workflow: SKIPPED_GATE.workflow, job, state: judged.state, url: got.url, ...(judged.reason ? { reason: judged.reason } : {}) });
      return judged;
    };
    const first = await phase(`${SKIPPED_GATE.requiredCheck}: the profile is out of the list`, readme.sha, { profile: 'success', work: 'skipped' });
    log(`${SKIPPED_GATE.id}: phase 1 ${first.state}`);
    // phase 2: the fast path - with the variable set a run out of the profile does not even start the gate runner
    await setVariable(api, repo, PROFILE_VARIABLE, SKIPPED_GATE.profile);
    state.variable = true;
    const next = await touchReadme(api, repo, branch, `# e2e ${SKIPPED_GATE.id}\n\nrun ${runId}, phase 2: ${PROFILE_VARIABLE}=${SKIPPED_GATE.profile}\n`, readme.fileSha);
    const second = await phase(`${SKIPPED_GATE.requiredCheck}: ${PROFILE_VARIABLE} is set (no runner)`, next.sha, { profile: 'skipped', work: 'skipped' });
    log(`${SKIPPED_GATE.id}: phase 2 ${second.state}`);
    result = done(profileState(checks), { sha });
    const why = checks.filter((c) => c.reason).map((c) => c.reason);
    if (why.length) result.reason = redact(why.join(' | ').slice(0, 300), token);
  } catch (e) {
    result = done('error', { reason: redact(String(e.message).split('\n')[0].slice(0, 300), token) });
  }
  // Always: close the PR, delete the ruleset, clear the variable. A ruleset that stays would block the next push to the default branch, so a failure here is loud.
  const left = [];
  if (state.pr) await api.request('PATCH', `/repos/${repo}/pulls/${state.pr}`, { state: 'closed' }).catch(() => {});
  if (state.ruleset) await api.request('DELETE', `/repos/${repo}/rulesets/${state.ruleset}`).catch((e) => left.push(`the ruleset ${state.ruleset} was NOT deleted (${redact(String(e.message).slice(0, 100), token)})`));
  if (state.variable) await clearVariable(api, repo, PROFILE_VARIABLE).catch(() => left.push(`the variable ${PROFILE_VARIABLE} was not cleared`));
  if (left.length) result = { ...result, state: 'error', reason: [result.reason, ...left].filter(Boolean).join(' | ') };
  return result;
}
