// worker/src/index.mjs — entry of the Cloudflare Worker of the install wizard (T28d, #468); setup and deploy: worker/README.md.
// Bindings (wrangler.toml): SESSIONS (KV, encrypted sessions), RATE_LIMIT, DESK_LIMIT and INVITE_LIMIT (rate limiting), INVITES_DB (D1, while INVITES is on or INVITES_D1_ID is set: scripts/wizard/deploy-config.mjs adds it). Secrets via `wrangler secret put` only.
import { createApp, isStopped } from './app.mjs';
import { FLEET_CRON, runFleetCron } from './fleet.mjs';
import { makeLog } from './log.mjs';
import { countInstalls, ownerView } from './owner-view.mjs';
import { endClosing } from './session-cron.mjs';
import { runSoloCron, SOLO_CRON } from './solo-watch.mjs';
import { runStepsCron } from './steps-cron.mjs';
import { runTickCron } from './tick-cron.mjs';

const limiter = (binding) => async (key) => {
  // no binding = the limit cannot be enforced: refuse instead of running unlimited (fail closed)
  if (!binding?.limit) return false;
  const { success } = await binding.limit({ key });
  return success === true;
};

/** T98g (#1090): a named entrypoint for the administration. Only a Worker of the same account with a service binding to it can call it; the default handler below knows no such path. */
export const OwnerView = { fetch: (_request, env) => ownerView(env) };

const people = new Map(); // T101h: who may write into a project of a company, for a minute (org.mjs KNOWN_MS); lives as long as this copy of the Worker

export default {
  async fetch(request, env, ctx) {
    const app = createApp({
      people,
      fetch: (...a) => fetch(...a),
      kv: env.SESSIONS,
      limits: { general: limiter(env.RATE_LIMIT), desk: limiter(env.DESK_LIMIT), invite: limiter(env.INVITE_LIMIT) },
      sink: console,
      waitUntil: (work) => ctx?.waitUntil(work), // T92q: what is written after the answer has left
    });
    return app(request, env);
  },
  // T69g (#655): Cron Trigger (wrangler.toml [triggers]); default mode is shadow = log only
  async scheduled(controller, env, ctx) {
    if (isStopped(env)) { makeLog(console, 'cron')('emergency-stop'); return; } // T88i (#871)
    const job = { fetch: (...a) => fetch(...a), kv: env.SESSIONS, env, now: Date.now(), sink: console };
    if (controller?.cron === FLEET_CRON) { ctx.waitUntil(runFleetCron(job)); return; } // T35l (#1170): its own invocation, so its own 50 calls
    if (controller?.cron === SOLO_CRON) { ctx.waitUntil(runSoloCron(job)); return; } // T135 (#1291): the same reason
    ctx.waitUntil(endClosing(job).then((spent) => runTickCron({ ...job, spent })).then(() => runStepsCron(job)).then(() => countInstalls(job))); // T157 (#1357) first, T92q (#1048), T98g (#1090): together they fit in the calls of one invocation
  },
};
