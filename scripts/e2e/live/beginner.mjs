// scripts/e2e/live/beginner.mjs - T22c (#453): what a beginner experiences, proved on a real runner: the template repository `teamwain-start` (rendered from THIS checkout) is put into the scratch repository,
// the filled start form (as an issue) installs the factory (workflow `teamwain-bootstrap.yml`), and the first Pages build of the new project must go green. The clock runs from the push to that build.
// No AI: no Claude session starts (it costs tokens and needs the account of the user); the install, the setup and the first build are what is proved. Same strictness as the profiles: only `success` is green.
import { t } from '#core/i18n/index.mjs';
import { EMPTY_RESPONSE, formLabel } from '#core/setup/issue-form.mjs';
import { START_TITLE_PREFIX } from '#core/template/profile.mjs';
import { awaitQuiet } from './quiet.mjs';
import { BEGINNER, BEGINNER_BOOTSTRAP, BEGINNER_TIMEOUT_MS, BRANCH_PREFIX, CHECKS, E2E_DEFAULT_BRANCH, E2E_REPO, PROFILE_VARIABLE } from './constants.mjs';
import { redact } from './github.mjs';
import { clearVariable, pushProject } from './push.mjs';
import { profileState } from './run.mjs';
import { awaitChecks, dispatch, realSleep } from './runs.mjs';

/** The answers of the minimal form: the beginner profile (web-pwa = the default, so the advisor field stays empty), design `none`, no trial issue (no side effects in the scratch repository). */
const ANSWERS = Object.freeze({ projectLanguage: BEGINNER.language, approvers: '', trialIssue: BEGINNER.trialIssue, design: BEGINNER.design, designDetail: '', advisor: '' });

/** Title and body GitHub would render from the filled form of the template (`### <label>` + value, an empty one is `_No response_`) - the same labels the parser reads. */
export function startIssue(lang = BEGINNER.language) {
  const body = Object.entries(ANSWERS).map(([key, value]) => `### ${formLabel(key, lang)}\n\n${value || EMPTY_RESPONSE}`).join('\n\n');
  return { title: `${START_TITLE_PREFIX} ${t('setup.form.title', {}, lang)}`, body: `${body}\n` };
}

const minutesOf = (ms) => Math.round(ms / 6000) / 10;

/**
 * @param {{ request: Function }} api client of the SCRATCH repository
 * @param {{ files: Map<string, { data: Buffer, mode: number }>, runId: string, repo?: string, token?: string, log?: (line: string) => void, sleep?: Function, now?: () => number, timeoutMs?: number }} o
 * @returns {Promise<{ profile: 'beginner', state: string, checks: object[], minutes: number, sha?: string, reason?: string }>} never throws: an error is a result with `state: 'error'`
 */
export async function runBeginner(api, { files, runId, repo = E2E_REPO, token, log = () => {}, sleep = realSleep, now = Date.now, timeoutMs = BEGINNER_TIMEOUT_MS }) {
  const start = now();
  const deadline = start + timeoutMs;
  const checks = [];
  let issue = null;
  const done = (state, extra = {}) => ({ profile: BEGINNER.id, state, checks, minutes: minutesOf(now() - start), ...extra });
  try {
    const sha = await pushProject(api, { repo, branch: `${BRANCH_PREFIX}${BEGINNER.id}-${runId}`, files, message: `e2e: ${BEGINNER.id} (run ${runId})` });
    await clearVariable(api, repo, PROFILE_VARIABLE); // a real beginner has no variable: the gate reads the config the bootstrap writes
    // T28a (#465): a repository made from the template must be QUIET before the person does anything: no red run, no new issue (the false "master-red" the beginner test found).
    const quiet = await awaitQuiet(api, repo, { sha, since: start, sleep, now });
    checks.push(quiet.check);
    if (quiet.state !== 'success') { log(`beginner: not quiet - ${quiet.problems.join('; ')}`); return done('failure', { sha, reason: redact(quiet.problems.join('; ').slice(0, 300), token) }); }
    const form = startIssue();
    issue = (await api.request('POST', `/repos/${repo}/issues`, form)).data.number;
    log(`beginner: form issue #${issue} opened`);
    const boot = await awaitChecks(api, repo, BEGINNER_BOOTSTRAP, { sha, since: start, deadline, sleep, now });
    checks.push(...boot.checks);
    if (profileState(checks) !== 'success') return done(profileState(checks), { sha });
    // The bootstrap committed the project to the default branch: the build to judge is on THAT commit, not on the one we pushed.
    const head = (await api.request('GET', `/repos/${repo}/git/ref/heads/${E2E_DEFAULT_BRANCH}`)).data.object.sha;
    const since = now();
    const plan = CHECKS[BEGINNER.profile];
    for (const c of plan) await dispatch(api, repo, c.workflow, { sleep, now });
    const built = await Promise.all(plan.map((c) => awaitChecks(api, repo, c, { sha: head, since, deadline, sleep, now })));
    checks.push(...built.flatMap((w) => w.checks));
    const state = profileState(checks);
    const result = done(state, { sha: head });
    log(`beginner: ${state}, ${result.minutes} min`);
    return result;
  } catch (e) {
    return done('error', { reason: redact(String(e.message).split('\n')[0].slice(0, 300), token) });
  } finally {
    if (issue) await api.request('PATCH', `/repos/${repo}/issues/${issue}`, { state: 'closed' }).catch(() => {}); // best effort: an open start issue is clutter, not a verdict
  }
}
