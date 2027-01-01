// T95d1 (#925), review round 1: what a comment of anybody can start, words we cannot read, a draft, a build longer than the watching, and the branches nothing else reaches.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REDACTED, REDACTION_PROBE } from '#core/redact/index.mjs';
import { STATE } from '#core/mobile/index.mjs';
import { trialItems } from '#core/mobile/trial-text.mjs';
import { HINT_MARK, REMIND_AFTER_MS, REMIND_MARK, askTrial, faultOf, trialLine } from '#core/mobile/trial.mjs';
import { KEY, NEWER, built, story as releaseStory, watched } from './mobile-release-helpers.mjs';
import { ago, answered, issueOf, opened, reminded, stateOf, story, trial } from './mobile-trial-helpers.mjs';

const BOT = { login: 'github-actions[bot]', type: 'Bot' };
const second = { trust: { actors: ['acme-owner', 'second'], roles: { approvers: ['acme-owner', 'second'] } } };
const SECOND = { login: 'second', type: 'User' };
const tasks = (w) => Object.values(w.issues).filter((i) => /MOBILE-FIX-/.test(i.body));
const hints = (w, n) => w.comments[n].filter((c) => c.body.startsWith(HINT_MARK)).length;
/** A real trial of a newer version on another commit, made by a later run. */
async function newerTrial(w, platform) {
  const number = 40 + Object.keys(w.issues).length;
  const mark = { platform, sha: NEWER, run: '700', number };
  const issue = { number, title: 'Try version 1.4.4', body: `${trialLine(KEY, mark)}\nx`, state: 'open', user: BOT, created_at: ago(0) };
  Object.assign(w.issues, { [number]: issue });
  w.comments[number] = [];
  const gh = { call: async (_, path, body) => { w.statuses.unshift({ ...body, sha: path.split('/').at(-1), creator: { login: BOT.login }, created_at: new Date().toISOString() }); } };
  await askTrial(gh, { key: KEY, mark, version: '1.4.4', tag: 'v1.4.4-rc1', issue });
  return number;
}

story('a run a stranger started by a comment ends in the job without the key, also when the key is missing', {}, async (w) => {
  const c = w.say('hello', { issue: 40, user: { login: 'stranger', type: 'User' } });
  const title = `Mobile app - release a version (answer in #40) (c=${c.comment.id})`;
  const before = w.writes().length;
  const r = await opened(w, { run: 201, title, RELEASE_APPROVAL_HMAC_KEY: '' });
  assert.deepEqual([r.look.out.proceed, r.skipped, r.code, w.writes().length - before, w.messages], ['false', true, 0, 0, []]);
  assert.equal((await opened(w)).look.out.proceed, 'true', 'the run that approved goes on');
});

test('a fault is read whatever stands after the word; a longer word is none', () => {
  for (const [body, words] of [
    ['chyba, po přihlášení spadne', 'po přihlášení spadne'], ['**chyba: nejde**', 'nejde'], ['**chyba**: nejde', 'nejde'], ['_Error_ - crash', 'crash'], ['chyba\nnejde', 'nejde'], ['chyba. Nejde', 'Nejde'], ['chyba – x', 'x'], ['chyba (platba)', '(platba)'], ['chyba: 404', '404'],
    ['**ne**', ''], ['chyba!', ''], ['chybami', null], ['chybí tlačítko', null], ['errors', null], ['ano', null], ['vše ok', null], ['', null],
  ]) assert.equal(faultOf(body), words, body);
});

story('a fault written after a comma is not lost: a later "yes" of somebody else confirms nothing', second, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  assert.equal((await answered(w, w.say('chyba, po přihlášení spadne', { issue: number }))).answer.code, 0);
  assert.equal(stateOf(w, 'ios'), 'failure');
  w.issues[number].state = 'open';
  await answered(w, w.say('ano', { issue: number, user: SECOND }));
  assert.equal(stateOf(w, 'ios'), 'failure');
});

story('a comment of a person who may approve that we cannot read gets one advice and changes nothing', second, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  for (const over of [{ user: { login: 'stranger', type: 'User' } }, { performed_via_github_app: { id: 5, slug: 'some-app' } }]) {
    const c = w.say('it crashes', { issue: number, ...over });
    assert.equal((await answered(w, c)).answer, undefined);
    await w.step('--answer', { command: trial, comment: c, GITHUB_RUN_ID: '401' });
    assert.equal(hints(w, number), 0, 'a comment of anybody else gets no word');
  }
  assert.equal((await answered(w, w.say('**ano**', { issue: number }))).answer.code, 0);
  assert.match(w.room(number).last, /only \*\*yes\*\*[\s\S]*\*\*error: what happened\*\*/);
  assert.equal((await answered(w, w.say('it crashes', { issue: number, user: SECOND }))).answer, undefined);
  assert.deepEqual([hints(w, number), stateOf(w, 'ios'), w.room(number).state], [1, 'pending', 'open']);
  await answered(w, w.say('ano', { issue: number }));
  assert.equal(stateOf(w, 'ios'), 'success');
  w.comments[number] = [];
  assert.equal((await answered(w, w.say('thanks', { issue: number }))).answer, undefined, 'nothing under a closed trial');
});

