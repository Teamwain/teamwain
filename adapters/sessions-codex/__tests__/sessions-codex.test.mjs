// T3a: sessions-codex. No network: every HTTP call goes through an injected fake fetch; credentials are synthetic and assembled at run time (the secret scan reads the tree as text).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertSessionsAdapter, probeSessionsAdapter } from '#core/adapters/contract.mjs';
import { TIERS } from '#core/dispatch/model-tier.mjs';
import { createSessionsCodex, create } from '../index.mjs';
import { TIERS as ADAPTER_TIERS } from '../lib/constants.mjs';
import { mentionText, parsePayload, redact, retrySeconds } from '../lib/fire.mjs';
import { readOptions } from '../lib/options.mjs';

const GH = ['gh', 'p'].join('') + '_SYNTHETIC0123456789abcdefgh';
const PAT = ['github', 'pat'].join('_') + '_SYNTHETIC0123456789abcdef';
const OAI = ['sk', 'proj'].join('-') + '-SYNTHETIC0123456789abcdef';
const OAI2 = ['sk'].join('') + '-SYNTHETIC0123456789abcdefgh';
const KOD = '0123456789abcdef0123456789abcdef';
const NOW = new Date('2026-12-09T10:00:00Z');
const base = { mode: 'action', codexHome: '/var/lib/teamwain-codex/home', roleTiers: { 'recenzent-b': 'large', implementator: 'medium' } };
const cfg = (opts = {}) => ({ project: { repo: 'acme/app', defaultBranch: 'main' }, adapterOptions: { 'sessions-codex': { ...base, ...opts } } });
const env = { CODEX_DISPATCH_TOKEN: GH };
const mk = (fetchImpl, opts, e = env) => createSessionsCodex({ config: cfg(opts), env: e, fetchImpl, clock: () => NOW });
const res = (status, { json = {}, headers = {} } = {}) => async () => ({ status, json: async () => json, headers: new Map(Object.entries(headers)) });
const spy = (status = 204, extra) => { const seen = []; const f = async (url, init) => { seen.push({ url, init }); return res(status, extra)(); }; f.seen = seen; return f; };
const fire = (a, payload = '#7', routine = 'implementator') => a.fire({ routine, payload });

describe('contract', () => {
  test('passes the adapter and the probe contract; probe uses no network and no environment', async () => {
    const a = createSessionsCodex({ config: cfg(), env: new Proxy({}, { get() { throw new Error('env read in a probe'); } }), fetchImpl: () => { throw new Error('network in a probe'); } });
    assertSessionsAdapter(a, 'codex');
    await probeSessionsAdapter(a);
    assert.equal(create(cfg()).name, 'codex');
  });
  test('tiers are the dispatcher tiers', () => assert.deepEqual(ADAPTER_TIERS, [...TIERS]));
  test('payload: only #N / #N kod:<hex>, anything else is refused before a request', async () => {
    const f = spy();
    for (const p of ['7', '#0', '#7 ', 'run: x', `#7 kod:${KOD} x`, 7, null, undefined]) { const r = await mk(f).fire({ routine: 'implementator', payload: p }); assert.equal(r.fired, false, String(p)); assert.ok(r.error); }
    assert.equal(f.seen.length, 0);
    assert.deepEqual(parsePayload(`#7 kod:${KOD}`), { n: 7, kod: KOD });
  });
});

