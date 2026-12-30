// core/setup/steps/issue.mjs — step "trial issue" (optional, default yes): a small SAFE task as `prompt` + the `navrh` state label (T6b, issue #182).
// It is only CREATED, never started: the how-to for `pripraveno` is in the issue text. Labels come from the same work-queue data as the labels step.
import { loadProjectFile } from '#core/config/index.mjs';
import { LANGUAGES, LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';
import { ghApi, stepT } from './exec.mjs';

/** The title of the trial issue in a language; the title is also the key that finds an issue created by an earlier run (in ANY language). */
export const trialTitle = (lang = LEGACY_LANGUAGE) => t('setup.issue.title', {}, lang);
export const TRIAL_TITLE = trialTitle();
const TRIAL_TITLES = new Set(LANGUAGES.map((l) => trialTitle(l)));

/** The issue body in the format of the work queue (header `prompt-meta`); fields from `meta` of the work-queue data; the prose in `lang`. */
export function trialBody(q, lang = LEGACY_LANGUAGE) {
  const T = (k, v) => t(`setup.issue.body.${k}`, v, lang);
  const m = q.meta;
  const values = { label: 'ZKUSEBNI-README', model: m.values.model.includes('sonnet') ? 'sonnet' : m.values.model[0], priority: m.values.priority.at(-1), risk: m.values.risk[0], touches: 'README.md', budget: Math.min(15, m.budget.max) };
  return [
    `<!-- prompt-meta ${m.version}`, ...m.required.map((k) => `${k}: ${values[k] ?? ''}`), '-->',
    T('heading'), '', T('intro'), '', T('step1'), T('step2'), '', T('stop'), '', T('start', { navrh: q.labels.state.navrh, pripraveno: q.labels.state.pripraveno }),
  ].join('\n');
}

export const issueStep = {
  id: 'issue',
  plan: (ctx) => [stepT(ctx)('setup.issue.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    let q;
    try { q = loadProjectFile('workQueue', ctx.root); } catch (e) { return { status: 'skipped', lines: [`issue: skipped (${String(e.message).split('\n')[0]})`] }; }
    const have = ghApi(ctx.exec, 'GET', `/repos/${ctx.repo}/issues?state=all&labels=${encodeURIComponent(`${q.labels.prompt},${q.labels.state.navrh}`)}&per_page=100`);
    if (Array.isArray(have) && have.some((i) => TRIAL_TITLES.has(i.title))) return { status: 'nochange', lines: ['issue: the trial issue already exists'] };
    if (!(await ctx.confirm(tr('setup.issue.confirm', { prompt: q.labels.prompt, state: q.labels.state.navrh, repo: ctx.repo })))) return { status: 'skipped', lines: ['issue: declined'] };
    try {
      const r = ghApi(ctx.exec, 'POST', `/repos/${ctx.repo}/issues`, { title: trialTitle(ctx.lang), body: trialBody(q, ctx.lang), labels: [q.labels.prompt, q.labels.state.navrh] });
      return { status: 'done', lines: [tr('setup.issue.created', { url: r?.html_url ?? '', label: q.labels.state.pripraveno })] };
    } catch (e) { return { status: 'failed', lines: [`issue: ${e.message}`], manual: [tr('setup.issue.manual')] }; }
  },
};
