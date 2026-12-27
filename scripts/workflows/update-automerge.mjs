#!/usr/bin/env node
// scripts/workflows/update-automerge.mjs - task `update-automerge` of `teamwain-lib-update-automerge.yml` (T74e, #684): a Dependabot pull request that only moves the teamwain pins
// is set to merge by itself once the required checks are green (native auto-merge, `gh pr merge --auto --squash`, the workflow token only).
// T24h (#737): only when Dependabot alone wrote the branch and every SHA pin is the commit of its upstream tag; the merge is bound to the head SHA of the event.
// T88a (#820): only to a release of the upstream repository that is published and locked (`immutable`).
// Everything from the event is DATA. The config is read from the DEFAULT BRANCH checkout (never the head of the PR); no PR code is checked out or run. The decision is `core/update/automerge.mjs`.
import { appendFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { redactValue } from '#core/redact/index.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadProject } from '#core/init/project.mjs';
import { decideAutoMerge, shaPins, targetTags, touchesTeamwain } from '#core/update/automerge.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';

/** Hidden marker: the "turn on Allow auto-merge" comment is written once per pull request. */
export const NOT_ALLOWED_MARKER = '<!-- teamwain-automerge v1 not-allowed -->';
export const NO_REQUIRED_MARKER = '<!-- teamwain-automerge v1 no-required-check -->';
export const WAITING_MARKER = '<!-- teamwain-automerge v1 waiting -->';
export const REFUSED_MARKER = '<!-- teamwain-automerge v1 refused -->';
export const FOREIGN_MARKER = '<!-- teamwain-automerge v1 foreign-change -->';
export const WRONG_SHA_MARKER = '<!-- teamwain-automerge v1 wrong-sha -->';
export const NOT_LOCKED_MARKER = '<!-- teamwain-automerge v1 release-not-locked -->';
/** What a person reads in the pull request, by `note` of the decision. */
const REFUSALS = {
  foreign: { marker: FOREIGN_MARKER, what: 'Someone other than Dependabot changed this update' },
  sha: { marker: WRONG_SHA_MARKER, what: 'A pinned SHA of this update does not match its teamwain release' },
  release: { marker: NOT_LOCKED_MARKER, what: 'The teamwain release of this update is not confirmed as final' },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEAD_MOVED_RE = /head branch was modified/i;
const NOT_ALLOWED_RE = /auto[- ]?merge is not allowed|enablePullRequestAutoMerge/i;
const fail = (out, msg) => { out(`::error::update-automerge: ${msg}`); return 2; };

/** Default switch: the GitHub CLI of the runner with the workflow token. Throws with the CLI message on a refusal. */
export const autoMergeArgs = (url, headSha) => ['pr', 'merge', '--auto', '--squash', '--match-head-commit', headSha, url];
export const disableAutoMergeArgs = (url) => ['pr', 'merge', '--disable-auto', url];
function gh(args, env, exec) {
  try { exec('gh', args, { env: { ...process.env, GH_TOKEN: env.GITHUB_TOKEN }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { throw new Error(String(e.stderr || e.message)); }
}
export const ghAutoMerge = (url, headSha, env = process.env, exec = execFileSync) => gh(autoMergeArgs(url, headSha), env, exec);
export const disableAutoMerge = (url, env = process.env, exec = execFileSync) => gh(disableAutoMergeArgs(url), env, exec);

/** The commit SHA of each tag in the upstream repository (an annotated tag is dereferenced). A tag that cannot be read is left out, so it never matches. */
export async function resolveTags(client, names) {
  const tags = {};
  for (const name of new Set(names)) {
    try {
      let { object } = await client.call('GET', `/repos/${UPSTREAM_REPO}/git/ref/tags/${encodeURIComponent(name)}`);
      for (let i = 0; i < 3 && object.type === 'tag'; i += 1) ({ object } = await client.call('GET', `/repos/${UPSTREAM_REPO}/git/tags/${object.sha}`));
      if (object.type === 'commit') tags[name] = object.sha;
    } catch { /* unreadable = no match */ }
  }
  return tags;
}

/** The published release of each tag in the upstream repository. One that cannot be read is left out, so it never counts as locked. */
export async function readReleases(client, names) {
  const releases = {};
  for (const name of names) {
    try { releases[name] = await client.call('GET', `/repos/${UPSTREAM_REPO}/releases/tags/${encodeURIComponent(name)}`); } catch { /* unreadable = not locked */ }
  }
  return releases;
}

/** @param {{ env?: object, client?: object, out?: Function, summary?: Function, readEvent?: Function, enable?: Function }} o  injected by the tests */
export async function run({ env = process.env, client, out = console.log, summary, readEvent = (p) => JSON.parse(readFileSync(p, 'utf8')), enable = ghAutoMerge, disable = disableAutoMerge, sleep: wait = sleep } = {}) {
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const repo = project.config.project.repo;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${repo}`);
  if (project.config.updates?.autoMerge !== 'on') { out('update-automerge: updates.autoMerge is not "on", nothing to do'); return 0; }
  let number, sender, headSha;
  try {
    const event = readEvent(env.GITHUB_EVENT_PATH ?? '');
    number = Number(event.pull_request?.number);
    sender = event.sender?.login;
    headSha = event.pull_request?.head?.sha;
  } catch { return fail(out, 'the event payload (GITHUB_EVENT_PATH) cannot be read'); }
  if (!Number.isSafeInteger(number) || number < 1) return fail(out, 'the event has no pull request number');
  if (!/^[0-9a-f]{40}$/.test(headSha ?? '')) return fail(out, 'the event has no head SHA of the pull request');
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo });
  }
  const pr = await gh.call('GET', `/repos/${repo}/pulls/${number}`);
  const files = await gh.paginate(`/repos/${repo}/pulls/${number}/files`);
  let commits = [];
  try { commits = await gh.paginate(`/repos/${repo}/pulls/${number}/commits`); } catch { /* unreadable = not trusted */ }
  const tags = await resolveTags(gh, shaPins(files).map((p) => p.tag));
  const releases = await readReleases(gh, targetTags(files));
  const decision = decideAutoMerge({ pr, files, config: project.config, sender, commits, tags, releases });
  out(`update-automerge: #${number}: ${decision.merge ? 'auto-merge' : 'no auto-merge'} (${decision.why})`);
  const note = async (marker, text) => {
    out(`::warning::update-automerge: ${text}`);
    summary?.(`### teamwain update auto-merge\n\n${text}\n`);
    try {
      const comments = await gh.paginate(`/repos/${repo}/issues/${number}/comments`);
      if (!comments.some((c) => String(c.body ?? '').includes(marker))) await gh.call('POST', `/repos/${repo}/issues/${number}/comments`, { body: `${marker}\n${text}` });
    } catch { /* the summary above is enough; a missing comment never fails the run */ }
  };
  if (!decision.merge) {
    let extra = '';
    if (pr.auto_merge != null) { // an earlier run turned auto-merge on; GitHub keeps it when a user with write access pushes more commits
      try { disable(pr.html_url, env); extra = ' Auto-merge, set by an earlier run, was turned off.'; } catch (e) { out(`::warning::update-automerge: could not turn auto-merge off: ${redactValue(String(e?.message ?? e), env.GITHUB_TOKEN).slice(0, 200)}`); extra = ' Auto-merge from an earlier run could not be turned off: check it.'; }
    }
    summary?.(`### teamwain update auto-merge\n\n#${number} stays for a person: ${decision.why}.${extra}\n`);
    // Only for a pull request this job could have merged (or one already set to merge): other Dependabot updates get no comment.
    if (decision.note && (pr.auto_merge != null || touchesTeamwain(files))) {
      const { marker, what } = REFUSALS[decision.note];
      await note(marker, `${what} (${decision.why}), so it is not set to merge by itself: check it and merge it yourself.${extra}`);
    }
    return 0;
  }
  // `gh pr merge --auto` merges AT ONCE when the PR is already mergeable, so it is called only when a required check exists and the PR is waiting on it (`blocked`).
  const branch = pr.base?.ref;
  let rules = null;
  try { rules = await gh.paginate(`/repos/${repo}/rules/branches/${encodeURIComponent(branch)}`); } catch { /* unreadable = treated as no required check */ }
  let hasRequired = Array.isArray(rules) && rules.some((r) => r?.type === 'required_status_checks' && (r.parameters?.required_status_checks?.length ?? 0) > 0);
  if (!hasRequired) {
    // Classic protection: `/protection` needs admin rights the workflow token lacks, `GET /branches/{b}` needs only contents: read.
    try {
      const rsc = (await gh.call('GET', `/repos/${repo}/branches/${encodeURIComponent(branch)}`))?.protection?.required_status_checks;
      hasRequired = (rsc?.contexts?.length ?? 0) + (rsc?.checks?.length ?? 0) > 0;
    } catch { /* unreadable = none */ }
  }
  if (!hasRequired) {
    await note(NO_REQUIRED_MARKER, `This update is not set to merge by itself: branch "${branch}" has no required status check, so it would merge before the tests ran. Make the tests a required check (Settings -> Rules, or Branches -> branch protection), then the next update merges by itself after they are green.`);
    return 0;
  }
  let state = pr.mergeable_state;
  for (let i = 0; i < 3 && (state === 'unknown' || state === undefined); i += 1) {
    await wait(2000);
    state = (await gh.call('GET', `/repos/${repo}/pulls/${number}`)).mergeable_state;
  }
  if (state === 'unknown' || state === undefined) summary?.('### teamwain update auto-merge\n\nGitHub has not computed the mergeability yet, the next run tries again.\n');
  if (state !== 'blocked') {
    out(`update-automerge: #${number} is "${state}", not waiting on a required check; auto-merge is not set (it would merge at once). The next run decides again`);
    summary?.(`### teamwain update auto-merge\n\n#${number}: merge state "${state}", nothing set.\n`);
    // Nothing will trigger this job again for these states, so say it once in the PR instead of leaving it without a trace.
    if (state === 'behind') await note(WAITING_MARKER, 'This update is behind the base branch, so it is not set to merge by itself: let Dependabot rebase it (comment `@dependabot rebase`), then it merges after the checks are green. The "Update branch" button adds a commit of yours, after which you merge it yourself.');
    else if (state === 'dirty') await note(WAITING_MARKER, 'This update conflicts with the base branch, so it is not set to merge by itself: let Dependabot rebase it (comment `@dependabot rebase`) or resolve the conflict.');
    else if (['clean', 'unstable', 'has_hooks'].includes(state)) await note(WAITING_MARKER, 'This update waits for a manual merge: its checks have already finished, so auto-merge has nothing left to wait for. Merge it yourself.');
    return 0;
  }
  try {
    enable(pr.html_url, headSha, env);
    out(`update-automerge: #${number} will merge by itself after the required checks are green`);
    summary?.(`### teamwain update auto-merge\n\n#${number} merges by itself after the required checks are green.\n`);
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (HEAD_MOVED_RE.test(msg)) out(`update-automerge: #${number} got a new commit meanwhile, the run of that push decides`);
    else if (!NOT_ALLOWED_RE.test(msg)) {
      const reason = redactValue(msg, env.GITHUB_TOKEN).replace(/\s+/g, ' ').trim().slice(0, 300);
      const hint = /squash/i.test(msg) ? ' Squash merging seems to be off: turn on Settings -> General -> Pull Requests -> "Allow squash merging".' : '';
      await note(REFUSED_MARKER, `Auto-merge of this update was refused (${reason}), so it waits for you: merge it yourself.${hint}`);
    } else await note(NOT_ALLOWED_MARKER, 'The repository does not allow auto-merge, so this update waits for you: merge it yourself, or turn on Settings -> General -> Pull Requests -> "Allow auto-merge" and the next update merges by itself.');
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
