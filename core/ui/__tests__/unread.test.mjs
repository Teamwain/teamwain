// T263 (#1597): what could not be read is said on the page; it never turns into "nothing is running". OFFLINE (fake GitHub).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { MAX_ACTIVITY, buildActivity, buildStatus, unreadNotes, validateStatus } from '../status.mjs';
import { MAX_APPROVALS, buildPulpit } from '../pulpit.mjs';
import { MAX_WAITING, buildWaiting } from '../waiting.mjs';
import { render } from '../render.mjs';
import { samplePulpit, sampleStatus } from './fixture.mjs';

const ROOT = fileURLToPath(new URL('../../fixtures/project/', import.meta.url));
const REPO = 'acme/demo';
const CONFIG = { schemaVersion: 1, project: { repo: REPO, language: 'cs', defaultBranch: 'main' }, adapters: { deploy: 'pages' }, trust: { actors: ['owner'] } };
const labels = (...n) => n.map((name) => ({ name }));
const issue = (number, ...l) => ({ number, state: 'open', labels: labels('prompt', ...l), html_url: `https://github.com/${REPO}/issues/${number}`, user: { login: 'owner' } });
const pull = (number, ...l) => ({ number, body: '', labels: labels(...l), head: { sha: 'a'.repeat(40), repo: { full_name: REPO } }, html_url: `https://github.com/${REPO}/pull/${number}` });
const down = () => { throw Object.assign(new Error('HTTP 502'), { status: 502 }); };
const many = (n, make) => Array.from({ length: n }, (_, i) => make(100 + i));

/** GitHub with the two lists; everything else is not there. */
const github = ({ pulls = () => [], tasks = () => [] }) => async (m, p) => {
  if (p.startsWith(`/repos/${REPO}/pulls?`)) return pulls();
  if (p.startsWith(`/repos/${REPO}/issues?`)) return p.includes('labels=prompt&') ? tasks() : [];
  throw Object.assign(new Error('HTTP 404'), { status: 404 });
};
const status = (routes) => buildStatus({ api: github(routes), config: CONFIG, root: ROOT, limited: true, source: 'workflow', now: new Date('2026-12-29T10:00:00Z') });
const heard = async (run) => { const { note, unread } = unreadNotes(REPO); await run(note); return unread(); };
const part = (html, id) => html.slice(html.indexOf(`id="screen-${id}"`), html.indexOf('</section>', html.indexOf(`id="screen-${id}"`)) + 4000).split('id="screen-')[1];
const NOTHING = /Teď nic neběží|Teď od vás nic nepotřebujeme|Teď vás nic nepotřebuje/;

test('only the changes fail: no "nothing is running", the tasks stay, and there is a link to GitHub', async () => {
  const s = await status({ pulls: down, tasks: () => [issue(5, 'prompt:bezi')] });
  assert.deepEqual(s.unread, { changes: { why: 'failed', url: `https://github.com/${REPO}/pulls` } });
  assert.deepEqual(s.activity.map((a) => [a.kind, a.number]), [['issue', 5]]);
  const html = render(s, 'cs');
  assert.doesNotMatch(html, NOTHING);
  for (const id of ['desk', 'now']) {
    const screen = part(html, id);
    assert.match(screen, /Změny se teď nepodařilo přečíst/, id);
    assert.ok(screen.includes(`href="https://github.com/${REPO}/pulls"`), id);
    assert.ok(screen.includes(`href="https://github.com/${REPO}/issues/5"`), `${id}: the task is still there`);
  }
});

test('only the tasks fail: the changes stay; both fail: the page says it does not know', async () => {
  const one = await status({ pulls: () => [pull(7, 'prompt:bezi')], tasks: down });
  assert.deepEqual([Object.keys(one.unread), one.activity.map((a) => a.number)], [['tasks'], [7]]);
  const none = await status({ pulls: down, tasks: down });
  assert.deepEqual(Object.keys(none.unread), ['changes', 'tasks']);
  for (const [lang, says] of [['cs', 'Teď nevíme, jestli něco běží.'], ['en', 'We do not know right now whether something is running.'], ['de', 'Wir wissen gerade nicht, ob etwas läuft.']]) {
    const html = render(none, lang);
    assert.ok(part(html, 'desk').includes(says) && part(html, 'now').includes(says), lang);
    assert.doesNotMatch(html, /unread\./, 'every text exists');
  }
  assert.doesNotMatch(render(none, 'cs'), NOTHING);
});

test('everything was read = no part in the document, and "nothing is running" is said again', async () => {
  const s = await status({});
  assert.equal('unread' in s, false);
  assert.match(render(s, 'cs'), NOTHING);
});

