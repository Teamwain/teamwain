// sessions-github-events: starts an AI session by writing an EVENT to GitHub (label / @codex comment) instead of calling a provider API with a token.
// Contract: `fire({ routine, payload, probe? }, ctx?) -> { fired, started?, outcome?, retryAfterTs?, error?, unsupported? }` (core/adapters/contract.mjs); never throws, never prints a secret.
//   The GitHub client is built lazily from the GitHub App token FILE the Dispatcher uses (env TEAMWAIN_DISPATCH_GITHUB_TOKEN_FILE, or the NAME in options.tokenFileEnv); `makeClient` is injectable for tests.
//   `kod:` in the payload is ignored (an event carries no reviewer code). A probe never reads a file or the network. Hourly cap: in-memory timestamps of this instance.
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { redactSecrets } from '#core/redact/index.mjs';
import { readGithubToken } from '#core/dispatch/dispatcher-io.mjs';
import { PATH_ENV } from '#core/dispatch/actions-config.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { planTrigger, UNSUPPORTED_TEXT } from './lib/triggers.mjs';
import { requestOidc, assignViaRelay } from './lib/relay.mjs';
import { readOptions, HOUR_MS } from './lib/options.mjs';

const MAX_ERR = 200;
const redact = (t) => redactSecrets(String(t ?? '')).slice(0, MAX_ERR);

function defaultMakeClient({ repo, env, tokenFileEnv }) {
  const file = env[tokenFileEnv ?? PATH_ENV.githubToken];
  if (!file) throw Object.assign(new Error('github-token-missing'), { missing: true });
  try { return ghClient({ token: readGithubToken(file), repo }); } catch { throw Object.assign(new Error('github-token-missing'), { missing: true }); }
}

export function createAdapter({ config, makeClient = defaultMakeClient, env = process.env, clock = Date.now, fetch = globalThis.fetch } = {}) {
  const sent = [];
  let client;
  return {
    kind: 'sessions',
    name: 'github-events',
    redact,
    async fire({ routine, payload, probe = false } = {}, callCtx = {}) {
      if (typeof payload !== 'string' || !SESSIONS_PAYLOAD_RE.test(payload)) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (probe) return { fired: false, reason: 'probe' };
      const cfg = callCtx.config ?? config;
      let options;
      try { options = readOptions(cfg); } catch (e) { return { fired: false, error: redact(e.message) }; }
      const repo = cfg?.project?.repo;
      const number = Number(/^#(\d+)/.exec(payload)[1]);
      const now = clock();
      while (sent.length && now - sent[0] >= HOUR_MS) sent.shift();
      if (sent.length >= options.maxPerHour) return { fired: false, outcome: 'nezname', retryAfterTs: new Date(sent[0] + HOUR_MS).toISOString() };
      const probePlan = planTrigger({ provider: options.provider, role: routine, target: { repo, number }, options });
      if (probePlan.error) return { fired: false, error: probePlan.error };
      if (probePlan.unsupported) return { fired: false, unsupported: probePlan.unsupported, error: UNSUPPORTED_TEXT[probePlan.unsupported] ?? probePlan.unsupported };
      if (probePlan.relay) { // T71e2: Copilot via the Worker relay; JWT stays in this scope, errors carry only fixed codes
        const { origin, issue } = probePlan.relay;
        const oidc = await requestOidc({ env: callCtx.env ?? env, fetch, audience: origin });
        if (oidc.error) return { fired: false, error: oidc.error };
        const res = await assignViaRelay({ origin, issue, jwt: oidc.jwt, fetch, clock });
        if (res.fired) sent.push(now);
        return res;
      }
      try {
        client ??= makeClient({ repo, env: callCtx.env ?? env, tokenFileEnv: options.tokenFileEnv });
        const issue = await client.call('GET', `/repos/${repo}/issues/${number}`);
        const labels = (issue?.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
        const plan = planTrigger({ provider: options.provider, role: routine, target: { repo, number, labels }, options });
        for (const c of plan.calls) await client.call(c.method, `/${c.path}`, c.body);
        sent.push(now);
        return { fired: true, started: true, outcome: 'ceka' };
      } catch (e) {
        if (e?.missing) return { fired: false, error: 'github-token-missing' };
        return { fired: false, outcome: 'chyba', error: redact(e?.message) };
      }
    },
  };
}

export default createAdapter();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config. */
export const create = (config) => createAdapter({ config });
