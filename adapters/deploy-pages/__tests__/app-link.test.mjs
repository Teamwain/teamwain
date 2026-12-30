// T143 (#1306): when a project gets a link to one file instead of Pages, what is saved and what the comment says. A fake GitHub client; nothing opens a socket.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, missingKeys } from '#core/i18n/index.mjs';
import { APP_FILE, MERGED_MARKER, appComment, appMark, appUrl, whereToOpen } from '../lib/app-link.mjs';
import { REASONS } from '../lib/one-file.mjs';
import { COMMENT_MARKER } from '../lib/preview-announce.mjs';
import { main as preview } from '../lib/preview-run.mjs';
import { main as deploy } from '../lib/run.mjs';

const SHA = 'a'.repeat(40);
const URL_OK = 'https://github.com/acme/demo/actions/runs/77/artifacts/5';
const ENV = { GH_TOKEN: 't', GITHUB_SHA: SHA, GITHUB_REPOSITORY: 'acme/demo', GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '77', APP_URL: URL_OK, APP_REASON: '' };
const REPO = 'GET /repos/acme/demo', PAGES = 'GET /repos/acme/demo/pages';
const httpErr = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
const fake = (routes) => {
  const calls = [];
  const call = async (m, p, body) => { calls.push([m, p, body]); const r = routes[`${m} ${p}`]; if (r instanceof Error) throw r; if (r === undefined) throw httpErr(404); return r; };
  return { calls, call, paginate: (p) => call('GET', p) };
};
const NO_PAGES = { [REPO]: { private: true } };
const project = (files = {}, app) => {
  const r = mkdtempSync(join(tmpdir(), 'app-link-'));
  const all = { 'teamwain.config.json': JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', language: 'en', defaultBranch: 'main' }, adapters: { deploy: 'pages' }, ...(app && { app }) }), ...files };
  for (const [rel, text] of Object.entries(all)) { mkdirSync(join(r, rel, '..'), { recursive: true }); writeFileSync(join(r, rel), text); }
  return r;
};
const WEB = { 'dist/index.html': '<!doctype html><head></head><script src="a.js"></script>', 'dist/a.js': '1' };
const run = async (main, args, root, routes, env = ENV) => {
  const out = join(root, 'out.txt'); writeFileSync(out, '');
  const log = [], gh = fake(routes);
  const code = await main([...args, `--config=${join(root, 'teamwain.config.json')}`, '--github-output'], { env: { ...env, GITHUB_OUTPUT: out }, log: (m) => log.push(m), err: (m) => log.push(m), makeClient: () => gh });
  return { code, log: log.join('\n'), calls: gh.calls, out: Object.fromEntries(readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2))) };
};

describe('who decides: the answer of GitHub', () => {
  const CASES = [
    ['private without Pages', NO_PAGES, 'file'],
    ['private with Pages', { ...NO_PAGES, [PAGES]: { build_type: 'workflow' } }, 'pages'],
    ['public without Pages', { [REPO]: { private: false } }, 'pages'],
    ['a private copy (fork)', { [REPO]: { private: true, fork: true } }, 'pages'],
    ['GitHub does not answer', { [REPO]: httpErr(503) }, 'pages'],
    ['the question about Pages is refused', { ...NO_PAGES, [PAGES]: httpErr(403) }, 'pages'],
    ['the question about Pages fails', { ...NO_PAGES, [PAGES]: httpErr(500) }, 'pages'],
  ];
  for (const [name, routes, want] of CASES) {
    test(`${name} -> ${want}, after a merge and before it`, async () => {
      assert.equal(await whereToOpen(fake(routes), 'acme/demo'), want);
      const root = project({ ...WEB, '.teamwain/ui/index.html': 'DASHBOARD' });
      const merged = await run(deploy, ['--which=stage'], root, routes);
      assert.equal(merged.code, 0);
      assert.deepEqual(merged.out, want === 'file' ? { deploy: 'false', dir: 'dist', target: APP_FILE, reason: '' } : { deploy: 'true', dir: 'dist', ok: 'true' });
      assert.equal(existsSync(join(root, APP_FILE)), want === 'file');
      assert.equal(existsSync(join(root, 'dist/teamwain/index.html')), want === 'pages');
      assert.deepEqual((await run(preview, ['--which=gate'], root, routes)).out, { on: 'true', result: 'en', state: want });
    });
  }
  test('a workflow of an older version (no token in the step) asks nothing and works as before', async () => {
    const root = project(WEB);
    const a = await run(deploy, ['--which=stage'], root, NO_PAGES, {}), b = await run(preview, ['--which=gate'], root, NO_PAGES, {});
    assert.deepEqual([a.out, b.out, a.calls, b.calls], [{ deploy: 'true', dir: 'dist', ok: 'true' }, { on: 'true', result: 'en' }, [], []]);
  });
});

describe('what is saved', () => {
  test('no web app = quiet and green; sign-in and an app that cannot be one file = a reason; an old file never stays', async () => {
    const cases = [[{}, undefined, ''], [WEB, { profile: 'web-auth' }, 'signin'], [WEB, { profile: 'expo' }, ''], [{ ...WEB, 'dist/b.json': '1' }, undefined, 'parts'], [{ ...WEB, 'dist/.env': 'SECRET=1' }, undefined, 'other'], [{ 'dist/teamwain/index.html': 'x' }, undefined, '']];
    for (const [files, app, reason] of cases) {
      const root = project({ ...files, [APP_FILE]: 'old' }, app);
      const r = await run(deploy, ['--which=stage'], root, NO_PAGES);
      assert.deepEqual([r.code, r.out], [0, { deploy: 'false', dir: 'dist', target: '', reason }], JSON.stringify([files, app]));
      assert.equal(existsSync(join(root, APP_FILE)), false);
      assert.doesNotMatch(r.log, /SECRET/);
    }
    assert.deepEqual((await run(preview, ['--which=app'], project(WEB), {})).out, { target: APP_FILE, reason: '' });
  });
});

