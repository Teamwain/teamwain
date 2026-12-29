// T94c (#904): the signed event output. No network: `fetch` is injected.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseProjectConfig } from '#core/config/index.mjs';
import { TIMEOUT_MS, announceDone, announceMessage, announceRequest } from '../send.mjs';
import { cleanText, messageEvent } from '../build.mjs';
import { eventsProblem, readEvents } from '../config.mjs';
import { accept } from './receiver.mjs';

const SECRET = 'test-signing-value-0123456789';
const APPROVE = 'A'.repeat(22), REJECT = 'R'.repeat(22);
const SHA = 'a'.repeat(40), HEAD = 'b'.repeat(40);
const NOW = Date.parse('2026-12-23T08:00:00.500Z');
const ISSUED = Math.floor(NOW / 1000) - 2;
const ENV = {
  FACTORY_EVENT_HMAC: SECRET, GITHUB_ACTIONS: 'true', GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'acme/demo', GITHUB_RUN_ID: '55', GITHUB_SHA: SHA,
  GITHUB_WORKFLOW_REF: 'acme/demo/.github/workflows/captain.yml@refs/heads/main',
};
const config = (events, over = {}) => parseProjectConfig({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en' }, ...(events ? { events } : {}), ...over });
const ON = config({ url: 'https://dash.example.test/ingest' });
const B = { kind: 'b', items: [{ n: 7, sha: HEAD }, { n: 9, sha: SHA }], tokens: { approve: APPROVE, reject: REJECT } };
const WF = { kind: 'workflows', items: [{ n: 7, sha: HEAD }], tokens: { approve: APPROVE, reject: REJECT } }; // a workflow request has one button: a second code must not leave
const NF = { kind: 'newfn', names: ['one', 'two'], sha: HEAD, tokens: { approve: APPROVE, reject: REJECT } };

const MR = { kind: 'release', items: [], version: '1.4.3', tag: 'v1.4.3-rc1', sha: HEAD, platforms: ['android', 'ios'], tokens: { approve: APPROVE, reject: REJECT } };

/** Fake network + log; `answer` = a response or a function that may throw. */
function rig(answer = { ok: true, status: 204 }, over = {}) {
  const calls = [], lines = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return typeof answer === 'function' ? answer(init) : answer; };
  return { calls, lines, opts: { config: ON, env: ENV, fetchImpl, now: () => NOW, log: (l) => lines.push(l), ...over } };
}
const received = (r, o = {}) => accept(r.calls[0], { secret: SECRET, nowMs: NOW, ...o });

describe('what a strict receiver accepts', () => {
  test('message', async () => {
    const r = rig();
    assert.equal(await announceMessage({ level: 'warn', text: '🟡 Merge #7 and #9, again #7\u0007' }, r.opts), 'sent');
    assert.equal(r.calls[0].url, 'https://dash.example.test/ingest');
    assert.deepEqual(received(r), { v: 1, ts: Math.floor(NOW / 1000), source: 'ci', kind: 'message', at: '2026-12-23T08:00:00.500Z', workflow: 'captain.yml', verdict: 'warn', attention: 'waiting', text: '🟡 Merge #7 and #9, again #7', runUrl: 'https://github.com/acme/demo/actions/runs/55', refs: [7, 9] });
  });
  test('message of the Dispatcher on a server: no run, its own source', async () => {
    const r = rig(undefined, { env: { FACTORY_EVENT_HMAC: SECRET } });
    await announceMessage({ level: 'info', text: 'stage' }, r.opts);
    const e = received(r);
    assert.deepEqual([e.source, e.workflow, e.runUrl, e.verdict], ['dispatcher', 'dispatcher', null, 'info']);
  });
  test('approval requests of all four kinds and the tap', async () => {
    const want = {
      b: { prs: [7, 9], sha: SHA, nonces: { approve: APPROVE, reject: REJECT }, heads: { 7: HEAD, 9: SHA }, summary: 'Risk B: #7, #9' },
      wf: { prs: [7], sha: HEAD, nonces: { approve: APPROVE }, summary: '#7 changes a workflow' },
      nf: { prs: [], sha: HEAD, nonces: { approve: APPROVE, reject: REJECT }, functions: ['one', 'two'], summary: 'New functions (2): one, two' },
      mr: { prs: [], sha: HEAD, nonces: { approve: APPROVE, reject: REJECT }, version: '1.4.3', tag: 'v1.4.3-rc1', platforms: ['android', 'ios'], summary: 'Mobile app: build version 1.4.3 for Android + iPhone?' },
    };
    for (const [type, request] of Object.entries({ b: B, wf: WF, nf: NF, mr: MR })) {
      const r = rig();
      assert.equal(await announceRequest(request, ISSUED, r.opts), 'sent');
      const { v, ts, source, kind, ...rest } = received(r);
      assert.deepEqual(rest, { type, attention: 'waiting', issuedAt: ISSUED, ...want[type] });
      const d = rig();
      assert.equal(await announceDone({ kind: request.kind, nonce: APPROVE }, d.opts), 'sent');
      assert.deepEqual([received(d).type, received(d).nonce, received(d).attention], [type, APPROVE, 'info']);
    }
  });
  test('the receiver only needs other names of the headers', async () => {
    const headers = { timestampHeader: 'X-Dash-Timestamp', signatureHeader: 'X-Dash-Signature' };
    const r = rig(undefined, { config: config({ url: 'https://dash.example.test/', ...headers }) });
    await announceMessage({ text: 'x' }, r.opts);
    received(r, headers);
  });
  test('a long text with an emoji on the cut stays valid', () => {
    assert.equal(cleanText(`${'x'.repeat(499)}🟡 rest`, 500), 'x'.repeat(499));
    assert.equal(messageEvent({ text: ' \u0000 ' }, { env: ENV, now: NOW }), null);
  });
  test('a request the receiver would refuse is not sent', async () => {
    for (const [request, env] of [[B, { ...ENV, GITHUB_SHA: '' }], [{ ...WF, tokens: { approve: 'short' } }, ENV], [{ ...B, tokens: { approve: APPROVE } }, ENV], [{ kind: 'other', tokens: {} }, ENV]]) {
      const r = rig(undefined, { env });
      assert.equal(await announceRequest(request, ISSUED, r.opts), 'skipped');
      assert.equal(r.calls.length, 0);
    }
  });
});

describe('signature', () => {
  test('a changed body, time or secret does not pass; an old event is outside the window', async () => {
    const r = rig();
    await announceRequest(B, ISSUED, r.opts);
    const { url, init } = r.calls[0];
    const o = { secret: SECRET, nowMs: NOW };
    accept({ url, init }, o);
    assert.throws(() => accept({ init: { ...init, body: init.body.replace('"b"', '"c"') } }, o), /signature/);
    assert.throws(() => accept({ init: { ...init, headers: { ...init.headers, 'X-Teamwain-Timestamp': String(Math.floor(NOW / 1000) + 1) } } }, o), /signature/);
    assert.throws(() => accept({ init }, { ...o, secret: `${SECRET}x` }), /signature/);
    assert.throws(() => accept({ init }, { ...o, nowMs: NOW + 301_000 }), /time window/);
  });
});

describe('off, refused, failed', () => {
  test('no `events`, no secret or no readable project = nothing on the network and nothing in the log', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'teamwain-events-'));
    for (const over of [{ config: config() }, { env: { ...ENV, FACTORY_EVENT_HMAC: ' ' } }, { config: undefined, env: { ...ENV, TEAMWAIN_PROJECT_ROOT: empty } }]) {
      const r = rig(undefined, over);
      assert.equal(await announceMessage({ text: 'x' }, r.opts), 'skipped');
      assert.deepEqual([r.calls.length, r.lines], [0, []]);
    }
  });
  test('an absent `events` stays absent and the defaults live in one place', () => {
    assert.equal('events' in config(), false);
    const { project, ...e } = readEvents({ config: ON });
    assert.deepEqual(e, { url: 'https://dash.example.test/ingest', secretEnv: 'FACTORY_EVENT_HMAC', timestampHeader: 'X-Teamwain-Timestamp', signatureHeader: 'X-Teamwain-Signature' });
    assert.throws(() => config({ url: 'https://x.test', secretEnv: 'a pasted value' }), /events\.secretEnv/);
  });
  test('an address that is not https (or carries credentials) is refused before the network', async () => {
    for (const url of ['http://dash.example.test/', 'https://u:p@dash.example.test/', 'nonsense', 'file:///etc/passwd']) {
      const r = rig(undefined, { config: config({ url }) });
      assert.equal(await announceRequest(B, ISSUED, r.opts), 'refused', url);
      assert.equal(r.calls.length, 0);
      assert.ok(!r.lines.join().includes(url));
    }
    assert.equal(eventsProblem({ ...readEvents({ config: ON }), signatureHeader: 'Host' }), 'headers');
  });
  test('one attempt (a refused body: one more without `attention`); a redirect is not followed; the outcome by the status', async () => {
    for (const [status, want] of [[301, 'refused'], [307, 'refused'], [400, 'refused'], [401, 'refused'], [500, 'failed'], [503, 'failed']]) {
      const r = rig({ ok: false, status, headers: new Headers({ location: 'https://elsewhere.example.test/' }) });
      assert.equal(await announceRequest(B, ISSUED, r.opts), want, String(status));
      assert.equal(r.calls.length, status === 400 ? 2 : 1);
      assert.equal(r.lines.length, 1);
      assert.equal(r.calls.at(-1).init.redirect, 'manual');
    }
  });
  test('a receiver that never answers is cut by the time limit', async () => {
    const r = rig((init) => new Promise((_, reject) => { const keep = setTimeout(() => {}, 5000); init.signal.addEventListener('abort', () => { clearTimeout(keep); reject(init.signal.reason); }); }), { timeoutMs: 20 });
    assert.equal(await announceMessage({ text: 'x' }, r.opts), 'failed');
    assert.match(r.lines[0], /time limit/);
  });
});

