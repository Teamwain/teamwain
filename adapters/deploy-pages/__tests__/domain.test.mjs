// T18c (#358): the custom domain of the `pages` adapter: the name check, the option, the file CNAME in the site, and the DNS look. No network: the resolver and the GitHub client are fakes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CNAME_FILE, DOMAIN_STATES, PAGES_IPV4, PAGES_IPV6, checkDns, cnameTargetOf, domainProblem, inspectDomain, pagesDomainSettings, stateOf } from '../lib/domain.mjs';
import { resolveOptions } from '../lib/options.mjs';
import { main } from '../lib/run.mjs';
import { stagePages, writeCname } from '../lib/stage.mjs';

const root = () => mkdtempSync(join(tmpdir(), 'pages-domain-'));
const put = (r, rel, text = 'x') => { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); };
const tree = (dir, base = dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name), base) : [`${join(dir, e.name).slice(base.length)}=${readFileSync(join(dir, e.name), 'utf8')}`])).sort();
const dnsErr = (code) => Object.assign(new Error(code), { code });
/** fake resolver: { cname: { name: [targets] }, a: { name: [...] }, aaaa: { name: [...] }, fail: code } - an unknown name answers like the real DNS (ENODATA / ENOTFOUND) */
const resolver = ({ cname = {}, a = {}, aaaa = {}, fail } = {}) => ({
  resolveCname: async (n) => { if (fail) throw dnsErr(fail); if (cname[n]) return cname[n]; throw dnsErr('ENODATA'); },
  resolve4: async (n) => { if (fail) throw dnsErr(fail); if (a[n]) return a[n]; throw dnsErr('ENODATA'); },
  resolve6: async (n) => { if (fail) throw dnsErr(fail); if (aaaa[n]) return aaaa[n]; throw dnsErr('ENOTFOUND'); },
});
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const pagesApi = (body) => ({ call: async (m, p) => { assert.equal(m, 'GET'); assert.equal(p, '/repos/acme/demo/pages'); if (body instanceof Error) throw body; return body; } });

describe('domainProblem', () => {
  test('a plain lowercase host name is fine', () => {
    for (const ok of ['example.com', 'www.example.com', 'my-app.example.co.uk', 'a1.b2.cz', 'xn--bcher-kva.example', 'example.xn--p1ai']) assert.equal(domainProblem(ok), null, ok);
  });
  test('anything that is not a plain name is refused: scheme, path, port, wildcard, address, uppercase, one label, the default github.io name, bad hyphens', () => {
    for (const bad of ['', 'example', 'Example.com', 'https://example.com', 'example.com/', 'example.com/app', 'example.com:8080', '*.example.com', 'exa mple.com', '-a.example.com', 'a-.example.com', 'a..example.com', '.example.com', 'example.com.', '1.2.3.4', 'example.123', 'user@example.com', 'acme.github.io', 'x.acme.github.io', `${'a'.repeat(64)}.com`, `${'a.'.repeat(130)}com`, undefined, null, 5, {}]) assert.notEqual(domainProblem(bad), null, JSON.stringify(bad));
    assert.match(domainProblem('Example.com'), /adapterOptions\.deploy-pages\.domain: write the domain in lowercase/);
  });
});

describe('option `domain`', () => {
  const cfg = (o) => ({ adapterOptions: { 'deploy-pages': o } });
  test('without it the options are exactly what they were (no `domain` key, not even undefined)', () => {
    assert.deepEqual(resolveOptions({ config: {} }), { dir: 'dist', uiDir: '.teamwain/ui' });
    assert.deepEqual(Object.keys(resolveOptions({ config: cfg({ dir: 'site' }) })), ['dir', 'uiDir']);
  });
  test('with a valid domain it is carried; a bad one throws (fail closed)', () => {
    assert.deepEqual(resolveOptions({ config: cfg({ domain: 'example.com' }) }), { dir: 'dist', uiDir: '.teamwain/ui', domain: 'example.com' });
    assert.throws(() => resolveOptions({ config: cfg({ domain: 'https://example.com' }) }), /adapterOptions\.deploy-pages\.domain/);
    assert.throws(() => resolveOptions({ config: cfg({ domain: '' }) }), /domain/);
  });
});