test('a list cut at 30, or longer than the page shows, is said', async () => {
  const cut = (o) => heard((note) => buildActivity({ api: github(o), repo: REPO, root: ROOT, note }));
  assert.equal((await cut({ tasks: () => many(30, (n) => issue(n)) })).tasks.why, 'cut');
  assert.equal((await cut({ pulls: () => many(30, (n) => pull(n)) })).changes.why, 'cut');
  assert.equal((await heard((note) => buildActivity({ api: github({}), repo: REPO, root: ROOT, prs: many(30, (n) => pull(n)), note }))).changes.why, 'cut');
  assert.deepEqual(Object.keys(await cut({ pulls: () => many(MAX_ACTIVITY, (n) => pull(n, 'prompt:bezi')), tasks: () => [issue(5, 'prompt:bezi')] })), ['tasks']);
  assert.equal(await cut({ tasks: () => many(MAX_ACTIVITY, (n) => issue(n, 'prompt:bezi')) }), null);
});

test('a change that waits for the person and cannot be read, too many of them, and unread questions are said too', async () => {
  const activity = (n) => many(n, (number) => ({ kind: 'pr', number, status: 'review' }));
  const pulpit = (api, n) => heard((note) => buildPulpit({ api, repo: REPO, root: ROOT, config: CONFIG, activity: activity(n), lang: 'cs', note }));
  assert.equal((await pulpit(github({}), 1)).changes.why, 'failed');
  const known = async (m, p) => { const n = /\/pulls\/(\d+)$/.exec(p)?.[1]; return n ? pull(Number(n)) : github({})(m, p); };
  assert.equal(await pulpit(known, MAX_APPROVALS), null);
  assert.equal((await pulpit(known, MAX_APPROVALS + 1)).changes.why, 'cut');
  assert.equal((await heard((note) => buildWaiting({ api: down, repo: REPO, note }))).tasks.why, 'failed');
  assert.equal((await heard((note) => buildWaiting({ api: async () => many(MAX_WAITING, (n) => issue(n)), repo: REPO, note }))).tasks.why, 'cut');
});

test('a failure outweighs a cut list, in either order', () => {
  for (const order of [['failed', 'cut'], ['cut', 'failed']]) {
    const { note, unread } = unreadNotes(REPO);
    for (const why of order) note('tasks', why);
    assert.deepEqual(unread(), { tasks: { why: 'failed', url: `https://github.com/${REPO}/issues` } }, order.join(', '));
  }
});

test('an answer that is not a list is "not read", for the tasks, the changes and the issue of a failure', async () => {
  for (const answer of [null, { message: 'x' }, 'text']) {
    assert.deepEqual(Object.entries(await heard((note) => buildActivity({ api: github({ pulls: () => answer, tasks: () => answer }), repo: REPO, root: ROOT, note }))).map(([k, v]) => [k, v.why]), [['changes', 'failed'], ['tasks', 'failed']]);
  }
  for (const broken of [down, () => ({ message: 'x' })]) { // only the question about a failed workflow (one issue) is not answered
    const api = async (m, p) => (p.startsWith(`/repos/${REPO}/issues?`) && p.endsWith('per_page=1') ? broken() : github({})(m, p));
    const unread = await heard((note) => buildPulpit({ api, repo: REPO, root: ROOT, config: CONFIG, activity: [], lang: 'cs', note }));
    assert.deepEqual(Object.entries(unread ?? {}).map(([k, v]) => [k, v.why]), [['tasks', 'failed']]);
  }
});

test('the schema: optional and closed; an older page or document without it still works', () => {
  const url = `https://github.com/${REPO}/pulls`;
  const doc = (unread) => ({ ...sampleStatus(), pulpit: samplePulpit(), unread });
  assert.deepEqual(validateStatus(sampleStatus()), []);
  assert.deepEqual(validateStatus(doc({ changes: { why: 'cut', url } })), []);
  for (const bad of [null, {}, [], { other: { why: 'cut', url } }, { changes: null }, { changes: { why: 'x', url } }, { changes: { why: 'cut', url: 'https://evil.example/pulls' } }, { changes: { why: 'cut', url, title: 'x' } }, { tasks: { why: 'cut', url } }]) assert.notDeepEqual(validateStatus(doc(bad)), [], JSON.stringify(bad));
  assert.doesNotMatch(render({ ...sampleStatus(), pulpit: samplePulpit() }, 'cs'), /class="card unread"/);
  assert.doesNotMatch(render(doc({ changes: { why: 'cut', url: 'javascript:alert(1)' } }), 'cs'), /javascript:/);
});