describe('mode action (workflow dispatch)', () => {
  test('204 = fired, outcome ceka; the request: default branch, inputs issue/role/tier/kod, token only in the header', async () => {
    const f = spy(204);
    const r = await fire(mk(f), `#7 kod:${KOD}`, 'recenzent-b');
    assert.deepEqual(r, { fired: true, started: true, http: 204, outcome: 'ceka' });
    const { url, init } = f.seen[0];
    assert.equal(url, 'https://api.github.com/repos/acme/app/actions/workflows/codex-session.yml/dispatches');
    assert.equal(init.method, 'POST');
    assert.deepEqual(JSON.parse(init.body), { ref: 'main', inputs: { issue: '7', role: 'recenzent-b', tier: 'large', kod: KOD } });
    assert.equal(init.headers.Authorization, `Bearer ${GH}`);
    assert.ok(!url.includes(GH) && !init.body.includes(GH));
  });
  test('a role without a tier mapping is `medium`; no code = empty kod', async () => {
    const f = spy(204);
    await fire(mk(f), '#9', 'revizor-zadani');
    assert.deepEqual(JSON.parse(f.seen[0].init.body).inputs, { issue: '9', role: 'revizor-zadani', tier: 'medium', kod: '' });
  });
  for (const [status, message] of [[401, 'Bad credentials'], [404, 'Not Found'], [422, 'Workflow does not have workflow_dispatch trigger'], [500, 'oops'], [503, 'down']]) {
    test(`${status} = not fired, outcome ${status >= 500 ? 'nezname' : 'chyba'} (as Routines), error redacted and short`, async () => {
      const r = await fire(mk(res(status, { json: { message: `${message} ${GH} ${OAI}` } })));
      assert.equal(r.fired, false); assert.equal(r.http, status); assert.equal(r.outcome, status >= 500 ? 'nezname' : 'chyba');
      assert.ok(!r.error.includes('SYNTHETIC') && r.error.length <= 120);
      assert.equal(r.retryAfterTs, undefined);
    });
  }
  test('429 with Retry-After -> retryAfterTs', async () => {
    const r = await fire(mk(res(429, { headers: { 'retry-after': '120' } })));
    assert.equal(r.fired, false); assert.equal(r.outcome, 'chyba'); assert.equal(r.retryAfterTs, '2026-12-09T10:02:00.000Z');
  });
  test('403 rate limit (x-ratelimit-remaining 0 + reset) -> retryAfterTs; plain 403 -> no retryAfterTs; 429 without header -> default', async () => {
    const reset = String(Math.floor(NOW.getTime() / 1000) + 600);
    assert.equal((await fire(mk(res(403, { headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset } })))).retryAfterTs, '2026-12-09T10:10:00.000Z');
    assert.equal((await fire(mk(res(403, { json: { message: 'Resource not accessible' } })))).retryAfterTs, undefined);
    assert.equal((await fire(mk(res(429)))).retryAfterTs, '2026-12-09T11:00:00.000Z');
    assert.equal(retrySeconds({ status: 200, headers: new Map() }, 0), null);
  });
  test('network error / throw -> http 0, nezname, never throws, token not in the error', async () => {
    const r = await fire(mk(async () => { throw new Error(`getaddrinfo failed for https://x/?t=${GH}`); }));
    assert.equal(r.fired, false); assert.equal(r.http, 0); assert.equal(r.outcome, 'nezname'); assert.ok(!r.error.includes('SYNTHETIC'));
  });
  test('timeout (abort) -> "timeout" (mocked timers, no real wait)', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = (url, init) => new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))));
    const p = createSessionsCodex({ config: cfg(), env, fetchImpl: f }).fire({ routine: 'implementator', payload: '#7' });
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(16000);
    const r = await p;
    assert.deepEqual([r.fired, r.http, r.error], [false, 0, 'timeout']);
  });
});

