// core/ui/ai-limit.mjs — the "AI" card of `status.json` (T12d, #268): the state of the limit from the dispatch ledger, a human sentence and the link to the usage page.
// PUBLIC document: only the state id, a time, two sentences and one plain https link. Nothing from the ledger line (no key, no session, no error text) is copied.
import { aiLimitState, readLedger } from '#core/dispatch/dispatch-ledger.mjs';
import { ledgerFile } from '#core/dispatch/ledger-path.mjs';
import { humanAiLimit } from '#core/human/ai-limit.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { httpsUrl } from './status.mjs';

export const AI_STATES = Object.freeze(['running', 'resting', 'token', 'unknown']);
/** Page of the person's own plan usage / limits (official; no limit or price is written here: the page shows the real ones). */
export const AI_LIMITS_URL = 'https://claude.ai/settings/usage';
/** Caller workflow of the Dispatcher tick in the project (templates/workflows/dispatch-tick.yml) — where a person sees the real state of the AI. */
export const DISPATCH_WORKFLOW = 'dispatch-tick.yml';
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** Pure part: the document `ai` from a state (tests, and the writer below). */
export function aiCard(ai, repo) {
  const actions = ai.state === 'unknown' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo)) ? { actionsUrl: `https://github.com/${repo}/actions/workflows/${DISPATCH_WORKFLOW}` } : {};
  return { ...actions, state: ai.state, resumeAt: ai.resumeAt ?? null, text: Object.fromEntries(LANGUAGES.map((l) => [l, { text: humanAiLimit(ai, l).text }])), url: AI_LIMITS_URL };
}

/** `null` when the project does not start sessions through Routines (no AI limit to show); a missing / unreadable / empty ledger = no evidence = `unknown` (never a false "running", T12d2 #305). */
export function buildAi({ profile, config, root, now = new Date() }) {
  if (profile.sessions !== 'claude-routines') return null;
  let entries = [];
  try { entries = readLedger(ledgerFile(config, root)); } catch { /* no ledger yet / not readable: no evidence, the card says "unknown" */ }
  return aiCard(aiLimitState(entries, { now }), profile.repo);
}

/** Problems of `s.ai` (optional: an older document without it stays valid; `null` = no card). @returns {string[]} */
export function aiProblems(s) {
  if (!('ai' in s) || s.ai === null) return [];
  const a = s.ai;
  const out = only(a, ['state', 'resumeAt', 'text', 'url', 'actionsUrl']);
  if (out[0] === 'not an object') return out;
  if (!AI_STATES.includes(a.state)) out.push(`ai.state: one of ${AI_STATES.join('|')}`);
  if (a.resumeAt !== null && (typeof a.resumeAt !== 'string' || Number.isNaN(Date.parse(a.resumeAt)))) out.push('ai.resumeAt: ISO time or null');
  if (httpsUrl(a.url) === null) out.push('ai.url: https URL');
  if ('actionsUrl' in a && httpsUrl(a.actionsUrl) === null) out.push('ai.actionsUrl: https URL');
  out.push(...only(a.text, LANGUAGES));
  for (const l of LANGUAGES) {
    out.push(...only(a.text?.[l], ['text']).map((p) => `ai.text.${l}: ${p}`));
    if (typeof a.text?.[l]?.text !== 'string' || !a.text[l].text || a.text[l].text.length > 600) out.push(`ai.text.${l}.text: text required`);
  }
  return out;
}
