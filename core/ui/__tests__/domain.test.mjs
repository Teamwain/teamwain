// T18c (#358): the card "Custom domain" of the dashboard: the `domain` part of status.json (closed schema, optional), how it is built (fake DNS, fake gh: no network) and how it is drawn.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGES_IPV4 } from '#adapters/deploy-pages/lib/domain.mjs';
import { loadProject } from '#core/init/project.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from '#core/setup/__tests__/fake-gh.mjs';
import { runSetup } from '#core/setup/run.mjs';
import { ghApi } from '#core/setup/steps/exec.mjs';
import { buildDomain, domainOf, domainProblems } from '../domain.mjs';
import { render, STRINGS } from '../render.mjs';
import { buildStatus, validateStatus } from '../status.mjs';
import { sampleStatus } from './fixture.mjs';

const NOW = new Date('2026-12-13T17:30:00Z');
const card = (over = {}) => ({ name: 'example.com', state: 'ok', url: 'https://example.com/', settingsUrl: 'https://github.com/acme/demo/settings/pages', ...over });
const withCard = (c) => ({ ...sampleStatus(), domain: c });
const dnsErr = (code) => Object.assign(new Error(code), { code });
const resolver = (a = {}) => ({ resolveCname: async () => { throw dnsErr('ENODATA'); }, resolve4: async (n) => { if (a[n]) return a[n]; throw dnsErr('ENODATA'); }, resolve6: async () => { throw dnsErr('ENOTFOUND'); } });
const cfgWith = (config, domain) => ({ ...config, adapters: { ...config.adapters, deploy: 'pages' }, adapterOptions: { ...config.adapterOptions, 'deploy-pages': domain === undefined ? {} : { domain } } });

describe('status.json: the optional `domain` part', () => {
  test('an older document without it stays valid; null is fine; a good card is valid in every state', () => {
    assert.deepEqual(validateStatus(sampleStatus()), []);
    assert.deepEqual(validateStatus(withCard(null)), []);
    for (const state of ['ok', 'dns', 'settings', 'https', 'dns-ok', 'unknown']) assert.deepEqual(validateStatus(withCard(card({ state }))), [], state);
  });
  test('every wrong shape is a problem: extra field, bad name, bad state, a url that is not the https address of the name, a settings page of something else, a token-like value', () => {
    const bad = (over) => validateStatus(withCard(card(over))).join('\n');
    assert.match(bad({ owner: 'x' }), /unknown field owner/);
    assert.match(bad({ name: 'https://example.com' }), /domain\.name/);
    assert.match(bad({ name: 'Example.com', url: 'https://Example.com/' }), /domain\.name/);
    assert.match(bad({ state: 'fine' }), /domain\.state/);
    assert.match(bad({ url: 'http://example.com/' }), /domain\.url/);
    assert.match(bad({ url: 'https://evil.example/' }), /domain\.url/);
    assert.match(bad({ settingsUrl: 'https://evil.example/settings/pages' }), /domain\.settingsUrl/);
    assert.match(bad({ settingsUrl: 'https://github.com/acme/demo/settings/secrets/actions' }), /domain\.settingsUrl/);
    assert.match(validateStatus(withCard('example.com')).join('\n'), /domain/);
    assert.deepEqual(domainProblems({}), []);
  });
});

describe('buildDomain', () => {
  const cfg = (domain, deploy = 'pages') => ({ adapters: { deploy }, adapterOptions: { 'deploy-pages': domain === undefined ? {} : { domain } } });
  const api = (body) => async (m, p) => { assert.equal(m, 'GET'); assert.equal(p, '/repos/acme/demo/pages'); return body; };
  test('no domain, a bad name or another adapter = no card (and nobody is asked anything)', async () => {
    const boom = { resolveCname: async () => { throw new Error('no DNS expected'); }, resolve4: async () => { throw new Error('no DNS expected'); }, resolve6: async () => { throw new Error('no DNS expected'); } };
    const noApi = async () => { throw new Error('no GitHub call expected'); };
    for (const c of [cfg(undefined), cfg('https://bad'), cfg('example.com', 'none'), {}]) assert.equal(await buildDomain({ config: c, repo: 'acme/demo', api: noApi, resolver: boom }), null);
    assert.equal(domainOf(cfg('example.com')), 'example.com');
    assert.equal(domainOf(cfg('example.com', 'firebase')), null);
  });
  test('the state follows DNS and the settings; the document it makes is valid', async () => {
    const good = resolver({ 'example.com': [PAGES_IPV4[0]] });
    const states = [
      [good, { cname: 'example.com', https_enforced: true }, 'ok'],
      [good, { cname: 'example.com', https_enforced: false }, 'https'],
      [good, { build_type: 'workflow' }, 'settings'],
      [resolver({}), { cname: 'example.com', https_enforced: true }, 'dns'],
      [null, { cname: 'example.com', https_enforced: true }, 'unknown'],
    ];
    for (const [r, body, want] of states) {
      const c = await buildDomain({ config: cfg('example.com'), repo: 'acme/demo', api: api(body), resolver: r });
      assert.deepEqual(c, { name: 'example.com', state: want, url: 'https://example.com/', settingsUrl: 'https://github.com/acme/demo/settings/pages' });
      assert.deepEqual(validateStatus(withCard(c)), []);
    }
  });
  test('a token that may not read the Pages settings still gives the honest `dns-ok`; a failing look is `unknown`, never a thrown error; the dashboard never writes', async () => {
    const good = resolver({ 'example.com': [PAGES_IPV4[0]] });
    const refuse = async () => { throw Object.assign(new Error('HTTP 403'), { status: 403 }); };
    assert.equal((await buildDomain({ config: cfg('example.com'), repo: 'acme/demo', api: refuse, resolver: good })).state, 'dns-ok');
    const crash = { resolveCname: async () => { throw new TypeError('boom'); }, resolve4: async () => [], resolve6: async () => [] };
    assert.equal((await buildDomain({ config: cfg('example.com'), repo: 'acme/demo', api: refuse, resolver: crash })).state, 'unknown');
    const writes = [];
    const spy = async (m, p) => { writes.push(m); return { cname: 'example.com', https_enforced: true }; };
    await buildDomain({ config: cfg('example.com'), repo: 'acme/demo', api: spy, resolver: good });
    assert.deepEqual([...new Set(writes)], ['GET']);
  });
});

