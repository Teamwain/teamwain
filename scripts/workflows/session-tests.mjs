#!/usr/bin/env node
// scripts/workflows/session-tests.mjs - the task `session-tests` (T59-G14, #1145): starts the tests of the pull request an AI session has just opened (job `tests` of templates/workflows/codex-session.yml and agent-session.yml).
// Why: a PR made by the workflow token does not start `pull_request` runs, the required check never appears and the change cannot be merged. Same way out as the undo task (`dispatchGate`).
// The job holds `actions: write`, so it reads NOTHING of the change: only the name of the branch, which must be the branch of THIS issue and THIS run (the shape the publish job makes).
// The session is finished by now: whatever happens here the exit code is 0; when the tests did not start, the issue gets one sentence what to do. Not verified live.
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { dispatchGate } from './undo.mjs';

const BRANCH = /^(?:codex\/|agent\/(?:codex|opencode|gemini|aider|muse)-)(issue-[1-9][0-9]{0,9}-[0-9]{1,20})$/;

/** Is it the branch the publish job of this very run made for this issue? */
export const isSessionBranch = (branch, issue, runId) => BRANCH.exec(String(branch ?? ''))?.[1] === `issue-${issue}-${runId}`;

/** T257 (#1580): a repair adds a commit to the branch an EARLIER run made; `issue` is then the number of the pull request, and the branch must be its head right now (only `contents: read` is needed). */
export async function isRepairedBranch(gh, repo, branch, number) {
  if (!BRANCH.test(String(branch ?? ''))) return false;
  const sha = async (ref) => (await gh.call('GET', `/repos/${repo}/git/ref/${ref}`))?.object?.sha;
  try { const head = await sha(`pull/${number}/head`); return /^[0-9a-f]{40}$/.test(head ?? '') && head === await sha(`heads/${branch}`); } catch { return false; }
}

/** @param {{ env?: object, client?: object, out?: (line: string) => void }} o `client` is injected by the tests. @returns {Promise<number>} always 0 */
export async function run({ env = process.env, client, out = console.log } = {}) {
  const { TEAMWAIN_SESSION_BRANCH: branch, TEAMWAIN_SESSION_ISSUE: issue, GITHUB_RUN_ID: runId } = env;
  try {
    if (!/^[1-9][0-9]{0,9}$/.test(issue ?? '') || !/^[0-9]{1,20}$/.test(runId ?? '')) throw new Error('invalid issue or run number');
    const { project: p } = loadProject(env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd()).config;
    if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) throw new Error(`the config is for ${p.repo}`);
    const gh = client ?? ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
    const repaired = !isSessionBranch(branch, issue, runId) && await isRepairedBranch(gh, p.repo, branch, issue);
    if ((repaired || isSessionBranch(branch, issue, runId)) && await dispatchGate(gh, p.repo, branch) === 'started') { out(`session-tests: started on ${branch}`); return 0; }
    out('::warning::session-tests: the tests did not start, the issue says what to do');
    const body = t('dispatch.sessionTests.notStarted', { end: repaired ? BRANCH.exec(branch)[1] : `issue-${issue}-${runId}` }, isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE);
    await gh.call('POST', `/repos/${p.repo}/issues/${issue}/comments`, { body });
  } catch (e) {
    out(`::warning::session-tests: ${String(e?.message ?? e).split('\n')[0].slice(0, 160)}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await run();
