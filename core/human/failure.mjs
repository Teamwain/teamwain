// core/human/failure.mjs — the last failure of a run, the help comment and the plan of the ONE "Something went wrong" issue (T10g, issue #257).
// Pure: no GitHub calls here. The workflow (outside this task) feeds the jobs + the log and applies the returned plan; everything that comes from a run
// (names, log) is DATA: redacted, cut, put in a fence the content cannot close, never interpreted.
import { t } from '#core/i18n/index.mjs';
import { classifyFailure, explainError } from './errors.mjs';
import { safeTail, plainName, fence } from './redact.mjs';
import { EXPLAIN_MARKER, HELP_MARKER, MAX_TRACKED_WORKFLOWS, TAIL_LINES } from './constants.mjs';

/** The first failed job and its first failed step from the jobs of a run (`GET /actions/runs/{id}/jobs`). `null` = nothing failed. */
export function pickFailure(jobs) {
  const job = (Array.isArray(jobs) ? jobs : []).find((j) => j?.conclusion === 'failure');
  if (!job) return null;
  const step = (job.steps ?? []).find((s) => s?.conclusion === 'failure');
  return { jobId: job.id ?? null, job: plainName(job.name), step: step ? plainName(step.name) : '' };
}

/** The failure as people see it: where (job, step), the last lines (redacted) and the explanation of a known cause. `log` = the raw log of that job. */
export function describeFailure({ jobs, log, lang }) {
  const where = pickFailure(jobs);
  if (!where) return null;
  return { ...where, tail: safeTail(log, TAIL_LINES), error: explainError(classifyFailure(log), lang) };
}

const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\/[^\s<>()]+$/.test(u) ? u : null);

/** Markdown of one failure: the explanation, where it happened, what to do (no log; the log is `tailBlock`). */
function failureLines(f, lang, runUrl, action = f.error.action) {
  const url = httpsUrl(runUrl);
  const out = [`**${f.error.title}**`, '', f.error.explain, '', `${t('human.help.todo', {}, lang)} ${action}`, ''];
  out.push(t('human.help.where', { job: f.job || '?', step: f.step || '?' }, lang) + (url ? ` — [${t('human.help.run', {}, lang)}](${url})` : ''));
  return out;
}
const tailBlock = (f, lang) => (f.tail ? [`<details><summary>${t('human.help.tail', { n: TAIL_LINES }, lang)}</summary>`, '', fence(f.tail), '', '</details>'] : []);

/** The comment the help workflow adds to a help issue. `failure` = `describeFailure(...)` or `null` (no failed run found). */
export function helpComment({ failure, runUrl, lang }) {
  const head = [HELP_MARKER, `### ${t('human.help.heading', {}, lang)}`, ''];
  if (!failure) return [...head, t('human.help.noFailure', {}, lang), ''].join('\n');
  return [...head, t('human.help.intro', {}, lang), '', ...failureLines(failure, lang, runUrl, failure.error.actionHelp), ...tailBlock(failure, lang), ''].join('\n');
}

/** State of the failure issue: the workflows that fail right now, kept as a list (a Map would not survive JSON; a plain object would let `__proto__` through). */
export function parseState(body) {
  const m = /<!-- teamwain-explain-state (\S+) -->/.exec(String(body ?? ''));
  const empty = { workflows: [] };
  if (!m) return empty;
  try {
    const list = JSON.parse(m[1]);
    if (!Array.isArray(list)) return empty;
    return { workflows: list.filter((w) => w && typeof w.workflow === 'string' && typeof w.runId === 'number').map((w) => ({ workflow: plainName(w.workflow), runId: w.runId, url: httpsUrl(w.url), errorId: typeof w.errorId === 'string' ? w.errorId : null, job: plainName(w.job), step: plainName(w.step) })) };
  } catch { return empty; }
}
/** One hidden token with no whitespace and no `-->`: `<` and `>` are escaped inside the JSON, so the content can never close the comment. */
const stateComment = (state) => `<!-- teamwain-explain-state ${JSON.stringify(state.workflows).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/\s/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)} -->`; // whitespace INSIDE a name is escaped, not dropped (a dropped space made "Deploy window" a different workflow on the next run)

/** Body of the failure issue: the intro, one block per failing workflow, the last log tail (only of the run that just failed). */
export function explainBody({ state, latest, lang }) {
  const out = [EXPLAIN_MARKER, stateComment(state), t('human.explain.intro', {}, lang), ''];
  for (const w of state.workflows) {
    const e = explainError(w.errorId, lang);
    const url = httpsUrl(w.url);
    out.push(`#### ${w.workflow}`, '', `**${e.title}** — ${e.explain}`, '', `${t('human.help.todo', {}, lang)} ${e.action}`, '', t('human.help.where', { job: w.job || '?', step: w.step || '?' }, lang) + (url ? ` — [${t('human.help.run', {}, lang)}](${url})` : ''), '');
  }
  if (latest?.tail) out.push(...tailBlock(latest, lang));
  out.push('', `_${t('human.explain.autoClose', {}, lang)}_`, '');
  return out.join('\n');
}

/**
 * What to do with the single failure issue after a finished run of a factory workflow.
 * @param {{ existing: ({ number: number, body: string }|null), run: { workflow: string, conclusion: string, id: number, url?: string, off?: boolean }, failure?: object|null, lang?: string }} input
 *   `run.off` = the workflow was not repaired, it is switched off (T107): the row goes the same way, the closing comment says so.
 *   `existing` = the OPEN issue with the marker (the workflow finds it by label + marker) or `null`; `failure` = `describeFailure(...)` of the run.
 * @returns {{ action: 'create'|'update'|'close'|'none', title?: string, body?: string, comment?: string }}
 */
export function planExplain({ existing, run, failure, lang }) {
  const name = plainName(run.workflow);
  const state = parseState(existing?.body);
  const others = state.workflows.filter((w) => w.workflow !== name);
  const title = t('human.explain.title', {}, lang);
  if (run.conclusion === 'failure') {
    const entry = { workflow: name, runId: run.id, url: httpsUrl(run.url), errorId: failure?.error?.id ?? null, job: failure?.job ?? '', step: failure?.step ?? '' };
    const next = { workflows: [...others, entry].slice(-MAX_TRACKED_WORKFLOWS) }; // a re-run of the same workflow replaces its row: one row per workflow, one issue in total
    return { action: existing ? 'update' : 'create', title, body: explainBody({ state: next, latest: failure, lang }) };
  }
  if (run.conclusion !== 'success' || !existing || others.length === state.workflows.length) return { action: 'none' }; // cancelled / skipped runs and workflows we do not track change nothing
  if (others.length > 0) return { action: 'update', title, body: explainBody({ state: { workflows: others }, latest: null, lang }) };
  return { action: 'close', title, body: explainBody({ state: { workflows: [] }, latest: null, lang }), comment: t(run.off ? 'human.explain.closedOff' : 'human.explain.closed', { workflow: name }, lang) };
}