for (const [open, rows] of [[true, { android: { state: STATE.testers }, ios: { state: STATE.unknown, reason: 'stavi-se' } }], [false, { android: { state: STATE.testers }, ios: { state: STATE.testers } }]]) releaseStory(`the watching ended and a build ${open ? 'still runs: the person hears that no trial comes and which button to press' : 'does not run: nothing about it'}`, {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  await watched(w, button, rows);
  assert.equal(/will not come by itself[\s\S]*Actions → Mobile app - answer to a release → this run and press Re-run jobs → Re-run failed jobs/.test(w.messages.at(-1)), open);
});

story('the same after an answer in an issue: it names the other workflow', {}, async (w) => {
  const comment = { action: 'created', issue: w.issues[40], comment: w.comments[40][0] };
  await w.step('--watch', { comment, GITHUB_RUN_ID: '200', deps: { watchBuild: async () => ({ android: { state: STATE.testers }, ios: { state: STATE.unknown, reason: 'stavi-se' } }) } });
  assert.match(w.messages.at(-1), /Actions → Mobile app - release a version → this run/);
});

story('a draft is not with the testers: its own words in the message and in the issue', {}, async (w) => {
  await opened(w);
  const [android, ios] = w.messages;
  for (const text of [android, issueOf(w, 'android').body]) {
    assert.match(text, /uploaded as a draft/);
    assert.match(text, /cannot be installed on a phone yet/);
    assert.doesNotMatch(text, /is ready to be tried|Google Play, the internal test/);
  }
  assert.match(ios, /is ready to be tried[\s\S]*TestFlight/);
  assert.doesNotMatch(`${ios}${issueOf(w, 'ios').body}`, /draft/);
});

story('a "yes" does not count when a newer version on another commit is being tried', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'android');
  const newer = await newerTrial(w, 'android');
  assert.equal((await answered(w, w.say('ano', { issue: number }))).answer.code, 1);
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'android', NEWER)], ['pending', 'pending']);
  assert.match(w.room(number).last, new RegExp(`issues/${newer}`));
  assert.equal((await answered(w, w.say('ano', { issue: issueOf(w, 'ios').number }))).answer.code, 0, 'the other platform has no newer one');
});

story('a repeated look at an old release does not take the place of a newer trial', {}, async (w) => {
  const newer = await newerTrial(w, 'android');
  assert.equal((await opened(w)).code, 0);
  assert.deepEqual([issueOf(w, 'android').number, w.issues[newer].state, stateOf(w, 'android'), stateOf(w, 'ios')], [newer, 'open', null, 'pending']);
});

story('a state written by another account counts for nothing', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  const asked = w.statuses.find((s) => s.context.endsWith('trial-ios'));
  asked.creator = { login: 'stranger' };
  assert.equal((await answered(w, w.say('ano', { issue: number }))).answer.code, 1);
  assert.equal(stateOf(w, 'ios'), 'pending');
  assert.match(w.room(number).last, /belongs to no version/);
});

story('a copy of the trial under another number confirms nothing', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  w.issues[90] = { ...w.issues[number], number: 90 };
  w.comments[90] = [];
  assert.equal((await answered(w, w.say('ano', { issue: 90 }))).answer.code, 1);
  assert.equal(stateOf(w, 'ios'), 'pending');
  assert.match(w.room(90).last, new RegExp(`newest issue.*issues/${number}`));
});

story('a second "yes" writes no second result, only says it once more and closes the issue', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  await answered(w, w.say('ano', { issue: number }));
  w.issues[number].state = 'open';
  const before = w.statuses.length;
  assert.equal((await answered(w, w.say('ano', { issue: number }), { GITHUB_RUN_ID: '402' })).answer.code, 0);
  assert.equal(w.statuses.length, before);
  assert.match(w.room(number).last, /tried and confirmed[\s\S]*sent nothing to the store/);
  assert.equal(w.room(number).state, 'closed');
});

