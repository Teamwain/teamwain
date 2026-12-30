// T10d: the runner of the adapter (stage / enable / comment) with a fake GitHub client: nothing opens a socket, no secret is read.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enablePages, pagesState } from '../lib/enable.mjs';
import { CONFIG_PROFILE_IDS } from '#core/profiles/catalog.mjs';
import { NO_WEB_PROFILES } from '../lib/live-app.mjs';
import { main, mergedPrOf, safeUrl } from '../lib/run.mjs';

const SHA = 'a'.repeat(40);
const project = (language, files = {}) => {
  const r = mkdtempSync(join(tmpdir(), 'pages-run-'));
  writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language, defaultBranch: 'main' }, adapters: { deploy: 'pages' } }));
  for (const [rel, text] of Object.entries(files)) { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); }
  return r;
};
const io = (env = {}, makeClient, status = 404) => { const o = { log: [], err: [], asked: [] }; return { o, io: { pause: 0, fetchPage: async (u) => { o.asked.push(u); if (status instanceof Error) throw status; return { status }; }, env, log: (m) => o.log.push(m), err: (m) => o.err.push(m), makeClient } }; };
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
/** fake client: routes `METHOD path` -> value | Error */
const fake = (routes) => { const calls = []; return { calls, call: async (m, p, body) => { calls.push([m, p, body]); const r = routes[`${m} ${p}`]; if (r instanceof Error) throw r; if (r === undefined) throw httpErr(404); return r; } }; };