describe('CNAME in the site', () => {
  const opts = { dir: 'dist', uiDir: '.teamwain/ui' };
  test('no domain = not one byte of the published site changes (files and the result are the same as before)', () => {
    const r = root();
    put(r, 'dist/index.html', '<h1>app</h1>');
    put(r, '.teamwain/ui/index.html', 'pulpit');
    const before = stagePages({ root: r, ...opts });
    assert.deepEqual(before, { deploy: true, reason: null, ui: 'copied', dir: 'dist' });
    assert.deepEqual(tree(join(r, 'dist')), ['/index.html=<h1>app</h1>', '/teamwain/index.html=pulpit']);
    assert.equal(existsSync(join(r, 'dist', CNAME_FILE)), false);
  });
  test('with a domain the site gets `CNAME` = the name and a newline, and the result says so', () => {
    const r = root();
    put(r, 'dist/index.html', '<h1>app</h1>');
    assert.deepEqual(stagePages({ root: r, ...opts, domain: 'www.example.com' }), { deploy: true, reason: null, ui: 'none', dir: 'dist', cname: 'written' });
    assert.equal(readFileSync(join(r, 'dist/CNAME'), 'utf8'), 'www.example.com\n');
    assert.equal(stagePages({ root: r, ...opts, domain: 'www.example.com' }).cname, 'same');
    assert.equal(readFileSync(join(r, 'dist/index.html'), 'utf8'), '<h1>app</h1>');
  });
  test('a project WITHOUT a web but with the dashboard gets the CNAME too (the site is published)', () => {
    const r = root();
    put(r, '.teamwain/ui/index.html', 'pulpit');
    const s = stagePages({ root: r, ...opts, domain: 'example.com' });
    assert.deepEqual([s.deploy, s.webless, s.cname], [true, true, 'written']);
    assert.equal(readFileSync(join(r, 'dist/CNAME'), 'utf8'), 'example.com\n');
  });
  test('a skipped run (nothing to publish) writes nothing, not even the folder', () => {
    const r = root();
    const s = stagePages({ root: r, ...opts, domain: 'example.com' });
    assert.deepEqual(s, { deploy: false, reason: 'missing', ui: 'none', dir: 'dist' });
    assert.equal(existsSync(join(r, 'dist')), false);
  });
  test('the domain of the config wins over a CNAME the build made itself', () => {
    const r = root();
    put(r, 'dist/index.html');
    put(r, 'dist/CNAME', 'old.example.org\n');
    assert.equal(stagePages({ root: r, ...opts, domain: 'example.com' }).cname, 'replaced');
    assert.equal(readFileSync(join(r, 'dist/CNAME'), 'utf8'), 'example.com\n');
  });
  test('a CNAME that is a symbolic link is replaced by a file, never written through (the target outside stays untouched)', () => {
    const r = root();
    const outside = root();
    put(outside, 'victim.txt', 'precious');
    put(r, 'dist/index.html');
    symlinkSync(join(outside, 'victim.txt'), join(r, 'dist/CNAME'));
    assert.equal(writeCname(join(r, 'dist'), 'example.com'), 'replaced');
    assert.equal(readFileSync(join(outside, 'victim.txt'), 'utf8'), 'precious');
    assert.equal(lstatSync(join(r, 'dist/CNAME')).isSymbolicLink(), false);
    assert.equal(readFileSync(join(r, 'dist/CNAME'), 'utf8'), 'example.com\n');
  });
  test('the runner: stage with a domain writes the file and says it, in the project language; a bad domain in the config is a config error (exit 2) and writes nothing', async () => {
    for (const [lang, re] of [['en', /the file `dist\/CNAME` with the domain example\.com was written/], ['cs', /do webu se zapsal soubor `dist\/CNAME` s doménou example\.com/], ['de', /Die Datei `dist\/CNAME` mit der Domain example\.com wurde/]]) {
      const r = root();
      const cfg = { schemaVersion: 1, project: { repo: 'acme/demo', language: lang, defaultBranch: 'main' }, adapters: { deploy: 'pages' }, adapterOptions: { 'deploy-pages': { domain: 'example.com' } } };
      writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify(cfg));
      put(r, 'dist/index.html');
      const out = { log: [], err: [] };
      assert.equal(await main(['--which=stage', `--config=${join(r, 'teamwain.config.json')}`], { env: {}, log: (m) => out.log.push(m), err: (m) => out.err.push(m) }), 0);
      assert.match(out.log.join('\n'), re, lang);
      assert.equal(readFileSync(join(r, 'dist/CNAME'), 'utf8'), 'example.com\n');
    }
    const r = root();
    writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en', defaultBranch: 'main' }, adapters: { deploy: 'pages' }, adapterOptions: { 'deploy-pages': { domain: 'https://example.com/' } } }));
    put(r, 'dist/index.html');
    assert.equal(await main(['--which=stage', `--config=${join(r, 'teamwain.config.json')}`], { env: {}, log: () => {}, err: () => {} }), 2);
    assert.equal(existsSync(join(r, 'dist/CNAME')), false);
  });
});

