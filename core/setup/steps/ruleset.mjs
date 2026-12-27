// core/setup/steps/ruleset.mjs — step "ruleset": protection of the default branch (and tags) from the EXISTING port core/github/ruleset.mjs (T6b, issue #182).
// No new rules: `desiredRulesets` / `planRulesets` / `fetchExisting` / `requiredChecksProblems` are the ones `teamwain ruleset` uses. Differences from that command:
//  - only CREATES a missing ruleset; an existing ruleset that differs is left as it is (reported, change it with `npm run ruleset -- --apply`, which has its own approval)
//  - the person confirms in the terminal (or passes --yes) instead of the `ruleset-apply` approval of an unattended session.
import { desiredRulesets, fetchExisting, loadRulesetSettings, needsCaptain, planRulesets, readWorkflows, requiredChecksProblems, withoutGateStamp } from '#core/github/ruleset.mjs';
import { captainOn } from '#core/github/main-lock.mjs';
import { ghApi, isForbidden, stepT, stepUrl } from './exec.mjs';
import { LOCK_FILE_URL, isBeginnerConfig } from '../checklist.mjs';

/** The line of a refused rule: a beginner gets the clicks and the ready-made file (T88d), anyone else the settings to type. */
const byHand = (ctx, tr, s) => (isBeginnerConfig(ctx.config)
  ? `${tr('overview.item.step-ruleset.beginner.what')} ${stepUrl(ctx.repo, 'ruleset')} · ${LOCK_FILE_URL}`
  : tr('setup.ruleset.manualForbidden', { url: stepUrl(ctx.repo, 'ruleset'), branch: s.branch, checks: s.requiredChecks.join(', ') }));

export const rulesetStep = {
  id: 'ruleset',
  plan: (ctx) => [stepT(ctx)('setup.ruleset.plan')],
  async apply(ctx) {
    const tr = stepT(ctx);
    let settings;
    try { settings = loadRulesetSettings(ctx.root); } catch (e) { return { status: 'skipped', lines: [`ruleset: skipped (${String(e.message).split('\n')[0]})`], manual: [tr('setup.ruleset.manualSettings')] }; }
    // T88d: an older beginner project still names the gate stamp; without a running captain that rule would let nothing be merged
    const call = (m, p, b) => ghApi(ctx.exec, m, p, b);
    let oldRules = [];
    if (needsCaptain(settings)) {
      const captain = await captainOn(call, ctx.repo);
      if (captain === null) return { status: 'manual', lines: ['ruleset: cannot tell whether the captain runs — by hand'], manual: [byHand(ctx, tr, settings)] };
      if (!captain) { oldRules = desiredRulesets(settings, 'branch').map((d) => d.name); settings = withoutGateStamp(settings); }
    }
    const problems = requiredChecksProblems(settings.requiredChecks, ctx.workflows ?? readWorkflows(ctx.root), { branch: settings.branch });
    if (problems.length) return { status: 'skipped', lines: ['ruleset: skipped (a required check would block PRs forever)', ...problems.map((p) => `  - ${p}`)], manual: [tr('setup.ruleset.manualChecks')] };
    const api = (m, p, b) => call(m, `/repos/${ctx.repo}${p}`, b);
    let plan;
    let blocking = [];
    const desired = desiredRulesets(settings);
    const names = desired.map((d) => d.name);
    oldRules = oldRules.filter((n) => !names.includes(n));
    try { const existing = await fetchExisting(api, [...names, ...oldRules]); blocking = existing.filter((e) => oldRules.includes(e.name)); plan = planRulesets({ desired, existing }); } catch (e) {
      if (isForbidden(e)) return { status: 'manual', lines: [`ruleset: refused by GitHub (${e.message}) — by hand`], manual: [byHand(ctx, tr, settings)] };
      return { status: 'failed', lines: [`ruleset: ${e.message}`], manual: [tr('setup.ruleset.manualFetch')] };
    }
    const lines = [];
    for (const p of plan) if (p.action === 'same') lines.push(`ruleset: ${p.name} already as wanted`); else if (p.action === 'update') lines.push(`ruleset: ${p.name} exists and differs (${p.changes.join(', ')}) — left as it is`);
    const create = plan.filter((p) => p.action === 'create');
    const manual = plan.some((p) => p.action === 'update') ? [tr('setup.ruleset.manualDiffers')] : [];
    if (blocking.length) manual.push(tr('overview.lock.blocked', { url: stepUrl(ctx.repo, 'ruleset'), file: LOCK_FILE_URL }));
    if (!create.length) return { status: 'nochange', lines, manual };
    if (!(await ctx.confirm(tr('setup.ruleset.confirm', { names: create.map((p) => `"${p.name}"`).join(', '), repo: ctx.repo, branch: settings.branch, checks: settings.requiredChecks.join(', ') })))) return { status: 'skipped', lines: [...lines, 'ruleset: declined'], manual: [...manual, tr('setup.ruleset.manualLater')] };
    for (const p of create) {
      try { const r = api('POST', '/rulesets', desired.find((d) => d.name === p.name)); lines.push(`ruleset: created ${p.name} (id ${r?.id})`); } catch (e) {
        if (isForbidden(e)) return { status: 'manual', lines: [...lines, `ruleset: refused by GitHub (${e.message}) — by hand`], manual: [...manual, byHand(ctx, tr, settings)] };
        return { status: 'failed', lines: [...lines, `ruleset: ${e.message}`], manual: [...manual, tr('setup.ruleset.manualCreate')] };
      }
    }
    return { status: 'done', lines, manual };
  },
};
