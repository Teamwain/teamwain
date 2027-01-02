// T86n (#1093): the overview says what the team is working on right now and what it has done this month, on the real Worker with a made-up GitHub. Every number and "is working" has to come from GitHub.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { accepts } from '#core/protocol/tokens.mjs';
import { returnBody } from '../../../worker/src/desk-text.mjs';
import { jobsOf, monthOf } from '../../../worker/src/desk-team.mjs';
import { opened, PULL, SHA } from './desk-harness.mjs';
import { cs, F, JS, LANGS, memory, P, ready } from './prehled-page.mjs';

const B = createRequire(import.meta.url)(join(JS, 'board.js'));
const label = (id) => accepts(`label.${id}`);
const issue = (number, name, over = {}) => ({ number, title: `Úkol ${number}`, html_url: `https://github.com/alice/proj/issues/${number}`, labels: name ? [{ name }] : [], ...over });
const col = (html, k, lang = 'cs') => html.split('<div class="col col-').slice(1).find((c) => c.startsWith(`${k}"><h4>${P.esc(P.tr(lang, `col.${k}`))}`));
const total = (part) => /<span class="total muted">([^<]*)</.exec(part)?.[1];
const field = (html, k) => new RegExp(`<li><span class="muted">${cs(k)}</span><strong>([^<]*)</strong>`).exec(html)?.[1];
/** A run of the publication, on the main branch and by a push unless said otherwise; `web` = how its job `deploy` ended. */
const pub = (id, conclusion, web, over = {}) => ({ id, conclusion, event: 'push', head_branch: 'main', updated_at: `2026-12-24T09:${id}:00Z`, jobs: [{ name: 'installed', conclusion: 'success' }, { name: 'deploy', conclusion: web }], ...over });
const read = async (h) => (await h.req('GET', '/api/desk/overview', { token: h.token })).json();
const lead = (html) => /<p class="lead"><span class="dot (?:ok|warn)" aria-hidden="true"><\/span>([^<]*)</.exec(html)[1];
const codex = (n, over = {}) => ({ path: '.github/workflows/codex-session.yml', status: 'in_progress', display_title: `Codex session - issue #${n} (implementator)`, run_started_at: '2026-12-25T08:00:00Z', ...over });
const NOW = new Date(), MONTH = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), 1)).toISOString().replace('.000Z', 'Z');
const at = (h) => new Date(Date.parse(MONTH) + h * 3600_000).toISOString();