describe('mode mention (experimental)', () => {
  test('201 = fired with outcome nezname; fixed comment text with @codex, role and number only', async () => {
    const f = spy(201);
    const r = await fire(mk(f, { mode: 'mention' }), '#12', 'implementator');
    assert.deepEqual(r, { fired: true, started: true, http: 201, outcome: 'nezname' });
    assert.equal(f.seen[0].url, 'https://api.github.com/repos/acme/app/issues/12/comments');
    const body = JSON.parse(f.seen[0].init.body).body;
    assert.equal(body, mentionText('implementator', 12));
    assert.match(body, /^@codex /); assert.match(body, /Refs #12/);
  });
  test('a reviewer code is refused (it would land in a public comment); nothing is sent', async () => {
    const f = spy(201);
    const r = await fire(mk(f, { mode: 'mention' }), `#12 kod:${KOD}`, 'recenzent-b');
    assert.equal(r.fired, false); assert.match(r.error, /cannot carry a reviewer code/); assert.equal(f.seen.length, 0);
  });
  test('errors are chyba (403 without write access)', async () => {
    const r = await fire(mk(res(403, { json: { message: 'Forbidden' } }), { mode: 'mention' }));
    assert.deepEqual([r.fired, r.http, r.outcome], [false, 403, 'chyba']);
  });
});

describe('configuration', () => {
  test('missing / malformed token variable: named, never valued; no request', async () => {
    const f = spy();
    assert.match((await fire(mk(f, {}, {}))).error, /missing environment variable: CODEX_DISPATCH_TOKEN/);
    const r = await fire(mk(f, {}, { CODEX_DISPATCH_TOKEN: 'short value with spaces' }));
    assert.match(r.error, /does not look like a GitHub token/); assert.ok(!r.error.includes('short value'));
    assert.equal(f.seen.length, 0);
  });
  test('a custom token variable name and workflow file are used', async () => {
    const f = spy();
    await fire(mk(f, { dispatchTokenEnv: 'MY_TOK', workflowFile: 'x-codex.yaml' }, { MY_TOK: GH }));
    assert.match(f.seen[0].url, /workflows\/x-codex\.yaml\/dispatches$/);
  });
  test('invalid options are refused with a path, a pasted value is never echoed', async () => {
    for (const [k, v] of [['dispatchTokenEnv', GH], ['mode', 'x'], ['auth', 'password'], ['auth', 'oidc'], ['workflowFile', '../x.yml'], ['repo', 'nope'], ['codexHome', 'relative/path'], ['codexHome', '/a/../b'], ['runsOn', 'bad label'], ['models', { huge: 'gpt' }], ['roleTiers', { 'BAD': 'small' }], ['roleTiers', { x: 'giant' }]]) {
      const r = await fire(mk(spy(), { [k]: v }));
      assert.equal(r.fired, false, k); assert.ok(!String(r.error).includes('SYNTHETIC'), k);
    }
  });
  test('auth chatgpt (default) in action mode needs a persistent codexHome and a self-hosted runner; hosted + chatgpt needs the secret store (no codexHome); api-key needs neither', () => {
    assert.throws(() => readOptions({ config: { project: { repo: 'a/b' }, adapterOptions: { 'sessions-codex': {} } } }), /codexHome/);
    // T29: a hosted runner is allowed for chatgpt ONLY without codexHome (auth.json from the secret); with a codexHome it is refused, a mix of labels is refused
    assert.throws(() => readOptions({ config: cfg({ runsOn: 'ubuntu-24.04' }) }), /codexHome.*must be empty/);
    assert.throws(() => readOptions({ config: cfg({ runsOn: ['self-hosted', 'ubuntu-24.04'] }) }), /not both/);
    assert.deepEqual(readOptions({ config: cfg() }).runsOn, ['self-hosted', 'Linux']);
    assert.throws(() => readOptions({ config: cfg({ auth: 'oidc' }) }), /auth/);
    for (const auth of ['api-key']) assert.equal(readOptions({ config: { project: { repo: 'a/b' }, adapterOptions: { 'sessions-codex': { auth } } } }).auth, auth);
    assert.equal(readOptions({ config: cfg() }).auth, 'chatgpt');
  });
  test('models are project data: no model names in the adapter defaults', () => {
    assert.deepEqual(readOptions({ config: cfg() }).models, {});
    assert.deepEqual(readOptions({ config: cfg({ models: { small: 'm-small', large: 'm-large' } }) }).models, { small: 'm-small', large: 'm-large' });
  });
});

describe('redaction', () => {
  test('removes GitHub tokens (ghp_, github_pat_) and OpenAI keys (sk-, sk-proj-)', () => {
    for (const s of [GH, PAT, OAI, OAI2]) { const out = redact(`error ${s} end`); assert.equal(out.includes('SYNTHETIC'), false, s); assert.match(out, /\[REDACTED\]/); }
    assert.equal(redact('plain text #7'), 'plain text #7');
  });
});

// Source scanner (záludnost 24): no token / key literal in the adapter code or its tests; the scanner has a self-test on synthetic input.
const LITERAL_RES = [/\bsk-[A-Za-z0-9_-]{16,}/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
const literalsIn = (text) => LITERAL_RES.filter((re) => re.test(text.replace(/[A-Za-z0-9_-]*SYNTHETIC[A-Za-z0-9]*/g, '')));
describe('no secret literals in the adapter sources', () => {
  test('scanner self-test', () => {
    assert.equal(literalsIn(`x ${OAI}`).length, 0); // synthetic marker is allowed
    assert.equal(literalsIn(`x ${['sk'].join('')}-abcdefghijklmnopqrstuvwx`).length, 1);
    assert.equal(literalsIn(`x ${['gh', 'p'].join('')}_abcdefghijklmnopqrstuvwxyz0123`).length, 1);
  });
  test('adapter tree is clean', () => {
    const root = join(import.meta.dirname, '..');
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(root)) assert.equal(literalsIn(readFileSync(f, 'utf8')).length, 0, f);
  });
});
