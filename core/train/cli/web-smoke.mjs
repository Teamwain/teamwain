// Ported from <upstream> scripts/release/web-smoke.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md). Job smoke-web after a hosting deploy: GET of the addresses `hosting[id=web].smoke` of the release-train data (from the DEFAULT BRANCH); each must end with HTTP 200.
// GitHub-hosted, no deploy identity. Read only: GET without a body, without sign-in, without cookies, a timeout per request (SMOKE_TIMEOUT_MS), 2 retries on 5xx / 429 / network.
//   node core/train/bin/web-smoke.mjs
// Exit 0 = all 200, 1 = at least one address ≠ 200, 2 = a configuration error. `deps.fetchImpl` is the injected HTTP (tests never touch the network).
import { smokeUrls, checkUrl, smokeReport } from '#core/train/web-smoke.mjs';
import { summaryTo, clientOf } from './common.mjs';
import { loadTrainContext } from './context.mjs';

export async function main({ env, deps = {} }) {
  let urls;
  try {
    const ctx = await loadTrainContext({ gh: clientOf(deps, env), env, root: deps.root, readRef: deps.readRef, repoInfo: deps.repoInfo });
    urls = smokeUrls(ctx.cfg, env.SMOKE_HOSTING_ID || 'web');
  } catch (err) {
    console.error(`::error::${err.message}`);
    return 2;
  }
  const results = [];
  for (const u of urls) results.push(await checkUrl(u, { ...(deps.fetchImpl ? { fetchImpl: deps.fetchImpl } : {}), ...(deps.smokeOpts ?? {}) }));
  const text = smokeReport(results);
  console.log(text);
  summaryTo(env)(`### Smoke webu\n\`\`\`\n${text}\n\`\`\``);
  if (results.some((r) => !r.ok)) {
    console.log('::error::Smoke webu: aspoň jedna adresa nevrátila 200 — web je nasazený, ověřte ho a případně vraťte (historie vydání hostingu).');
    return 1;
  }
  return 0;
}
