// T18c (#358): doctor and the custom domain of the `pages` adapter: the name (offline) and DNS + the Pages settings (online, READ-ONLY, fake resolver and client: no network).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES_IPV4 } from '#adapters/deploy-pages/lib/domain.mjs';
import { PAGES_WORKFLOW, checkDeployPages, checkPagesDomainOnline } from '../checks-deploy.mjs';
import { readOnly } from '../online.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, errorIds, ids, patchJson, project } from './helpers.mjs';

const facts = (opts) => {
  const f = baseFacts({ workflows: { [PAGES_WORKFLOW]: 'x' } }, (c) => ({ ...c, adapters: { ...c.adapters, deploy: 'pages' } }));
  f.config = { ...f.config, adapterOptions: { ...f.config.adapterOptions, ...(opts ? { 'deploy-pages': opts } : {}) } };
  return f;
};
const dnsErr = (code) => Object.assign(new Error(code), { code });
const resolver = ({ cname = {}, a = {}, aaaa = {}, fail } = {}) => ({
  resolveCname: async (n) => { if (fail) throw dnsErr(fail); if (cname[n]) return cname[n]; throw dnsErr('ENODATA'); },
  resolve4: async (n) => { if (fail) throw dnsErr(fail); if (a[n]) return a[n]; throw dnsErr('ENODATA'); },
  resolve6: async (n) => { if (fail) throw dnsErr(fail); if (aaaa[n]) return aaaa[n]; throw dnsErr('ENOTFOUND'); },
});
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const client = (route) => { const calls = []; return { calls, call: async (m, p) => { calls.push([m, p]); const r = route(m, p); if (r instanceof Error) throw r; return r; } }; };
const GOOD_DNS = resolver({ a: { 'example.com': [PAGES_IPV4[0]] } });
const f = () => facts({ domain: 'example.com' });
const run = (gh, r, ff = f()) => checkPagesDomainOnline(readOnly(client(() => gh)), ff, { resolver: r });

describe('doctor: custom domain (offline)', () => {
  test('a good domain and no domain have no finding; a bad name is an error with the key in the message', () => {
    assert.deepEqual(checkDeployPages(facts({ domain: 'www.example.com' })), []);
    assert.deepEqual(checkDeployPages(facts({ dir: 'dist' })), []);
    for (const bad of ['https://example.com', 'Example.com', 'example', 'acme.github.io', '', 5]) {
      const found = checkDeployPages(facts({ domain: bad }));
      assert.deepEqual(errorIds(found), ['deploy-pages-option'], JSON.stringify(bad));
      assert.match(found.find((x) => x.level === 'error').message, /adapterOptions\.deploy-pages\.domain/);
    }
  });
});

describe('doctor: custom domain (online, read-only)', () => {
  test('everything right (DNS at GitHub, the domain entered, HTTPS enforced) = no finding', async () => {
    assert.deepEqual(await run({ cname: 'example.com', https_enforced: true }, GOOD_DNS), []);
    assert.deepEqual(await run({ cname: 'www.example.com', https_enforced: true }, resolver({ cname: { 'www.example.com': ['acme.github.io'] } }), facts({ domain: 'www.example.com' })), []);
  });
  test('DNS: nothing yet = warning with the records to set; elsewhere = error naming where it points; resolver failure = warning, never a pass', async () => {
    const okSettings = { cname: 'example.com', https_enforced: true };
    const none = await run(okSettings, resolver({}));
    assert.deepEqual(ids(none), ['warn:deploy-pages-domain-dns']);
    assert.match(none[0].message, /185\.199\.108\.153/); assert.match(none[0].message, /2606:50c0:8003::153/); assert.match(none[0].message, /CNAME record pointing to acme\.github\.io/);
    const wrong = await run(okSettings, resolver({ a: { 'example.com': ['203.0.113.9'] } }));
    assert.deepEqual(ids(wrong), ['error:deploy-pages-domain-dns']);
    assert.match(wrong[0].message, /203\.0\.113\.9/);
    assert.deepEqual(ids(await run(okSettings, resolver({ fail: 'ETIMEOUT' }))), ['warn:deploy-pages-domain-dns']);
  });
  test('settings: the domain unknown to GitHub = warning with the settings page (the CNAME file is ignored by a workflow deploy); HTTPS off = warning', async () => {
    const unknown = await run({ build_type: 'workflow' }, GOOD_DNS);
    assert.deepEqual(ids(unknown), ['warn:deploy-pages-domain-settings']);
    assert.match(unknown[0].message, /github\.com\/acme\/demo\/settings\/pages/); assert.match(unknown[0].message, /ignores the CNAME file/); assert.match(unknown[0].message, /shows: none/);
    assert.deepEqual(ids(await run({ cname: 'other.org', https_enforced: true }, GOOD_DNS)), ['warn:deploy-pages-domain-settings']);
    const https = await run({ cname: 'example.com', https_enforced: false }, GOOD_DNS);
    assert.deepEqual(ids(https), ['warn:deploy-pages-domain-https']);
    assert.match(https[0].message, /Enforce HTTPS/);
  });
  test('HTTPS is not nagged about while the DNS is not right (the DNS is the cause); an unreadable settings answer = a warning', async () => {
    assert.deepEqual(ids(await run({ cname: 'example.com', https_enforced: false }, resolver({}))), ['warn:deploy-pages-domain-dns']);
    assert.deepEqual(ids(await run(httpErr(403), GOOD_DNS)), ['warn:deploy-pages-domain-settings']);
  });
  test('only GET goes out (one call), and no domain / another adapter / a bad name ask nothing at all (no DNS, no GitHub)', async () => {
    const c = client(() => ({ cname: 'example.com', https_enforced: true }));
    await checkPagesDomainOnline(readOnly(c), f(), { resolver: GOOD_DNS });
    assert.deepEqual(c.calls, [['GET', '/repos/acme/demo/pages']]);
    const boom = { resolveCname: async () => { throw new Error('no DNS expected'); }, resolve4: async () => { throw new Error('no DNS expected'); }, resolve6: async () => { throw new Error('no DNS expected'); } };
    const none = client(() => { throw new Error('GitHub must not be asked'); });
    for (const ff of [facts(), baseFacts(), facts({ domain: 'https://bad' })]) assert.deepEqual(await checkPagesDomainOnline(readOnly(none), ff, { resolver: boom }), []);
    assert.equal(none.calls.length, 0);
  });
  test('wired into `doctor --online` of a real project made by init: the injected resolver is used, the finding reaches the result', async () => {
    const dir = project({ deploy: 'pages' });
    patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, adapterOptions: { ...c.adapterOptions, 'deploy-pages': { domain: 'example.com' } } }));
    const gh = client((m, p) => (p.endsWith('/pages') ? { build_type: 'workflow', cname: 'example.com', https_enforced: true } : httpErr(404)));
    const bad = await runDoctor({ dir, online: true, env: { GH_TOKEN: 't' }, client: gh, resolver: resolver({ a: { 'example.com': ['203.0.113.9'] } }) });
    assert.ok(bad.findings.some((x) => x.id === 'deploy-pages-domain-dns' && x.level === 'error'), bad.findings.map((x) => x.id).join());
    assert.equal(bad.code, 1);
    const good = await runDoctor({ dir, online: true, env: { GH_TOKEN: 't' }, client: gh, resolver: GOOD_DNS });
    assert.ok(!good.findings.some((x) => x.id.startsWith('deploy-pages-domain')), good.findings.map((x) => x.id).join());
    assert.ok(gh.calls.every(([m]) => m === 'GET'));
  });
});
