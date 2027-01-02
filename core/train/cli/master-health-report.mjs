// Ported from <upstream> scripts/release/master-health-report.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — the report of the default-branch watcher (job "Hlášení" of the health workflow).
//   GATE_RESULT=failure|success|cancelled|skipped FULL_OUTCOME=… GATE_KIND=docs|code [COMMIT_AUTHOR=login COMMIT_SUBJECT=… (optional; else from the API)] GH_TOKEN=… node core/train/bin/master-health-report.mjs
// red → notification + issue `master-red`; green + an open issue → close it + "master zase zelený"; otherwise nothing. A GitHub API error does not fail the command (lib/master-health).
// Port: the notification goes through the notify adapter named in the project config (`adapters.notify`); a train context that cannot be read = the console adapter (the report must not be lost).
import { isTakenOver } from '#core/config/takeover.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { contextFromEnv, report } from '#core/train/master-health.mjs';
import { clientOf, loadNotify, makeNotify } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { tryContext } from './window-common.mjs';

export async function main({ argv: _argv, env, deps = {} }) {
  const gh = () => clientOf(deps, env);
  const loaded = await tryContext(loadTrainContext, { gh: gh(), env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
  const notify = makeNotify(await loadNotify(loaded.ctx?.project, deps));
  const ctx = contextFromEnv(env);
  if (loaded.ctx) ctx.docs ??= loaded.ctx.names.docs;
  // T28a (#465): the texts are in the language of the project (`project.language`; a config without it = the legacy default of `pickLanguage`); no config = the default language
  if (loaded.ctx) ctx.lang = pickLanguage({ config: loaded.ctx.project });
  ctx.ownOnly = isTakenOver(loaded.ctx?.project);
  const r = await report({ ctx, getGh: gh, send: (text, opts) => notify(text, opts), log: deps.log });
  deps.onResult?.(r);
  return 0;
}
