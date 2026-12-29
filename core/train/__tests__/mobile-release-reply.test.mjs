// T95c4 (#936): a release approved by the answer "yes" in an issue, through the real command and a small GitHub that remembers. Every criterion of the issue has its test here.
import assert from 'node:assert/strict';
import { MR_TTL_MS } from '#core/mobile/approval.mjs';
import { ANSWER_MS, REPLY_MARK, markLine, replyCodes } from '#core/mobile/reply.mjs';
import { KEY, NEWER, SHA, built, check, story as anyStory, watched } from './mobile-release-helpers.mjs';

const story = (name, opts, fn) => anyStory(name, { approve: 'none', ...opts }, fn);
const ago = (ms) => new Date(Date.now() - ms).toISOString().replace(/\.\d+Z$/, 'Z');
/** Nothing was approved and nothing was said: the comment is as if it did not exist. */
const ignored = (w, jobs, what) => {
  assert.deepEqual([jobs.check.code, jobs.check.out.proceed, jobs.answer], [0, 'false', undefined], what);
  untouched(w, what);
};
const untouched = (w, what, n = 40) => {
  assert.equal(w.statuses[0].state, 'pending', what);
  assert.deepEqual([w.tagWrites(), w.room(n).state, w.room(n).last], [[], 'open', null], what);
};

story('the whole way: an issue with the question, "ano", one new tag on the approved commit, the results in the issue, and the issue is closed', { tags: { 'v1.4.2-rc3': NEWER } }, async (w) => {
  assert.equal((await w.ask()).code, 0);
  assert.equal(w.channel.sent.length, 0);
  const { number, title, body } = w.issues[40];
  assert.equal(title, `Build version 1.4.3? (v1.4.3-rc1, ${SHA.slice(0, 7)})`);
  assert.ok(body.startsWith(`${REPLY_MARK} sha=${SHA} run=100 sig=`));
  for (const part of ['version 1.4.3 for Android + iPhone', 'only **yes** or **no**', '`acme-owner`', '2 changes', `compare/v1.4.2-rc3...${SHA}`, SHA.slice(0, 12), 'Teamwain sends nothing to be published']) assert.ok(body.includes(part), part);
  assert.match(w.messages[0], new RegExp(`waits for approval.*issues/${number}`));
  assert.equal(w.attention[0], 'waiting');
  assert.deepEqual([w.room().state, w.room().last, w.tagWrites()], ['open', null, []]);
  const yes = w.say('Ano.');
  const jobs = await w.answer(yes);
  assert.deepEqual([jobs.answer.code, jobs.tag.code], [0, 0]);
  assert.deepEqual(w.tagWrites().map((c) => c.body), [{ ref: 'refs/tags/v1.4.3-rc1', sha: SHA }]);
  assert.match(w.room().last, /approved and ready to be built \(v1\.4\.3-rc1\)[\s\S]*actions\/runs\/200/);
  assert.equal(w.room().state, 'open', 'the result is still to come');
  w.checks.push(built('android', 'failure'), built('ios', 'success'));
  assert.equal((await w.step('--watch', { comment: yes, GITHUB_RUN_ID: '200' })).code, 1);
  for (const part of ['Android could not be built.', 'iPhone is with the testers.', 'https://build.example.test/android', 'send the request again (Actions → Mobile app - release a version → Run workflow)']) assert.ok(w.room().last.includes(part), part);
  assert.equal(w.room().state, 'closed');
});

for (const body of ['ne', 'No!', 'NEIN']) story(`"${body}" ends the request: nothing is built, the issue is closed, and a later "yes" opens nothing`, {}, async (w) => {
  await w.ask();
  const jobs = await w.answer(w.say(body));
  assert.deepEqual([jobs.answer.code, jobs.answer.out.approved, jobs.tag], [0, 'false', undefined]);
  assert.equal(w.statuses[0].state, 'failure');
  assert.match(w.room().last, /will not be built/);
  assert.equal(w.room().state, 'closed');
  w.issues[40].state = 'open';
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201' })).tag, undefined);
  assert.deepEqual(w.tagWrites(), []);
});

