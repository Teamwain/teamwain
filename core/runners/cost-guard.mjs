// core/runners/cost-guard.mjs — T69a (#630): a ROUGH estimate of the GitHub Actions minutes a project burns on GitHub-hosted runners, and the finding the doctor / `setup --plan` print.
// Pure: no file, no network, no token. Visibility of the repository comes from the caller (`project.private` of the config, or the setup's own read of the repository), never from here.
// Only the roles a self-hosted server MAY take are counted (`runners.control` / `gate` / `deploy`); the jobs of the hosted allow-list (`runners.light` / `hosted`, core/runners/hosted-allowlist.mjs)
// must stay on GitHub, so warning about them would not be actionable. The Dispatcher tick is in that allow-list, so its cron is not counted either.
import { isHostedOnly } from './hosted-allowlist.mjs';
import { AI_MODE_CHAT_TASK } from '#core/dispatch/ai-mode.mjs';
import { NEW_PROJECT_RUNNERS } from './job-sizes.mjs';

// Prices and quotas: GitHub billing docs (Actions runner pricing, "Included minutes per plan"), checked 2026-12. Public repositories and self-hosted runners cost nothing.
export const USD_PER_MIN = Object.freeze({ standard: 0.006, slim: 0.002 }); // Linux 2-core; ubuntu-slim
export const FREE_MINUTES = Object.freeze({ Free: 2000, 'Pro/Team': 3000 }); // included minutes per month, private repositories
export const DAYS_PER_MONTH = 30;
// Hand-made assumptions of a "busy" project (our own December 2026 numbers: ~6 PRs a day); the output always says it is a rough estimate.
export const ASSUMPTIONS = Object.freeze({ prsPerDay: 6, gateMinutesPerPr: 8, controlMinutesPerPr: 3, deploysPerDay: 1, deployMinutes: 4 });
// T280: `ai.mode: chat-task` was MEASURED (a private trial app, 28 and 29 December 2026, docs/servery.md): 45 billed minutes a month when nothing is built and about 25 for one part of the app (5 build and check,
// 20 merge). The split of the merge between control and deploy is our estimate. One part every working day = about 600 a month.
export const MEASURED = Object.freeze({ idlePerMonth: 45, partsPerMonth: 22, perPart: Object.freeze({ gate: 5, control: 15, deploy: 5 }) });
/** The same push took 14 billed minutes on the small machine and 11 on the standard one (it is slower). */
export const SLIM_SLOWER = 14 / 11;
export const DEFAULT_RUNNER = 'ubuntu-24.04';
// macOS: GitHub bills a macOS minute at a multiple of a Linux one (docs: Actions runner pricing, macOS 3-core/4-core ≈ 0.062 USD/min, ≈ 10× Linux). Jobs on macOS labels are
// NOT part of the estimate (the ios job of `runners.macos` has its own online warning); the output says so (`macosNote`) instead of pricing them as Linux.
export const macosLabel = (runner) => [].concat(runner).some((l) => /^macos-/i.test(String(l)));
export const COST_ROLES = Object.freeze(['gate', 'control', 'deploy']);

