#!/usr/bin/env node
// Ported from <upstream> scripts/deploy/invoker-audit.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - INVOKER-1 cut 2 (T4g #171). READ-ONLY audit of missed events.
//   invoker-audit.mjs --config C [--only svc1,svc2] [--days 30] [--dry-run] [--token-env NAME]
// Reads Cloud Functions v2, Eventarc, Cloud Logging, Cloud Monitoring and Firestore (documents are only COUNTED; their content is never read - the query selects `__name__`).
// Nothing is caught up or replayed and no IAM changes; what to catch up is a decision of the owner. Token from the variable of `--token-env` (default GCP_ACCESS_TOKEN), HTTP client of the caller.
// Exit: 0 = printed, 1 = the audit failed, 2 = usage, config or no client / token.
import { pathToFileURL } from 'node:url';
import { CliUsageError, DEFAULT_TOKEN_ENV, exitCodeOf, loadCliContext, makeLiveClient, requireValue, safeMessage, splitList } from '../lib/cli-support.mjs';
import { DENIED_TEXT, deniedFilter, invokerAuditApi, runInvokerAudit, successFilter } from '../lib/invoker-audit.mjs';

export async function main(argv, { env = {}, fetchImpl, stdout = console.log, stderr = console.error, sleep, now } = {}) {
  let scrub;
  try {
    const { ctx } = loadCliContext(argv);
    const only = requireValue(argv, 'only');
    const services = only === undefined ? null : splitList(only);
    const daysRaw = requireValue(argv, 'days');
    const days = daysRaw === undefined ? 30 : Number(daysRaw);
    if (!Number.isInteger(days) || days < 1 || days > 400) throw new CliUsageError('--days: an integer 1-400');
    if (argv.includes('--dry-run')) {
      if (!services) throw new CliUsageError('--dry-run needs --only (the services are otherwise read from the cloud)');
      const since = new Date((now ? now() : Date.now()) - days * 86_400_000).toISOString();
      for (const s of services) stdout(`${s}\n  refused: ${deniedFilter(s, since)}\n  ok:      ${successFilter(s, '<', '<first refusal>')}   (string "${DENIED_TEXT}")`);
      return 0;
    }
    const live = makeLiveClient({ ctx, env, fetchImpl, tokenEnv: requireValue(argv, 'token-env') ?? DEFAULT_TOKEN_ENV, sleep });
    scrub = live.scrub;
    const api = invokerAuditApi({ project: live.project, region: live.region, getJson: live.getJson, readPost: live.readPost, log: (m) => stderr(`i ${scrub(m)}`) });
    const res = await runInvokerAudit({ api, services, days, now });
    stdout(scrub(res.lines.join('\n')));
    return 0;
  } catch (e) {
    stderr(`invoker-audit: ${safeMessage(e, scrub)}`);
    return exitCodeOf(e, 1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2), { env: process.env, fetchImpl: globalThis.fetch });