describe('four columns', () => {
  test('old and new names of the labels lead to the same column; "Waiting for you" is the list the person decides on', async () => {
    const want = { navrh: 'idea', pripraveno: 'idea', bezi: 'build', blokovano: 'build', review: 'check' };
    for (const [id, k] of Object.entries(want)) for (const name of label(id)) {
      const { html } = await ready({ tasks: [issue(50, name)] });
      assert.deepEqual(['idea', 'build', 'check', 'you'].filter((c) => col(html(), c).includes('Úkol 50')), [k], name);
      assert.ok(col(html(), 'you').includes('Export') && !col(html(), 'check').includes('Export'), 'the offered change is there once');
    }
  });
  test('an idea of the project is shown by its own words; the one of a stranger is not', async () => {
    const wish = (n, who) => issue(n, 'teamwain:idea', { author_association: who, title: 'Moje přání', body: '**Co píše člověk**\n\n```text\nTisk štítků <b>\ndruhý řádek\n```\n' });
    const h = await opened({ tasks: [wish(60, 'OWNER'), wish(61, 'NONE')] });
    assert.deepEqual((await read(h)).tasks.filter((t) => t.state === 'idea').map((t) => [t.number, t.title]), [[60, 'Tisk štítků <b>']]);
    const { html } = await ready(h.st);
    assert.ok(col(html(), 'idea').includes('Tisk štítků &lt;b&gt;'));
  });
  test('five cards and "and 3 more"; five are five; an empty column is one sentence', async () => {
    const many = (n) => ({ tasks: Array.from({ length: n }, (_, i) => issue(100 + i, 'prompt:bezi')) });
    const eight = col((await ready(many(8))).html(), 'build'), five = (await ready(many(5))).html();
    assert.equal(eight.match(/<li class="card">/g).length, 5); assert.ok(eight.includes('>a další 3</a>') && eight.includes('href="https://github.com/alice/proj/issues"'));
    assert.equal(col(five, 'build').match(/<li class="card">/g).length, 5); assert.ok(!five.includes('a další'));
    assert.equal(col(five, 'idea').replace(/^.*?<\/h4>/, ''), `<p class="muted">${cs('col.idea.none')}</p></div>`);
  });
  test('a card says only what its column does not: no steps, no name of the column again; the count is next to the name', async () => {
    const { html } = await ready({ tasks: [issue(50, 'prompt:bezi'), issue(51, 'prompt:blokovano'), issue(52, 'prompt:pripraveno'), issue(53, 'prompt:navrh')] });
    const notes = (k) => [...col(html(), k).matchAll(/<li class="(?:card|wait)">.*?<\/li>/g)].map(([li]) => /class="extra muted">([^<]*)/.exec(li)?.[1] ?? null);
    assert.deepEqual([notes('build'), notes('idea')], [[null, 'Zastaveno'], ['Čeká ve frontě', null]]);
    assert.deepEqual(['idea', 'build', 'check', 'you'].map((k) => total(col(html(), k))), ['2', '2', '0', '1']);
    assert.doesNotMatch(html().slice(html().indexOf('id="team-h"')), /class="steps|(?:Staví se|Nápad|Kontroluje se)<\/(?!h4)/);
  });
  test('a list that was cut: the count is "at least" and an empty column does not claim that nothing is going on', async () => {
    const { html } = await ready({ tasks: Array.from({ length: 100 }, (_, i) => issue(100 + i, 'prompt:navrh')) });
    assert.equal(total(col(html(), 'idea')), 'aspoň 100');
    assert.ok(col(html(), 'build').includes(cs('col.cut')) && !html().includes(cs('col.build.none'))); assert.equal(total(col(html(), 'build')), undefined);
  });
  test('the decision stays first', async () => {
    const out = (await ready()).html();
    assert.ok(out.indexOf('id="need"') < out.indexOf('id="team-h"') && out.indexOf('id="b-approve"') < out.indexOf('id="team-h"'));
  });
});

describe('who is working', () => {
  test('only a run in progress says so, for every AI whose work runs on GitHub; it is never hidden behind "and more"', async () => {
    const tasks = Array.from({ length: 7 }, (_, i) => issue(100 + i, 'prompt:bezi'));
    const branch = { ...PULL, number: 20, body: 'Refs #105', head: { ...PULL.head, ref: 'copilot/x' }, labels: [] };
    for (const [run, who] of [[codex(106), 'ChatGPT'], [codex(106, { path: '.github/workflows/agent-session.yml@refs/heads/main', display_title: 'Agent session - issue #106 (opravar)' }), 'AI vašeho projektu'], [{ ...codex(0), path: 'dynamic/copilot-swe-agent/copilot', display_title: 'x', head_branch: 'copilot/x' }, 'Copilot']]) {
      const out = col((await ready({ tasks, others: [branch], running: [run] })).html(), 'build');
      assert.match(out, new RegExp(`<ul><li class="card">(?:(?!</li>).)*class="extra job"><span class="dot ok" aria-hidden="true"></span>${who} pracuje od [^<]*\\d`), who);
      assert.equal(out.split('class="extra job"').length, 2);
    }
  });
  test('today only the hour is said, an older start with its date', async () => {
    const now = () => new Date(2026, 11, 25, 12).getTime(), start = (d, h) => new Date(2026, 11, d, h, 5).toISOString();
    const out = async (since) => /class="extra job"><span class="dot ok" aria-hidden="true"><\/span>([^<]*)/.exec((await ready({ tasks: [issue(100, 'prompt:bezi')], running: [codex(100, { run_started_at: since })] }, { now })).html())[1];
    assert.equal(await out(start(25, 8)), 'ChatGPT pracuje od 8:05'); assert.match(await out(start(24, 8)), /24\. 12\..*8:05/);
  });
  test('a change from a copy of somebody else adds nobody to the work, even with the same branch name', async () => {
    const pr = (id) => ({ ...PULL, number: 20, body: 'Refs #100', labels: [], head: { sha: SHA, ref: 'copilot/x', repo: { id, full_name: 'mallory/proj' } } });
    const run = { ...codex(0), path: 'dynamic/copilot-swe-agent/copilot', display_title: 'x', head_branch: 'copilot/x' };
    const jobs = async (id) => (await read(await opened({ others: [pr(id)], running: [run] }))).jobs;
    assert.deepEqual(await jobs(666), []); assert.deepEqual((await jobs(PULL.head.repo.id)).map((j) => j.task), [100]);
  });
  test('the label alone, a finished or waiting run, another workflow, no right to read the runs: nothing is claimed', async () => {
    for (const st of [{}, { running: [codex(100, { status: 'completed' })] }, { running: [codex(100, { status: 'waiting' })] }, { running: [codex(100, { path: '.github/workflows/pr-tests.yml' })] }, { running: [codex(100, { display_title: 'x issue #100 (' })] }, { running: [codex(100)], noRuns: true }]) {
      const { html, s } = await ready({ ...st, tasks: [issue(100, 'prompt:bezi')] });
      assert.ok(col(html(), 'build').includes('Úkol 100')); assert.doesNotMatch(html(), /class="extra job"| pracuje od /);
      if (st.noRuns) assert.deepEqual([s.data.jobs, s.data.published], [null, null]);
    }
    assert.deepEqual(jobsOf(undefined, []), []);
  });
});

describe('the sentence on top', () => {
  test('the last publication: went well, failed, not known', async () => {
    const run = (conclusion) => ({ publish: [pub(10, conclusion, conclusion)] });
    assert.match(lead((await ready(run('success'))).html()), /zveřejnění na webu se povedlo \(.*Něco čeká na vás\.$/);
    assert.match(lead((await ready(run('failure'))).html()), /zveřejnění na webu se nepovedlo/);
    for (const st of [{}, run('cancelled'), { ...run('success'), noRuns: true }, { ...run('success'), noJobs: true }, { ...run('failure'), noJobs: true }]) assert.equal(lead((await ready(st)).html()), 'Něco čeká na vás.');
  });
  test('a publication went well only when its job really ran: a green run that skipped it proves nothing', async () => {
    const list = { event: 'workflow_run' }, said = async (...publish) => (await read(await opened({ publish }))).published;
    const failed = pub(10, 'failure', 'skipped');
    assert.deepEqual(await said(pub(11, 'success', 'skipped', list), failed), { ok: false, at: failed.updated_at }, 'the failed one is not hidden by the checklist');
    assert.deepEqual(await said(pub(11, 'success', 'success', list), failed), { ok: true, at: '2026-12-24T09:11:00Z' }, 'the checklist published after it');
    assert.equal(await said(pub(12, 'success', 'skipped', list), pub(11, 'success', 'success', list), failed), null, 'only one run is asked');
    assert.deepEqual(await said(pub(11, 'success', 'skipped', list), pub(10, 'success', 'success')), { ok: true, at: null }, 'when is not certain');
    assert.equal(await said(pub(11, 'success', 'skipped', list), pub(10, 'success', 'skipped')), null, 'a project without a web');
    assert.deepEqual(await said(pub(10, 'failure', 'success')), { ok: true, at: '2026-12-24T09:10:00Z' }, 'only the comment after it failed');
    assert.equal(await said(pub(11, 'success', 'success', { jobs: [{ name: 'other', conclusion: 'success' }] }), failed), null, 'another workflow under the same name');
    assert.equal(lead((await ready({ publish: [pub(11, 'success', 'skipped', list), pub(10, 'success', 'success')] })).html()), 'Poslední zveřejnění na webu se povedlo. Něco čeká na vás.');
  });
  test('a run of another branch says nothing about the web, and GitHub is asked for the main one', async () => {
    const h = await opened({ publish: [pub(11, 'success', 'success', { head_branch: 'x' })] });
    assert.equal((await read(h)).published, null);
    assert.equal(new URLSearchParams(h.calls.find((c) => c.path.endsWith('/deploy-pages.yml/runs')).query).get('branch'), 'main');
  });
  test('since the last visit: not known the first time, loading again keeps the answer, half an hour later it is a new visit', async () => {
    const visits = memory(); let t = Date.parse('2026-12-22T09:00:00Z');
    const p = await ready({}, { visits, now: () => t });
    assert.equal(p.s.since, ''); assert.doesNotMatch(lead(p.html()), /návštěvy/);
    t = Date.parse('2026-12-25T09:00:00Z'); await p.f.act('reload');
    assert.match(lead(p.html()), /Přijaté změny od vaší poslední návštěvy \(.*\): 1\./);
    t += 60_000; await p.f.act('reload'); assert.equal(p.s.since, '2026-12-22T09:00:00.000Z');
    t += 31 * 60_000; await p.f.act('reload'); assert.match(lead(p.html()), /žádná změna nepřibyla/);
    const [[key, value]] = [...visits.m];
    assert.equal(visits.m.size, 1); assert.ok(key.startsWith(F.VISIT_KEY)); assert.doesNotMatch(key + value, /alice|proj/i);
    assert.deepEqual(Object.keys(JSON.parse(value)), ['since', 'at']);
    visits.setItem(key, '{broken'); await p.f.act('reload'); assert.equal(p.s.since, '');
  });
  test('the list does not reach back to the last visit: "at least", and without any it says nothing', () => {
    const last = [{ merged: true, at: '2026-12-24T09:00:00Z' }, { merged: false, at: '2026-12-24T09:00:00Z' }];
    const since = '2026-12-20T09:00:00Z', lastFrom = '2026-12-23T09:00:00Z';
    assert.deepEqual(B.newSince({ last, lastFrom: null }, since), { n: 1, more: false }); assert.deepEqual(B.newSince({ last, lastFrom }, since), { n: 1, more: true });
    assert.equal(B.newSince({ last: [], lastFrom }, since), null); assert.equal(B.newSince({ last }, ''), null);
  });
});

describe('this month', () => {
  const FIX = '## RECENZE — oprav\n1. ❌ chybí test';
  /** `n` finished tasks, the k-th after k hours; its change is 100 + k. */
  const done = (n) => Array.from({ length: n }, (_, i) => i + 1).flatMap((k) => [{ number: k, created_at: at(0), labels: [], body: '' }, { number: 100 + k, body: `Refs #${k}`, pull_request: { merged_at: at(k) }, labels: [] }]);
  const said = (body, over = {}) => ({ body, user: { login: 'alice' }, created_at: at(0.5), issue_url: 'https://api.github.com/repos/alice/proj/issues/101', ...over });
  const of = (over) => monthOf({ closed: done(5), open: [], comments: [], owner: 'Alice', from: MONTH, ...over });

  test('new things, the usual time and what the review returned, in the words of the page', async () => {
    const { html } = await ready({ monthClosed: done(5), monthComments: [said(FIX)] });
    assert.deepEqual(['month.done', 'month.time', 'month.returned'].map((k) => field(html(), k)), ['5', '3 hodiny', '1']);
    assert.ok(html().includes(`<strong>3 hodiny</strong><span class="muted">${cs('month.time.note')}</span>`));
    assert.ok(['id="idea"', 'class="month"', 'id="happened"'].map((x) => html().indexOf(x)).every((x, i, all) => x > 0 && (!i || x > all[i - 1])));
  });
  test('up to three finished things have no usual time; the fourth brings it', async () => {
    assert.equal(field((await ready({ monthClosed: done(3) })).html(), 'month.time'), undefined);
    assert.ok(field((await ready({ monthClosed: done(4) })).html(), 'month.time'));
  });
  test('nothing yet, and numbers that could not be read, are two different sentences; the rest of the page stays', async () => {
    assert.ok((await ready()).html().includes(cs('month.none')));
    const { html, s } = await ready({ noMonth: true });
    assert.equal(s.data.month, null); assert.ok(html().includes(cs('month.unknown')) && html().includes('id="b-approve"')); assert.equal(field(html(), 'month.done'), undefined);
  });
  test('the time starts with the idea; when the idea cannot be found, the task is not timed', () => {
    const closed = done(1); closed[0].body = 'x\n<!-- teamwain-idea-source: #40 -->';
    assert.equal(of({ closed, open: [{ number: 40, created_at: at(-9) }] }).minutes, 600);
    assert.deepEqual([of({ closed }).done, of({ closed }).timed, of({ closed }).minutes], [1, 0, null]);
  });
  test('one task with two changes is one thing; a change without a task or from the month before is none', () => {
    const pr = (number, body, merged_at) => ({ number, body, pull_request: { merged_at }, labels: [] });
    assert.equal(of({ closed: [pr(1, 'Refs #9', at(1)), pr(2, 'Refs #9', at(2)), pr(3, 'bump', at(1)), pr(4, 'Refs #8', at(-1)), pr(5, 'Refs #7', null)] }).done, 1);
  });
  test('a return counts only from the owner\'s review and only once the change was accepted after it; the person\'s own note is no review', () => {
    const count = (c) => of({ comments: [c] }).returned;
    assert.deepEqual([said(FIX), said('## REVIEW — changes requested\n1. ❌ x')].map(count), [1, 1]);
    const none = [said(FIX, { user: { login: 'mallory' } }), said(FIX, { created_at: at(2) }), said(FIX, { created_at: at(-2) }), said(FIX, { issue_url: 'https://api.github.com/repos/alice/proj/issues/999' }), said('## RECENZE — OK'), said(`> ${FIX}`)];
    assert.deepEqual(none.map(count), none.map(() => 0));
    for (const lang of LANGS) assert.equal(count(said(returnBody({ sha: SHA, note: 'x', lang, heading: 'cs' }))), 0, lang);
  });
  test('a full page of GitHub: "at least", and no usual time', async () => {
    const { html } = await ready({ monthClosed: done(50) });
    assert.equal(field(html(), 'month.done'), 'aspoň 50'); assert.equal(field(html(), 'month.time'), undefined); assert.doesNotMatch(html(), /aspoň 0/);
  });
  test('a full list of comments makes only the returns "at least"', async () => {
    const { html } = await ready({ monthClosed: done(5), monthComments: Array.from({ length: 100 }, (_, i) => said(i ? 'x' : FIX)) });
    assert.deepEqual(['month.done', 'month.time', 'month.returned'].map((k) => field(html(), k)), ['5', '3 hodiny', 'aspoň 1']);
  });
  test('everything was read, but a full list holds nothing to count: the page does not say it could not be read', async () => {
    const { html } = await ready({ monthClosed: Array.from({ length: 100 }, (_, i) => ({ number: 200 + i, created_at: at(0), labels: [], body: '' })) });
    assert.ok(html().includes(cs('month.full'))); assert.ok(!html().includes(cs('month.unknown')) && !html().includes(cs('month.none')));
  });
  test('a server older than the page sends no month: the part is left out', async () => {
    const { s } = await ready(); delete s.data.month;
    assert.doesNotMatch(P.render(s), /class="month"/); assert.ok(P.render(s).includes('id="b-approve"'));
  });
  test('GitHub is asked only for this month', async () => {
    const h = await opened(); h.calls.length = 0; await read(h);
    const asked = h.calls.filter((c) => c.path.endsWith('/issues/comments') || c.query.includes('state=closed&sort=updated') && c.path.endsWith('/issues'));
    assert.deepEqual(asked.map((c) => new URLSearchParams(c.query).get('since')), [MONTH, MONTH]);
  });
});

test('no more rights and few calls: one overview asks GitHub at most 12 times, all of them only reading', async () => {
  const h = await opened({ publish: [pub(10, 'success', 'success')] }); h.calls.length = 0; await read(h);
  const asked = h.calls.filter((c) => c.path.startsWith('/repos/') || c.path.startsWith('/app/'));
  assert.ok(asked.length <= 12, `${asked.length}: ${asked.map((c) => c.path)}`);
  assert.deepEqual(asked.filter((c) => c.method !== 'GET' && !c.path.endsWith('/access_tokens')), []);
});
test('three languages: every part of the new texts is translated, and what the server sends is plain text', async () => {
  const bad = '<img src=x onerror=alert(1)>';
  for (const lang of LANGS) {
    const { html } = await ready({ tasks: [issue(100, 'prompt:running', { title: bad, html_url: 'javascript:alert(1)' })], running: [codex(100)], publish: [pub(10, 'success', 'success')], monthClosed: [{ number: 1, created_at: at(0), labels: [] }, { number: 2, body: 'Refs #1', pull_request: { merged_at: at(1) }, labels: [] }] }, { lang });
    assert.doesNotMatch(html(), /(?:col|top|month|who|job|time|card)\.[a-z]+|\{\w+\}|<img|javascript:/); assert.ok(html().includes('class="extra job"') && html().includes('class="card facts"'));
  }
});