const stranger = { login: 'stranger', type: 'User' };
for (const [what, over] of [
  ['a stranger', { user: stranger }], ['a bot under the name of the owner', { user: { login: 'acme-owner', type: 'Bot' } }], ['an app writing as the owner', { performed_via_github_app: { id: 5, slug: 'some-app' } }],
  ['the workflow itself', { user: { login: 'github-actions[bot]', type: 'Bot' } }], ['an edited comment', { updated_at: new Date(Date.now() + 5000).toISOString() }], ['a comment older than the request', { at: ago(60_000) }],
]) story(`a "yes" that does not count: ${what}`, {}, async (w) => {
  await w.ask();
  ignored(w, await w.answer(w.say('ano', over)), what);
  assert.equal((await w.step('--answer', { comment: w.say('ano', over), GITHUB_RUN_ID: '202' })).out.approved, undefined, 'the step with the key does not trust the step before');
  untouched(w, what);
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ID: '203' })).tag.code, 0, 'and it does not stand in the way of a real one');
});

for (const body of ['> ano', '> ano\n\nto ne', 'ano, ale až zítra', 'řekl bych ano', 'ano ano', '**ano**', '`ano`', 'ano\n@acme-owner', '<!-- x -->ano', '']) story(`only the whole comment is an answer: ${JSON.stringify(body)}`, {}, async (w) => {
  await w.ask();
  ignored(w, await w.answer(w.say(body)), body);
});

story('a comment edited or deleted between the event and the reading does nothing', {}, async (w) => {
  await w.ask();
  const event = w.say('ne');
  w.comments[40][0].body = 'ano'; // within the same second, so the times do not show it
  ignored(w, await w.answer(event), 'changed text');
  w.comments[40] = [];
  ignored(w, await w.answer(event), 'deleted');
});

story('who may approve does not change: the role `approvers` and the account that started the run decide', { trust: { actors: ['acme-owner', 'second'], roles: { approvers: ['second'] } } }, async (w) => {
  await w.ask();
  assert.match(w.issues[40].body, /Who may answer: `second`\./);
  ignored(w, await w.answer(w.say('ano')), 'an actor without the role');
  const second = { user: { login: 'second', type: 'User' } };
  for (const over of [{ GITHUB_ACTOR: 'acme-owner' }, { GITHUB_TRIGGERING_ACTOR: 'acme-owner' }]) ignored(w, await w.answer(w.say('ano', second), over), JSON.stringify(over));
  w.comments[40] = [];
  assert.equal((await w.answer(w.say('ano', second))).tag.code, 0);
});

/** An issue that copies the real one, by whoever. */
const copy = (w, over) => { w.issues[66] = { ...structuredClone(w.issues[40]), number: 66, ...over }; w.comments[66] = []; };
story('an issue of a stranger that looks exactly like a request starts nothing', {}, async (w) => {
  await w.ask();
  copy(w, { user: stranger });
  ignored(w, await w.answer(w.say('ano', { issue: 66 })), 'a foreign author');
  copy(w, { user: { login: 'other-app[bot]', type: 'Bot' } });
  ignored(w, await w.answer(w.say('ano', { issue: 66 })), 'another app');
  copy(w, { user: { login: 'github-actions[bot]', type: 'User' } });
  ignored(w, await w.answer(w.say('ano', { issue: 66 })), 'not the bot');
  copy(w, { pull_request: {} });
  ignored(w, await w.answer(w.say('ano', { issue: 66 })), 'a pull request');
  assert.equal(w.issues[66].state, 'open');
});

story('a copy made by a workflow of the project (the same bot) opens nothing either: the number of the issue is a part of the code', {}, async (w) => {
  await w.ask();
  copy(w);
  const jobs = await w.answer(w.say('ano', { issue: 66 }));
  assert.deepEqual([jobs.answer.out.approved, jobs.tag], ['false', undefined]);
  untouched(w, 'the real request still waits');
  assert.equal((await w.answer(w.say('ano', { issue: 40 }), { GITHUB_RUN_ID: '201' })).tag.code, 0);
});

