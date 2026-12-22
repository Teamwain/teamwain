// sessions-codex: starts an agent session in OpenAI Codex. Same contract as sessions-claude-routines (core/adapters/contract.mjs, SESSIONS_FUNCTIONS); the Dispatcher cannot tell the difference.
//   `fire({ routine, payload, probe? }) -> { fired, http?, outcome?, retryAfterTs?, error? }`, never throws. `routine` = a ROLE name; `payload` = `#N` or `#N kod:<32 hex>`.
//   mode `action` (default): dispatches the project's caller workflow `codex-session.yml` (autonomous, draft PR). mode `mention`: an `@codex` comment (EXPERIMENTAL, see docs/adaptery.md).
// The dispatch token comes ONLY from the environment variable named in the config. A contract probe never reads the environment and never uses the network.
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { dispatchWorkflow, mentionCodex, parsePayload, redact } from './lib/fire.mjs';
import { ROLE_RE, TOKEN_RE } from './lib/constants.mjs';
import { readOptions } from './lib/options.mjs';
import { serialPlan } from './lib/serial.mjs';
// T29 (#469): the public surface for the doctor (`authFindings`) and the Dispatcher (`serialPlan`) - ChatGPT login kept in a secret; called by core/doctor (checkCodexAuthOnline) and, as the adapter method `serialPlan`, by core/dispatch (T29b).
export { authFindings } from './lib/auth-secret.mjs';
export { serialPlan };

export function createSessionsCodex({ config, env, fetchImpl, clock } = {}) {
  return {
    kind: 'sessions',
    name: 'codex',
    redact,
    /** T29b: optional hook of the Dispatcher (core/dispatch/dispatcher-tick.mjs): `(running) => { allowed, reason, key }`; with auth in a secret only ONE session may run. */
    serialPlan: (running) => serialPlan(config, running),
    async fire({ routine, payload, probe = false } = {}, callCtx = {}) {
      if (typeof payload !== 'string' || !SESSIONS_PAYLOAD_RE.test(payload)) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (probe) return { fired: false, reason: 'probe' };
      const target = parsePayload(payload);
      if (!target) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (typeof routine !== 'string' || !ROLE_RE.test(routine)) return { fired: false, error: 'invalid role' };
      const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
      let options;
      try { options = readOptions(ctx); } catch (e) { return { fired: false, error: redact(e.message) }; }
      // a one-time reviewer code must never be written into a public issue comment
      if (options.mode === 'mention' && target.kod) return { fired: false, error: 'mode "mention" cannot carry a reviewer code (use mode "action")' };
      const source = ctx.env ?? process.env;
      const token = String(source?.[options.dispatchTokenEnv] ?? '').trim();
      if (!token) return { fired: false, error: `missing environment variable: ${options.dispatchTokenEnv}` };
      if (!TOKEN_RE.test(token)) return { fired: false, error: `${options.dispatchTokenEnv} does not look like a GitHub token` };
      const run = options.mode === 'mention' ? mentionCodex : dispatchWorkflow;
      return run({ options, role: routine, target, token, fetchImpl, now: clock ? new Date(clock()) : new Date() });
    },
  };
}

export default createSessionsCodex();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['sessions-codex']). */
export const create = (config) => createSessionsCodex({ config });
