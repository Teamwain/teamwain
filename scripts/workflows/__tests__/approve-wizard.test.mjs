// T156 (#1353): a finished step approved on the page of the wizard, from one end to the other: the project as the wizard makes it, the page of the person (wizard/js/plan-desk.js), the workflow of the project (approve-pr.mjs). Made-up GitHub.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPROVES_MARK } from '#core/approval/overview-app.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { main as waitMain } from '#core/connections/bin/wait.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { REVIEW_RECORD_CHECK } from '#core/approval/review-record.mjs';
import { ciSummary } from '#core/setup/ci.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { renderProfile } from '#core/template/render.mjs';
import { attempt, boss, H, H2, REPO, world } from './approve-helpers.mjs';

const require = createRequire(import.meta.url), PD = require(join(import.meta.dirname, '../../../wizard/js/plan-desk.js')), CH = require(join(import.meta.dirname, '../../../wizard/js/change.js'));
const API = `/repos/${REPO}`, OWNER = { author_association: 'OWNER' }, BOT = { login: 'github-actions[bot]', type: 'Bot' };
const wizardConfig = (over = {}) => starterConfig({ repo: REPO, owner: 'boss', language: 'cs', deploy: 'pages', sessions: 'claude-routines', dispatch: 'actions', repoRef: 'github.repository', aiMode: 'chat-task', ...over });
/** The settings of the default branch are exactly what the wizard's installation writes. */
const asWizard = (c) => { for (const k of Object.keys(c)) delete c[k]; Object.assign(c, wizardConfig()); };
/** The change as the person sees it waiting: the report with "Pro tebe", the review of the second AI. */
function waitingWorld() {
  const w = world(); w.comment = null;
  w.report = { id: 30, user: boss, ...OWNER, body: '## REPORT pro Chat\n\n### Pro tebe\nV seznamu je nově **hledání** podle zákazníka.\n\n### Testy\n12/12', created_at: '2026-12-24T09:40:00Z', updated_at: '2026-12-24T09:40:00Z', performed_via_github_app: { id: 1 } };
  Object.assign(w.review, OWNER, { id: 31 }); return w;
}
const issue = (w) => ({ number: 7, title: w.pr.title, body: w.pr.body, state: w.pr.state, pull_request: {}, user: boss, ...OWNER, labels: [], html_url: `https://github.com/${REPO}/pull/7` });
const talk = (w) => [w.report, w.review, w.comment, ...w.said.map((c, n) => ({ id: 60 + n, created_at: '2026-12-24T10:00:30Z', ...c }))].filter(Boolean);
/** The browser of the person: what it reads and writes on GitHub. `takes` = the installation has said that the project approves from here, `seen` = the version can be read (a public project), `via` = the app a comment comes through. */
function page(w, { takes = true, seen = true, via = TEAMWAIN_APP_ID, user = boss } = {}) {
  const posts = [], start = { ...issue(w), number: 1, title: '[teamwain:start] acme/demo', pull_request: undefined }, step = { ...issue(w), number: 3, pull_request: undefined, title: 'Hledání', body: 'x\n<!-- teamwain-idea-source: #2 -->', labels: ['prompt', 'prompt:review'], updated_at: new Date().toISOString() };
  const summary = ciSummary({ r: { code: 0, results: [] }, a: null, lang: 'cs', repo: REPO, aiMode: 'chat-task', approves: takes });
  const done = [{ id: 20, user: boss, ...OWNER, body: '<!-- teamwain-idea v1 done -->', issue_url: `x${API}/issues/2`, created_at: '2026-12-24T08:00:00Z', updated_at: '2026-12-24T08:00:00Z' }];
  const fetch = async (url, init) => {
    const u = new URL(url), path = u.pathname.replace(API, ''), say = (d, status = 200) => Response.json(d, { status }), wanted = u.searchParams.get('labels');
    if (init.method === 'POST') {
      assert.equal(path, '/issues/7/comments'); const { body } = JSON.parse(init.body); posts.push(body);
      w.comment = { id: 50, issue_url: `https://api.github.com${API}/issues/7`, user, ...OWNER, body, created_at: '2026-12-24T09:59:00Z', updated_at: '2026-12-24T09:59:00Z', performed_via_github_app: { id: via } }; return say(w.comment, 201);
    }
    assert.equal(init.method, 'GET');
    if (path === '/pulls/7') return seen ? say(w.pr) : say({ message: 'Resource not accessible by integration' }, 403);
    if (path === '/issues') return say(wanted === 'teamwain:idea' ? [] : wanted === 'prompt' ? [step] : u.searchParams.get('direction') === 'asc' ? [start, step] : [issue(w), step]);
    if (path === '/issues/comments' || path === '/issues/2/comments') return say(done);
    if (path === '/issues/1/comments') return say([{ id: 9, user: BOT, body: summary }]);
    if (path === '/issues/7') return say(issue(w));
    if (path === '/issues/7/comments') return say(talk(w));
    throw new Error(`unexpected ${path}`);
  };
  const desk = PD.createDesk({ api: () => ({ handover: async () => ({ token: 'lent' }), endHandover: async () => {} }), repo: () => REPO, login: () => 'boss', fetch, page: null });
  return { posts, look: async () => (await desk.plan('demo')).steps.part, say: (shown, note = '') => desk.answerChange('demo', { shown, note }) };
}

