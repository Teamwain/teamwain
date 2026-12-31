import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPublicRepo, checkSessionsCodex } from '../checks-sessions.mjs';
import { onlineChecks } from '../online.mjs';
import { runInit } from '#core/init/init.mjs';
import { runDoctor } from '../run.mjs';
import { REPO_ROOT, baseFacts, errorIds, ids, patchJson, tmp } from './helpers.mjs';

const OPTS = { mode: 'action', auth: 'chatgpt', codexEnvironment: 'codex-session', codexHome: '/var/lib/teamwain-codex/home', runsOn: ['self-hosted', 'Linux'], models: { small: 'm-s', medium: 'm-m', large: 'm-l' } };
/** Facts of a project on Codex; `opts` patches adapterOptions['sessions-codex'] (undefined removes a key). The patch is applied AFTER schema validation on purpose:
 * the schema already refuses e.g. an empty codexEnvironment (doctor then reports "config: Invalid …" from `readable`), the checks must still hold on what the schema lets through. */
const codex = (opts = {}) => {
  const facts = baseFacts({}, (c) => ({ ...c, adapters: { ...c.adapters, sessions: 'codex' } }));
  const o = { ...OPTS, ...opts };
  for (const k of Object.keys(o)) if (o[k] === undefined) delete o[k];
  facts.config = { ...facts.config, adapterOptions: { ...facts.config.adapterOptions, 'sessions-codex': o } };
  return facts;
};
const fake = (data) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); if (data instanceof Error) throw data; return data; } }; };

describe('doctor: sessions codex (offline)', () => {
  test('a healthy Codex project and a project on another adapter have no problem; one on an own server is told what the server needs', () => {
    const own = checkSessionsCodex(codex()); assert.deepEqual(own.map((f) => [f.id, f.level]), [['sessions-own-server', 'info']]); assert.match(own[0].message, /`bubblewrap`.*sudo/); // T59S: what the server needs
    assert.deepEqual(checkSessionsCodex(codex({ runsOn: 'ubuntu-24.04', codexHome: '' })), []);
    assert.deepEqual(checkSessionsCodex(baseFacts()), []);
  });
  test('(b) auth chatgpt needs EITHER self-hosted labels OR a hosted label (T29b): a mix, no known label and a hosted runner with codexHome → error', () => {
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ runsOn: 'ubuntu-24.04' }))), ['sessions-codex-home']); // hosted + codexHome of the self-hosted starter
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ runsOn: ['self-hosted', 'ubuntu-24.04'] }))), ['sessions-codex-runner']);
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ runsOn: ['Linux'], auth: undefined }))), ['sessions-codex-runner']);
  });
  test('T29b: hosted runner + auth chatgpt WITHOUT codexHome (login in the secret) is a valid setup, not an error', () => {
    assert.deepEqual(checkSessionsCodex(codex({ runsOn: 'ubuntu-24.04', codexHome: undefined })), []);
    assert.deepEqual(checkSessionsCodex(codex({ runsOn: ['ubuntu-24.04'], codexHome: undefined })), []);
  });
  test('(b) auth api-key may use a hosted runner', () => {
    assert.deepEqual(checkSessionsCodex(codex({ auth: 'api-key', runsOn: 'ubuntu-24.04', codexHome: undefined })), []);
  });
  test('(c) an empty or missing codexEnvironment → error', () => {
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ codexEnvironment: '' }))), ['sessions-codex-environment']);
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ codexEnvironment: undefined }))), ['sessions-codex-environment']);
  });
  test('(d) a missing or empty model of any tier → error naming the tier, never a value', () => {
    const r = checkSessionsCodex(codex({ models: { small: 'm-s', medium: '' } }));
    assert.deepEqual(errorIds(r), ['sessions-codex-models']);
    assert.match(r[0].message, /medium, large/);
    assert.ok(!/m-s/.test(r[0].message));
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ models: undefined }))), ['sessions-codex-models']);
  });
  test('mode mention needs none of runner / environment / models', () => {
    assert.deepEqual(checkSessionsCodex(codex({ mode: 'mention', runsOn: 'ubuntu-24.04', codexEnvironment: '', models: {} })), []);
  });
  test('all problems are reported at once', () => {
    assert.deepEqual(errorIds(checkSessionsCodex(codex({ runsOn: ['Linux'], codexEnvironment: '', models: {} }))), ['sessions-codex-runner', 'sessions-codex-environment', 'sessions-codex-models']);
  });
});

