// sessions-github-events: pure planning of the GitHub REST calls that start an AI session by an EVENT (label / comment). No network, no token.
import { emit } from '#core/protocol/tokens.mjs';
export const DEFAULT_LABELS = { implementator: emit('label.pripraveno'), opravar: 'needs-fix' };
export const DEFAULT_JULES_LABEL = 'jules';
/** T45h1: Google Jules takes no new work since 11 Nov 2026 and shuts down on 31 Dec 2026 (https://antigravity.google/docs/migration/jules/): its label would start nothing. */
export const JULES_ENDED = 'jules-ended';
/** Readable text of an `unsupported` code for the Dispatcher lines and the ledger; a code without an entry is shown as it is. */
export const UNSUPPORTED_TEXT = Object.freeze({ [JULES_ENDED]: `${JULES_ENDED}: Google Jules has ended and starts nothing - give the work to another AI` });
export const PROVIDERS = ['claude', 'codex', 'gemini', 'copilot'];
const ROLE_RE = /^[a-z][a-z0-9-]{0,39}$/;
const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9:._ -]{0,49}$/;

/**
 * planTrigger({ provider, role, target: { repo: 'owner/name', number, labels?: string[] }, options }) ->
 *   { calls: [{ method, path, body? }] } | { relay: { origin, issue } } | { unsupported: string } | { error: string }
 * `target.labels` = labels already on the issue (an event arises only when a label is ADDED, so an existing one is removed first).
 */
export function planTrigger({ provider, role, target, options = {} } = {}) {
  if (!PROVIDERS.includes(provider)) return { error: 'unknown provider' };
  if (typeof role !== 'string' || !ROLE_RE.test(role)) return { error: 'invalid role' };
  const n = target?.number;
  if (!Number.isInteger(n) || n < 1 || !/^[\w.-]+\/[\w.-]+$/.test(String(target?.repo))) return { error: 'invalid target' };
  const base = `repos/${target.repo}/issues/${n}`;
  const labelCall = (label) => {
    if (typeof label !== 'string' || !LABEL_RE.test(label)) return { error: 'invalid label' };
    const calls = [];
    if ((target.labels ?? []).includes(label)) calls.push({ method: 'DELETE', path: `${base}/labels/${encodeURIComponent(label)}` });
    calls.push({ method: 'POST', path: `${base}/labels`, body: { labels: [label] } });
    return { calls };
  };
  if (provider === 'claude') return labelCall({ ...DEFAULT_LABELS, ...options.labels }[role]);
  if (provider === 'gemini') return { unsupported: JULES_ENDED }; // T45h1: old settings (`jules.label`) still load, no GitHub call is planned
  if (provider === 'codex') {
    const text = options.codex?.prompts?.[role];
    if (typeof text !== 'string' || text === '' || text.length > 500) return { error: 'missing codex prompt for role' };
    return { calls: [{ method: 'POST', path: `${base}/comments`, body: { body: `@codex ${text}` } }] };
  }
  // copilot: assigning an issue needs a USER token; with `options.copilot.relay` (Worker origin, T71e1/T71e2) the adapter asks the relay (OIDC), pure data here
  if (options.copilot?.relay) return { relay: { origin: options.copilot.relay, issue: n } };
  return { unsupported: 'needs-user-token' };
}