describe('a finished step approved on the page of the wizard', () => {
  test('what is new in plain words, one press, and the project merges exactly the version that was seen', async () => {
    const w = waitingWorld(), p = page(w), part = await p.look();
    assert.deepEqual([part.state, part.sha, part.text, part.back, part.step], ['ready', H, ['V seznamu je nově hledání podle zákazníka.'], true, 3]); assert.deepEqual(p.posts, [], 'looking writes nothing');
    const r = await p.say(part); assert.equal(r.part.state, 'sent'); assert.equal(p.posts.length, 1);
    const run = await attempt(w, { patch: asWizard }); assert.deepEqual([run.code, run.merges, w.pr.merged, w.pr.head.sha], [0, 1, true, H]); assert.match(run.said[0], /Hotovo/); assert.ok(run.dispatched.includes('deploy-pages.yml'));
  });
  test('the reviewer could not get its record and the run that writes it failed: the button stays and the project still merges (T156 review)', async () => {
    const failed = { name: REVIEW_RECORD_CHECK, status: 'completed', conclusion: 'failure', app: { slug: 'github-actions' } }, w = waitingWorld(), p = page(w);
    w.said = [{ id: 40, user: boss, ...OWNER, body: `## RECENZE — čeká na review-sha\n<!-- recenzent:${H} -->`, updated_at: '2026-12-24T10:00:30Z' }]; w.checks.push(failed);
    const part = await p.look(); assert.deepEqual([part.state, part.sha], ['ready', H]); await p.say(part); const run = await attempt(w, { patch: asWizard }); assert.deepEqual([run.merges, w.pr.head.sha], [1, H]);
    for (const [why, change] of Object.entries({ 'another check failed': (x) => x.checks.push(failed, { ...failed, name: 'jiná / kontrola' }), 'another check of the same job failed': (x) => x.checks.push(failed, { ...failed, name: `${REVIEW_RECORD_CHECK.split(' / ')[0]} / něco jiného` }), 'a longer name failed': (x) => x.checks.push(failed, { ...failed, name: `${REVIEW_RECORD_CHECK} 2` }), 'the same name by another app': (x) => x.checks.push({ ...failed, app: { slug: 'cizi' } }), 'the tests failed': (x) => { x.checks[0].conclusion = 'failure'; x.checks.push(failed); }, 'no tests': (x) => { x.checks = [failed]; } })) {
      const x = waitingWorld(), q = page(x); change(x); await q.say(await q.look()); assert.equal((await attempt(x, { patch: asWizard })).merges, 0, why);
    }
    const text = (f) => readFileSync(join(import.meta.dirname, '../../..', f), 'utf8'), job = /^jobs:\n(?: *#.*\n)* {2}([\w-]+):/m.exec(text('templates/workflows/review-record.yml'))[1], name = /^ {4}name: (.+)$/m.exec(text('.github/workflows/teamwain-lib-review-record.yml'))[1]; assert.equal(REVIEW_RECORD_CHECK, `${job} / ${name}`);
  });
  test('the reviewer of a project that approves from the page gives no label and waits for no status, in every language', () => {
    for (const [language, own, no] of [['cs', '**Změny tu slučuje člověk**', 'bez štítku'], ['en', '**A person merges the changes here**', 'no label'], ['de', '**Hier merged ein Mensch**', 'no label']]) {
      const files = renderProfile({ repo: REPO, owner: 'boss', teamwainDir: '/opt/teamwain', language, ref: 'v1', aiMode: 'chat-task' }), rule = files.get('.claude/routines/recenzent.md').text.split('\n').find((l) => l.includes(own));
      for (const need of ['teamwain.config.json', '"chat-task"', 'trust.approvalAppId', emit('review.approved', language), no]) assert.ok(rule?.includes(need), `${language} ${need}`);
      const said = /`(## [^`]+)`/.exec(rule)[1], w = waitingWorld(); w.review.body = `${said}\n<!-- recenzent:${H} -->`; assert.equal(CH.read({ issue: issue(w), comments: talk(w), head: H, able: true, me: 'boss', theirs: () => true, plain: String, now: 0 }).state, 'ready', said);
      assert.equal(JSON.parse(files.get('teamwain.config.json').text).trust.approvalAppId, TEAMWAIN_APP_ID);
    }
  });
  test('the hourly task that waited for this change goes on at once, on what GitHub really says about it', async () => {
    const w = waitingWorld(), said = [], look = async () => ({ issue: issue(w), comments: talk(w) }), wait = () => waitMain(['--repo', REPO, '--minutes', '30', '--change', '7'], { write: (s) => said.push(s), fetch: look, config: wizardConfig(), now: (() => { let t = Date.parse(w.review.created_at); return () => (t += 200_000); })(), sleep: async () => {} });
    await wait(); const p = page(w); await p.say(await p.look()); await wait(); await attempt(w, { patch: asWizard }); await wait(); assert.deepEqual(said, ['again', 'again', 'go'], 'neither the wait nor the word alone, only the merge');
  });
  test('without an approval, by somebody else, for another version, by an AI under the login of the owner, through another app: nothing is merged', async () => {
    const tries = {
      'no approval': async (w) => { w.comment = { ...w.review, id: 50, issue_url: `https://api.github.com${API}/issues/7` }; },
      'a stranger': async (w) => { const p = page(w, { user: { login: 'cizi', type: 'User' } }); await p.say(await p.look()); },
      'another version': async (w) => { const p = page(w); await p.say(await p.look()); w.pr.head.sha = H2; },
      'an AI under the login of the owner': async (w) => { const p = page(w); await p.say(await p.look()); w.comment.performed_via_github_app = { id: 1, slug: 'claude' }; },
      'no app': async (w) => { const p = page(w); await p.say(await p.look()); w.comment.performed_via_github_app = null; },
      'edited': async (w) => { const p = page(w); await p.say(await p.look()); w.comment.updated_at = '2026-12-24T09:59:30Z'; },
      'returned by the review': async (w) => { const p = page(w); await p.say(await p.look()); w.review.body = `## RECENZE — oprav\n<!-- recenzent:${H} -->`; },
    };
    for (const [why, make] of Object.entries(tries)) { const w = waitingWorld(); await make(w); const run = await attempt(w, { patch: asWizard }); assert.deepEqual([run.merges, w.pr.merged], [0, false], why); }
    const other = page(waitingWorld(), { via: 1 }); await assert.rejects(other.say(await other.look()), { code: 'plan-on-github' });
  });
  test('the project says no: the page repeats its words and offers GitHub, it does not pretend', async () => {
    const w = waitingWorld(), p = page(w); w.files = [{ filename: 'src/auth/login.js', status: 'modified', changes: 1, patch: '+x' }]; await p.say(await p.look());
    const run = await attempt(w, { patch: asWizard }); assert.equal(run.merges, 0); const part = await p.look(); assert.equal(part.state, 'ready'); assert.match(part.said, /citlivou část projektu/); assert.ok(!part.said.includes('<!--'));
  });
  test('it changed since the person looked: nothing is written and the new one comes back; also when only the words differ', async () => {
    for (const change of [(w) => { w.review.body = w.review.body.replace(H, H2); w.pr.head.sha = H2; }, (w) => { w.report.body = w.report.body.replace('hledání', 'mazání'); }, (w) => { w.pr.head.sha = H2; }]) {
      const w = waitingWorld(), p = page(w), shown = await p.look(); change(w); const r = await p.say(shown); assert.deepEqual([p.posts, r.note], [[], 'changed']);
    }
    const w = waitingWorld(), hidden = page(w, { seen: false }), part = await hidden.look(); w.pr.head.sha = H2; await hidden.say(part); assert.equal((await attempt(w, { patch: asWizard })).merges, 0, 'a private project: the page cannot see the new version, the project refuses it');
    const gone = waitingWorld(), q = page(gone), was = await q.look(); gone.pr.state = 'closed'; await assert.rejects(q.say(was), { code: 'plan-changed' }); assert.deepEqual(q.posts, []);
  });
  test('the links of the app and "before and after" arrive after the person looked, for the same version: the first press counts', async () => {
    const w = waitingWorld(), p = page(w), shown = await p.look();
    w.said = [{ id: 41, user: BOT, body: `<!-- teamwain-pr-preview -->\nNáhled: https://acme.github.io/demo/preview/pr-7/\n\n<!-- teamwain-before-after v1 sha=${H} -->\n**[Před a po](https://github.com/${REPO}/actions/runs/77/artifacts/6)**` }];
    const r = await p.say(shown); assert.deepEqual([r.note, r.part.state, p.posts.length], [undefined, 'sent', 1]);
  });
  test('"I want something different" is written as the project expects a return, and no approval passes over it', async () => {
    const w = waitingWorld(), p = page(w), r = await p.say(await p.look(), 'Větší písmo <!-- recenzent:x -->'); assert.equal(r.part.state, 'fixing');
    assert.ok(p.posts[0].startsWith('## RECENZE — oprav\n')); assert.ok(p.posts[0].endsWith(`<!-- recenzent:${H} -->`)); assert.equal(p.posts[0].match(/<!--/g).length, 1); w.said = [];
    assert.equal((await p.look()).state, 'fixing');
  });
  test('an older project has not said that it approves from here: no button, the way to GitHub stays', async () => {
    assert.equal(await page(waitingWorld(), { takes: false }).look(), null); assert.equal(CH.TAKES, APPROVES_MARK);
    assert.ok(!ciSummary({ r: { code: 1, results: [] }, a: null, lang: 'cs', repo: REPO, aiMode: 'chat-task', approves: true }).includes(APPROVES_MARK), 'a failed installation promises nothing');
  });
});

describe('who gets it', () => {
  test('only a project of the wizard has the number of our app; every other one is as before', () => {
    assert.equal(wizardConfig().trust.approvalAppId, TEAMWAIN_APP_ID);
    for (const aiMode of [undefined, 'routines-api', 'person-start', 'github-automation']) assert.equal('approvalAppId' in wizardConfig({ aiMode }).trust, false, String(aiMode)); assert.equal('approvalAppId' in wizardConfig({ repoRef: undefined }).trust, false, 'the chat task without the wizard');
  });
});
