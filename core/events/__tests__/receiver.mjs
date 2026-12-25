// Test double of a strict receiver: the rules a dashboard may apply to an event (own wording, no foreign code). `accept(call, o)` returns the event or throws with the first broken rule.
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';

const plain = (s, max) => typeof s === 'string' && s.length >= 1 && s.length <= max && ![...s].some((c) => c !== '\n' && c !== '\t' && /\p{Cc}/u.test(c)) && Buffer.from(s, 'utf8').toString('utf8') === s;
const code = (s) => /^[\w-]{22}$/.test(s);
const sha = (s) => /^[0-9a-f]{40}$/.test(s);
const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const prs = (l) => Array.isArray(l) && l.length <= 10 && l.every((n) => int(n, 1, 9_999_999));
const oneOf = (...l) => (v) => l.includes(v);

const ENVELOPE = { v: (v) => v === 1, ts: (v) => int(v, 1e9, 9_999_999_999), source: oneOf('ci', 'dispatcher') };
/** T94o (#970): a receiver from before the field (`older`) refuses it as any other unknown one. */
const ATTENTION = { attention: oneOf('alarm', 'waiting', 'info') };
const KINDS = {
  message: {
    kind: () => true, at: (s) => new Date(s).toISOString() === s, workflow: (s) => /^[a-z0-9._-]{1,64}$/.test(s), verdict: oneOf('ok', 'warn', 'alarm', 'info'), text: (s) => plain(s, 500),
    runUrl: (u) => u === null || (u.length <= 120 && /^https:\/\/github\.com\/acme\/demo\/actions\/runs\/\d{1,15}$/.test(u)), refs: prs,
  },
  'approval-request': {
    kind: () => true, type: oneOf('b', 'wf', 'nf', 'mr'), prs, sha, issuedAt: (v) => int(v, 1e9, 9_999_999_999), summary: (s) => plain(s, 200),
    nonces: (n, e) => code(n.approve) && (e.type === 'wf' ? Object.keys(n).length === 1 : code(n.reject) && n.reject !== n.approve && Object.keys(n).length === 2),
  },
  'approval-done': { kind: () => true, type: oneOf('b', 'wf', 'nf', 'mr'), nonce: code },
};
/** Fields that only one type of request has. */
const extra = (e) => (e.kind !== 'approval-request' ? {} : {
  ...(e.type === 'nf' ? { functions: (l) => l.length >= 1 && l.length <= 20 && l.every((f) => /^\w{1,63}$/.test(f)) && new Set(l).size === l.length } : {}),
  ...(e.type === 'mr' ? { version: (v) => /^\d+(\.\d+){1,2}$/.test(v), tag: (t) => /^[\w./+-]{1,60}$/.test(t), platforms: (l) => l.length >= 1 && l.every(oneOf('android', 'ios')) } : {}),
  ...(e.type === 'b' ? { heads: (h) => Object.keys(h).length <= 10 && Object.entries(h).every(([n, s]) => /^[1-9]\d{0,6}$/.test(n) && sha(s)) } : {}),
});

/** @param call { url, init } as `fetch` got it */
export function accept({ init }, { secret, nowMs, timestampHeader = 'X-Teamwain-Timestamp', signatureHeader = 'X-Teamwain-Signature', older = false }) {
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.ok(Buffer.byteLength(init.body) <= 8192, 'size');
  const ts = init.headers[timestampHeader];
  assert.match(ts, /^\d{9,11}$/);
  // The signature is computed here from its definition, not with the code under test.
  const expected = createHmac('sha256', secret).update(Buffer.concat([Buffer.from(ts), Buffer.from('.'), Buffer.from(init.body)])).digest('hex');
  assert.equal(createHash('sha256').update(String(init.headers[signatureHeader])).digest('hex'), createHash('sha256').update(`sha256=${expected}`).digest('hex'), 'signature');
  assert.ok(Math.abs(nowMs / 1000 - Number(ts)) <= 300, 'time window');
  const event = JSON.parse(init.body);
  assert.equal(event.ts, Number(ts), 'the time in the body = the signed time');
  const rules = { ...ENVELOPE, ...(older ? {} : ATTENTION), ...KINDS[event.kind], ...extra(event) };
  for (const k of Object.keys(event)) assert.ok(Object.hasOwn(rules, k), `unknown field ${k}`);
  for (const [k, ok] of Object.entries(rules)) assert.ok(ok(event[k], event), `${event.kind}.${k}: ${JSON.stringify(event[k])}`);
  return event;
}
