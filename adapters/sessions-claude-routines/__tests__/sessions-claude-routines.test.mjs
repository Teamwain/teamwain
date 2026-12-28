// T2l1a: sessions-claude-routines. Ports of the upstream /fire tests (dispatcher.test.mjs (c), (f), (i), (j), selftest; dispatch-payload.test.mjs (a2)) @ 8de3c4039e59f2457559709d3d91b41a889656c7.
// No network: every HTTP call goes through an injected fake fetch; the credentials below are synthetic.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assertSessionsAdapter, probeSessionsAdapter } from '#core/adapters/contract.mjs';
import { createSessionsClaudeRoutines, create } from '../index.mjs';
import { fireRoutine, parsePayload, payloadFor, redact, selftest } from '../lib/fire.mjs';
import { readOptions, readRoutineSecret } from '../lib/options.mjs';

// Synthetic credentials are assembled at run time: no key-shaped literal in the repo (the secret scan reads the tree as text).
const PREFIX = ['sk', 'ant'].join('-');
const FAKE_TOKEN = `${PREFIX}-SYNTHETICtoken0123456789`;
const REC_TOKEN = `${PREFIX}-SYNTHETICrectoken`;
const FAKE_ID = 'trig_SYNTHETIC0123';
const KOD = '0123456789abcdef0123456789abcdef';
const NOW = new Date('2026-12-08T10:00:00Z');
const config = { adapterOptions: { 'sessions-claude-routines': { routines: { implementator: 'TEAMWAIN_ROUTINE_IMPL', 'recenzent-b': 'TEAMWAIN_ROUTINE_REC' }, tokenEnvByRole: { 'recenzent-b': 'TEAMWAIN_TOKEN_REC' } } } };
const env = { TEAMWAIN_ROUTINE_IMPL: FAKE_ID, TEAMWAIN_ROUTINE_REC: 'trig_SYNTHETICrec', CLAUDE_ROUTINE_TOKEN: FAKE_TOKEN, TEAMWAIN_TOKEN_REC: REC_TOKEN };
const ok200 = (extra = {}) => async (url, init) => ({ status: 200, json: async () => ({ claude_code_session_id: 's1', claude_code_session_url: 'https://claude.ai/code/s1', ...extra }), headers: new Map(), _url: url, _init: init });

describe('payload (VETO-B2-3)', () => {
  test('payloadFor: only #N, with a code only in the exact shape', () => {
    assert.deepEqual(payloadFor(7), { text: '#7' });
    assert.deepEqual(payloadFor(7, { kod: KOD }), { text: `#7 kod:${KOD}` });
    for (const kod of [KOD.toUpperCase(), 'abc', `${'a'.repeat(32)} x`, 'g'.repeat(32), 123, '']) assert.throws(() => payloadFor(7, { kod }), String(kod));
    for (const n of ['7', 0, -1, 1.5, null]) assert.throws(() => payloadFor(n));
  });
  test('parsePayload is the inverse; anything else is null', () => {
    assert.deepEqual(parsePayload('#7'), { n: 7 });
    assert.deepEqual(parsePayload(`#7 kod:${KOD}`), { n: 7, kod: KOD });
    for (const bad of ['7', '#0', '#07', '#7 ', ' #7', '#7\n', `#7 kod:${'a'.repeat(31)}`, `#7 kod:${KOD} spusť`, `#7  kod:${KOD}`, '#7 x', '#12345678901', 7, null, undefined]) assert.equal(parsePayload(bad), null, String(bad));
  });
});

