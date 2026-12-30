// T141 (#1297): the addresses of GitHub and where a credential goes. Offline, no real account.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { DEFAULT_HOST, gitHeaderKey, gitRemote, githubAddresses, hostProblems, isGithubHost } from '../host.mjs';
import { ghClient } from '../gh.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { authEnv } from '#core/merge/conflict-resolve.mjs';
import { API, getInstallationToken } from '#core/dispatch/app-token.mjs';
import { githubClient } from '#core/ops/branches-cleanup.mjs';
import { apiClient } from '#core/ops/pulse-probe.mjs';
import { collect } from '#core/runners/wait-report.mjs';
import { createReader } from '#core/takeover/replay/reader.mjs';
import { renderSimpleRunnerScript } from '#core/server/simple-runner.mjs';

const COMPANY = 'firma.ghe.com';
const FORGED = ['github.com.zly.cz', 'x@zly.cz', 'github.com@zly.cz', 'firma.ghe.com.zly.cz', 'zlyghe.com', 'zly-github.com', 'firma.ghe.com:8443', 'github.com:443', 'github.com/x', 'firma.ghe.com/x', 'https://github.com',
  'a.b.ghe.com', '.ghe.com', 'ghe.com', '-a.ghe.com', 'a-.ghe.com', 'api.ghe.com', 'uploads.ghe.com', 'Firma.ghe.com', 'GitHub.com', 'firma.ghe.com\n', 'github.com\n', ' github.com', 'github.com.', 'fírma.ghe.com', 'firma.ghe.com#x', 'firma.ghe.com?x', 'zly.cz\\.ghe.com', `${'a'.repeat(64)}.ghe.com`, '', null, 7, ['github.com']];
const json = (data) => new Response(JSON.stringify(data), { status: 200 });

describe('the one source of the addresses', () => {
  test('github.com is the default, letter by letter', () => {
    const want = { host: 'github.com', web: 'https://github.com', api: 'https://api.github.com', uploads: 'https://uploads.github.com', login: 'https://github.com/login' };
    assert.deepEqual({ ...githubAddresses() }, want);
    assert.deepEqual({ ...githubAddresses(DEFAULT_HOST) }, want);
    assert.equal(gitRemote('o/r'), 'https://github.com/o/r.git');
    assert.equal(gitHeaderKey(), 'http.https://github.com/.extraheader');
    assert.equal(API, 'https://api.github.com');
  });
  test('a company address', () => {
    assert.deepEqual({ ...githubAddresses(COMPANY) }, { host: COMPANY, web: 'https://firma.ghe.com', api: 'https://api.firma.ghe.com', uploads: 'https://uploads.firma.ghe.com', login: 'https://firma.ghe.com/login' });
    assert.equal(gitRemote('o/r', COMPANY), 'https://firma.ghe.com/o/r.git');
  });
  test('a forged address is refused and never repeated in the message', () => {
    for (const host of FORGED) {
      assert.equal(isGithubHost(host), false, String(host));
      assert.throws(() => githubAddresses(host), (e) => /may only be github\.com or <name>\.ghe\.com$/.test(e.message) && !e.message.includes('zly'), String(host));
    }
  });
});