describe('stage', () => {
  test('a build with a site: deploy=true, dir, and the output file written for the workflow', async () => {
    const r = project('en', { 'dist/index.html': 'x', '.teamwain/ui/index.html': 'ui' });
    const out = join(r, 'out.txt'); writeFileSync(out, '');
    const { o, io: i } = io({ GITHUB_OUTPUT: out });
    assert.equal(await main([`--which=stage`, `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], i), 0);
    assert.equal(readFileSync(out, 'utf8'), 'deploy=true\ndir=dist\nok=true\n');
    assert.match(o.log.join('\n'), /copied into `dist\/teamwain\/`/);
  });
  test('a project without a web is skipped with a message (exit 0, deploy=false), in the project language', async () => {
    for (const [lang, re] of [['en', /::notice::deploy-pages: the build made no folder `dist`.*not an error/], ['cs', /::notice::deploy-pages: build nevytvořil složku `dist`.*není to chyba/]]) {
      const r = project(lang);
      const out = join(r, 'out.txt'); writeFileSync(out, '');
      const { o, io: i } = io({ GITHUB_OUTPUT: out });
      assert.equal(await main([`--which=stage`, `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], i), 0);
      assert.match(readFileSync(out, 'utf8'), /^deploy=false\n/);
      assert.match(o.log.join('\n'), re);
      assert.deepEqual(o.err, []);
    }
  });
  // T263 (#1597): the build made no first page. `files` = the three ways it happens (the dashboard is always there: `ui-status` writes it before this step).
  const EMPTY = { 'no folder': {}, 'an empty folder': { 'dist/sub/.keep': null }, 'files without index.html': { 'dist/assets/a.js': 'x' }, 'an index.html with nothing in it': { 'dist/index.html': '' } };
  const stage = async (files, { status, client, env = {}, profile } = {}) => {
    const r = project('cs', { '.teamwain/ui/index.html': 'ui', ...Object.fromEntries(Object.entries(files).filter(([, v]) => v !== null)) });
    if (Object.values(files).includes(null)) mkdirSync(join(r, 'dist/sub'), { recursive: true });
    if (profile) writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'cs', defaultBranch: 'main' }, adapters: { deploy: 'pages' }, app: { profile } }));
    const out = join(r, 'out.txt'); writeFileSync(out, '');
    const { o, io: i } = io({ GITHUB_OUTPUT: out, GITHUB_REPOSITORY: 'acme/demo', ...env }, client && (() => client), status);
    const code = await main(['--which=stage', `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], i);
    return { code, out: readFileSync(out, 'utf8'), log: o.log.join('\n'), err: o.err.join('\n'), asked: o.asked, published: existsSync(join(r, 'dist/teamwain')) };
  };
  for (const [name, files] of Object.entries(EMPTY)) {
    test(`T263: ${name}, an app is live = the run fails, nothing is published, the message names the output folder`, async () => {
      const r = await stage(files, { status: 200 });
      assert.equal(r.code, 1);
      assert.equal(r.out, 'deploy=false\ndir=dist\nok=false\n');
      assert.match(r.err, /^::error::.*už na své adrese běží.*složky `dist`/);
      assert.equal(r.published, false);
      assert.match(r.asked[0], /^https:\/\/acme\.github\.io\/demo\/\?teamwain=\d+$/);
    });
    test(`T263: ${name}, no app was ever out = the dashboard is published with a warning and ok=false (no "Open on your phone")`, async () => {
      const r = await stage(files, { status: 404 });
      assert.equal(r.code, 0);
      assert.equal(r.out, 'deploy=true\ndir=dist\nok=false\n');
      assert.match(r.log, /::warning::.*není žádná appka k otevření/);
      assert.equal(r.published, true);
    });
  }
  test('T263: what cannot be found out is never "no app": an outage, a server error, a refused API = the run fails and nothing is published', async () => {
    for (const status of [new Error('no network'), 503, 403]) {
      const r = await stage({}, { status });
      assert.deepEqual([r.code, r.out.split('\n')[0], r.published], [1, 'deploy=false', false], String(status));
      assert.match(r.err, /nepodařilo se zjistit/);
      assert.equal(r.asked.length, status === 403 ? 1 : 3, 'a passing failure is asked again');
    }
    const refused = await stage({}, { env: { GH_TOKEN: 't' }, client: fake({ 'GET /repos/acme/demo': { private: false }, 'GET /repos/acme/demo/pages': httpErr(500) }) });
    assert.deepEqual([refused.code, refused.asked.length], [1, 0]);
  });
  test('T263: with a token the address is the one GitHub serves; Pages switched off = no app; behind a sign-in only a kind without a web goes on', async () => {
    const env = { GH_TOKEN: 't' };
    const client = (pages, repo = { private: false }) => fake({ 'GET /repos/acme/demo': repo, 'GET /repos/acme/demo/pages': pages });
    const own = await stage({}, { env, status: 200, client: client({ html_url: 'https://app.example.com/' }) });
    assert.equal(own.code, 1); assert.match(own.asked[0], /^https:\/\/app\.example\.com\/\?/);
    assert.deepEqual([(await stage({}, { env, status: 200, client: client(httpErr(404)) })).code], [0]);
    const closed = client({ html_url: 'https://x.pages.github.io/', public: false }, { private: true });
    for (const profile of CONFIG_PROFILE_IDS) assert.equal((await stage({}, { env, client: closed, profile })).code, NO_WEB_PROFILES.includes(profile) ? 0 : 1, profile);
  });
  test('T263: every profile of the catalog is in exactly one group: it may have a web on the address, or it never has one (a new profile must be put here on purpose)', async () => {
    const MAY_HAVE_WEB = ['web-pwa', 'web-auth', 'expo', 'flutter'];
    assert.deepEqual([...NO_WEB_PROFILES].sort(), ['android-kotlin', 'ios-swift', 'python-data']);
    assert.deepEqual([...MAY_HAVE_WEB, ...NO_WEB_PROFILES].sort(), [...CONFIG_PROFILE_IDS].sort());
    const unknown = await stage({}, { status: 503, profile: 'something-new' });
    assert.deepEqual([unknown.code, unknown.published], [2, false], 'a profile nobody knows is refused before anything is published');
  });
  test('T263: a project of a kind without an app is not red when nobody can look (a domain without DNS); an app that is live still stops it', async () => {
    const env = { GH_TOKEN: 't' };
    const routes = (pages) => fake({ 'GET /repos/acme/demo': { private: false }, 'GET /repos/acme/demo/pages': pages });
    for (const o of [{ status: new Error('ENOTFOUND') }, { status: 503 }, { env, client: routes(httpErr(500)) }]) {
      for (const profile of ['python-data', 'android-kotlin', 'ios-swift']) {
        const r = await stage({}, { ...o, profile });
        assert.deepEqual([r.code, r.out, r.published], [0, 'deploy=true\ndir=dist\nok=false\n', true], profile);
        assert.match(r.log, /::warning::.*není žádná appka k otevření/);
      }
      for (const profile of ['web-pwa', 'web-auth', 'expo', 'flutter']) { // Expo and Flutter export a web too, so an app may be out there
        const r = await stage({}, { ...o, profile });
        assert.deepEqual([r.code, r.out, r.published], [1, 'deploy=false\ndir=dist\nok=false\n', false], profile);
        assert.match(r.err, /nepodařilo se zjistit/);
      }
    }
    const live = await stage({}, { status: 200, profile: 'python-data' });
    assert.deepEqual([live.code, live.published], [1, false]);
    assert.match(live.err, /už na své adrese běží/);
  });
  test('T263: the way out written in the message works: after "Unpublish site", or without a domain that leads elsewhere, the next run publishes the dashboard', async () => {
    const env = { GH_TOKEN: 't' };
    const routes = (pages) => fake({ 'GET /repos/acme/demo': { private: false }, 'GET /repos/acme/demo/pages': pages });
    for (const profile of ['web-pwa', 'web-auth', 'python-data']) {
      const before = await stage({}, { env, status: 200, client: routes({ html_url: 'https://app.example.com/' }), profile });
      assert.equal(before.code, 1); assert.match(before.err, /Settings → Pages.*Unpublish site.*Custom domain.*spusťte běh znovu/);
      for (const pages of [httpErr(404), { html_url: 'https://acme.github.io/demo/' }]) { // GitHub knows no site any more, or it does and the address answers 404
        const after = await stage({}, { env, status: 404, client: routes(pages), profile });
        assert.deepEqual([after.code, after.published], [0, true], profile);
        if (after.asked.length) assert.match(after.asked[0], /^https:\/\/acme\.github\.io\/demo\/\?/);
      }
    }
  });
  test('T263: a build with an app asks nobody', async () => {
    const r = await stage({ 'dist/index.html': '<h1>app</h1>' }, { status: new Error('must not be asked') });
    assert.deepEqual([r.code, r.asked.length], [0, 0]);
  });
  test('usage and config problems are exit 2', async () => {
    assert.equal(await main([], io().io), 2);
    assert.equal(await main(['--which=stage', '--config=/nonexistent/teamwain.config.json'], io().io), 2);
  });
});

describe('enable', () => {
  test('already on / switched on / another source / refused (403) -> a manual step, never a failure', async () => {
    assert.deepEqual(await enablePages(fake({ 'GET /repos/a/b/pages': { build_type: 'workflow', html_url: 'https://a.github.io/b/' } }), 'a/b'), { status: 'already', url: 'https://a.github.io/b/', settings: 'https://github.com/a/b/settings/pages' });
    const on = fake({ 'POST /repos/a/b/pages': { html_url: 'https://a.github.io/b/' } });
    assert.equal((await enablePages(on, 'a/b')).status, 'enabled');
    assert.deepEqual(on.calls.at(-1), ['POST', '/repos/a/b/pages', { build_type: 'workflow' }]);
    const other = fake({ 'GET /repos/a/b/pages': { build_type: 'legacy' } });
    assert.equal((await enablePages(other, 'a/b')).status, 'other-source');
    assert.equal(other.calls.length, 1, 'another source is never switched silently');
    assert.equal((await enablePages(fake({ 'POST /repos/a/b/pages': httpErr(403) }), 'a/b')).status, 'manual');
    assert.equal((await enablePages(fake({ 'GET /repos/a/b/pages': httpErr(403) }), 'a/b')).status, 'manual');
  });
  test('pagesState is read only (GET) and tells off / on / other / unreadable', async () => {
    assert.equal((await pagesState(fake({}), 'a/b')).state, 'off');
    assert.equal((await pagesState(fake({ 'GET /repos/a/b/pages': { build_type: 'workflow' } }), 'a/b')).state, 'on');
    assert.equal((await pagesState(fake({ 'GET /repos/a/b/pages': { build_type: 'legacy' } }), 'a/b')).state, 'other');
    assert.deepEqual(await pagesState(fake({ 'GET /repos/a/b/pages': httpErr(500) }), 'a/b'), { state: 'unreadable', url: '', status: 500 });
  });
  test('the CLI prints the settings page on a refusal and needs a token', async () => {
    const r = project('en');
    const cfg = `--config=${join(r, 'teamwain.config.json')}`;
    assert.equal(await main(['--which=enable', cfg], io({}).io), 2);
    const { o, io: i } = io({ GH_TOKEN: 't', GITHUB_REPOSITORY: 'acme/demo' }, () => fake({ 'POST /repos/acme/demo/pages': httpErr(403) }));
    assert.equal(await main(['--which=enable', cfg], i), 0);
    assert.match(o.log.join('\n'), /settings\/pages -> Source: GitHub Actions/);
  });
});

describe('comment "Open your app"', () => {
  const pulls = [{ number: 7, merged_at: null }, { number: 9, merged_at: '2026-12-13T10:00:00Z', merge_commit_sha: SHA }];
  test('picks the merged PR of the commit', async () => {
    assert.equal(await mergedPrOf(fake({ [`GET /repos/a/b/commits/${SHA}/pulls?per_page=10`]: pulls }), 'a/b', SHA), 9);
    assert.equal(await mergedPrOf(fake({ [`GET /repos/a/b/commits/${SHA}/pulls?per_page=10`]: [] }), 'a/b', SHA), null);
  });
  test('writes the comment in the language of the project (en / cs) under the merged PR', async () => {
    for (const [lang, text] of [['en', 'Open on your phone: https://acme.github.io/demo/'], ['cs', 'Otevřete na telefonu: https://acme.github.io/demo/']]) {
      const r = project(lang);
      const c = fake({ [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: pulls, 'POST /repos/acme/demo/issues/9/comments': {} });
      const { o, io: i } = io({ GH_TOKEN: 't', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', PAGES_URL: 'https://acme.github.io/demo/' }, () => c);
      assert.equal(await main(['--which=comment', `--config=${join(r, 'teamwain.config.json')}`], i), 0);
      assert.deepEqual(c.calls.at(-1), ['POST', '/repos/acme/demo/issues/9/comments', { body: text }]);
      assert.match(o.log.join('\n'), /PR #9/);
      const again = fake({ [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: pulls, 'GET /repos/acme/demo/issues/9/comments?per_page=100': [{ body: 'thanks' }, { body: `${text}\n` }] });
      assert.equal(await main(['--which=comment', `--config=${join(r, 'teamwain.config.json')}`], io({ GH_TOKEN: 't', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', PAGES_URL: 'https://acme.github.io/demo/' }, () => again).io), 0);
      assert.ok(again.calls.every(([m]) => m === 'GET'), 'the same link is not written twice');
    }
  });
  test('a direct push (no PR) only logs the address; a bad address or commit writes nothing', async () => {
    const r = project('en');
    const cfg = `--config=${join(r, 'teamwain.config.json')}`;
    const env = { GH_TOKEN: 't', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', PAGES_URL: 'https://acme.github.io/demo/' };
    const c = fake({ [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: [] });
    const { o, io: i } = io(env, () => c);
    assert.equal(await main(['--which=comment', cfg], i), 0);
    assert.ok(c.calls.every(([m]) => m === 'GET'));
    assert.match(o.log.join('\n'), /Open your app: https:\/\/acme\.github\.io\/demo\//);
    for (const bad of ['http://x.io/', 'javascript:alert(1)', 'https://u:p@x.io/', 'https://x.io/#f', '']) { assert.equal(safeUrl(bad), null, bad); assert.equal(await main(['--which=comment', cfg], io({ ...env, PAGES_URL: bad }, () => fake({})).io), 1); }
    assert.equal(await main(['--which=comment', cfg], io({ ...env, GITHUB_SHA: 'nope' }, () => fake({})).io), 2);
  });
  test('no secret value is printed: only the token of the job is read and it never reaches a log line', async () => {
    const r = project('en');
    const { o, io: i } = io({ GH_TOKEN: 'ghs_SECRETVALUE123', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', PAGES_URL: 'https://acme.github.io/demo/' }, () => fake({ [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: httpErr(500) }));
    assert.equal(await main(['--which=comment', `--config=${join(r, 'teamwain.config.json')}`], i), 1);
    assert.doesNotMatch([...o.log, ...o.err].join('\n'), /SECRETVALUE/);
  });
});