describe('the comment', () => {
  const now = new Date('2026-12-28T10:00:00Z');
  const say = (env = {}, preview = false, language = 'en') => appComment({ config: { project: { language } }, env: { ...ENV, ...env }, preview, now });
  test('says who can open it, that it is for trying out, until when, and what a permanent address needs; in plain words in every language', () => {
    for (const lang of LANGUAGES) for (const p of [false, true]) {
      const text = say({}, p, lang);
      assert.ok(text.includes(`](${URL_OK})`) && /28.*2027|2027.*28/.test(text) && text.includes('GitHub'), text);
      assert.doesNotMatch(text.replace(URL_OK, ''), /\{\w+\}|artifact|Pages|workflow|repo|token|HTML/i);
    }
    for (const lang of LANGUAGES) for (const why of REASONS) assert.doesNotMatch(say({ APP_REASON: why, APP_URL: '' }, false, lang), /cli\.|\{\w+\}|https:/);
    assert.match(say(), /March 28, 2027/);
    assert.match(say({}, true), /December 28, 2026 at 10:00.AM UTC\).*newer edit cannot be built/); // the comment stays when the next push fails, so it says what it shows
    assert.match(say({ GITHUB_RETENTION_DAYS: '7' }), /January 4, 2027/);
    assert.deepEqual(missingKeys().filter((k) => k.startsWith('cli.app')), []);
  });
  test('only a file of this very run is linked; without one the comment says why', () => {
    for (const bad of ['', 'https://evil.example/1', 'https://github.com/acme/other/actions/runs/77/artifacts/5', 'https://github.com/acme/demo/actions/runs/78/artifacts/5', `${URL_OK})[x](https://evil.example`]) {
      assert.equal(appUrl(bad, ENV), null, bad);
      assert.match(say({ APP_URL: bad }), /could not be saved/);
    }
    assert.match(say({ APP_REASON: 'pages' }), /several pages/);
    assert.match(say({ APP_REASON: '`evil`' }), /could not be saved/);
  });
  test('T229: in front of the link stands the version the file shows; without a known version, without a link and after a merge nothing changes', () => {
    const at = (o = {}, env = {}, language = 'en') => appComment({ config: { project: { language } }, env: { ...ENV, ...env }, preview: true, now, ...o });
    for (const lang of LANGUAGES) { const text = at({ sha: SHA }, {}, lang); assert.equal(text, `${appMark(SHA)}\n${say({}, true, lang)}`); assert.ok(text.split('\n')[1].includes(`](${URL_OK})`), 'the link is on the line under the mark'); }
    for (const sha of [undefined, '', 'x', SHA.toUpperCase(), `${SHA} -->`]) assert.equal(at({ sha }), say({}, true), String(sha));
    for (const env of [{ APP_URL: '' }, { APP_REASON: 'pages' }]) assert.equal(at({ sha: SHA }, env), say(env, true));
    assert.equal(at({ sha: SHA, preview: false }), say());
  });
  test('T229: the version comes from the event of the run; an event without it leaves the comment as it was', async () => {
    for (const [event, want] of [[{ pull_request: { head: { sha: SHA } } }, `${COMMENT_MARKER}\n${appMark(SHA)}\n**[Open the app](${URL_OK})**`], [{}, `${COMMENT_MARKER}\n**[Open the app](${URL_OK})**`]]) {
      const root = project({ 'e.json': JSON.stringify(event) }), r = await run(preview, ['--which=open', '--number=9'], root, { 'GET /issues/9/comments': [], 'POST /issues/9/comments': {} }, { ...ENV, GITHUB_EVENT_PATH: join(root, 'e.json') });
      assert.ok(r.calls.at(-1)[2].body.startsWith(want), r.calls.at(-1)[2].body);
    }
  });
  test('one comment: under the merged pull request, and the same one as the Pages preview while it is open', async () => {
    const pulls = { [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: [{ number: 9, merged_at: 'x', merge_commit_sha: SHA }] };
    const comments = (marker) => ({ 'GET /issues/9/comments': [{ id: 3, user: { login: 'someone' }, body: marker }, { id: 4, user: { login: 'github-actions[bot]' }, body: `${marker}\nold` }], 'PATCH /issues/comments/4': {} });
    for (const [main, args, marker] of [[deploy, ['--which=open'], MERGED_MARKER], [preview, ['--which=open', '--number=9'], COMMENT_MARKER]]) {
      const first = await run(main, args, project(), { ...pulls, 'GET /issues/9/comments': [], 'POST /issues/9/comments': {} });
      assert.equal(first.calls.at(-1)[0], 'POST');
      assert.ok(first.calls.at(-1)[2].body.startsWith(`${marker}\n`) && first.calls.at(-1)[2].body.includes(URL_OK));
      const again = await run(main, args, project(), { ...pulls, ...comments(marker) });
      assert.deepEqual(again.calls.at(-1).slice(0, 2), ['PATCH', '/issues/comments/4']);
      const refused = await run(main, args, project(), { ...pulls, 'GET /issues/9/comments': httpErr(500) });
      assert.deepEqual([refused.code, /::warning::/.test(refused.log)], [0, true]);
    }
    const direct = await run(deploy, ['--which=open'], project(), { [`GET /repos/acme/demo/commits/${SHA}/pulls?per_page=10`]: [] });
    assert.deepEqual([direct.code, direct.calls.length], [0, 1]);
  });
});