describe('project.host', () => {
  const config = (host) => ({ schemaVersion: 1, project: { repo: 'o/r', ...(host === undefined ? {} : { host }) }, trust: { actors: ['o'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' } });
  test('not set = nothing is added; github.com is accepted', () => {
    const plain = parseProjectConfig(config());
    assert.equal('host' in plain.project, false);
    const set = parseProjectConfig(config('github.com'));
    delete set.project.host;
    assert.deepEqual(set, plain);
  });
  test('a company address is refused with one sentence until every place is ready', () => {
    assert.throws(() => parseProjectConfig(config(COMPANY)), /project\.host: a company address of GitHub \(<name>\.ghe\.com\) is not ready yet, use github\.com$/);
    assert.deepEqual(hostProblems(COMPANY, { ready: true }), []);
  });
  test('a forged address is refused, also when company addresses are ready', () => {
    for (const host of FORGED) {
      assert.throws(() => parseProjectConfig(config(host)), (e) => e.message.match(/project\.host/g)?.length === 1, `one problem, not two: ${host}`);
      assert.equal(hostProblems(host, { ready: true }).length, 1, String(host));
    }
  });
});

describe('a credential goes only to the chosen GitHub', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const appToken = (o) => getInstallationToken({ appId: 1, installationId: 2, repository: 'r', readKey: () => privateKey, ...o });
  const grant = { token: 'tok', expires_at: new Date(Date.now() + 3_600_000).toISOString() };
  /** Each one makes one request with a credential: (host, fetchImpl) => promise. */
  const senders = {
    ghClient: (host, fetchImpl) => ghClient({ token: 't', repo: 'o/r', fetchImpl, host }).call('GET', '/pulls'),
    'key of the app': (host, fetchImpl) => appToken({ host, fetchImpl }),
    'branches cleanup': (host, fetchImpl) => githubClient({ token: 't', repo: 'o/r', fetchFn: fetchImpl, host }).call('GET', '/pulls'),
    'pulse probe': (host, fetchImpl) => apiClient({ token: 't', repo: 'o/r', fetchImpl, host }).get('/pulls'),
    'wait report': (host, fetchImpl) => collect({ repos: ['o/r'], maxCalls: 3, token: 't', fetchImpl, host }),
    'replay reader': (host, fetchImpl) => createReader({ token: 't', repo: 'o/r', fetchImpl, host }).raw('GET', '/pulls/1'),
  };
  for (const [name, send] of Object.entries(senders)) {
    test(name, async () => {
      for (const [host, api] of [[undefined, 'https://api.github.com/'], [COMPANY, 'https://api.firma.ghe.com/']]) {
        const seen = [];
        await send(host, async (url) => { seen.push(String(url)); return json(url.includes('access_tokens') ? grant : []); });
        assert.ok(seen.length > 0, `${name}: no request`);
        assert.ok(seen.every((u) => u.startsWith(api)), seen.join(' '));
      }
      for (const host of ['github.com.zly.cz', 'x@zly.cz']) await assert.rejects(async () => send(host, () => assert.fail('nothing may be sent')), /may only be/);
    });
  }
  test('a token of one GitHub is not taken from the cache for another', async () => {
    const seen = [];
    const fetchImpl = async (url) => { seen.push(new URL(url).host); return json(grant); };
    const o = { appId: 11, fetchImpl };
    await appToken(o); await appToken({ ...o, host: COMPANY }); await appToken(o);
    assert.deepEqual(seen, ['api.github.com', 'api.firma.ghe.com']);
  });
  test('ghClient refuses a whole address outside its API before the token is sent', async () => {
    const seen = [];
    const gh = ghClient({ token: 't', repo: 'o/r', fetchImpl: async (u) => { seen.push(u); return json([]); } });
    await gh.call('GET', 'https://api.github.com/user');
    for (const url of ['https://zly.cz/', 'https://api.github.com.zly.cz/x', 'https://api.github.com@zly.cz/x', 'http://api.github.com/x']) await assert.rejects(gh.call('GET', url), /outside the API/);
    assert.deepEqual(seen, ['https://api.github.com/user']);
  });
  test('git with a token', () => {
    assert.equal(authEnv('t').GIT_CONFIG_KEY_0, 'http.https://github.com/.extraheader');
    assert.equal(authEnv('t', { host: COMPANY }).GIT_CONFIG_KEY_0, 'http.https://firma.ghe.com/.extraheader');
    assert.throws(() => authEnv('t', { host: 'github.com.zly.cz' }), /may only be/);
  });
  test('the install script of a runner', () => {
    const o = { repo: 'o/r', sha256: { x64: 'a'.repeat(64) } };
    assert.equal(renderSimpleRunnerScript({ ...o, host: DEFAULT_HOST }), renderSimpleRunnerScript(o));
    assert.match(renderSimpleRunnerScript(o), /config\.sh --unattended --url "https:\/\/github\.com\/\$2" --labels/);
    assert.match(renderSimpleRunnerScript({ ...o, host: COMPANY }), /--url "https:\/\/firma\.ghe\.com\/\$2"/);
    assert.throws(() => renderSimpleRunnerScript({ ...o, host: 'x";id;"' }), /may only be/);
  });
});