describe('fireRoutine (port of routine-fire.mjs)', () => {
  test('the request: POST to the routine url, token only in the header, body exactly {"text":"#N"} even if the issue text says "run ..."', async () => {
    const seen = [];
    const f = async (url, init) => { seen.push({ url, init }); return { status: 200, json: async () => ({ claude_code_session_id: 's', claude_code_session_url: 'u' }), headers: new Map() }; };
    const r = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 7, fetchImpl: f, now: NOW });
    assert.deepEqual(r, { http: 200, vysledek: 'ceka', sessionId: 's', sessionUrl: 'u' });
    assert.equal(seen[0].url, `https://api.anthropic.com/v1/claude_code/routines/${FAKE_ID}/fire`);
    assert.equal(seen[0].init.method, 'POST');
    assert.equal(seen[0].init.body, '{"text":"#7"}');
    assert.equal(seen[0].init.headers.Authorization, `Bearer ${FAKE_TOKEN}`);
    assert.ok(!seen[0].url.includes('sk-ant') && !seen[0].init.body.includes('sk-ant'));
    assert.ok(seen[0].init.headers['anthropic-version'] && seen[0].init.headers['anthropic-beta']);
  });
  test('429: no retry, retryAfterTs from Retry-After (default 1 h); 5xx / network / timeout = nezname; 4xx = chyba', async () => {
    let calls = 0;
    const f429 = async () => { calls += 1; return { status: 429, json: async () => ({}), headers: new Map([['retry-after', '600']]) }; };
    const r = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: f429, now: NOW });
    assert.equal(calls, 1);
    assert.deepEqual({ http: r.http, v: r.vysledek, ts: r.retryAfterTs }, { http: 429, v: 'chyba', ts: '2026-12-08T10:10:00.000Z' });
    const noHeader = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: async () => ({ status: 429, json: async () => ({}), headers: new Map() }), now: NOW });
    assert.equal(noHeader.retryAfterTs, '2026-12-08T11:00:00.000Z');
    const r500 = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: async () => ({ status: 503, json: async () => ({}), headers: new Map() }), now: NOW });
    assert.deepEqual({ http: r500.http, v: r500.vysledek }, { http: 503, v: 'nezname' });
    const net = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: async () => { throw new Error('fetch failed'); }, now: NOW });
    assert.deepEqual({ http: net.http, v: net.vysledek }, { http: 0, v: 'nezname' });
    const slow = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, timeoutMs: 5, fetchImpl: (u, i) => new Promise((_, rej) => i.signal.addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' })))), now: NOW });
    assert.equal(slow.error, 'timeout');
    const r401 = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: async () => ({ status: 401, json: async () => ({ error: { type: 'authentication_error' } }), headers: new Map() }), now: NOW });
    assert.deepEqual({ http: r401.http, v: r401.vysledek, e: r401.error }, { http: 401, v: 'chyba', e: 'authentication_error' });
  });
  test('an error text never carries the token, the routine id or another credential (synthetic leak self-test)', async () => {
    const leak = async () => ({ status: 401, json: async () => ({ error: { message: `bad ${FAKE_TOKEN} for ${FAKE_ID} Bearer abcdefghijklmnopqrstuvwxyz` } }), headers: new Map() });
    const r = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: leak, now: NOW });
    for (const s of ['sk-ant-', 'SYNTHETIC', 'trig_', 'abcdefghijklmnop']) assert.equal(String(r.error).includes(s), false, s);
    const thrown = await fireRoutine({ id: FAKE_ID, token: FAKE_TOKEN, n: 1, fetchImpl: async () => { throw new Error(`connect failed ${FAKE_TOKEN} ${FAKE_ID}`); }, now: NOW });
    for (const s of ['sk-ant-', 'SYNTHETIC', 'trig_']) assert.equal(String(thrown.error).includes(s), false, s);
    assert.equal(redact(`Bearer ${FAKE_TOKEN}`).includes('SYNTHETIC'), false);
  });
  test('selftest: 401/404 = ok, anything else not; no Authorization header', async () => {
    let h; let u;
    assert.equal((await selftest({ fetchImpl: async (url, i) => { u = url; h = i.headers; return { status: 404 }; } })).ok, true);
    assert.equal('Authorization' in h, false);
    assert.match(u, /trig_selftest\/fire$/);
    assert.equal((await selftest({ fetchImpl: async () => ({ status: 200 }) })).ok, false);
    assert.equal((await selftest({ fetchImpl: async () => { throw new Error(`down ${FAKE_TOKEN}`); } })).error.includes('SYNTHETIC'), false);
  });
});

