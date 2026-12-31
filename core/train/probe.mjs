// Ported from <upstream> scripts/release/lib/probe.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — SEC-PROBE-2 (#758): should the endpoint probe workflow be dispatched
// after a real deploy? Pure logic without network. The workflow name is DATA (`names.probeWorkflow`, optional): none configured = no probe (a project without one).
//
// WHY A DISPATCH: the probe workflow starts on `workflow_run` after the deploy workflows, but the window and the hotfix dispatch the deploy with GITHUB_TOKEN → the run has
// the actor `github-actions[bot]` and GitHub creates NO `workflow_run` for events caused by GITHUB_TOKEN. Exception: `workflow_dispatch` from GITHUB_TOKEN creates a run.
// So after a deploy from the window / automation the `after` job dispatches the probe; a manual deploy (a human actor) is still covered by `workflow_run` → exactly ONE probe run.

/** Actor of a run dispatched by the window / hotfix / automation (GITHUB_TOKEN). */
export const BOT_ACTOR = 'github-actions[bot]';
/** Origins that dispatch the probe themselves: window | hotfix (functions, input `origin`) and admin (the hosting deploy has no `origin`, but the same actor). */
export const PROBE_ORIGINS = ['window', 'hotfix', 'admin'];

/**
 * @param origin      window | hotfix | admin (other = no dispatch; `manual` does not start the `after` job at all)
 * @param dryRun      true = a dry run (the probe is not started; a manual dry run is started by workflow_run — read-only, green is silent)
 * @param conclusion  overall result (runConclusion): only `success` = a real successful deploy
 * @param onMaster    the run is from the default branch of the configured repo
 * @param actor       github.triggering_actor — dispatch only for the bot, a human is covered by workflow_run (otherwise the probe would run twice)
 * @param workflow    probe workflow file name; missing = no probe configured
 * @returns {{ action: 'dispatch' | 'skip', status: string }}
 */
export function decideProbe({ origin, dryRun, conclusion, onMaster, actor, workflow = null }) {
  if (!workflow) return { action: 'skip', status: 'sonda není nastavena' };
  if (!PROBE_ORIGINS.includes(origin)) return { action: 'skip', status: `nespouští se (původ ${origin})` };
  if (actor !== BOT_ACTOR) return { action: 'skip', status: 'spustí ji workflow_run (nasazení spustil člověk)' };
  if (dryRun) return { action: 'skip', status: 'přeskočeno — dry-run' };
  if (conclusion !== 'success') return { action: 'skip', status: 'přeskočeno — nasazení neprošlo' };
  if (!onMaster) return { action: 'skip', status: 'přeskočeno — běh není z výchozí větve' };
  return { action: 'dispatch', status: '🔎 spuštěna (dispatch po nasazení)' };
}
