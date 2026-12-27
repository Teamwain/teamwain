// Ported from <upstream> scripts/release/lib/gate-samples.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). IO of the floating batch size: history of the captain gates. Generalised: the workflow file name comes from `names.captainWorkflow` (param `workflow`).
import { gateSamples } from './batch-plan.mjs';
import { DEFAULT_TRAIN_NAMES } from './names.mjs';

/**
 * IO: vzorky bran z ostrých dokončených běhů release-captain.yml (mladší než historyHours, nejvýš historyRuns).
 * @param gh  klient lib/gh.mjs (`call`)
 * @param cfg platná konfigurace z validateAdaptive
 * @param now Date (nikdy čas ze systému)
 * @returns [{ prs, failed }] | null při jakékoli chybě
 */
export async function loadGateSamples(gh, cfg, now, workflow = DEFAULT_TRAIN_NAMES.captainWorkflow) {
  try {
    const since = now.getTime() - cfg.historyHours * 3600 * 1000;
    const list = await gh.call('GET', `/actions/workflows/${encodeURIComponent(workflow)}/runs?status=completed&per_page=${Math.min(100, cfg.historyRuns * 3)}`);
    const runs = (list?.workflow_runs ?? [])
      .filter((r) => !String(r.display_title ?? '').includes('dry-run') && Date.parse(r.created_at) >= since)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, cfg.historyRuns);
    const samples = [];
    for (const run of runs) {
      const data = await gh.call('GET', `/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
      samples.push(...gateSamples(data?.jobs ?? []));
    }
    return samples;
  } catch {
    return null;
  }
}
