// core/events/build.mjs — the bodies of the three signed events (T94c #904), without the envelope that `sendEvent` adds. Pure.
//   message          = one message for people (already redacted by its adapter);
//   approval-request = a delivered request with the one-time codes of its buttons (`nonces`) - pass it straight to `sendEvent`, never log or return it;
//   approval-done    = the code of the tapped button, so that the receiver closes the request.
// Every event says what it wants from a person (`attention`, core/messages/attention.mjs). The receiver may refuse an unknown field, so a field without a value is left out (and see `sendEvent`).
import { redactSecrets } from '#core/redact/index.mjs';
import { pickLanguage, translator } from '#core/i18n/index.mjs';
import { attentionOf } from '#core/messages/attention.mjs';

export const TEXT_MAX = 500;
export const SUMMARY_MAX = 200;
export const MAX_REFS = 10;
/** Kind of approval in the core -> `type` of the event. */
export const EVENT_TYPES = Object.freeze({ b: 'b', workflows: 'wf', newfn: 'nf', release: 'mr' });
export const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const RUN_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/actions\/runs\/[0-9]{1,15}$/;
// Control characters except the newline and the tab.
const CONTROL_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;
const VERDICTS = [['✅', 'ok'], ['🟡', 'warn'], ['🔴', 'alarm']];
const LEVEL_VERDICT = { warn: 'warn', error: 'alarm' };

/** Who sends: a GitHub workflow or the Dispatcher on a server. */
export const sourceOf = (env) => (env?.GITHUB_ACTIONS === 'true' ? 'ci' : 'dispatcher');

/** Redacted, without control characters, at most `max` UTF-16 units; an emoji is never cut in half. */
export function cleanText(text, max) {
  const s = redactSecrets(text).replace(/\r\n?/g, '\n').replace(CONTROL_RE, ' ').trim();
  const cut = s.slice(0, max);
  return (s.length > max && /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut).trim();
}

/** The mark of the first line (after an optional `[DRY-RUN…]` line) decides, else the level of the message. */
function verdictOf(text, level) {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = (lines[0]?.startsWith('[DRY-RUN') ? lines[1] : lines[0]) ?? '';
  return VERDICTS.find(([mark]) => first.startsWith(mark))?.[1] ?? LEVEL_VERDICT[level] ?? 'info';
}

const refsOf = (text) => [...new Set([...text.matchAll(/(?<![\w/#])#([1-9]\d{0,6})\b/g)].map((m) => Number(m[1])))].slice(0, MAX_REFS);

function workflowOf(env) {
  const file = /\/\.github\/workflows\/([^/@]+)@/.exec(String(env?.GITHUB_WORKFLOW_REF ?? ''))?.[1] ?? '';
  return /^[a-z0-9._-]{1,64}$/.test(file) ? file : sourceOf(env);
}

function runUrlOf(env) {
  const url = `${env?.GITHUB_SERVER_URL ?? 'https://github.com'}/${env?.GITHUB_REPOSITORY ?? ''}/actions/runs/${env?.GITHUB_RUN_ID ?? ''}`;
  return RUN_URL_RE.test(url) ? url : null;
}

/** @returns the event, or null when nothing is left of the text. */
export function messageEvent({ text, level, attention }, { env = process.env, now = Date.now() } = {}) {
  const clean = cleanText(text, TEXT_MAX);
  if (!clean) return null;
  return { kind: 'message', at: new Date(now).toISOString(), workflow: workflowOf(env), verdict: verdictOf(clean, level), attention: attentionOf({ text, level, attention }), text: clean, runUrl: runUrlOf(env), refs: refsOf(String(text)) };
}

/**
 * `request` = ApprovalDelivery (core/adapters/contract.mjs). `sha`: the PR head for a workflow change, the sha of the request for new functions and for a version of the mobile app, the commit of the run (GITHUB_SHA) for a list of risk B.
 * @returns the event, or null when the request has no valid sha or codes (the receiver would refuse it).
 */
export function approvalRequestEvent(request, { env = process.env, config, issuedAt }) {
  const type = EVENT_TYPES[request?.kind];
  const items = request?.items ?? [];
  const sha = ['nf', 'mr'].includes(type) ? request.sha : type === 'wf' ? items[0]?.sha : env?.GITHUB_SHA;
  const { approve, reject } = request?.tokens ?? {};
  if (!type || !SHA_RE.test(String(sha ?? '')) || !NONCE_RE.test(String(approve ?? '')) || (type !== 'wf' && !NONCE_RE.test(String(reject ?? '')))) return null;
  const tr = translator(pickLanguage({ config }));
  const prs = items.map((it) => it.n).slice(0, MAX_REFS);
  const summary = { b: () => tr('events.summary.b', { prs: prs.map((n) => `#${n}`).join(', ') }), wf: () => tr('events.summary.wf', { n: prs[0] }), nf: () => tr('events.summary.nf', { count: request.names.length, names: request.names.join(', ') }),
    mr: () => tr('events.summary.mr', { version: request.version, platforms: request.platforms.map((p) => tr(`mobile.name.${p}`)).join(' + ') }) }[type]();
  return {
    kind: 'approval-request', attention: 'waiting', type, prs, sha,
    nonces: type === 'wf' ? { approve } : { approve, reject },
    ...(type === 'nf' ? { functions: [...request.names] } : {}),
    ...(type === 'mr' ? { version: request.version, tag: request.tag, platforms: [...request.platforms] } : {}),
    ...(type === 'b' ? { heads: Object.fromEntries(items.map((it) => [String(it.n), it.sha])) } : {}),
    issuedAt, summary: cleanText(summary, SUMMARY_MAX),
  };
}

/** @returns the event, or null for an unknown kind or a value that is not a button code. */
export function approvalDoneEvent({ kind, nonce }) {
  const type = EVENT_TYPES[kind];
  return type && NONCE_RE.test(String(nonce ?? '')) ? { kind: 'approval-done', attention: 'info', type, nonce } : null;
}
