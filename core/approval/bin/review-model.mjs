#!/usr/bin/env node
// Ported from <upstream> scripts/ops/review-model.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T4e, issue #154): the CLI wrapper over the already ported core/approval/review-model.mjs;
// the rules come from the project data (`files.reviewModel` via core/config/review-model.mjs, the work queue via core/queue/prompt-issue.mjs) instead of the files next to the script, the repository from the environment / config. Everything else 1:1.
// core/approval/bin/review-model.mjs — REVIEW-MODEL-1 (#1017): jaký model má recenzovat PR rizika B. JEN ČTENÍ.
//   GH_TOKEN=… node core/approval/bin/review-model.mjs <PR>
// Vypíše jeden řádek: `opus <důvod>` nebo `sonnet`. Volá session Recenzenta B (Sonnet) jako první krok a Chat.
// Pravidlo a vzory: core/approval/review-model.mjs + data projektu (`files.reviewModel` › model.reviewOpus*). Chyba čtení = `opus nejde-overit` (fail closed).
// Spouštěj z kopie výchozí větve (TEAMWAIN_PROJECT_ROOT = `git archive origin/<branch>`), nikdy z větve PR — data projektu se čtou z kořene projektu.
// Exit: 0 rozhodnuto (i fail closed), 1 špatné argumenty.
import { pathToFileURL } from 'node:url';
import { reviewNeedsOpus, NEJDE_OVERIT } from '#core/approval/review-model.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { loadReviewModel } from '#core/config/review-model.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { loadWorkQueue } from '#core/queue/prompt-issue.mjs';

/** Řádek výstupu z výsledku pravidla. */
export const verdictLine = (r) => (r.opus ? `opus ${r.duvod || NEJDE_OVERIT}` : 'sonnet');

/** The project data: `{ cfg, wq }`; an unreadable work queue = `null` (fail closed), a missing reviewModel file is handled by the rule itself (cfg null). */
export function loadRuleData() {
  try { return { cfg: loadReviewModel(), wq: loadWorkQueue() }; } catch { return null; }
}

/** Rozhodnutí pro PR `n`: soubory z API (patch jen v paměti), data projektu z kořene projektu. Jakákoli chyba = Opus. */
export async function decide(gh, n, { load = loadRuleData } = {}) {
  const data = load();
  if (!data) return { opus: true, duvod: NEJDE_OVERIT };
  try {
    const files = await gh.paginate(`/pulls/${n}/files`);
    return reviewNeedsOpus({ files }, data.cfg, data.wq);
  } catch {
    return reviewNeedsOpus({ files: [], error: true }, data.cfg, data.wq);
  }
}

export async function main(argv, { write = (s) => console.log(s), gh = null, env = process.env, load } = {}) {
  const n = String(argv[0] ?? '').replace(/^#/, '');
  if (!/^[1-9][0-9]*$/.test(n) || argv.length !== 1) { write('použití: review-model.mjs <PR>'); return 1; }
  let client = gh;
  if (!client) {
    try { client = ghClient({ token: env.GH_TOKEN, repo: env.GITHUB_REPOSITORY || loadProjectConfig().project.repo }); } catch { write(`opus ${NEJDE_OVERIT}`); return 0; }
  }
  write(verdictLine(await decide(client, Number(n), { load })));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
