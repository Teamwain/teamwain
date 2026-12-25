// Ported from <upstream> scripts/release/window-plan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). The plan of the deploy window over the output of the deploy adapter's `planWindow` (`--plan plan.json`). Deploys NOTHING.
//   node core/train/bin/window-plan.mjs --plan plan.json [--github-output]
// Outputs (GITHUB_OUTPUT): `go`, `only` (comma separated), `count`, `steps`, `manual` (lines for the notification, separated by " · "), `alert`, `warning` (the big-wave line, else empty), `deferred` (names of the rest), `deferred_steps`.
// Exit 0 whenever it could decide (even "nothing", even STOP); 2 = bad usage. Which functions the server may deploy is the deploy adapter's decision (`windowPlan`); the budget `limits.windowBudgetMin` is in the release-train data.
import { readFileSync, appendFileSync } from 'node:fs';
import { planWindowDeploy } from '#core/train/window-plan.mjs';
import { waveLine } from '#core/train/wave.mjs';
import { parseArgs, outputsTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx } from './window-common.mjs';

const stepLine = (s) => (s.codebase
  ? `  [${s.codebase}] ${s.phase} ${s.account}: ${s.names.length} fn${s.parts > 1 ? ` (podskupina ${s.part}/${s.parts})` : ''}`
  : `  ${s.id}: ${s.description ?? ''}`);

export async function main({ argv, env, deps = {} }) {
  const { opt, flag } = parseArgs(argv);
  if (!opt('--plan')) { console.error('použití: window-plan.mjs --plan <plan.json> [--github-output]'); return 2; }
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const deploy = await loadDeploy(ctx, deps);
  const r = await planWindowDeploy({ adapter: deploy, plan: JSON.parse(readFileSync(opt('--plan'), 'utf8')), ctx: adapterCtx(ctx, env, deps), budgetMin: ctx.cfg.limits?.windowBudgetMin, includeCritical: ctx.cfg.deploy.includeCritical });
  const lines = [r.errors.length ? 'Okno: STOP — předává člověku' : r.go ? `Okno nasadí ${r.total} funkcí v ${r.steps.length} příkazech (skupiny účtů ≤ 10 funkcí, critical ≤ 6)` : 'Okno: není co nasadit ze serveru'];
  for (const s of r.steps) lines.push(stepLine(s));
  // VELKA-VLNA-1: the rest above the window budget is deployed by the next window; the line for the notification is read by the `after` job (output `warning`).
  const warning = r.errors.length ? '' : waveLine({ done: r.steps.length, total: r.stepsAll });
  if (warning) lines.push(`  ${warning}`, `  Odloženo do dalšího okna: ${r.deferredNames.length} funkcí (${r.deferredNames.slice(0, 20).join(', ')}${r.deferredNames.length > 20 ? ', …' : ''})`);
  for (const e of r.errors) lines.push(`  ❌ ${e}`);
  for (const m of r.manual) lines.push(`  🖐️  ${m.name} — ${m.reason}`);
  console.log(lines.join('\n'));
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `### Plán okna\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
  if (flag('--github-output')) {
    outputsTo(env)({
      go: r.go, only: r.only.join(','), count: r.total, steps: r.steps.length,
      manual: r.manual.map((m) => `${m.name} (${m.reason})`).join(' · '), alert: r.errors.join(' · '), warning,
      deferred: r.deferredNames.join(','), deferred_steps: r.deferredSteps,
    });
  }
  return 0;
}
