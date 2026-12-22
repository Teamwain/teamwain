// core/setup/steps/secrets.mjs — step "secrets": stores secret VALUES in GitHub environments (T6b, issue #182).
// Only the NAMES of secret-names.mjs are offered. The value comes from a hidden prompt (no echo) or from stdin (`--secrets-stdin`, lines `NAME=value`) and goes to
// `gh secret set <NAME> --env <ENV> --repo <REPO>` through STDIN: never an argument, never the log, never a file. An existing secret is never overwritten.
// Skippable: an empty answer = "set later"; `doctor --online` reports every name that is still missing.
import { ghList, stepT } from './exec.mjs';
import { wantedSecrets } from './secret-names.mjs';

export const secretsStep = {
  id: 'secrets',
  plan: (ctx) => [stepT(ctx)('setup.secrets.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    const wanted = wantedSecrets(ctx.config, ctx.releaseTrain, ctx.lang);
    if (!wanted.length) return { status: 'nochange', lines: ['secrets: no secret is needed for these answers'] };
    const lines = [];
    const later = [];
    let changed = false;
    for (const w of wanted) {
      let have;
      try { have = new Set(ghList(ctx.exec, `/repos/${ctx.repo}/environments/${encodeURIComponent(w.env)}/secrets`).map((s) => s.name)); } catch (e) { later.push(w); lines.push(`secrets: ${w.env}: cannot list (${e.message}) — ${w.name} left for later`); continue; }
      if (have.has(w.name)) { lines.push(`secrets: ${w.name} already set in ${w.env}`); continue; }
      if (!(await ctx.confirm(tr('setup.secrets.confirm', { name: w.name, env: w.env, why: w.why })))) { later.push(w); lines.push(`secrets: ${w.name} declined`); continue; }
      const value = await ctx.readSecret(w.name, w.env);
      if (!value) { later.push(w); lines.push(`secrets: ${w.name} skipped (set later)`); continue; }
      const r = ctx.exec('gh', ['secret', 'set', w.name, '--env', w.env, '--repo', ctx.repo], { input: value });
      if (r.status !== 0) { later.push(w); lines.push(`secrets: ${w.name} FAILED (${String(r.stderr ?? '').replaceAll(value, '[hidden]').split('\n')[0].slice(0, 120)})`); continue; }
      lines.push(`secrets: ${w.name} stored in ${w.env}`);
      changed = true;
    }
    const manual = later.map((w) => tr('setup.secrets.manual', { name: w.name, env: w.env, repo: ctx.repo }));
    return { status: changed ? 'done' : 'nochange', lines, manual };
  },
};
