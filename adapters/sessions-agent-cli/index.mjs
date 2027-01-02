// sessions-agent-cli: starts a session of a command-line agent (codex | opencode | gemini | aider | muse) by dispatching the project's caller workflow `agent-session.yml` (T5b, #159).
// Same contract as sessions-claude-routines / sessions-codex (core/adapters/contract.mjs): `fire({ routine, payload, probe? }) -> { fired, http?, outcome?, retryAfterTs?, error? }`, never throws.
// The dispatch itself is the one of sessions-codex mode `action` (same inputs issue / role / tier / kod, same result classes) - reused, not copied. The AGENT is not a dispatch input:
// it is fixed by the project config (rendered into the caller workflow), so a dispatch token cannot switch it. Only mode `action` exists (no `@mention` mode).
// The dispatch token comes ONLY from the environment variable named in the config. A contract probe never reads the environment and never uses the network.
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { dispatchWorkflow, parsePayload, redact } from '#adapters/sessions-codex/lib/fire.mjs';
import { ROLE_RE, TOKEN_RE } from './lib/constants.mjs';
import { readOptions } from './lib/options.mjs';
import { roleRefused, roleRefusedError } from './lib/planned.mjs';

export function createSessionsAgentCli({ config, env, fetchImpl, clock } = {}) {
  return {
    kind: 'sessions',
    name: 'agent-cli',
    redact,
    async fire({ routine, payload, probe = false } = {}, callCtx = {}) {
      if (typeof payload !== 'string' || !SESSIONS_PAYLOAD_RE.test(payload)) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (probe) return { fired: false, reason: 'probe' };
      const target = parsePayload(payload);
      if (!target) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (typeof routine !== 'string' || !ROLE_RE.test(routine)) return { fired: false, error: 'invalid role' };
      const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
      let options;
      try { options = readOptions(ctx); } catch (e) { return { fired: false, error: redact(e.message) }; }
      if (roleRefused({ agent: options.agent, role: routine, kod: target.kod })) return { fired: false, error: roleRefusedError(options.agent, ctx.config).message };
      const source = ctx.env ?? process.env;
      const token = String(source?.[options.dispatchTokenEnv] ?? '').trim();
      if (!token) return { fired: false, error: `missing environment variable: ${options.dispatchTokenEnv}` };
      if (!TOKEN_RE.test(token)) return { fired: false, error: `${options.dispatchTokenEnv} does not look like a GitHub token` };
      return dispatchWorkflow({ options, role: routine, target, token, fetchImpl, now: clock ? new Date(clock()) : new Date() });
    },
  };
}

export default createSessionsAgentCli();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['sessions-agent-cli']). */
export const create = (config) => createSessionsAgentCli({ config });
