// Ported from <upstream> scripts/release/hosting-notify.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the job `notify` of the hosting deploy workflow (T8-1): "hosting ✅/❌" with a run link.
//   ORIGIN=window MODE=deploy SITES=<site ids, comma> RESULT=success SMOKE_RESULT=success|failure|skipped GITHUB_SERVER_URL=… GITHUB_REPOSITORY=… GITHUB_RUN_ID=… node core/train/bin/hosting-notify.mjs
// Only for origin=window|hotfix (a hosting dispatched by `after`); a manual hosting stays silent. The message goes through the notify adapter (`makeNotify` redacts).
// Port: the site ids come from the release-train data of the default branch (`hosting`), not from a fixed list; an unknown / unreadable value prints the generic "hosting".
import { hostingMessage, } from '#core/messages/after.mjs';
import { ORIGINS } from '#core/train/after.mjs';
import { hostingTargets } from '#core/train/hosting.mjs';
import { clientOf, loadNotify, makeNotify, runUrlOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tryContext } from './window-common.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const log = deps.log ?? console.log;
  const origin = env.ORIGIN ?? 'manual';
  if (!ORIGINS.includes(origin)) { console.error(`::error::Neznámý origin ${JSON.stringify(origin)}.`); return 1; }
  if (origin === 'manual') { log('origin=manual: ruční hosting oznámení neposílá.'); return 0; }
  const loaded = await tryContext(loadTrainContext, { gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const notify = makeNotify(await loadNotify(loaded.ctx?.project, deps));
  let known = [];
  try { known = loaded.ctx ? hostingTargets(loaded.ctx.cfg).map((h) => h.id) : []; } catch { known = []; }
  // SITES is a free string from the workflow input: only ids of the configured sites (alone or joined by a comma) are printed, anything else is the generic "hosting".
  const sites = String(env.SITES ?? '').split(',').map((s) => s.trim());
  const id = sites.length && sites.every((s) => known.includes(s)) ? sites.join(',') : 'hosting';
  await notify(hostingMessage({ id, origin, mode: env.MODE, result: env.RESULT, smoke: env.SMOKE_RESULT || 'skipped', runUrl: runUrlOf(env) }));
  return 0;
}
