#!/usr/bin/env node
// scripts/workflows/after-push-left.mjs - the task `after-push-left` of deploy-pages.yml (T281, #1642): did a push lose its waiting run, and has nobody done its small tasks since? Reads only.
//   GH_TOKEN=… GITHUB_REPOSITORY=o/r GITHUB_REF_NAME=main GITHUB_RUN_NUMBER=12 node scripts/workflows/after-push-left.mjs   -> output `go` = true | false
// GitHub keeps one waiting run of a `concurrency` group. When a run started otherwise than by a push (a preview, the checklist, by hand) replaces a waiting push, the site is published from the newest code, but the
// link, labels, previews, checklist, conflicts and map of that push would wait for the next one. They look at the state of the repository, so the run that replaced it can do them.
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEPLOY_WORKFLOW } from '#adapters/deploy-pages/lib/preview-announce.mjs';
import { outputsTo } from '#core/train/cli/common.mjs';

/** How many earlier runs are looked at; the first finished one ends the search. */
export const LOOK_BACK = 50;
/** The job `after` of the caller; GitHub names the job of a reusable workflow `<caller job> / <job>`. */
const isAfterJob = (j) => /^after( \/|$)/.test(String(j?.name)) && !['skipped', 'cancelled'].includes(j.conclusion);

export const UNDECIDED = 'undecided';

/**
 * The newest push nobody finished, or null; UNDECIDED = the page of runs was full and none of them ends the search (many skipped ones, e.g. a burst of new labels). A run that ended well either did the small tasks (a push) or looked for a lost push itself (any other), so nothing before it is open. A failed one is asked for its jobs.
 * @param {object[]} runs of the workflow on the default branch @param {number} current number of this run @param {(run: object) => Promise<object[]>} jobsOf
 */
export async function lostPush(runs, current, jobsOf) {
  for (const run of runs.filter((r) => r.run_number < current && r.status === 'completed').sort((a, b) => b.run_number - a.run_number)) {
    if (run.conclusion === 'success') return null;
    if (run.conclusion === 'skipped') continue;
    if (run.conclusion !== 'cancelled' && (await jobsOf(run)).some(isAfterJob)) return null;
    if (run.event === 'push') return run;
  }
  return runs.length >= LOOK_BACK ? UNDECIDED : null;
}

export async function run({ env = process.env, call, out = console.log } = {}) {
  const repo = env.GITHUB_REPOSITORY;
  let go = true; // when GitHub does not answer, one job too many is better than lost work
  try {
    const api = call ?? ((gh) => (m, p) => gh.call(m, p))(ghClient({ token: env.GH_TOKEN, repo }));
    const list = async (path, key) => { const data = await api('GET', path); if (!Array.isArray(data?.[key])) throw new Error('unexpected answer'); return data[key]; };
    const current = Number(env.GITHUB_RUN_NUMBER);
    if (!Number.isInteger(current) || current < 1) throw new Error('GITHUB_RUN_NUMBER is not a number');
    const runs = await list(`/repos/${repo}/actions/workflows/${DEPLOY_WORKFLOW}/runs?branch=${encodeURIComponent(env.GITHUB_REF_NAME ?? '')}&per_page=${LOOK_BACK}`, 'workflow_runs');
    const lost = await lostPush(runs, current, (r) => list(`/repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`, 'jobs'));
    go = lost !== null;
    out(lost === UNDECIDED ? `after-push: the last ${LOOK_BACK} runs do not say whether a push lost its small tasks; they run to be sure` : lost ? `after-push: run ${lost.run_number} of a push was replaced before it did its small tasks; this run does them` : 'after-push: no push lost its small tasks');
  } catch (e) { out(`::warning::after-push: the earlier runs could not be read (${String(e?.message ?? e).split('\n')[0].slice(0, 160)}); the small tasks run to be sure`); }
  outputsTo(env)({ go: String(go) });
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run().then((c) => { process.exitCode = c; });
