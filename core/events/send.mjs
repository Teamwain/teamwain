// core/events/send.mjs — signs one event and sends it to the project's own dashboard (T94c #904). A second, best-effort channel: it only ANNOUNCES, who may approve is still decided by the approval workflows.
//   <timestampHeader>: <unix seconds>   <signatureHeader>: sha256=<hex HMAC-SHA256(secret, timestamp + "." + body)>
// One attempt (a second one only for a receiver that refuses the body: without `attention`, which an older strict receiver does not know), one time limit for both, no redirects, never throws. The log says the kind and the outcome only: an event may carry the one-time codes of the approval buttons, and an error or an answer
// of the server may repeat them, so neither the text of an error nor the answer is ever read into a log or a result.
import { createHmac } from 'node:crypto';
import { eventsProblem, readEvents } from './config.mjs';
import { approvalDoneEvent, approvalRequestEvent, messageEvent, sourceOf } from './build.mjs';

/** Long enough for a cold start of a serverless receiver (about 9 s measured upstream). */
export const TIMEOUT_MS = 12_000;
export const MAX_BODY_BYTES = 8 * 1024;
/** Answers that say "I do not understand this body"; a wrong signature (401, 403) is not one of them. */
const BODY_REFUSED = [400, 422];

export const signBody = (secret, timestamp, body) => `sha256=${createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')}`;

/** stderr: the stdout of a task may be a document. */
const toStderr = (line) => console.error(line);

/**
 * `build({ config, env, now })` makes the event only when the output is on.
 * @returns {Promise<'sent'|'skipped'|'failed'|'refused'>} skipped = off, no secret or nothing to say; refused = bad settings, a redirect or HTTP 4xx; failed = network, time limit, HTTP 5xx
 */
export async function sendEvent(build, { config, env = process.env, fetchImpl = fetch, now = Date.now, log = toStderr, timeoutMs = TIMEOUT_MS } = {}) {
  let kind = 'event';
  try {
    const events = readEvents({ config, env });
    if (!events) return 'skipped';
    const problem = eventsProblem(events);
    if (problem) { log(`events: nothing sent, events.${problem} is not usable (teamwain doctor)`); return 'refused'; }
    const secret = String(env?.[events.secretEnv] ?? '').trim();
    if (!secret) return 'skipped';
    const at = now();
    const event = build({ config: events.project, env, now: at });
    if (!event) return 'skipped';
    kind = event.kind;
    const ts = Math.floor(at / 1000);
    const { attention, ...known } = event;
    const [body, older] = [event, known].map((e) => JSON.stringify({ v: 1, ts, source: sourceOf(env), ...e }));
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) { log(`events: ${kind} not sent (too large)`); return 'refused'; }
    const signal = AbortSignal.timeout(timeoutMs);
    const post = (b) => fetchImpl(events.url, { method: 'POST', headers: { 'Content-Type': 'application/json', [events.timestampHeader]: String(ts), [events.signatureHeader]: signBody(secret, ts, b) }, body: b, redirect: 'manual', signal });
    let res = await post(body);
    if (attention && BODY_REFUSED.includes(res.status)) res = await post(older);
    if (res.ok) return 'sent';
    log(`events: ${kind} not stored (HTTP ${Number(res.status) || '?'})`);
    return res.status >= 300 && res.status < 500 ? 'refused' : 'failed';
  } catch (err) {
    log(`events: ${kind} not delivered (${err?.name === 'TimeoutError' ? 'time limit' : 'error'})`);
    return 'failed';
  }
}

/** A message a notify adapter handled (`text` already redacted by it). */
export const announceMessage = (msg, opts) => sendEvent((ctx) => messageEvent(msg, ctx), opts);
/** An approval request that WAS delivered; `issuedAt` = unix seconds of its issue. */
export const announceRequest = (request, issuedAt, opts) => sendEvent((ctx) => approvalRequestEvent(request, { ...ctx, issuedAt }), opts);
/** A request that was settled on GitHub; `nonce` = the code of the tapped button. Call it only after the result was written (a refused tap leaves the request open). */
export const announceDone = (tap, opts) => sendEvent(() => approvalDoneEvent(tap), opts);