test('the button codes and the secret are in no log line, error or result, also when the network or the server repeats them', async () => {
  const leak = (init) => `${init.body} ${SECRET} ${APPROVE} ${REJECT}`;
  const answers = [
    (init) => { throw new Error(leak(init)); }, (init) => { throw Object.assign(new Error('x'), { name: leak(init) }); }, (init) => { throw leak(init); },
    ...[200, 302, 400, 500].map((status) => (init) => ({ ok: status === 200, status, statusText: leak(init), text: async () => leak(init), json: async () => ({ error: leak(init) }) })),
  ];
  const printed = [];
  const original = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(original)) console[k] = (...a) => printed.push(a.join(' '));
  try {
    for (const answer of answers) for (const request of [B, WF, NF]) printed.push(await announceRequest(request, ISSUED, { ...rig(answer).opts, log: undefined }));
  } finally { Object.assign(console, original); }
  assert.ok(printed.length > answers.length * 3, 'the default log was used');
  for (const s of [SECRET, APPROVE, REJECT]) assert.ok(!printed.join('\n').includes(s));
});

test('T94o: a receiver that refuses the unknown field still gets every event, signed again and within one time limit; the kind is a part of the signed body', async (t) => {
  const older = (init) => { try { accept({ init }, { secret: SECRET, nowMs: NOW, older: true }); return { ok: true, status: 204 }; } catch (err) { return { ok: false, status: /unknown field/.test(err.message) ? 422 : 401 }; } };
  const timeout = t.mock.method(AbortSignal, 'timeout');
  for (const send of [(o) => announceMessage({ text: '🔴 x' }, o), (o) => announceRequest(B, ISSUED, o), (o) => announceDone({ kind: 'b', nonce: APPROVE }, o)]) {
    const r = rig(older);
    assert.equal(await send(r.opts), 'sent');
    const [first, second] = r.calls.map((c) => JSON.parse(c.init.body));
    const { attention, ...rest } = first;
    assert.ok(attention);
    assert.deepEqual([second, r.calls.length, r.lines], [rest, 2, []]);
    assert.equal(r.calls[0].init.signal, r.calls[1].init.signal);
  }
  assert.equal(timeout.mock.callCount(), 3);
  const r = rig();
  await announceMessage({ text: '🔴 x' }, r.opts);
  assert.equal(received(r).attention, 'alarm');
  const { init } = r.calls[0];
  assert.throws(() => accept({ init: { ...init, body: init.body.replace('"alarm"', '"info"') } }, { secret: SECRET, nowMs: NOW }), /signature/);
});

test('approval-done: no code or an unknown kind = nothing on the network', async () => {
  for (const tap of [{ kind: 'b' }, { kind: 'b', nonce: 'short' }, { kind: 'other', nonce: APPROVE }]) {
    const r = rig();
    assert.equal(await announceDone(tap, r.opts), 'skipped');
    assert.equal(r.calls.length, 0);
  }
});

test('the default time limit is at most 12 s (a dead receiver must not hold the next message longer) and it is the one that is used', async (t) => {
  assert.ok(TIMEOUT_MS > 0 && TIMEOUT_MS <= 12_000, String(TIMEOUT_MS));
  const timeout = t.mock.method(AbortSignal, 'timeout');
  await announceMessage({ text: 'x' }, rig().opts);
  assert.deepEqual(timeout.mock.calls.map((c) => c.arguments), [[TIMEOUT_MS]]);
});
