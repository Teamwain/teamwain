// worker/src/index.mjs — entry of the Cloudflare Worker of the install wizard (T28d, #468); setup and deploy: worker/README.md.
// Bindings (wrangler.toml): SESSIONS (KV, encrypted sessions), RATE_LIMIT (rate limiting). Secrets via `wrangler secret put` only.
import { createApp } from './app.mjs';
import { runTickCron } from './tick-cron.mjs';

const limiter = (binding) => async (key) => {
  // no binding = the limit cannot be enforced: refuse instead of running unlimited (fail closed)
  if (!binding?.limit) return false;
  const { success } = await binding.limit({ key });
  return success === true;
};

export default {
  async fetch(request, env) {
    const app = createApp({
      fetch: (...a) => fetch(...a),
      kv: env.SESSIONS,
      limits: { general: limiter(env.RATE_LIMIT) },
      sink: console,
    });
    return app(request, env);
  },
  // T69g (#655): Cron Trigger (wrangler.toml [triggers]); default mode is shadow = log only
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(runTickCron({ fetch: (...a) => fetch(...a), kv: env.SESSIONS, env, now: Date.now(), sink: console }));
  },
};
