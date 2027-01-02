// core/template/advisor.mjs — the advisor in the bootstrap of the template repository (T14c, issue #317; design: docs/rozhodnuti/2026-12-14-poradce-a-profily.md § 5).
// The form field "advisor result" holds text pasted from somebody else's chat: it is untrusted. The pure parts live in core/profiles (validator + rules); this file only
//  - turns the verdict into an `app` section written into the config of the NEW repository (a choice from the catalog, never text of the AI),
//  - writes the human summary of the comment (catalog texts; `firstWin` / `why` only as an escaped quote),
//  - writes the first task as an idea issue: the free text goes there as quoted DATA, never into `run:`, a shell, a path or a label.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { FIRST_WIN_MARK, IDEA_LABEL } from '#core/human/constants.mjs';
import { t } from '#core/i18n/index.mjs';
import { realRoot, writeSafe } from '#core/init/fs-safe.mjs';
import { appConfigProblems } from '#core/profiles/catalog.mjs';
import { resolveAdvisorField } from '#core/profiles/advisor-result.mjs';
import { describeProfile, errorText, explainDecision } from '#core/profiles/text.mjs';
import { adoptLines } from './adopt.mjs';

/** Hidden first line of the idea issue of the installation: a second run finds it and writes nothing twice. One source: core/human/constants.mjs (T14n, the Dispatcher reads it too). */
export { FIRST_WIN_MARK };
const LIST_MAX = 100;

