#!/usr/bin/env node
// scripts/workflows/help.mjs - the task `help` of `teamwain-lib-help.yml` (T10g2, #264): the factory explains a failure in plain words (core/human, #257).
//   node scripts/workflows/run-task.mjs help --mode=help      the comment under a NEW help issue (label `teamwain:help`): what the last failed run did, what to do
//   node scripts/workflows/run-task.mjs help --mode=explain   the ONE issue "Something went wrong" (label `teamwain:failure`): create / update after a failed factory run
//   node scripts/workflows/run-task.mjs help --mode=settle    the same issue, once a night: drops the workflows whose newest run ended well, closes the issue when none is left (T107, #1235)
// Everything from the event and from a log is DATA: the log is redacted before it is cut (core/human/redact.mjs), names are cleaned, nothing is run or interpolated.
// The token is the one of the workflow (`issues: write`, `actions: read`, `contents: read`). A write refused by GitHub is a ::warning:: and exit 0 (a red run per failure would only train
// people to ignore it); exit 2 = bad input (no token / event, repo mismatch, no config). Only comments / issues WRITTEN BY A BOT are ever updated (a marker pasted by a person is ignored).
import { readFileSync, appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { ghClient } from '#core/github/gh.mjs';
import { DEFAULT_LANGUAGE, isLanguage } from '#core/i18n/index.mjs';
import { loadProject } from '#core/init/project.mjs';
import { EXPLAIN_MARKER, FAILURE_LABEL, HELP_LABEL, HELP_MARKER, MAX_LOG_CHARS } from '#core/human/constants.mjs';
import { plainName } from '#core/human/redact.mjs';
import { describeFailure, helpComment, parseState, planExplain } from '#core/human/failure.mjs';

const LABEL_COLORS = Object.freeze({ [HELP_LABEL]: '0e8a16', [FAILURE_LABEL]: 'd93f0b' });
/** How many finished runs of one workflow the nightly check reads (cancelled and skipped ones are passed over). */
const SETTLE_RUNS = 20;
const isBot = (u) => u?.type === 'Bot';
const isPosInt = (n) => Number.isSafeInteger(n) && n > 0;
const fail = (out, msg) => { out(`::error::help: ${msg}`); return 2; };

/** The jobs + the redacted description of the failure of ONE run (`null` = no failed job found). `log` problems never stop the explanation (the log is optional). */
export async function failureOfRun(gh, repo, runId, lang) {
  const data = await gh.call('GET', `/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`);
  const jobs = data?.jobs ?? [];
  const failed = jobs.find((j) => j?.conclusion === 'failure');
  let log = '';
  if (isPosInt(failed?.id)) {
    try { const raw = await gh.call('GET', `/repos/${repo}/actions/jobs/${failed.id}/logs`); log = typeof raw === 'string' ? raw.slice(-MAX_LOG_CHARS) : ''; } catch { /* a purged / forbidden log: the explanation says where, not what */ }
  }
  return describeFailure({ jobs, log, lang });
}

async function ensureLabel(gh, repo, name) {
  try { await gh.call('GET', `/repos/${repo}/labels/${encodeURIComponent(name)}`); } catch (e) { if (e?.status === 404) await gh.call('POST', `/repos/${repo}/labels`, { name, color: LABEL_COLORS[name] ?? 'ededed' }); else throw e; }
}

/** `--mode=help`: one comment (created or rewritten, never a second one) under the new help issue. */
async function help({ gh, repo, event, lang, out }) {
  const issue = event?.issue;
  if (!isPosInt(issue?.number) || issue.pull_request) return fail(out, 'the event is not an issue');
  if (!(issue.labels ?? []).some((l) => l?.name === HELP_LABEL)) { out(`help: the issue has no \`${HELP_LABEL}\` label, nothing to do`); return 0; }
  const runs = (await gh.call('GET', `/repos/${repo}/actions/runs?status=failure&per_page=10`))?.workflow_runs ?? [];
  const run = runs.find((r) => isPosInt(r?.id));
  const failure = run ? await failureOfRun(gh, repo, run.id, lang) : null;
  const body = helpComment({ failure, runUrl: run?.html_url, lang });
  const comments = await gh.paginate(`/repos/${repo}/issues/${issue.number}/comments`);
  const mine = comments.find((c) => isBot(c.user) && String(c.body ?? '').includes(HELP_MARKER));
  if (mine) await gh.call('PATCH', `/repos/${repo}/issues/comments/${mine.id}`, { body }); else await gh.call('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  out(`help: ${mine ? 'updated' : 'added'} the comment under #${issue.number} (${failure ? 'a failed run was found' : 'no failed run'})`);
  return 0;
}

/** The open failure issue of the factory (label + marker + written by a bot) or `null`. */
async function findFailureIssue(gh, repo) {
  const list = await gh.paginate(`/repos/${repo}/issues?state=open&labels=${encodeURIComponent(FAILURE_LABEL)}`);
  const found = list.find((i) => !i.pull_request && isBot(i.user) && String(i.body ?? '').includes(EXPLAIN_MARKER));
  return found ? { number: found.number, body: found.body } : null;
}

async function applyToExisting(gh, repo, number, plan) {
  await gh.call('PATCH', `/repos/${repo}/issues/${number}`, { title: plan.title, body: plan.body });
  if (plan.action !== 'close') return;
  await gh.call('POST', `/repos/${repo}/issues/${number}/comments`, { body: plan.comment });
  await gh.call('PATCH', `/repos/${repo}/issues/${number}`, { state: 'closed', state_reason: 'completed' });
}

/**
 * How the workflow of a row stands now: `success`, `failure`, `off` (its timer was skipped as a whole: the train is switched off, nothing of it runs any more) or `null` = unknown, the row stays.
 * The workflow is found through the run in the issue. Never an older run than the failed one (the list of runs may lag behind), never one of a pull request.
 */
async function standing(gh, repo, runId, defaultBranch) {
  let failed;
  try { failed = await gh.call('GET', `/repos/${repo}/actions/runs/${runId}`); } catch (e) { if (e?.status === 404) return null; throw e; }
  const workflowId = failed?.workflow_id;
  if (!isPosInt(workflowId)) return null;
  const runs = (await gh.call('GET', `/repos/${repo}/actions/workflows/${workflowId}/runs?branch=${encodeURIComponent(defaultBranch)}&status=completed&per_page=${SETTLE_RUNS}`))?.workflow_runs ?? [];
  // T107B (#1238): a run by hand also starts while the train is off, so the skipped timers say nothing about why it failed
  const isOff = (r) => failed.event !== 'workflow_dispatch' && r.conclusion === 'skipped' && r.event === 'schedule';
  const run = runs.find((r) => r?.id >= runId && r.head_branch === defaultBranch && r.event !== 'pull_request' && (r.conclusion === 'success' || r.conclusion === 'failure' || isOff(r)));
  if (!run) return null;
  return isOff(run) ? 'off' : run.conclusion;
}

/** The plan without the rows that run well again or are switched off (`null` = all rows stay). `except` = the workflow that has just failed. */
async function planWithoutSettled({ gh, repo, lang, defaultBranch, existing, except }) {
  let plan = null;
  for (const row of parseState(existing.body).workflows) {
    if (row.workflow === except) continue;
    const state = await standing(gh, repo, row.runId, defaultBranch);
    if (state !== 'success' && state !== 'off') continue;
    const next = planExplain({ existing: { ...existing, body: plan?.body ?? existing.body }, run: { workflow: row.workflow, conclusion: 'success', id: row.runId, off: state === 'off' }, lang });
    if (next.action !== 'none') plan = next;
  }
  return plan;
}

/** `--mode=settle`: drops the settled rows of the open failure issue; the last one closes it. No open issue = one read and nothing else. */
async function settle({ gh, repo, lang, out, defaultBranch }) {
  const existing = await findFailureIssue(gh, repo);
  if (!existing) { out('settle: no open failure issue, nothing to do'); return 0; }
  const plan = await planWithoutSettled({ gh, repo, lang, defaultBranch, existing });
  if (!plan) { out(`settle: the issue #${existing.number} still describes a failure, nothing to change`); return 0; }
  const now = await findFailureIssue(gh, repo);
  if (now?.number !== existing.number || now.body !== existing.body) { out('settle: a new failure was written meanwhile, the next night looks again'); return 0; }
  await applyToExisting(gh, repo, existing.number, plan);
  out(`settle: ${plan.action === 'close' ? 'closed' : 'updated'} the issue #${existing.number}`);
  return 0;
}

const EXPLAIN_ATTEMPTS = 3;
/** `--mode=explain`: apply the plan of ONE finished run (`workflow_run` event). */
async function explain({ gh, repo, event, lang, out, defaultBranch }) {
  const wr = event?.workflow_run;
  if (!isPosInt(wr?.id) || typeof wr.name !== 'string') return fail(out, 'the event is not a workflow_run');
  if (wr.head_branch !== defaultBranch || wr.event === 'pull_request' || String(wr.head_repository?.full_name ?? '').toLowerCase() !== repo.toLowerCase()) { out('explain: not a run of the default branch of this repository, nothing to do'); return 0; }
  if (wr.conclusion !== 'failure' && wr.conclusion !== 'success') { out(`explain: conclusion ${JSON.stringify(String(wr.conclusion).slice(0, 20))} changes nothing`); return 0; }
  const failure = wr.conclusion === 'failure' ? await failureOfRun(gh, repo, wr.id, lang) : null;
  // T107B (#1238): the issue is read again right before the write (as `settle` does); a change meanwhile = the plan is made again from the new text. The last attempt writes: a new failure must never get lost.
  for (let left = EXPLAIN_ATTEMPTS; ; left -= 1) {
    const seen = await findFailureIssue(gh, repo);
    let existing = seen;
    // T107: a good run starts no runner, so a failure is also the moment to drop the settled rows: BEFORE the body is built, so the log of this failure stays in it, and in one write
    if (failure && existing) {
      try { existing = { ...existing, body: (await planWithoutSettled({ gh, repo, lang, defaultBranch, existing, except: plainName(wr.name) }))?.body ?? existing.body }; } catch { /* the new failure matters more; the night tries again */ }
    }
    const plan = planExplain({ existing, run: { workflow: wr.name, conclusion: wr.conclusion, id: wr.id, url: wr.html_url }, failure, lang });
    if (plan.action === 'none') { out('explain: nothing to change'); return 0; }
    if (left > 1) {
      const now = await findFailureIssue(gh, repo);
      if (now?.number !== seen?.number || now?.body !== seen?.body) continue;
    }
    if (plan.action === 'create') {
      await ensureLabel(gh, repo, FAILURE_LABEL);
      const made = await gh.call('POST', `/repos/${repo}/issues`, { title: plan.title, body: plan.body, labels: [FAILURE_LABEL] });
      out(`explain: created the issue #${made?.number ?? '?'}`);
      return 0;
    }
    await applyToExisting(gh, repo, existing.number, plan);
    out(`explain: ${plan.action === 'close' ? 'closed' : 'updated'} the issue #${existing.number}`);
    return 0;
  }
}

const MODES = Object.freeze({ help, explain, settle });

/**
 * @param {{ argv?: string[], env?: object, client?: object, out?: (line: string) => void, summary?: (text: string) => void, readEvent?: (path: string) => object }} o  `client` / `readEvent` are injected by the tests
 * @returns {Promise<number>} the exit code
 */
export async function run({ argv = process.argv.slice(2), env = process.env, client, out = console.log, summary, readEvent = (p) => JSON.parse(readFileSync(p, 'utf8')) } = {}) {
  const mode = /^--mode=(help|explain|settle)$/.exec(argv[0] ?? '')?.[1];
  if (!mode) return fail(out, 'use --mode=help, --mode=explain or --mode=settle');
  const root = env.TEAMWAIN_PROJECT_ROOT || env.GITHUB_WORKSPACE || process.cwd();
  let project;
  try { project = loadProject(root); } catch (e) { return fail(out, String(e.message).split('\n')[0]); }
  const { project: p } = project.config;
  if (env.GITHUB_REPOSITORY && env.GITHUB_REPOSITORY.toLowerCase() !== p.repo.toLowerCase()) return fail(out, `this run is in ${env.GITHUB_REPOSITORY}, the config is for ${p.repo}`);
  let event;
  if (mode !== 'settle') try { event = readEvent(env.GITHUB_EVENT_PATH ?? ''); } catch { return fail(out, 'the event payload (GITHUB_EVENT_PATH) cannot be read'); }
  let gh = client;
  if (!gh) {
    if (!env.GITHUB_TOKEN) return fail(out, 'GITHUB_TOKEN is missing');
    gh = ghClient({ token: env.GITHUB_TOKEN, repo: p.repo });
  }
  const lang = isLanguage(p.language) ? p.language : DEFAULT_LANGUAGE;
  try {
    const code = await MODES[mode]({ gh, repo: p.repo, event, lang, out, defaultBranch: p.defaultBranch });
    summary?.(`### teamwain help (${mode})\n\nexit ${code}\n`);
    return code;
  } catch (e) {
    const why = String(e?.message ?? e).split('\n')[0].slice(0, 200);
    out(`::warning::help: nothing was written (${why}). The workflow needs \`issues: write\`, \`actions: read\` and \`contents: read\`.`);
    summary?.(`### teamwain help (${mode})\n\nNothing was written: ${why}\n`);
    return 0;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  process.exitCode = await run({ summary: file ? (text) => appendFileSync(file, text) : undefined });
}
