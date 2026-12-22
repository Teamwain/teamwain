// sessions-claude-routines: starts an agent session through the Claude Routines API (/fire). Port of upstream routine-fire.mjs, see lib/fire.mjs and docs/rozhodnuti/T2l1a-spousteni.md.
// Contract: `fire({ routine, payload, probe? }, ctx?) -> { fired, id?, url?, http?, outcome?, retryAfterTs?, error? }` (core/adapters/contract.mjs, SESSIONS_FUNCTIONS); never throws.
//   `routine` = a ROLE name (adapterOptions['sessions-claude-routines'].routines key); the routine id and the token come ONLY from the environment under the names in the config.
//   `payload` = `#N` or `#N kod:<32 hex>`; any other shape is refused before a request. `outcome` = ledger result (`ceka` | `nezname` | `chyba`), `http` 0 = network / timeout.
// A contract probe (`probe: true`) never reads the environment and never contacts the network.
import { SESSIONS_PAYLOAD_RE } from '#core/adapters/contract.mjs';
import { fireRoutine, parsePayload, redact } from './lib/fire.mjs';
import { readOptions, readRoutineSecret } from './lib/options.mjs';

export function createSessionsClaudeRoutines({ config, env, fetchImpl, clock } = {}) {
  return {
    kind: 'sessions',
    name: 'claude-routines',
    redact,
    async fire({ routine, payload, probe = false } = {}, callCtx = {}) {
      if (typeof payload !== 'string' || !SESSIONS_PAYLOAD_RE.test(payload)) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      if (probe) return { fired: false, reason: 'probe' };
      const target = parsePayload(payload);
      if (!target) return { fired: false, error: 'payload must be #N or #N kod:<32 hex>' };
      const ctx = { ...callCtx, config: callCtx.config ?? config, env: callCtx.env ?? env };
      let options;
      try { options = readOptions(ctx); } catch (e) { return { fired: false, error: redact(e.message) }; }
      if (callCtx.role !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(String(callCtx.role))) return { fired: false, error: 'role must be a short lower-case word' }; // T28b: nothing is sent
      const secret = readRoutineSecret(options, routine, ctx.env ?? process.env);
      if (secret.error) return { fired: false, error: secret.error };
      const r = await fireRoutine({ id: secret.id, token: secret.token, n: target.n, kod: target.kod, role: callCtx.role, fetchImpl, now: clock ? new Date(clock()) : new Date() });
      return {
        fired: r.vysledek === 'ceka', started: r.vysledek === 'ceka', http: r.http, outcome: r.vysledek,
        ...(r.sessionId ? { id: r.sessionId } : {}), ...(r.sessionUrl ? { url: r.sessionUrl } : {}),
        ...(r.retryAfterTs ? { retryAfterTs: r.retryAfterTs } : {}), ...(r.error ? { error: r.error } : {}),
      };
    },
  };
}

export default createSessionsClaudeRoutines();
/** Loader hook (core/adapters/load.mjs): the adapter bound to the project config (adapterOptions['sessions-claude-routines']). */
export const create = (config) => createSessionsClaudeRoutines({ config });