describe('buildStatus with a domain', () => {
  async function installed() {
    const dir = project();
    const f = fakeGithub();
    const github = { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE };
    await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github });
    return { dir, f };
  }
  const apiFor = (f, pages) => async (m, p, b) => (m === 'GET' && p === '/repos/acme/demo/pages' ? pages : m === 'GET' && (p.startsWith('/repos/acme/demo/pulls?') || p.startsWith('/repos/acme/demo/issues?state=open')) ? [] : ghApi(f.exec, m, p, b));
  test('a project without a domain: the document has no `domain` key at all (nothing changes for it)', async () => {
    const { dir, f } = await installed();
    const p = loadProject(dir);
    const s = await buildStatus({ api: apiFor(f, {}), config: cfgWith(p.config), releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
    assert.equal('domain' in s, false);
    assert.deepEqual(validateStatus(s), []);
  });
  test('with a domain: the card is in the document, valid, and the resolver of the caller is used', async () => {
    const { dir, f } = await installed();
    const p = loadProject(dir);
    const s = await buildStatus({ api: apiFor(f, { cname: 'example.com', https_enforced: true }), config: cfgWith(p.config, 'example.com'), releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW, resolver: resolver({ 'example.com': [PAGES_IPV4[1]] }) });
    assert.deepEqual(s.domain, card({ state: 'ok', settingsUrl: 'https://github.com/acme/demo/settings/pages' }));
    assert.deepEqual(validateStatus(s), []);
    const unknown = await buildStatus({ api: apiFor(f, {}), config: cfgWith(p.config, 'example.com'), releaseTrain: p.releaseTrain, root: dir, limited: true, source: 'workflow', now: NOW });
    assert.equal(unknown.domain.state, 'unknown', 'without a resolver the card is honest');
  });
});

describe('the card on the page', () => {
  test('older documents and `domain: null` draw no card', () => {
    for (const s of [sampleStatus(), withCard(null)]) assert.doesNotMatch(render(s, 'en'), /id="domain"/);
  });
  test('every state is drawn in every language with the name and a sentence; links only where they help (open = ok, settings = settings|https)', () => {
    for (const lang of ['en', 'cs', 'de']) {
      for (const state of ['ok', 'dns', 'settings', 'https', 'dns-ok', 'unknown']) {
        const html = render(withCard(card({ state })), lang);
        assert.match(html, new RegExp(`id="domain"`), `${lang} ${state}`);
        assert.match(html, /example\.com/);
        assert.doesNotMatch(html, new RegExp(`domain\\.state\\.${state}`), 'a missing string would show its key');
        assert.equal(/href="https:\/\/example\.com\/"/.test(html), state === 'ok', `${lang} ${state} open`);
        assert.equal(/href="https:\/\/github\.com\/acme\/demo\/settings\/pages"/.test(html), state === 'settings' || state === 'https', `${lang} ${state} settings`);
      }
    }
    assert.match(render(withCard(card({ state: 'ok' })), 'cs'), /Vlastní doména/);
    assert.match(render(withCard(card({ state: 'ok' })), 'de'), /Eigene Domain/);
  });
  test('an unknown state falls back to `unknown`; a name that is not a plain domain draws no card; a link that is not https is not drawn', () => {
    assert.match(render(withCard(card({ state: 'weird' })), 'en'), /domain-unknown/);
    for (const name of ['a<b>.com', 'a b.com', '"><script>.com', '']) assert.doesNotMatch(render(withCard(card({ name })), 'en'), /id="domain"|<script>|<b>/, JSON.stringify(name));
    assert.doesNotMatch(render(withCard(card({ state: 'ok', url: 'http://example.com/' })), 'en'), /href="http:/);
    assert.doesNotMatch(render(withCard(card({ state: 'ok', url: 'javascript:alert(1)' })), 'en'), /javascript:/);
  });
  test('the three catalogs have the same domain keys', () => {
    const keys = (l) => Object.keys(STRINGS[l]).filter((k) => k.startsWith('domain.')).sort();
    assert.ok(keys('en').length >= 8);
    assert.deepEqual(keys('cs'), keys('en'));
    assert.deepEqual(keys('de'), keys('en'));
  });
});