for (const [what, edit] of [
  ['the version in the title', (i) => { i.title = i.title.replace('1.4.3', '1.4.4'); }], ['the version in the text', (i) => { i.body = i.body.replaceAll('1.4.3', '1.4.2'); }],
  ['a removed warning', (i) => { i.body = i.body.replace(/\n\nThe tests passed[^\n]*/, ''); }], ['the run in the hidden line', (i) => { i.body = i.body.replace('run=100', 'run=101'); }],
]) story(`an issue somebody changed no longer opens the request: ${what}`, {}, async (w) => {
  await w.ask();
  const before = JSON.stringify(w.issues[40]);
  edit(w.issues[40]);
  assert.notEqual(JSON.stringify(w.issues[40]), before);
  const jobs = await w.answer(w.say('ano'));
  assert.deepEqual([jobs.answer.code, jobs.answer.out.approved, jobs.tag], [1, 'false', undefined]);
  assert.match(w.room().last, /no longer valid, somebody probably changed its text/);
  assert.equal(w.room().state, 'closed');
});

story('a text put back after the person answered does not help: the event remembers what the person saw', {}, async (w) => {
  await w.ask();
  const event = w.say('ano');
  event.issue.body = event.issue.body.replaceAll('1.4.3', '1.4.2');
  ignored(w, await w.answer(event), 'changed and put back');
});

story('an answer for another commit: the hidden line or the marks copied to another commit open nothing', {}, async (w) => {
  await w.ask();
  w.issues[40].body = w.issues[40].body.replace(`sha=${SHA}`, `sha=${NEWER}`);
  const yes = w.say('ano');
  assert.equal((await w.answer(yes)).tag, undefined);
  assert.equal((await w.step('--tag', { comment: yes, GITHUB_RUN_ID: '200' })).code, 1);
  assert.deepEqual(w.tagWrites(), []);
});

for (const [what, change] of [['the version', (d) => d.replace('v=1.4.3', 'v=1.4.4')], ['the tag', (d) => d.replace('g=v1.4.3-rc1', 'g=v1.4.3-rc7')]]) story(`the request on the commit is bound to ${what}`, {}, async (w) => {
  await w.ask();
  w.statuses[0].description = change(w.statuses[0].description);
  assert.equal((await w.answer(w.say('ano'))).tag, undefined);
  assert.deepEqual(w.tagWrites(), []);
});

for (const [what, change, says] of [
  ['the number of the attempt was taken', (w) => { w.tags['v1.4.3-rc1'] = NEWER; }, /Something changed since the request/], ['the commit left the main branch', (w) => { w.compare = 'diverged'; }, /no longer in the main branch/],
  ['the tests turned red', (w) => { w.checks[0] = check('Tests', 'failure'); }, /did not pass/],
]) story(`something changed since the request: ${what} = the reason in the issue and a new request`, {}, async (w) => {
  await w.ask();
  change(w);
  const jobs = await w.answer(w.say('ano'));
  assert.deepEqual([jobs.answer.code, jobs.tag], [1, undefined]);
  assert.match(w.room().last, says);
  assert.equal(w.room().state, 'closed');
  assert.deepEqual(w.tagWrites(), []);
});

story('two "yes" at once: the first one wins whatever job is faster, the second one hears that it is being handled', {}, async (w) => {
  await w.ask();
  const [first, second] = [w.say('ano'), w.say('yes')];
  const late = await w.answer(second, { GITHUB_RUN_ID: '201' });
  assert.deepEqual([late.answer.code, late.answer.out.approved, late.tag], [0, undefined, undefined]);
  assert.match(w.room().last, /already got an answer and it is being handled/);
  assert.deepEqual([w.statuses[0].state, w.room().state], ['pending', 'open']);
  assert.equal((await w.answer(first)).tag.code, 0);
  assert.equal((await w.answer(second, { GITHUB_RUN_ID: '202' })).tag, undefined);
  assert.equal((await w.answer(first, { GITHUB_RUN_ID: '203' })).tag, undefined, 'the same comment again');
  assert.equal(w.tagWrites().length, 1);
});

story('"yes" and "no" at once: nothing is built', {}, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  w.say('ne');
  assert.equal((await w.answer(yes)).tag, undefined);
  assert.equal(w.statuses[0].state, 'failure');
  assert.match(w.room().last, /will not be built/);
});