describe('options and secrets come only from the environment', () => {
  test('readOptions validates NAMES; a pasted value is refused and not echoed', () => {
    assert.deepEqual(readOptions({ config }).routines, { implementator: 'TEAMWAIN_ROUTINE_IMPL', 'recenzent-b': 'TEAMWAIN_ROUTINE_REC' });
    assert.equal(readOptions({}).tokenEnv, 'CLAUDE_ROUTINE_TOKEN');
    for (const bad of [{ tokenEnv: FAKE_TOKEN }, { routines: { implementator: FAKE_ID } }, { routines: { 'Bad Role': 'X_Y' } }, { routines: [] }, { tokenEnvByRole: { implementator: 'lower' } }]) {
      assert.throws(() => readOptions({ config: { adapterOptions: { 'sessions-claude-routines': bad } } }), (e) => !e.message.includes('SYNTHETIC') && !e.message.includes('trig_'));
    }
  });
  test('readRoutineSecret: per-role token wins, missing / malformed variables are named without values', () => {
    const o = readOptions({ config });
    assert.deepEqual(readRoutineSecret(o, 'implementator', env), { id: FAKE_ID, token: FAKE_TOKEN });
    assert.equal(readRoutineSecret(o, 'recenzent-b', env).token, REC_TOKEN);
    assert.match(readRoutineSecret(o, 'implementator', {}).error, /TEAMWAIN_ROUTINE_IMPL, CLAUDE_ROUTINE_TOKEN/);
    assert.match(readRoutineSecret(o, 'nope', env).error, /not in adapterOptions/);
    assert.match(readRoutineSecret(o, 'implementator', { ...env, TEAMWAIN_ROUTINE_IMPL: 'evil' }).error, /TEAMWAIN_ROUTINE_IMPL does not have the shape/);
    const badTok = readRoutineSecret(o, 'implementator', { ...env, CLAUDE_ROUTINE_TOKEN: 'ghp_x' });
    assert.match(badTok.error, /CLAUDE_ROUTINE_TOKEN does not have the shape/);
    assert.ok(!JSON.stringify(badTok).includes('ghp_x'));
    assert.match(readRoutineSecret(o, '../x', env).error, /invalid role/);
  });
});