/** Text of the advisor as a one-line markdown quote that cannot link, mention, reference an issue, open HTML or end the quote (the validator already refused control characters and newlines). */
export function quoteText(text) {
  const ENTITY = { '&': '&amp;', '@': '&#64;', '#': '&#35;', ':': '&#58;' };
  const safe = String(text ?? '').replace(/\s+/g, ' ').trim()
    .replace(/[&@#]|:(?=\/\/)/g, (c) => ENTITY[c]) // one pass: an entity written here is never escaped again
    .replace(/[\\`*_{}[\]<>()+!|~=-]/g, (c) => `\\${c}`);
  return `> ${safe}`;
}

/**
 * The verdict on the form field. `text` undefined / empty = no advisor (today's behaviour: no `app` section, no first task).
 * @returns {{ ok: true, empty: boolean, result?: object, decision?: object } | { ok: false, errors: string[] }} (`errors` are sentences in `lang`)
 */
export function advisorOutcome(text, lang) {
  const r = resolveAdvisorField(text);
  if (!r.ok) return { ok: false, errors: r.errors.map((e) => errorText(e, lang)) };
  return r.empty ? { ok: true, empty: true } : { ok: true, empty: false, result: r.result, decision: r.decision };
}

/** The comment of a form that could not be read because of the advisor field. */
export const advisorErrorsComment = (errors, lang) => [`## 🏭 ${t('setup.ci.title', {}, lang)}`, '', t('setup.ci.advisorErrors', {}, lang), '', ...errors.map((e) => `- ${e}`)].join('\n');

/**
 * `app` section into the config of the project in `dir` (written by `init` just before). Refuses a result the schema or the semantic checks do not accept, and writes nothing then.
 * @throws {Error} with a one-line reason
 */
export function writeAppSection(dir, app) {
  const root = realRoot(dir);
  const file = join(root, CONFIG_FILE);
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  const next = { ...cfg, app };
  const problems = appConfigProblems(app);
  if (problems.length) throw new Error(problems[0]);
  parseProjectConfig(JSON.parse(JSON.stringify(next))); // the schema decides (throws with every field error)
  writeSafe(root, CONFIG_FILE, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o644, overwrite: true });
}

/** Markdown lines of the comment under the form: the chosen profile in plain words, why it differs from the advisor's claim, hints, the quoted texts. Empty list = no advisor. */
export function advisorSummaryLines(outcome, lang) {
  if (!outcome?.ok || outcome.empty) return [];
  const { result, decision } = outcome;
  const T = (k, v) => t(`setup.ci.${k}`, v, lang);
  const p = describeProfile(decision.profile, lang);
  const out = [`### ${T('advisorHeader')}`, '', `- ${T('advisorApp', { name: result.appName })}`, `- ${T('advisorProfile', { title: p.title, summary: p.summary })}`];
  for (const line of explainDecision(decision, lang)) out.push(`- ${line}`);
  out.push(`- ${T('advisorStored')}`);
  if (result.firstWin || result.why) out.push('', T('advisorQuoteHeader'), '');
  if (result.firstWin) out.push(T('advisorFirstWin', { text: '' }).trimEnd(), quoteText(result.firstWin), '');
  if (result.why) out.push(T('advisorWhy', { text: '' }).trimEnd(), quoteText(result.why), '');
  return out;
}

/**
 * T50e (#533): the answers line of the idea issue. The block carries only the COUNT of "I do not know" answers (`params.unknown`), not which ones, and an unanswered question keeps its neutral value
 * (me · computer · none). With `unknown > 0` a field that sits on its neutral value is therefore NOT stated as a fact: it reads `undetermined` (conservative: a real answer equal to the neutral one is
 * shown as undetermined too, never the other way round). `devices` of an app (= phones) and the derived fields (`distribution`, `offline`) are not answers of the person and stay as they are.
 */
export function paramFields(params, undetermined) {
  const open = (params.unknown ?? 0) > 0;
  const audience = open && params.audience === 'me' ? undetermined : params.audience;
  const neutralDevices = params.kind !== 'app' && params.devices.length === 1 && params.devices[0] === 'computer';
  const devices = open && neutralDevices ? undetermined : (params.devices.join(', ') || '-');
  const data = open && params.data === 'none' ? undetermined : params.data;
  return [`audience: ${audience}`, `devices: ${devices}`, `distribution: ${params.distribution}`, `data: ${data}`, `offline: ${params.offline}`];
}

/** Title and body of the idea issue "first task". Fixed texts, catalog titles and enum values are plain; `firstWin` / `why` are quotes. */
export function firstWinIssue(outcome, lang) {
  const { result, decision } = outcome;
  const A = (k, v) => t(`setup.advisor.idea.${k}`, v, lang);
  const p = describeProfile(decision.profile, lang);
  const fields = paramFields(result.params, A('undetermined'));
  const body = [
    FIRST_WIN_MARK, '', A('intro'), '',
    `**${A('app')}:** ${result.appName}`, `**${A('profile')}:** ${p.title}`, `**${A('params')}:** ${fields.join(' · ')}`, '',
    ...(decision.notes?.includes('sharedLater') ? [t('profiles.task.sharedLater', {}, lang), ''] : []), // T147: our own sentence, so the AI builds no sign-in and no database now
    `**${A('firstWin')}**`, quoteText(result.firstWin), '',
    ...(result.why ? [`**${A('why')}**`, quoteText(result.why), ''] : []),
  ].join('\n');
  return { title: A('title', { name: result.appName }), body, labels: [IDEA_LABEL] };
}

/**
 * Write the first task from `firstWin` as an idea issue (once: the hidden mark finds an earlier one). Never throws: a refused call is a line for the comment.
 * @param {(method: string, path: string, body?: object) => any} api the `gh api` wrapper of ci.mjs
 * @returns {{ status: 'created'|'exists'|'none'|'failed', url?: string, number?: number, detail?: string }}
 */
export function createFirstWin({ api, repo, outcome, lang }) {
  if (!outcome?.ok || outcome.empty || !outcome.result.firstWin) return { status: 'none' };
  try {
    const have = api('GET', `/repos/${repo}/issues?state=all&labels=${encodeURIComponent(IDEA_LABEL)}&per_page=${LIST_MAX}`);
    const old = Array.isArray(have) ? have.find((i) => !i.pull_request && String(i.body ?? '').startsWith(FIRST_WIN_MARK)) : undefined;
    if (old) return { status: 'exists', url: old.html_url, number: old.number };
    const { title, body, labels } = firstWinIssue(outcome, lang);
    const made = api('POST', `/repos/${repo}/issues`, { title, body, labels });
    return { status: 'created', url: made?.html_url ?? '', number: made?.number };
  } catch (e) { return { status: 'failed', detail: String(e.message).split('\n')[0].slice(0, 120) }; }
}

/** Comment lines about the first task. `note` = the lines after the link (default: nothing to copy; T83b: a mode the person starts says something else). */
export function firstWinLines(made, lang, note) {
  const T = (k, v) => t(`setup.ci.${k}`, v, lang);
  if (made.status === 'created' || made.status === 'exists') return ['', T('advisorIdea', { url: made.url || '' }), '', ...(note ?? [T('advisorIdeaNote')])];
  if (made.status === 'failed') return ['', T('advisorIdeaFailed', { detail: made.detail })];
  return [];
}

/** Text key of the "starter written" sentence by profile; the web starter (and an unknown profile) uses `starterWritten`. */
const STARTER_WRITTEN_KEY = Object.freeze({ 'android-kotlin': 'starterWrittenAndroid', 'ios-swift': 'starterWrittenIos', expo: 'starterWrittenExpo', flutter: 'starterWrittenFlutter', 'python-data': 'starterWrittenPython', 'web-auth': 'starterWrittenAuth' });

/**
 * Comment lines about the starter web app (T14l, #341). Names only paths of OUR starter template; no text of the advisor goes in.
 * @param {{ status: string, written?: number, skipped?: string[], detail?: string } | undefined} starter what `stagedInit` returned (undefined = the init did not run)
 */
export function starterLines(starter, lang) {
  if (!starter) return [];
  const T = (k, v) => t(`setup.ci.${k}`, v, lang);
  const out = [];
  if (starter.status === 'adopted') return adoptLines(starter.adopt, lang); // T18d (#370): an existing project: the checklist of differences, no starter
  if (starter.status === 'other-profile') return ['', T('starterOtherProfile')];
  if (starter.status === 'failed') return ['', T('starterFailed')];
  if (starter.written) out.push('', T(STARTER_WRITTEN_KEY[starter.profile] ?? 'starterWritten', { count: starter.written })); // T14m (#355): a native starter has its own sentence (the web one speaks of GitHub Pages)
  if (starter.skipped?.length) out.push('', T('starterSkipped', { files: starter.skipped.map((f) => `\`${f}\``).join(', ') }));
  return out;
}
