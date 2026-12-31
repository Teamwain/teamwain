// core/setup/steps/index.mjs — the ordered steps of `teamwain setup` and their runner (T6b, issue #182).
// A step is `{ id, plan(ctx) -> string[], async apply(ctx) -> { status, lines, manual? } }`; `status`: done | nochange | skipped | manual (T9c: GitHub / the proxy refused with 403, the person does it by hand) | failed.
// `plan()` never calls anything. `apply()` is idempotent (reads first, writes only what is missing), asks `ctx.confirm()` before a write and returns a reason on failure instead of throwing.
import { isForbidden, stepT, stepUrl } from './exec.mjs';
import { labelsStep } from './labels.mjs';
import { environmentsStep } from './environments.mjs';
import { rulesetStep } from './ruleset.mjs';
import { secretProtectionStep } from './secret-protection.mjs';
import { secretsStep } from './secrets.mjs';
import { teamStep } from './team.mjs';
import { pagesStep } from './pages.mjs';
import { filesStep } from './files.mjs';
import { issueStep } from './issue.mjs';

/** Order of the issue: labels, environments, ruleset, secret-protection (T12a: before anyone types a secret), secrets, team (local file edit), pages (T10j, only `deploy: pages`), files (+ PR); the online doctor runs after the PR (run.mjs), the optional trial issue last. */
export const STEPS = Object.freeze([labelsStep, environmentsStep, rulesetStep, secretProtectionStep, secretsStep, teamStep, pagesStep, filesStep, issueStep]);

/** Plan lines of the steps (`--plan`). */
export const stepPlanLines = (ctx, steps = STEPS) => steps.flatMap((s, i) => s.plan(ctx).map((l) => `  ${i + 1}. ${l}`));

/** Runs the steps in order; a failed step does not stop the others (each one is independent and idempotent). @returns {Promise<{ lines: string[], manual: string[], optional: string[], results: object[] }>} */
export async function runSteps(ctx, { steps = STEPS, skip = [] } = {}) {
  const lines = [];
  const manual = [];
  const optional = []; // T10j: lines of items that are NOT required (beginner `--ci`: environments, ruleset, the read token); never counted as manual steps
  const results = [];
  for (const s of steps) {
    if (skip.includes(s.id)) { lines.push(`${s.id}: skipped (not asked for)`); continue; }
    let r;
    try { r = await s.apply(ctx); } catch (e) {
      if (isForbidden(e)) r = { status: 'manual', lines: [`${s.id}: refused by GitHub (${String(e.message).split('\n')[0].slice(0, 160)}) — by hand`], manual: [stepT(ctx)('setup.forbidden.generic', { id: s.id, url: stepUrl(ctx.repo, s.id) })] };
      else r = { status: 'failed', lines: [`${s.id}: ${String(e?.message ?? e).split('\n')[0].slice(0, 200)}`] };
    }
    results.push({ id: s.id, status: r.status, ...(r.waits ? { waits: r.waits } : {}) }); // `waits` = nothing new to send, but the files are still in this open PR (CH17)
    lines.push(...r.lines);
    manual.push(...(r.manual ?? []));
    optional.push(...(r.optional ?? []));
    if (r.prUrl) ctx.prUrl = r.prUrl;
  }
  return { lines, manual, optional, results };
}
