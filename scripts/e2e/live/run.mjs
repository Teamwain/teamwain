// scripts/e2e/live/run.mjs - T22a (#420): the live run. Profile by profile (one after the other: the profile gate reads the DEFAULT branch of the scratch repository, so only one profile can be on it at a time):
// push the rendered project -> set the profile variable -> start the workflows the profile owns -> wait -> judge. A failure of one profile never stops the next one.
import { CHECKS, E2E_REPO, BRANCH_PREFIX, PROFILE_VARIABLE, timeoutFor } from './constants.mjs';
import { redact } from './github.mjs';
import { pushProject, setVariable } from './push.mjs';
import { awaitChecks, dispatch, realSleep } from './runs.mjs';

/** Overall state of a profile from its checks: green only when EVERY check is `success`. */
export function profileState(checks) {
  if (!checks.length) return 'error';
  if (checks.every((c) => c.state === 'success')) return 'success';
  if (checks.some((c) => c.state === 'timeout')) return 'timeout';
  if (checks.some((c) => c.state === 'failure' || c.state === 'cancelled')) return 'failure';
  return 'not-green'; // skipped / missing: the job that should have run did not run
}

/**
 * @param {{ request: Function }} api client of the SCRATCH repository
 * @param {{ profiles: string[], skipped?: Record<string,string>, runId: string, load: (profile: string) => Map<string, { data: Buffer, mode: number }>, repo?: string, token?: string, log?: (line: string) => void, sleep?: Function, now?: () => number }} o
 * @returns {Promise<{ profile: string, state: string, checks: object[], reason?: string }[]>}
 */
export async function runLive(api, { profiles, skipped = {}, runId, load, repo = E2E_REPO, token, log = () => {}, sleep = realSleep, now = Date.now }) {
  const results = [];
  for (const profile of profiles) {
    if (skipped[profile]) { results.push({ profile, state: 'skipped', checks: [], reason: skipped[profile] }); log(`${profile}: skipped (${skipped[profile]})`); continue; }
    const plan = CHECKS[profile];
    if (!plan) { results.push({ profile, state: 'error', checks: [], reason: 'no checks are defined for this profile' }); continue; }
    try {
      const sha = await pushProject(api, { repo, branch: `${BRANCH_PREFIX}${profile}-${runId}`, files: load(profile), message: `e2e: ${profile} (run ${runId})` });
      await setVariable(api, repo, PROFILE_VARIABLE, profile);
      const since = now();
      const deadline = since + timeoutFor(profile);
      for (const c of plan) await dispatch(api, repo, c.workflow, { sleep, now });
      const waited = await Promise.all(plan.map((c) => awaitChecks(api, repo, c, { sha, since, deadline, sleep, now })));
      const checks = waited.flatMap((w) => w.checks);
      results.push({ profile, state: profileState(checks), checks, sha });
      log(`${profile}: ${results.at(-1).state}`);
    } catch (e) {
      results.push({ profile, state: 'error', checks: [], reason: redact(String(e.message).split('\n')[0].slice(0, 300), token) });
      log(`${profile}: error`);
    }
  }
  return results;
}

/** Exit code of the run: 0 only when every profile that was not skipped on purpose is green. */
export const exitCode = (results) => (results.every((r) => r.state === 'success' || r.state === 'skipped') ? 0 : 1);
