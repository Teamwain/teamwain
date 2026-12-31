// T94g1 (#911): the whole replay over a fake GitHub — the four results, paging, limits of GitHub, only GET, no text of the project in the output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../replay/reader.mjs';
import { AFTER, BEFORE, REPO, RISK, SECRET_TEXT, TRAIN, config, github, json, replayed, results, run, sha } from './replay-helpers.mjs';

const FOUR = [
  { n: 1 },
  { n: 2, files: ['auth/login.js'] },
  { n: 3, merged: false },
  { n: 4, runs: [] },
  { n: 5, files: ['auth/login.js'], reviews: [{ state: 'APPROVED', submitted_at: BEFORE, commit_id: sha(5), author_association: 'OWNER', user: { login: 'boss', type: 'User' } }] },
];

test('all four results, the looser first, a PR without labels', async (t) => {
  const report = await json(t, github(FOUR));
  assert.deepEqual(results(report), { 1: 'same', 2: 'stricter waitsForPerson', 3: 'looser nothingStops', 4: 'unknown noTests', 5: 'same' });
  assert.deepEqual(report.counts, { looser: 1, stricter: 1, unknown: 1, same: 2 });
  assert.deepEqual(report.pulls.map((p) => p.number), [3, 2, 4, 5, 1]);
  assert.equal(report.complete, true);
});

test('the table: the four results and no text of the project gets out', async (t) => {
  const text = await run(t, github(FOUR));
  assert.match(text, /Teamwain volnější +1\n +Teamwain přísnější +1\n +nejde určit +1\n +stejně +2/);
  for (const out of [text, JSON.stringify(await json(t, github(FOUR)))]) assert.ok(!out.includes('IGNORE'));
});

test('a label added after the merge does not count', async (t) => {
  const label = (created_at) => [{ event: 'labeled', created_at, label: { name: 'blocked' }, actor: { login: 'boss' } }];
  assert.deepEqual(results(await json(t, github([{ n: 1, events: label(BEFORE) }, { n: 2, events: label(AFTER) }]))), { 1: 'stricter stopLabel', 2: 'same' });
});

test('missing data is never the same: every read that fails alone', async (t) => {
  for (const path of ['/pulls/1/files', '/issues/1/events', '/commits/', `/commits/${sha(1)}/statuses`, `/commits/${sha(1)}/check-runs`, '/compare/', '/pulls/1/reviews']) {
    const report = await json(t, github([{ n: 1 }], { broken: { [path]: { status: 403 } } }));
    assert.equal(report.pulls[0].result, 'unknown', path);
    assert.equal(report.complete, true, 'no right to read one thing is not the limit');
  }
  assert.equal((await json(t, github([{ n: 1 }], { broken: { '/compare/': { status: 500 } } }))).pulls[0].result, 'unknown');
});

