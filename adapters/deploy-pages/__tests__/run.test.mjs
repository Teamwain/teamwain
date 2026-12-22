// T10d: the runner of the adapter (stage / enable / comment) with a fake GitHub client: nothing opens a socket, no secret is read.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { enablePages, pagesState } from '../lib/enable.mjs';
import { main, mergedPrOf, safeUrl } from '../lib/run.mjs';

const SHA = 'a'.repeat(40);
const project = (language, files = {}) => {
  const r = mkdtempSync(join(tmpdir(), 'pages-run-'));
  writeFileSync(join(r, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language, defaultBranch: 'main' }, adapters: { deploy: 'pages' } }));
  for (const [rel, text] of Object.entries(files)) { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); }
  return r;
};
const io = (env = {}, makeClient) => { const o = { log: [], err: [] }; return { o, io: { env, log: (m) => o.log.push(m), err: (m) => o.err.push(m), makeClient } }; };
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
/** fake client: routes `METHOD path` -> value | Error */
const fake = (routes) => { const calls = []; return { calls, call: async (m, p, body) => { calls.push([m, p, body]); const r = routes[`${m} ${p}`]; if (r instanceof Error) throw r; if (r === undefined) throw httpErr(404); return r; } }; };

describe('stage', () => {
  test('a build with a site: deploy=true, dir, and the output file written for the workflow', async () => {
    const r = project('en', { 'dist/index.html': 'x', '.teamwain/ui/index.html': 'ui' });
    const out = join(r, 'out.txt'); writeFileSync(out, '');
    const { o, io: i } = io({ GITHUB_OUTPUT: out });
    assert.equal(await main([`--which=stage`, `--config=${join(r, 'teamwain.config.json')}`, '--github-output'], i), 0);
    assert.equal(readFileSync(out, 'utf8'), 'deploy=true\ndir=dist\n');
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
    for (const [lang, text] of [['en', 'Open on your phone: https://acme.github.io/demo/'], ['cs', 'Otevři na telefonu: https://acme.github.io/demo/']]) {
      const r = project(lang);
      const c = fake({ [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: pulls, 'POST /repos/acme/demo/issues/9/comments': {} });
      const { o, io: i } = io({ GH_TOKEN: 't', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', PAGES_URL: 'https://acme.github.io/demo/' }, () => c);
      assert.equal(await main(['--which=comment', `--config=${join(r, 'teamwain.config.json')}`], i), 0);
      assert.deepEqual(c.calls.at(-1), ['POST', '/repos/acme/demo/issues/9/comments', { body: text }]);
      assert.match(o.log.join('\n'), /PR #9/);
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
