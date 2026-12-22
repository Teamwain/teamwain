// sessions-github-copilot: starts an agent session of the GitHub Copilot cloud agent by assigning the issue to it. Same contract as the other sessions adapters
// (core/adapters/contract.mjs, SESSIONS_FUNCTIONS); the Dispatcher cannot tell the difference.
//   `fire({ routine, payload, probe? }) -> { fired, http?, outcome?, retryAfterTs?, error? }`, never throws. `routine` = a ROLE name; `payload` = `#N`.
// The token (a USER token: fine-grained PAT or GitHub App user-to-server, never an installation token) comes ONLY from the environment variable named in the config.
// A contract probe never reads the environment and never uses the network.
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { assignCopilot, parsePayload, redact } from './lib/fire.mjs';
import { ROLE_RE, TOKEN_RE } from './lib/constants.mjs';
import { buildInstructions } from './lib/instructions.mjs';
import { readOptions } from './lib/options.mjs';

export function createSessionsGithubCopilot({ config, env, fetchImpl, clock, root } = {}) {
  return {
    kind: 'sessions',
    name: 'github-copilot',
    redact,
    async fire({ routine, payload, probe = false } = {}, callCtx = {}) {
      try {
        if (typeof payload !== 'string' || !SESSIONS_PAYLOAD_RE.test(payload)) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
        if (probe) return { fired: false, reason: 'probe' };
        const target = parsePayload(payload);
        if (!target) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
        if (typeof routine !== 'string' || !ROLE_RE.test(routine)) return { fired: false, error: 'invalid role' };
        // a one-time reviewer code must not travel in the instructions of a session whose log repository writers can read
        if (target.kod) return { fired: false, error: 'github-copilot cannot carry a reviewer code (use another sessions adapter for that role)' };
        const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
        let options;
        try { options = readOptions(ctx); } catch (e) { return { fired: false, error: redact(e.message) }; }
        const token = String((ctx.env ?? process.env)?.[options.assignTokenEnv] ?? '').trim();
        if (!token) return { fired: false, error: `missing environment variable: ${options.assignTokenEnv}` };
        if (!TOKEN_RE.test(token)) return { fired: false, error: `${options.assignTokenEnv} does not look like a GitHub token` };
        const ins = buildInstructions({ root: ctx.root ?? root, role: routine, n: target.n });
        if (!ins.ok) return { fired: false, error: redact(ins.error) };
        return await assignCopilot({ options, role: routine, target, token, instructions: ins.text, fetchImpl, now: clock ? new Date(clock()) : new Date() });
      } catch (e) { return { fired: false, error: redact(String(e?.message ?? e)).slice(0, 120) }; }
    },
  };
}

export default createSessionsGithubCopilot();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['sessions-github-copilot']). */
export const create = (config) => createSessionsGithubCopilot({ config });
