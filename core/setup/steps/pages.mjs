// core/setup/steps/pages.mjs — step "pages": switches GitHub Pages on (source: GitHub Actions) for `deploy: pages` (T10j, issue #284, REPORT #283).
// The logic is the one of the adapter (`enablePages` / `pagesState`: read first, POST only when Pages is off, another source is never switched). This step only calls it with the `gh` executor of the wizard.
// Works in `--ci` too: the token of a workflow may be refused (403) = the step is `manual` with the settings URL, never a failure. Another deploy adapter = nothing to do.
import { enablePages, pagesState } from '#adapters/deploy-pages/lib/enable.mjs';
import { ghApi, stepT } from './exec.mjs';

/** The client shape the adapter helpers expect (`call(method, path, body)`), over the injectable `gh` executor. */
export const pagesClient = (exec) => ({ call: async (method, path, body) => ghApi(exec, method, path, body) });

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
    if (state.state === 'off' && !(await ctx.confirm(tr('setup.pages.confirm', { repo: ctx.repo })))) return { status: 'skipped', lines: ['pages: declined'], manual: [tr('setup.pages.manual', { url: `https://github.com/${ctx.repo}/settings/pages` })] };
    const r = await enablePages(gh, ctx.repo);
    if (r.status === 'enabled') return { status: 'done', lines: [`pages: switched on${r.url ? ` ${r.url}` : ''}`] };
    if (r.status === 'already') return { status: 'nochange', lines: ['pages: already on'] };
    if (r.status === 'other-source') return { status: 'nochange', lines: ['pages: another source is set — left as it is'], manual: [tr('setup.pages.manualOther', { url: r.settings })] };
    return { status: 'manual', lines: ['pages: GitHub (or its token) refused to switch Pages on — by hand'], manual: [tr('setup.pages.manual', { url: r.settings })] };
  },
};
