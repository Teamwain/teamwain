#!/usr/bin/env node
// scripts/workflows/takeover-inspect.mjs - the task `takeover-inspect` of `teamwain-lib-takeover-inspect.yml` (T94e1, #1096): inspects the checked-out project, plans the takeover and writes both as one comment into the given issue.
// Reads the folder only as text, starts nothing of it. Writes exactly one comment: its own from the last run is replaced, a comment of anybody else is never touched.
// The log and the summary carry no text of the project and no reason of a failure in words: in a public project anybody reads them.
// Exit codes: 0 = written, 1 = it failed and nothing was written, 2 = the workflow is wired wrongly.
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage, t } from '#core/i18n/index.mjs';
import { inspectFolder } from '#core/takeover/disk.mjs';
import { INSPECT_MARKER, inspectComment } from '#core/takeover/inspect-comment.mjs';
import { answersProblems, planFolder } from '#core/takeover/plan-disk.mjs';

const BOT = 'github-actions[bot]';
const isOurs = (c) => c.user?.login === BOT && c.user.type === 'Bot' && String(c.body ?? '').startsWith(INSPECT_MARKER);

/** @param {{ env?: object, out?: (line: string) => void, summary?: (text: string) => void, fetchImpl?: typeof fetch, backoffMs?: number, limits?: object }} o injected by the tests @returns {Promise<number>} */
export async function run({ env = process.env, out = console.log, summary = () => {}, fetchImpl, backoffMs, limits } = {}) {
  const wrong = (why) => { out(`::error::takeover-inspect: ${why}`); return 2; };
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, INSPECT_SHA: sha } = env;
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE;
  if (!token || !repo || !root) return wrong('GITHUB_TOKEN, GITHUB_REPOSITORY or the folder of the project is missing');
  if (!/^[1-9]\d{0,9}$/.test(env.INSPECT_ISSUE ?? '')) return wrong('the number of the issue is not a number');
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha ?? '') || !/^\d+$/.test(env.GITHUB_RUN_ID ?? '')) return wrong('the commit of the project or the number of the run is missing');
  const issue = Number(env.INSPECT_ISSUE);
  const lang = isLanguage(env.INSPECT_LANGUAGE) ? env.INSPECT_LANGUAGE : DEFAULT_LANGUAGE;
  try {
    const gh = ghClient({ token, repo, fetchImpl, backoffMs });
    const target = await gh.call('GET', `/repos/${repo}/issues/${issue}`);
    if (target.pull_request) return wrong('the number belongs to a pull request, not to an issue');
    const report = inspectFolder(root, { limits });
    // asked now, not read from the event: a run started again later carries the old answer
    const project = await gh.call('GET', `/repos/${repo}`);
    const known = { repo, language: lang, defaultBranch: project.default_branch };
    if (answersProblems(known).length) delete known.defaultBranch; // an odd name of a branch: the plan asks
    const body = inspectComment({ report, plan: planFolder(root, known, report), isPublic: project.private !== true, run: `${env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${env.GITHUB_RUN_ID}`, sha }, lang);
    const old = (await gh.paginate(`/repos/${repo}/issues/${issue}/comments`, { strict: true })).find(isOurs);
    await (old ? gh.call('PATCH', `/repos/${repo}/issues/comments/${old.id}`, { body }) : gh.call('POST', `/repos/${repo}/issues/${issue}/comments`, { body }));
  } catch (e) {
    out(`::error::takeover-inspect: the inspection failed, nothing was written${Number.isInteger(e?.status) ? ` (GitHub answered ${e.status})` : ''}`);
    return 1;
  }
  out(`takeover-inspect: the result is in the issue #${issue}`);
  summary(`${t('takeover.inspect.done', { issue }, lang)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