const perDay = (role, config) => {
  if (role === 'gate') return ASSUMPTIONS.prsPerDay * ASSUMPTIONS.gateMinutesPerPr;
  if (role === 'control') return ASSUMPTIONS.prsPerDay * ASSUMPTIONS.controlMinutesPerPr;
  return config?.adapters?.deploy && config.adapters.deploy !== 'none' ? ASSUMPTIONS.deploysPerDay * ASSUMPTIONS.deployMinutes : 0;
};
const isSlim = (runner) => [].concat(runner).some((l) => /slim/.test(String(l)));
const priceOf = (runner) => (isSlim(runner) ? USD_PER_MIN.slim : USD_PER_MIN.standard);
/** Billed minutes a month of one role. */
function perMonth(role, config, runner) {
  const slower = isSlim(runner) ? SLIM_SLOWER : 1; // the assumptions and the measured numbers are both minutes of the standard machine
  if (config?.ai?.mode !== AI_MODE_CHAT_TASK) return perDay(role, config) * DAYS_PER_MONTH * slower;
  const deploys = config.adapters?.deploy && config.adapters.deploy !== 'none';
  if (role === 'deploy' && !deploys) return 0;
  return ((role === 'control' ? MEASURED.idlePerMonth : 0) + MEASURED.partsPerMonth * MEASURED.perPart[role]) * slower;
}
const round = (n) => Math.round(n);
/** The included minutes of a plan as money: the minutes of two machines cannot be compared with them, the price can. */
const quotaUsd = (plan) => FREE_MINUTES[plan] * USD_PER_MIN.standard;
const quotaX = (usd, plan) => Math.round((usd / quotaUsd(plan)) * 10) / 10;

/**
 * @param {{ config?: object, isPrivate?: boolean|null }} o  `isPrivate`: true / false, or null / undefined when unknown (then nothing is claimed).
 * `freeQuotaX` / `proQuotaX` (T280): the allowance is counted by the price, so a minute of the small machine takes a third of a standard one.
 * @returns {{ level: 'warn'|'info', isPrivate: boolean, roles: string[], minutes: number, usd: number, jobs: object[], freeQuotaX: number, proQuotaX: number, macosRoles: string[] } | null} null = nothing to say.
 */
export function estimateCost({ config, isPrivate } = {}) {
  if (typeof isPrivate !== 'boolean') return null;
  const r = config?.runners ?? NEW_PROJECT_RUNNERS; // no section = a project that is only being made (a loaded config always has it)
  const jobs = [];
  const skippedMacos = [];
  for (const role of COST_ROLES) {
    const runner = r[role] ?? DEFAULT_RUNNER;
    if (!isHostedOnly(runner)) continue; // self-hosted = 0
    if (macosLabel(runner)) { skippedMacos.push(role); continue; } // not priced as Linux (see above)
    const minutes = round(perMonth(role, config, runner));
    if (minutes > 0) jobs.push({ role, runner: [].concat(runner).join(','), minutes, usd: Math.round(minutes * priceOf(runner) * 100) / 100 });
  }
  if (jobs.length === 0) return null;
  const minutes = jobs.reduce((s, j) => s + j.minutes, 0);
  const usd = Math.round(jobs.reduce((s, j) => s + j.usd, 0) * 100) / 100;
  return { level: isPrivate ? 'warn' : 'info', isPrivate, roles: jobs.map((j) => j.role), minutes, usd, jobs, freeQuotaX: quotaX(usd, 'Free'), proQuotaX: quotaX(usd, 'Pro/Team'), macosRoles: skippedMacos };
}

/** The values of the message (`doctor.runnersCost.*`, `setup.plan.cost`): one place, so the doctor and the plan say the same. `macosNote` = the translated note about macOS jobs (the caller owns the key: `doctor.runnersCost.macos`), '' = none. */
export const costMessageValues = (est, macosNote = '') => ({ roles: est.roles.map((x) => `runners.${x}`).join(', '), minutes: est.minutes, usd: est.usd.toFixed(2), x: est.proQuotaX, xFree: est.freeQuotaX, free: quotaUsd('Free').toFixed(2), pro: quotaUsd('Pro/Team').toFixed(2),
  macos: macosNote ? ` ${macosNote}` : '' });
/** The `roles` value of the macOS note (`doctor.runnersCost.macos`). */
export const macosRolesValue = (est) => est.macosRoles.map((x) => `runners.${x}`).join(', ');

/** T69a: the roles of gate / control / deploy that run on GitHub-hosted runners (what the unknown-visibility note names); [] = nothing to estimate. */
export function hostedCostRoles(config) {
  const est = estimateCost({ config, isPrivate: true });
  return est ? est.roles : [];
}