story('nothing that looks like a key gets into the task, neither at once nor later', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  await answered(w, w.say(`chyba: ${REDACTION_PROBE} spadne`, { issue: number }));
  await answered(w, w.say(`chyba: znovu ${REDACTION_PROBE}`, { issue: number }), { GITHUB_RUN_ID: '402' });
  const [task] = tasks(w);
  const text = JSON.stringify([task, w.comments[task.number]]);
  assert.ok(!text.includes(REDACTION_PROBE));
  assert.equal(text.split(REDACTED).length, 3);
});

for (const [first, then, added] of [['chyba: x', 'ne', 0], ['ne', 'chyba: nejde platba', 1]]) story(`"${first}" and then "${then}" make one task`, {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  await answered(w, w.say(first, { issue: number }));
  assert.equal((await answered(w, w.say(then, { issue: number }), { GITHUB_RUN_ID: '402' })).answer.code, 0);
  const [task, ...more] = tasks(w);
  assert.deepEqual([more.length, w.comments[task.number].length], [0, added]);
  if (added) assert.match(w.comments[task.number][0].body, /```text\nnejde platba\n```/);
  assert.match(w.room(number).last, new RegExp(`already written down[\\s\\S]*issues/${task.number}`));
  await answered(w, w.say('chyba: y', { issue: issueOf(w, 'android').number }), { GITHUB_RUN_ID: '403' });
  assert.equal(tasks(w).length, 2, 'the other platform has its own task');
});

story('two faults at the same time make one task; when the first run made none, the second one makes it', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  const [first, then] = [w.say('chyba: x', { issue: number }), w.say('ne', { issue: number })];
  const waits = [];
  await answered(w, then, { deps: { sleep: async (ms) => { waits.push(ms); if (waits.length === 2) await answered(w, first, { GITHUB_RUN_ID: '399' }); } } });
  assert.deepEqual([waits.length, tasks(w).length], [2, 1]);
  const other = issueOf(w, 'android').number;
  w.say('chyba: x', { issue: other });
  waits.length = 0;
  await answered(w, w.say('chyba: y', { issue: other }), { deps: { sleep: async (ms) => { waits.push(ms); } } });
  assert.equal(tasks(w).length, 2);
  assert.ok(waits.length > 0 && waits.reduce((a, b) => a + b, 0) <= 120_000);
});

story('the task for the fix cannot be made: the version is stopped and the person hears it', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  w.issuesOff = 500;
  assert.equal((await answered(w, w.say('chyba: x', { issue: number }))).answer.code, 1);
  assert.equal(stateOf(w, 'ios'), 'failure');
  assert.match(w.room(number).last, /could not create the task/);
});

for (const [status, says] of [[410, /The version is built, but[\s\S]*Issues are switched off/], [500, /could not prepare the issue/]]) story(`the issue cannot be opened (HTTP ${status}): red, and the person hears it for each platform`, {}, async (w) => {
  w.issuesOff = status;
  assert.equal((await opened(w)).code, 1);
  assert.equal(w.messages.length, 2);
  for (const m of w.messages) { assert.match(m, says); assert.doesNotMatch(m, /with the testers/); }
  w.issuesOff = false;
  assert.equal((await opened(w)).code, 0, 'the repeated run opens them');
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios')], ['pending', 'pending']);
});

story('nobody may approve any more: no issue, red, and it is said', {}, async (w) => {
  w.remote['deploy/release-train.json'].trust = { ...w.remote['deploy/release-train.json'].trust, roles: { approvers: [] } };
  assert.equal((await opened(w)).code, 1);
  assert.deepEqual([issueOf(w, 'ios'), w.messages.length], [undefined, 1]);
});

story('an issue the bot did not make is never reminded of', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  for (const n of [number, issueOf(w, 'android').number]) w.issues[n].created_at = ago(REMIND_AFTER_MS + 60_000);
  w.issues[number].user = { login: 'stranger', type: 'User' };
  w.messages.length = 0;
  await reminded(w);
  assert.deepEqual([w.comments[number].length, w.messages.length], [0, 1]);
  assert.ok(w.room(issueOf(w, 'android').number).last.startsWith(REMIND_MARK));
});

test('the changes to try have no technical beginning, and the inner ones are left out', () => {
  const titles = ['feat(login): Sign in with a code', 'fix!: Payment', 'orders(cart): Total', 'Login: new look', 'chore(deps): x', 'feat: '];
  const shown = (list) => trialItems({ platform: 'ios', state: STATE.testers, titles: list, lang: 'en' }).map((x) => /`(.*)`/.exec(x.do)?.[1]).filter(Boolean);
  assert.deepEqual(shown(titles.slice(0, 3)), ['Total', 'Payment', 'Sign in with a code']);
  assert.deepEqual(shown(titles.slice(3)), ['Login: new look']);
});