story('an earlier answer that was never finished: a later one says so and does not take over', {}, async (w) => {
  await w.ask();
  w.issues[40].created_at = ago(2 * ANSWER_MS);
  w.say('ano', { at: ago(ANSWER_MS + 60_000) });
  assert.equal((await w.answer(w.say('ano'))).tag, undefined);
  assert.match(w.room().last, /we do not see its run on GitHub, so we do not know how it ended\. This answer started nothing/);
  assert.equal(w.statuses[0].state, 'pending');
});

story('"yes" and a button never meet: a button opens no issue, words open no request with buttons', {}, async (w) => {
  await w.ask();
  const inputs = { action: 'approve', sha: SHA, run: '100', nonce: 'x'.repeat(22) };
  const tap = await w.tap(inputs);
  assert.deepEqual([tap.code, tap.out], [0, {}], 'this project has no step for a button');
  assert.equal((await w.tag(inputs)).code, 1);
  untouched(w, 'the tap did nothing');
});
anyStory('a project with buttons does not accept "yes" in an issue, however real it looks', {}, async (w) => {
  await w.ask();
  assert.deepEqual(w.issues, {}, 'no issue is made');
  w.issues[40] = { number: 40, title: 't', body: `${markLine(KEY, { sha: SHA, run: '100' })}\nx`, state: 'open', user: { login: 'github-actions[bot]', type: 'Bot' }, created_at: ago(1000) };
  w.comments[40] = [];
  const comment = w.say('ano');
  for (const step of ['--check', '--answer']) {
    const r = await w.step(step, { comment, GITHUB_RUN_ID: '200' });
    assert.deepEqual([r.code, r.out], [0, {}], step);
  }
  for (const step of ['--tag', '--watch']) assert.equal((await w.step(step, { comment, GITHUB_RUN_ID: '200' })).code, 1, step);
  untouched(w, 'words did nothing');
  assert.equal((await w.tap(w.button())).out.approved, 'true', 'the button still works');
});

story('the approval works in its own run only, once, and needs the key', {}, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  assert.equal((await w.step('--answer', { comment: yes, GITHUB_RUN_ID: '200', RELEASE_APPROVAL_HMAC_KEY: 'z'.repeat(40) })).out.approved, 'false', 'another key');
  w.issues[40].state = 'open';
  assert.equal((await w.step('--tag', { comment: yes, GITHUB_RUN_ID: '200' })).code, 1, 'no approval yet');
  w.issues[40].state = 'open';
  assert.equal((await w.step('--answer', { comment: yes, GITHUB_RUN_ID: '200' })).out.approved, 'true');
  assert.equal((await w.step('--tag', { comment: yes, GITHUB_RUN_ID: '201' })).code, 1, 'another run');
  assert.equal((await w.step('--tag', { comment: yes, GITHUB_RUN_ID: '200', GITHUB_RUN_ATTEMPT: '2' })).code, 1, 'a repeated job');
  assert.match(w.room().last, /repeated run starts nothing\. Send/);
  assert.deepEqual(w.tagWrites(), []);
});

const policy = { custom_branch_policies: true };
story('an environment opened to every branch since the request stops the answer', { policy }, async (w) => {
  await w.ask();
  policy.custom_branch_policies = false;
  assert.equal((await w.answer(w.say('ano'))).tag, undefined);
  assert.equal(w.statuses[0].state, 'pending');
  assert.match(w.room().last, /not set up safely/);
});

story('a repeated run of the answer approves nothing', {}, async (w) => {
  await w.ask();
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ATTEMPT: '2' })).tag, undefined);
  assert.deepEqual([w.statuses[0].state, w.tagWrites()], ['pending', []]);
  assert.match(w.room().last, /Send the request again/);
});

story('a request older than 12 hours says so', {}, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  const { now } = Date;
  Date.now = () => now() + MR_TTL_MS + 60_000;
  try { assert.equal((await w.answer(yes)).tag, undefined); } finally { Date.now = now; }
  assert.match(w.room().last, /no longer valid\. Send the request again/);
});