describe('DNS look (checkDns)', () => {
  const D = 'www.example.com';
  const look = (r, domain = D) => checkDns({ domain, repo: 'Acme/demo', resolver: resolver(r) });
  test('the target of a CNAME is the owner, in lowercase, never the repository', () => assert.equal(cnameTargetOf('Acme/demo'), 'acme.github.io'));
  test('CNAME to <owner>.github.io is fine (case and the trailing dot do not matter); a chain is followed', async () => {
    assert.deepEqual(await look({ cname: { [D]: ['Acme.GitHub.io.'] } }), { state: 'ok', found: ['acme.github.io'] });
    assert.equal((await look({ cname: { [D]: ['edge.example.net'], 'edge.example.net': ['acme.github.io'] } })).state, 'ok');
  });
  test('CNAME to somebody else (even the repository name, or another owner) is wrong', async () => {
    assert.deepEqual(await look({ cname: { [D]: ['other.github.io'] } }), { state: 'wrong', found: ['other.github.io'] });
    assert.equal((await look({ cname: { [D]: ['acme.github.io.demo'] } })).state, 'wrong');
    assert.equal((await look({ cname: { [D]: ['a.example.net'], 'a.example.net': ['b.example.net'], 'b.example.net': ['c.example.net'], 'c.example.net': ['d.example.net'], 'd.example.net': ['e.example.net'], 'e.example.net': ['acme.github.io'] } })).state, 'wrong', 'a chain longer than 5 hops is not followed');
  });
  test('A records: all four, or only some, of GitHub are fine; AAAA too; one foreign address spoils it', async () => {
    assert.equal((await look({ a: { 'example.com': [...PAGES_IPV4] } }, 'example.com')).state, 'ok');
    assert.equal((await look({ a: { 'example.com': [PAGES_IPV4[2]] } }, 'example.com')).state, 'ok');
    assert.equal((await look({ a: { 'example.com': [PAGES_IPV4[0]] }, aaaa: { 'example.com': [...PAGES_IPV6] } }, 'example.com')).state, 'ok');
    assert.deepEqual(await look({ a: { 'example.com': [PAGES_IPV4[0], '203.0.113.9'] } }, 'example.com'), { state: 'wrong', found: ['203.0.113.9'] });
    assert.deepEqual(await look({ a: { 'example.com': [PAGES_IPV4[0]] }, aaaa: { 'example.com': ['2001:db8::1'] } }, 'example.com'), { state: 'wrong', found: ['2001:db8::1'] });
  });
  test('no record at all = missing; a resolver failure (timeout, SERVFAIL) = unreadable, never ok', async () => {
    assert.deepEqual(await look({}), { state: 'missing', found: [] });
    for (const fail of ['ETIMEOUT', 'ESERVFAIL', 'ECONNREFUSED']) assert.deepEqual(await look({ fail }), { state: 'unreadable', found: [] }, fail);
    const half = { resolveCname: async () => { throw dnsErr('ENODATA'); }, resolve4: async () => [PAGES_IPV4[0]], resolve6: async () => { throw dnsErr('ETIMEOUT'); } };
    assert.equal((await checkDns({ domain: 'example.com', repo: 'acme/demo', resolver: half })).state, 'unreadable', 'a half answer is not a pass');
  });
  test('the addresses are the four A and four AAAA records of GitHub Pages', () => {
    assert.deepEqual([...PAGES_IPV4], ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153']);
    assert.deepEqual([...PAGES_IPV6], ['2606:50c0:8000::153', '2606:50c0:8001::153', '2606:50c0:8002::153', '2606:50c0:8003::153']);
  });
});

describe('settings and the state', () => {
  test('pagesDomainSettings reads cname and https_enforced (GET only); an unreadable answer is not a pass', async () => {
    assert.deepEqual(await pagesDomainSettings(pagesApi({ cname: 'Example.com', https_enforced: true }), 'acme/demo'), { readable: true, cname: 'example.com', httpsEnforced: true });
    assert.deepEqual(await pagesDomainSettings(pagesApi({ cname: null }), 'acme/demo'), { readable: true, cname: null, httpsEnforced: false });
    assert.deepEqual(await pagesDomainSettings(pagesApi(httpErr(403)), 'acme/demo'), { readable: false, status: 403 });
  });
  test('stateOf: every combination ends in one of the listed words, and ok needs DNS + the domain at GitHub + HTTPS', () => {
    const ok = { state: 'ok', found: [] };
    const s = (dns, settings) => stateOf({ domain: 'example.com', dns, settings });
    assert.equal(s(null, null), 'unknown');
    assert.equal(s({ state: 'unreadable', found: [] }, null), 'unknown');
    assert.equal(s({ state: 'missing', found: [] }, null), 'dns');
    assert.equal(s({ state: 'wrong', found: [] }, { readable: true, cname: 'example.com', httpsEnforced: true }), 'dns');
    assert.equal(s(ok, null), 'dns-ok');
    assert.equal(s(ok, { readable: false }), 'dns-ok');
    assert.equal(s(ok, { readable: true, cname: null, httpsEnforced: true }), 'settings');
    assert.equal(s(ok, { readable: true, cname: 'other.org', httpsEnforced: true }), 'settings');
    assert.equal(s(ok, { readable: true, cname: 'example.com', httpsEnforced: false }), 'https');
    assert.equal(s(ok, { readable: true, cname: 'example.com', httpsEnforced: true }), 'ok');
    assert.deepEqual([...DOMAIN_STATES].sort(), ['dns', 'dns-ok', 'https', 'ok', 'settings', 'unknown']);
  });
  test('inspectDomain: without a resolver the state is unknown and GitHub is not asked; with DNS wrong GitHub is not asked either', async () => {
    const asked = [];
    const gh = { call: async (m, p) => { asked.push(p); return { cname: 'example.com', https_enforced: true }; } };
    assert.equal((await inspectDomain({ domain: 'example.com', repo: 'acme/demo', gh })).state, 'unknown');
    assert.equal((await inspectDomain({ domain: 'example.com', repo: 'acme/demo', gh, resolver: resolver({}) })).state, 'dns');
    assert.deepEqual(asked, []);
    const good = resolver({ a: { 'example.com': [PAGES_IPV4[0]] } });
    assert.equal((await inspectDomain({ domain: 'example.com', repo: 'acme/demo', gh, resolver: good })).state, 'ok');
    assert.deepEqual(asked, ['/repos/acme/demo/pages']);
  });
});