test('files outside touches stop the PR, an unreadable task is unknown', async (t) => {
  const issues = { 7: { user: { login: 'boss' }, body: '<!-- prompt-meta v1\ntouches: docs/**\n-->' } };
  const gh = github([{ n: 1, body: 'Refs #7' }, { n: 2, body: 'Refs #7', files: ['docs/a.md'] }], { issues });
  assert.deepEqual(results(await json(t, gh)), { 1: 'stricter scope', 2: 'same' });
  assert.equal(gh.calls.filter((c) => c.path === '/issues/7').length, 1, 'one task is read once');
  assert.deepEqual(results(await json(t, github([{ n: 1, body: 'Refs #7' }], { broken: { '/issues/7': { status: 403 } } }))), { 1: 'unknown scope' });
  const off = await run(t, github([{ n: 1, body: 'Refs #7' }], { issues }), { train: { ...TRAIN, scopeCheck: undefined } });
  assert.match(off, /stejně +1[\s\S]*mimo zadání \(touches\) mělo 1 PR: #1/);
});

test('risk from the content of the files: an endpoint is B, an unreadable file is unknown', async (t) => {
  const risk = { b: { ...RISK.b, contentScope: ['src/**'], contentPatterns: ['onCall'] } };
  const result = async (o) => results(await json(t, github([{ n: 1 }], o), { risk }))[1];
  assert.equal(await result({ contents: { 'src/a.js': 'onCall()' } }), 'stricter waitsForPerson');
  assert.equal(await result({ contents: { 'src/a.js': 'x' } }), 'same');
  assert.equal(await result({ broken: { '/contents/': { status: 403 } } }), 'unknown risk');
});

test('weakened tests: the kind is shown, the line of the project is not', async (t) => {
  const files = [{ filename: 'a.test.js', status: 'modified', patch: `+it.skip('${SECRET_TEXT}')` }];
  const report = await json(t, github([{ n: 1, files }]), { risk: { b: { ...RISK.b, testWeakening: { mode: 'enforce' } } } });
  assert.equal(report.pulls[0].teamwain.riskReasons[0], 'oslabení testů');
  assert.ok(!JSON.stringify(report).includes('IGNORE'));
});

test('a team: an unreadable author of the task is unknown, not stricter', async (t) => {
  const pr = { ...FOUR[4], n: 5, body: 'Refs #7' };
  const o = { cfg: { trust: { actors: ['boss', 'ann'] } }, train: { ...TRAIN, scopeCheck: undefined } };
  assert.deepEqual(results(await json(t, github([pr], { broken: { '/issues/7': { status: 403 } } }), o)), { 5: 'unknown approvals' });
  assert.deepEqual(results(await json(t, github([pr], { issues: { 7: { user: { login: 'ann' }, body: '' } } }), o)), { 5: 'same' });
});

test('paging: PRs, files and checks beyond the first page', async (t) => {
  const many = Array.from({ length: 130 }, (_, i) => ({ n: i + 1 }));
  const gh = github(many);
  assert.equal((await json(t, gh, { limit: 120 })).pulls.length, 120);
  assert.deepEqual(gh.calls.filter((c) => c.path === '/pulls').map((c) => c.page), ['1', '2']);
  const files = [...Array.from({ length: 100 }, (_, i) => `src/${i}.js`), 'auth/x.js'];
  const runs = Array.from({ length: 101 }, (_, i) => ({ id: i, name: `t${i}`, status: 'completed', conclusion: i === 100 ? 'failure' : 'success', started_at: BEFORE, completed_at: BEFORE }));
  assert.deepEqual(results(await json(t, github([{ n: 1, files }, { n: 2, runs }]))), { 1: 'stricter waitsForPerson', 2: 'stricter redTests' });
});

test('the limit of GitHub: the run ends, says it is not complete and drops the unfinished PR', async (t) => {
  for (const hit of [{ status: 429 }, { status: 403, headers: { 'x-ratelimit-remaining': '0' } }, { status: 403, headers: { 'retry-after': '60' } }]) {
    const report = await json(t, github([{ n: 1 }, { n: 2 }], { broken: { '/pulls/2/files': hit } }));
    assert.deepEqual([report.complete, report.pulls.length, report.found], [false, 1, 2]);
  }
  const low = github([{ n: 1 }, { n: 2 }, { n: 3 }], { remaining: (n) => 108 - n });
  const text = await run(t, low);
  assert.match(text, /^⚠️ NEÚPLNÉ/);
  assert.ok(low.calls.length < 20, 'it stops before the limit is used up');
  assert.equal((await json(t, github([{ n: 1 }], { broken: { '/pulls': { status: 429 } } }))).complete, false);
});

test('the reader: only GET, only this repository', async () => {
  let asked = 0;
  const gh = createReader({ token: 'x', repo: REPO, backoffMs: 0, fetchImpl: async () => { asked += 1; return new Response('{}'); } });
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(gh.call(method, '/issues/1'), /only GET/);
  await assert.rejects(gh.call('GET', '/repos/acme/other/pulls'), /outside/);
  await assert.rejects(gh.call('GET', 'https://example.com/'), /outside/);
  assert.equal(asked, 0);
  assert.equal(gh.graphql, undefined);
  await gh.call('GET', '/pulls');
  assert.equal(gh.calls(), 1);
});

test('one name in two check suites: a green check does not hide a red one', async (t) => {
  const check = (id, conclusion) => ({ id, name: 'test', status: 'completed', conclusion, started_at: BEFORE, completed_at: BEFORE, check_suite: { id } });
  assert.deepEqual(results(await json(t, github([{ n: 1, runs: [check(1, 'failure'), check(2, 'success')] }]))), { 1: 'stricter redTests' });
});

test('an approval dismissed after the merge still was an approval', async (t) => {
  const reviews = [{ id: 9, state: 'DISMISSED', submitted_at: BEFORE, commit_id: sha(1), author_association: 'OWNER', user: { login: 'boss', type: 'User' } }];
  const events = [{ event: 'review_dismissed', created_at: AFTER, dismissed_review: { review_id: 9, state: 'approved' } }];
  assert.deepEqual(results(await json(t, github([{ n: 1, reviews, events }]))), { 1: 'looser noPersonNeeded' });
  assert.deepEqual(results(await json(t, github([{ n: 1, reviews }]))), { 1: 'unknown approvals' });
});

test('a PR closed while its tests were running is unknown', async (t) => {
  const runs = [{ id: 1, name: 'test', status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: AFTER }];
  assert.deepEqual(results(await json(t, github([{ n: 1, runs, merged: false }, { n: 2, runs }]))), { 1: 'unknown runningTests', 2: 'stricter runningTests' });
});

test('without redCheckWatch the report says what cannot be told and what to add', async (t) => {
  const pr = { n: 1, runs: [{ id: 1, name: 'labeler', status: 'completed', conclusion: 'success', started_at: BEFORE, completed_at: BEFORE }] };
  assert.match(await run(t, github([pr])), /Nejde poznat, které kontroly jsou testy.*červeným testem.*\. Doplňte .*redCheckWatch/);
  assert.match((await json(t, github([pr]))).notes[0], /^noCheckWatch$/);
  const watched = await json(t, github([pr]), { train: { ...TRAIN, redCheckWatch: ['test'] } });
  assert.deepEqual([watched.notes, results(watched)], [[], { 1: 'unknown noTests' }]);
});

test('a redirect is not followed: a moved task is a failed read', async (t) => {
  const gh = github([{ n: 1, body: 'Refs #7' }], { broken: { '/issues/7': { status: 301, headers: { location: 'https://api.github.com/repositories/1/issues/7' } } } });
  const modes = new Set();
  const { fetchImpl } = gh;
  gh.fetchImpl = (url, init) => { modes.add(init.redirect); return fetchImpl(url, init); };
  const report = await json(t, gh);
  assert.deepEqual([results(report), report.failedReads > 0, [...modes]], [{ 1: 'unknown scope' }, true, ['manual']]);
});

test('more commits than GitHub returns: commits and weakened tests are unknown', async (t) => {
  const files = [{ filename: 'a.test.js', status: 'modified', patch: '+it.skip(1)' }];
  const risk = { b: { ...RISK.b, testWeakening: { mode: 'enforce' } } };
  const report = await json(t, github([{ n: 1, files }], { totalCommits: 251 }), { risk });
  assert.deepEqual([results(report), report.pulls[0].teamwain.risk], [{ 1: 'unknown commits risk' }, 'unknown']);
});

test('failed reads are counted in the output, the secondary limit ends the run', async (t) => {
  const broken = { '/pulls/1/reviews': { status: 403 } };
  assert.equal((await json(t, github([{ n: 1 }], { broken }))).failedReads, 1);
  assert.match(await run(t, github([{ n: 1 }], { broken })), /Nepovedená čtení GitHubu: 1\./);
  const fine = github([{ n: 1, body: 'Refs #404' }]);
  assert.equal((await json(t, fine)).failedReads, 0, '404 is an answer');
  const limited = await json(t, github([{ n: 1 }], { broken: { '/pulls/1/reviews': { status: 403, message: 'You have exceeded a secondary rate limit.' } } }));
  assert.deepEqual([limited.complete, limited.pulls.length], [false, 0]);
});

test('another main branch than in the settings ends the comparison', async (t) => {
  await assert.rejects(replayed(t, github([{ n: 1 }]), { cfg: { project: { ...config().project, defaultBranch: 'dev' } } }), { code: 'defaultBranch' });
});