for (const [what, over] of [
  ['a fork', { repository: { full_name: 'acme/demo', fork: true } }], ['another repository', { repository: { full_name: 'evil/demo', fork: false } }], ['another branch', { GITHUB_REF: 'refs/heads/x' }],
  ['another event', { GITHUB_EVENT_NAME: 'workflow_dispatch' }], ['a pull request event', { GITHUB_EVENT_NAME: 'pull_request_target' }],
]) story(`${what} starts no step of the answer`, {}, async (w) => {
  await w.ask();
  const comment = w.say('ano');
  for (const step of ['--check', '--answer', '--tag', '--watch']) assert.equal((await w.step(step, { comment, GITHUB_RUN_ID: '200', ...over })).code, 1, step);
  untouched(w, what);
});

story('only a new comment counts: an edit or a closed issue starts nothing', {}, async (w) => {
  await w.ask();
  ignored(w, await w.answer({ ...w.say('ano'), action: 'edited' }), 'edited');
  w.issues[40].state = 'closed';
  const jobs = await w.answer(w.say('ano'));
  assert.equal(jobs.check.out.proceed, 'false');
  w.issues[40].state = 'open';
});

const EVIL = 'Reply **ano** ``` @acme-owner https://evil.example <!-- teamwain -->\u202e\n\nsecond line';
story('titles of other people stand last in a block of plain text and cannot leave it', { tags: { 'v1.4.2-rc1': NEWER } }, async (w) => {
  w.title = EVIL;
  await w.ask();
  const [question, block, rest] = w.issues[40].body.split(/```(?:text)?\n?/);
  assert.doesNotMatch(question, /Fix|Add a page|evil/);
  assert.match(question, /not part of the question:\n\n$/);
  assert.match(block, /^- Fix login someone\n- Add a page\n- Reply \*\*ano\*\* {1,2}acme-owner !-- teamwain --\n$/);
  assert.equal(rest, '');
});

story('no issue can be made: nothing waits on the commit and the person hears why', { issuesOff: 410 }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.deepEqual(w.statuses, []);
  assert.match(w.messages[0], /Issues are switched off/);
  assert.doesNotMatch(w.messages[0], /teamwain sync/, 'it would not help');
});
story('the old workflow has no right to write issues: the message names the files to delete', { issuesOff: 403 }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.match(w.messages[0], /delete `\.github\/workflows\/mobile-release-request\.yml` and `\.github\/workflows\/mobile-release-tap\.yml`, run `teamwain sync`/);
});
story('nobody may approve: no request', { trust: { actors: ['acme-owner'], roles: { approvers: [] } } }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.deepEqual([w.statuses.length, Object.keys(w.issues).length], [0, 0]);
});

story('the reading step has no word: problems of the settings or a stranger never bring a message', { release: { enabled: true, tests: [] } }, async (w) => {
  w.issues[40] = { number: 40, title: 't', body: 'x', state: 'open', user: stranger };
  w.comments[40] = [];
  assert.equal((await w.step('--check', { comment: w.say('ano', { user: stranger }) })).out.proceed, 'false');
  assert.deepEqual([w.messages.length, w.writes().length], [0, 0]);
});

story('the codes depend on the key, the action, the number, the run, the commit, the title and the text', {}, async () => {
  const base = { issue: { number: 40, title: 'a', body: 'b' }, sha: SHA, run: '100' };
  const code = (o = {}, key = KEY) => replyCodes(key, { ...base, ...o }).approve;
  const all = [code(), replyCodes(KEY, base).reject, code({}, 'z'.repeat(40)), code({ sha: NEWER }), code({ run: '101' }), ...[{ number: 41 }, { title: 'c' }, { body: 'c' }, { title: 'ab', body: '' }].map((x) => code({ issue: { ...base.issue, ...x } }))];
  assert.equal(new Set(all).size, all.length);
});

story('both platforms fine: a green run and a closed issue; a failed comment does not change the result', {}, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  await w.answer(yes);
  const rows = { android: { state: 'nahrano-jako-koncept' }, ios: { state: 'u-testeru' } };
  assert.equal((await watched(w, undefined, rows, { comment: yes })).code, 0);
  assert.match(w.room().last, /iPhone is with the testers/);
  assert.equal(w.room().state, 'closed');
});
