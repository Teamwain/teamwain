// core/setup/steps/pages.mjs — step "pages": switches GitHub Pages on (source: GitHub Actions) for `deploy: pages` (T10j, issue #284, REPORT #283).
// The logic is the one of the adapter (`enablePages` / `pagesState`: read first, POST only when Pages is off, another source is never switched). This step only calls it with the `gh` executor of the wizard.
// Works in `--ci` too: the token of a workflow may be refused (403) = the step is `manual` with the settings URL, never a failure. Another deploy adapter = nothing to do.
import { enablePages, pagesState } from '#adapters/deploy-pages/lib/enable.mjs';
import { DEFAULT_LANGUAGE } from '#core/i18n/index.mjs';
import { readText, stateOf } from '#core/init/fs-safe.mjs';
import { ghApi, stepT } from './exec.mjs';

/** The client shape the adapter helpers expect (`call(method, path, body)`), over the injectable `gh` executor. */
export const pagesClient = (exec) => ({ call: async (method, path, body) => ghApi(exec, method, path, body) });

/** T85h (#1101): what the owner does by hand: one page, one choice; for a private project also what it costs and who will see the page. */
function byHand(ctx, url) {
  const tr = stepT(ctx);
  if (ctx.config?.project?.private !== true) return tr('setup.pages.manual', { url });
  const heading = tr('setup.pages.runHeading'), file = guideFile(ctx, heading);
  return `${tr('setup.pages.manualPrivate', { url })}${file ? ` ${tr('setup.pages.runLocal', { file, heading })}` : ''}`;
}

/** The README of the project that really holds the guide "see your app on your own computer" (the template brings it; `README.<lang>.md` may be the one of the starter app). '' = none, then nothing is promised. */
function guideFile({ root, lang }, heading) {
  const holds = (file) => { try { return stateOf(root, file) === 'file' && readText(root, file).split(/\r?\n/).includes(`## ${heading}`); } catch { return false; } };
  return [`README.${lang ?? DEFAULT_LANGUAGE}.md`, 'README.md'].find(holds) ?? '';
}

/** The summary of `--ci` asks (T85h): is Pages known to be on? Only then may anything promise an address. */
export const pagesAreOn = (r, repo) => (r.results ?? []).some((x) => x.id === 'pages' && ['done', 'nochange'].includes(x.status)) && !(r.stepManual ?? []).some((m) => isPagesLine(m, repo));
/** A line that sends the person to the Pages settings of the project. */
export const isPagesLine = (line, repo) => line.includes(settingsPage(repo));
const settingsPage = (repo) => `https://github.com/${repo}/settings/pages`;

export const pagesStep = {
  id: 'pages',
  plan: (ctx) => [stepT(ctx)('setup.pages.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    if (ctx.config?.adapters?.deploy !== 'pages') return { status: 'nochange', lines: ['pages: the deploy adapter is not `pages` (nothing to switch on)'] };
    const gh = pagesClient(ctx.exec);
    const state = await pagesState(gh, ctx.repo);
    if (state.state === 'on') return { status: 'nochange', lines: [`pages: already on (source GitHub Actions)${state.url ? ` ${state.url}` : ''}`] };
    if (state.state === 'other') return { status: 'nochange', lines: ['pages: another source is set — left as it is (your own choice)'], manual: [tr('setup.pages.manualOther', { url: `https://github.com/${ctx.repo}/settings/pages` })] };
    if (state.state === 'off' && !(await ctx.confirm(tr('setup.pages.confirm', { repo: ctx.repo })))) return { status: 'skipped', lines: ['pages: declined'], manual: [byHand(ctx, settingsPage(ctx.repo))] };
    const r = await enablePages(gh, ctx.repo);
    if (r.status === 'enabled') return { status: 'done', lines: [`pages: switched on${r.url ? ` ${r.url}` : ''}`] };
    if (r.status === 'already') return { status: 'nochange', lines: ['pages: already on'] };
    if (r.status === 'other-source') return { status: 'nochange', lines: ['pages: another source is set — left as it is'], manual: [tr('setup.pages.manualOther', { url: r.settings })] };
    return { status: 'manual', lines: ['pages: GitHub (or its token) refused to switch Pages on — by hand'], manual: [byHand(ctx, r.settings)] };
  },
};