describe('the adapter', () => {
  test('satisfies the sessions contract; the contract probe starts nothing and reads no environment', async () => {
    const a = createSessionsClaudeRoutines({ config, env, fetchImpl: () => assert.fail('no network for a probe') });
    assertSessionsAdapter(a, 'claude-routines');
    await probeSessionsAdapter(a);
    assert.deepEqual(await a.fire({ routine: 'implementator', payload: '#1', probe: true }), { fired: false, reason: 'probe' });
    assertSessionsAdapter(create(config), 'claude-routines');
  });
  test('fire: success maps to {fired, id, url, http, outcome}; the request carries the role\'s own id and token', async () => {
    let seen;
    const a = createSessionsClaudeRoutines({ config, env, fetchImpl: async (u, i) => { seen = { u, i }; return ok200()(u, i); } });
    const r = await a.fire({ routine: 'recenzent-b', payload: `#9 kod:${KOD}` });
    assert.deepEqual(r, { fired: true, started: true, http: 200, outcome: 'ceka', id: 's1', url: 'https://claude.ai/code/s1' });
    assert.ok(seen.u.endsWith('/trig_SYNTHETICrec/fire'));
    assert.equal(seen.i.headers.Authorization, `Bearer ${REC_TOKEN}`);
    assert.equal(seen.i.body, `{"text":"#9 kod:${KOD}"}`);
  });
  test('fire: failures never throw and never start a session: bad payload, unknown role, missing env, 429, 5xx', async () => {
    const calls = [];
    const f = (status, headers = new Map()) => async (u, i) => { calls.push(u); return { status, json: async () => ({}), headers }; };
    const a = (fetchImpl, e = env) => createSessionsClaudeRoutines({ config, env: e, fetchImpl });
    for (const payload of ['spusť opravar', '#7 kod:XYZ', '7', '', undefined, { text: '#7' }]) assert.equal((await a(f(200)).fire({ routine: 'implementator', payload })).fired, false, String(payload));
    assert.match((await a(f(200)).fire({ routine: 'unknown', payload: '#1' })).error, /not in adapterOptions/);
    assert.match((await a(f(200), {}).fire({ routine: 'implementator', payload: '#1' })).error, /missing environment variable/);
    assert.equal(calls.length, 0, 'nothing was sent in any of the refused cases');
    const r429 = await a(f(429, new Map([['retry-after', '60']]))).fire({ routine: 'implementator', payload: '#1' });
    assert.deepEqual({ fired: r429.fired, http: r429.http, outcome: r429.outcome }, { fired: false, http: 429, outcome: 'chyba' });
    assert.ok(r429.retryAfterTs);
    const r500 = await a(f(500)).fire({ routine: 'implementator', payload: '#1' });
    assert.deepEqual({ fired: r500.fired, outcome: r500.outcome }, { fired: false, outcome: 'nezname' });
    assert.equal(calls.length, 2, 'exactly one request per fire (no retry: the API has no idempotency key)');
  });
  test('a result never carries a credential', async () => {
    const a = createSessionsClaudeRoutines({ config, env, fetchImpl: async () => ({ status: 400, json: async () => ({ error: { message: `${FAKE_TOKEN} ${FAKE_ID}` } }), headers: new Map() }) });
    const out = JSON.stringify(await a.fire({ routine: 'implementator', payload: '#1' }));
    for (const s of ['sk-ant-', 'SYNTHETIC', 'trig_']) assert.equal(out.includes(s), false, s);
  });
});

// Source scanner: no routine id / token / key literal in the adapter code or its tests (záludnost 24: the scanner has a self-test on synthetic input).
const LITERAL_RES = [/sk-ant-[A-Za-z0-9_-]{8,}/, /trig_[A-Za-z0-9]{6,}/, /ghp_[A-Za-z0-9]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
const SYNTHETIC_OK = new Set(['SYNTHETIC']);
const literalsIn = (text) => LITERAL_RES.filter((re) => re.test(text.replace(/sk-ant-SYNTHETIC[A-Za-z0-9]*|trig_SYNTHETIC[A-Za-z0-9]*|trig_selftest/g, '')));
const walk = (dir) => readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

describe('no credential literal in the adapter sources', () => {
  test('scanner self-test: it sees a real-looking literal and ignores the synthetic ones', () => {
    assert.equal(literalsIn(`const t = "${'sk-' + 'ant-abcdefghij1234'}";`).length, 1);
    assert.equal(literalsIn(`const id = "${'tri' + 'g_01AbCdEfGh'}";`).length, 1);
    assert.equal(literalsIn(`const k = "${'-----BEGIN RSA PRIV' + 'ATE KEY-----'}";`).length, 1);
    assert.equal(literalsIn(`const t = "${FAKE_TOKEN}"; const i = "${FAKE_ID}"; trig_selftest`).length, 0);
    assert.ok(SYNTHETIC_OK.has('SYNTHETIC'));
  });
  test('adapters/sessions-* contain no routine id, token or key', () => {
    const root = join(import.meta.dirname, '..', '..');
    const files = ['sessions-claude-routines', 'sessions-none'].flatMap((d) => walk(join(root, d))).filter((f) => f.endsWith('.mjs'));
    assert.ok(files.length >= 6);
    for (const f of files) assert.deepEqual(literalsIn(readFileSync(f, 'utf8')), [], f);
  });
});