describe('doctor: sessions codex (online, fake GitHub)', () => {
  const online = (facts, gh) => onlineChecks({ releaseTrain: {}, ...facts }, gh);
  test('(a) auth chatgpt + a public repository → a warning (not an error), GET only', async () => {
    const gh = fake({ private: false });
    const out = await online(codex(), gh);
    assert.deepEqual(ids(out).filter((x) => x.includes('codex')), ['warn:online-sessions-codex-public']);
    assert.deepEqual(errorIds(out), []);
    assert.ok(gh.calls.includes('GET /repos/acme/demo'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('a private repository, auth api-key or another adapter → no finding and no request for it', async () => {
    assert.deepEqual(ids(await online(codex(), fake({ private: true }))).filter((x) => x.includes('codex')), []);
    const gh = fake({ private: false });
    assert.deepEqual(ids(await online(codex({ auth: 'api-key', runsOn: 'ubuntu-24.04' }), gh)).filter((x) => x.includes('codex')), []);
    // T12a: another doctor check (secret protection) reads the repository too, so the codex check is asked on its own
    const own = fake({ private: false });
    assert.deepEqual(await checkPublicRepo(own, { ...baseFacts(), releaseTrain: {} }), []);
    assert.ok(!own.calls.includes('GET /repos/acme/demo'));
  });
  test('an unreadable repository → a warning, never a pass', async () => {
    const out = await online(codex(), fake(Object.assign(new Error('x'), { status: 403 })));
    assert.deepEqual(ids(out).filter((x) => x.includes('codex')), ['warn:online-sessions-codex-public']);
  });
});

describe('doctor: sessions codex, hosted ChatGPT login in a secret (online, T29b)', () => {
  const HOSTED = { runsOn: 'ubuntu-24.04', codexHome: undefined };
  const secretsOf = (list) => ({ secrets: list });
  const NOW_ISO = new Date().toISOString();
  const online = (facts, gh) => onlineChecks({ releaseTrain: {}, ...facts }, gh);
  const only = (out) => out.filter((f) => f.id.startsWith('sessions-codex-auth') || f.id === 'online-sessions-codex-auth');
  const listFake = (list) => { const calls = []; return { calls, call: async (m, p) => { calls.push(`${m} ${p}`); if (p.includes('/environments/')) return secretsOf(list); return { private: true }; } }; };
  test('both secrets present and fresh → no finding, GET of the environment secrets only', async () => {
    const gh = listFake([{ name: 'CODEX_AUTH_JSON', updated_at: NOW_ISO }, { name: 'CODEX_SECRETS_TOKEN', updated_at: NOW_ISO }]);
    assert.deepEqual(only(await online(codex(HOSTED), gh)), []);
    assert.ok(gh.calls.includes('GET /repos/acme/demo/environments/codex-session/secrets?per_page=100'));
    assert.ok(gh.calls.every((c) => c.startsWith('GET ')));
  });
  test('CODEX_AUTH_JSON missing → error naming the environment; CODEX_SECRETS_TOKEN missing → warning', async () => {
    const out = only(await online(codex(HOSTED), listFake([])));
    assert.deepEqual(out.map((f) => `${f.level}:${f.id}`), ['error:sessions-codex-auth-missing', 'warn:sessions-codex-auth-token-missing']);
    assert.match(out[0].message, /codex-session/);
    assert.match(out[0].message, /codex-login\.yml/);
  });
  test('the login not renewed for more than 16 days → warning with the number of days', async () => {
    const old = new Date(Date.now() - 20 * 86400000).toISOString();
    const out = only(await online(codex(HOSTED), listFake([{ name: 'CODEX_AUTH_JSON', updated_at: old }, { name: 'CODEX_SECRETS_TOKEN', updated_at: old }])));
    assert.deepEqual(out.map((f) => `${f.level}:${f.id}`), ['warn:sessions-codex-auth-stale']);
    assert.match(out[0].message, /20/);
  });
  test('no environment access → a warning, never a pass', async () => {
    const out = only(await online(codex(HOSTED), { call: async (m, p) => { if (p.includes('/environments/codex-session/secrets')) throw Object.assign(new Error('x'), { status: 403 }); return { private: true }; } }));
    assert.deepEqual(out.map((f) => `${f.level}:${f.id}`), ['warn:online-sessions-codex-auth']);
  });
  test('self-hosted (codexHome), api-key, mode mention and another adapter → no request for the secrets', async () => {
    for (const facts of [codex(), codex({ auth: 'api-key', runsOn: 'ubuntu-24.04', codexHome: undefined }), codex({ mode: 'mention' }), baseFacts()]) {
      const gh = listFake([]);
      assert.deepEqual(only(await online(facts, gh)), []);
      assert.ok(!gh.calls.some((c) => c.includes('/environments/codex-session/secrets')));
    }
  });
});

describe('doctor: sessions codex (through runDoctor)', () => {
  test('a project from `init --sessions codex` has no error; a public repository adds the warning; an emptied models block adds the error', async () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: REPO_ROOT, sessions: 'codex' }).code, 0);
    const offline = await runDoctor({ dir, json: true });
    assert.equal(offline.code, 0, offline.lines.join('\n'));
    const pub = await runDoctor({ dir, online: true, json: true, client: fake({ private: false }) });
    assert.ok(JSON.parse(pub.lines[0]).findings.some((f) => f.id === 'online-sessions-codex-public' && f.level === 'warn'));
    patchJson(dir, 'teamwain.config.json', (c) => { c.adapterOptions['sessions-codex'].models = { small: 'm-s' }; return c; });
    const broken = await runDoctor({ dir, json: true });
    assert.equal(broken.code, 1);
    assert.ok(JSON.parse(broken.lines[0]).findings.some((f) => f.id === 'sessions-codex-models'));
  });
});
