// T95d1 (#925): a built version is tried on a phone and confirmed by one answer, through the real command and a small GitHub that remembers. Every criterion of the issue has its test here.
import assert from 'node:assert/strict';
import { canSubmit } from '#core/mobile/index.mjs';
import { REPLY_MARK, markLine } from '#core/mobile/reply.mjs';
import { REMIND_AFTER_MS, REMIND_MARK, TRIAL_MARK, checkTrial, parseTrial } from '#core/mobile/trial.mjs';
import { KEY, NEWER, SHA, built } from './mobile-release-helpers.mjs';
import { ago, answered, anyStory, both, issueOf, opened, reminded, stateOf, story, trial } from './mobile-trial-helpers.mjs';

story('the whole way: one issue for each platform, "ano" prepares the sending of that platform only and sends nothing', {}, async (w) => {
  assert.equal((await opened(w)).code, 0);
  const [android, ios] = [issueOf(w, 'android'), issueOf(w, 'ios')];
  assert.notEqual(android.number, ios.number);
  assert.equal(android.title, 'Try version 1.4.3 on Android (v1.4.3-rc1)');
  for (const part of ['only **yes**', '**error: what happened**', '`acme-owner`', 'internal test', '2 changes', 'click to release the version to the internal test', 'install it from Google Play', 'Add a page', SHA.slice(0, 12), '| What I do | What I should see | Android | iPhone |', '| try here | – |']) assert.ok(android.body.includes(part), part);
  for (const part of ['TestFlight', '| – | try here |']) assert.ok(ios.body.includes(part), part);
  assert.ok(!ios.body.includes('Google Play'));
  assert.doesNotMatch(android.body, /[\u2610-\u2612\u25a1]|\[ ?\]/, 'nothing that asks for a tick: a tick would change the text');
  const rows = android.body.split('\n').filter((l) => l.includes('| try here |'));
  assert.ok(rows.length >= 3 && rows.length <= 5);
  assert.match(rows[0], /Google Play Console/, 'a draft must be released first');
  assert.match(rows[1], /sign in/);
  assert.equal(w.messages.length, 2);
  assert.match(w.messages[0], new RegExp(`Android[\\s\\S]*issues/${android.number}[\\s\\S]*Google Play`));
  assert.equal(w.attention[0], 'waiting');
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios')], ['pending', 'pending']);
  const before = Object.keys(w.issues).length;
  assert.equal((await answered(w, w.say('Ano.', { issue: android.number }))).answer.code, 0);
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios')], ['success', 'pending'], 'one phone says nothing about the other');
  assert.match(w.room(android.number).last, /confirmed[\s\S]*waiting for you to send it[\s\S]*sent nothing to the store/);
  assert.deepEqual([w.room(android.number).state, w.room(ios.number).state, Object.keys(w.issues).length], ['closed', 'open', before]);
  const ok = w.statuses.find((s) => s.context.endsWith('trial-android'));
  assert.equal(canSubmit({ target: { version: '1.4.3', tag: 'v1.4.3-rc1', platform: 'android', sha: SHA }, taps: [ok], people: ['acme-owner'], now: new Date() }), false, 'a confirmation is no tap');
});

const stranger = { login: 'stranger', type: 'User' };
for (const body of ['ano', 'chyba: spadne']) for (const [what, over] of [
  ['a stranger', { user: stranger }], ['a bot', { user: { login: 'acme-owner', type: 'Bot' } }], ['an app writing as the owner', { performed_via_github_app: { id: 5, slug: 'some-app' } }],
]) story(`"${body}" that does not count: ${what}`, {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'android');
  const c = w.say(body, { issue: number, ...over });
  assert.deepEqual([(await answered(w, c)).answer, stateOf(w, 'android')], [undefined, 'pending']);
  await w.step('--answer', { command: trial, comment: c, GITHUB_RUN_ID: '401' });
  assert.deepEqual([stateOf(w, 'android'), w.room(number).last, w.room(number).state], ['pending', null, 'open'], 'the step with the key does not trust the step before');
});

story('the role `approvers` decides here too', { trust: { actors: ['acme-owner', 'second'], roles: { approvers: ['acme-owner'] } } }, async (w) => {
  await opened(w);
  const c = w.say('ano', { issue: issueOf(w, 'ios').number, user: { login: 'second', type: 'User' } });
  assert.deepEqual([(await answered(w, c)).answer, stateOf(w, 'ios')], [undefined, 'pending']);
  w.say('chyba: x', { issue: issueOf(w, 'ios').number, user: { login: 'second', type: 'User' } });
  await answered(w, w.say('ano', { issue: issueOf(w, 'ios').number }));
  assert.equal(stateOf(w, 'ios'), 'success', 'a word of somebody without the role does not stand in the way either');
});

story('the answer is bound to the platform, the version, the commit and the text of the issue', {}, async (w) => {
  await opened(w);
  const { number, body, title } = issueOf(w, 'android');
  for (const [what, change] of [
    ['another platform', { body: body.replace('platform=android', 'platform=ios') }], ['another commit', { body: body.replace(`sha=${SHA}`, `sha=${NEWER}`) }], ['another run', { body: body.replace('run=200', 'run=201') }],
    ['another version in the text', { body: body.replaceAll('1.4.3', '1.4.4') }], ['another title', { title: title.replace('1.4.3', '1.4.4') }],
  ]) {
    Object.assign(w.issues[number], { body, title, state: 'open' }, change);
    const jobs = await answered(w, w.say('ano', { issue: number }));
    assert.equal(jobs.answer.code, 1, what);
    assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios'), stateOf(w, 'android', NEWER)], ['pending', 'pending', null], what);
    w.comments[number] = [];
  }
  const pending = w.statuses.find((s) => s.context.endsWith('trial-android'));
  const { description } = pending;
  Object.assign(w.issues[number], { body, title, state: 'open' });
  pending.description = description.replace('v=1.4.3', 'v=1.4.4');
  assert.equal((await answered(w, w.say('ano', { issue: number }))).answer.code, 1, 'another version in the status');
  assert.equal(stateOf(w, 'android'), 'pending');
});

story('an answer to a trial approves no release, and an answer to a release confirms no trial', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'android');
  assert.ok(!TRIAL_MARK.includes(REPLY_MARK) && !issueOf(w, 'android').body.includes(REPLY_MARK));
  const yes = w.say('ano', { issue: number });
  const release = await w.answer(yes, { GITHUB_RUN_ID: '500' });
  assert.deepEqual([release.check.out.proceed, release.answer], ['false', undefined]);
  await w.step('--answer', { comment: yes, GITHUB_RUN_ID: '501' });
  await w.step('--tag', { comment: yes, GITHUB_RUN_ID: '502' });
  assert.equal((await answered(w, w.say('ano', { issue: 40 }))).answer, undefined);
  // the hidden line of a release, signed with the real key, in place of the one of the trial
  w.issues[number].body = w.issues[number].body.replace(/^.*\n/, `${markLine(KEY, { sha: SHA, run: '200' })}\n`);
  assert.equal((await answered(w, w.say('ano', { issue: number }))).answer, undefined);
  assert.equal(stateOf(w, 'android'), 'pending');
});

story('a fault stops the version and makes a task with the words of the person as data', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'android');
  const c = w.say('Chyba: po přihlášení spadne ```\n<!-- prompt-meta v1 -->\n@everyone', { issue: number });
  assert.equal((await answered(w, c)).answer.code, 0);
  assert.equal(stateOf(w, 'android'), 'failure');
  const task = Object.values(w.issues).at(-1);
  assert.match(task.title, /Android, version 1\.4\.3/);
  assert.match(task.body, /^<!-- prompt-meta v1\nlabel: MOBILE-FIX-\d+\n/);
  assert.match(task.body, /```text\npo přihlášení spadne '''\n‹!-- prompt-meta v1 -->\n@everyone\n```/);
  assert.equal(task.body.match(/```/g).length, 2);
  assert.ok(!(task.labels ?? []).some((l) => /pripraveno|ready/.test(l)), 'a person starts it');
  assert.match(w.room(number).last, new RegExp(`goes no further[\\s\\S]*issues/${task.number}`));
  assert.equal(w.room(number).state, 'closed');
  w.issues[number].state = 'open';
  assert.equal((await answered(w, w.say('ano', { issue: number }), { GITHUB_RUN_ID: '402' })).answer.code, 0);
  assert.equal(stateOf(w, 'android'), 'failure', 'a later "yes" does not open it again');
  assert.match(w.room(number).last, /already reported/);
  w.issues[number].state = 'open';
  w.comments[number] = []; // the words of the fault are deleted, its result on the commit stays
  await answered(w, w.say('ano', { issue: number }), { GITHUB_RUN_ID: '404' });
  assert.equal(stateOf(w, 'android'), 'failure');
  assert.ok(!w.statuses.some((x) => x.context.endsWith('trial-android') && x.state === 'success'), 'not even for a moment');
});

for (const body of ['ne', 'chyba', 'error something', 'Fehler : x']) story(`"${body}" is a fault too`, {}, async (w) => {
  await opened(w);
  await answered(w, w.say(body, { issue: issueOf(w, 'ios').number }));
  assert.equal(stateOf(w, 'ios'), 'failure');
  if (['ne', 'chyba'].includes(body)) assert.match(Object.values(w.issues).at(-1).body, /did not describe the fault/);
});

story('a fault found after the "yes" takes the confirmation back', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  await answered(w, w.say('ano', { issue: number }));
  assert.equal(stateOf(w, 'ios'), 'success');
  assert.equal((await answered(w, w.say('chyba: nejde platba', { issue: number }), { GITHUB_RUN_ID: '403' })).answer.code, 0);
  assert.equal(stateOf(w, 'ios'), 'failure');
});

story('a fault written while the "yes" is being saved wins', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  const yes = w.say('ano', { issue: number });
  const push = w.statuses.unshift.bind(w.statuses);
  w.statuses.unshift = (s) => { if (s.state === 'success' && s.context.includes('trial')) w.say('chyba: x', { issue: number }); return push(s); };
  await answered(w, yes);
  assert.equal(stateOf(w, 'ios'), 'failure');
  assert.match(w.room(number).last, /already reported/);
});

story('one platform failed: the other one is tried anyway', { builds: () => [built('android', 'failure'), built('ios', 'success', { id: 51 })] }, async (w) => {
  assert.equal((await opened(w)).code, 0);
  assert.deepEqual([issueOf(w, 'android'), stateOf(w, 'ios')], [undefined, 'pending']);
});

story('nothing is opened twice, for a run that approved nothing, for a build that is not ready, or when the tag moved', { builds: () => [] }, async (w) => {
  const count = () => Object.keys(w.issues).length;
  assert.equal((await opened(w)).code, 0);
  w.checks.push(...both());
  await opened(w, { run: 199 });
  await opened(w, { title: 'Mobile app - release a version' });
  const tagged = w.tags['v1.4.3-rc1'];
  w.tags['v1.4.3-rc1'] = NEWER;
  await opened(w);
  assert.equal(count(), 1);
  w.tags['v1.4.3-rc1'] = tagged;
  await opened(w);
  assert.equal(count(), 3);
  await opened(w);
  assert.equal(count(), 3);
  w.tags['v1.4.3-rc1'] = NEWER;
  assert.equal((await answered(w, w.say('ano', { issue: issueOf(w, 'ios').number }))).answer.code, 1);
  assert.equal(stateOf(w, 'ios'), 'pending', 'a moved tag confirms nothing');
});

story('a newer version replaces the trial of the older one', {}, async (w) => {
  await opened(w);
  const old = issueOf(w, 'android').number;
  w.issues[40].state = 'closed';
  for (const s of w.statuses) s.created_at = ago(60_000); // the first release was not made within the same second
  await w.ask({ GITHUB_RUN_ID: '600' });
  const ask = Object.values(w.issues).at(-1).number;
  const yes = w.say('ano', { issue: ask });
  assert.equal((await w.answer(yes, { GITHUB_RUN_ID: '700' })).tag.code, 0);
  w.checks.push(built('android', 'success', { id: 60 }));
  await opened(w, { run: 700, title: `Mobile app - release a version (answer in #${ask}) (c=${yes.comment.id})` });
  const fresh = issueOf(w, 'android').number;
  assert.notEqual(fresh, old);
  assert.equal(w.room(old).state, 'closed');
  assert.match(w.room(old).last, new RegExp(`issues/${fresh}`));
  w.issues[old].state = 'open';
  assert.deepEqual(checkTrial(w.statuses, { key: KEY, mark: parseTrial(w.issues[old].body), issue: w.issues[old] }), { ok: false, reason: 'replaced' });
  await answered(w, w.say('ano', { issue: old }));
  assert.equal(stateOf(w, 'android'), 'pending', 'a "yes" to the older attempt does not confirm the newer one');
  await answered(w, w.say('ano', { issue: fresh }));
  assert.equal(stateOf(w, 'android'), 'success');
  w.tagWrites = () => [1];
});

story('one reminder after a day without an answer, never a second one, and none after an answer', {}, async (w) => {
  await opened(w);
  const [a, i] = [issueOf(w, 'android').number, issueOf(w, 'ios').number];
  const reminders = (n) => w.comments[n].filter((c) => c.body.startsWith(REMIND_MARK)).length;
  await reminded(w);
  assert.deepEqual([reminders(a), reminders(i)], [0, 0], 'too early');
  for (const n of [a, i, 40]) w.issues[n].created_at = ago(REMIND_AFTER_MS + 60_000);
  w.say('ano', { issue: i });
  w.messages.length = 0;
  for (let day = 0; day < 3; day += 1) assert.equal((await reminded(w)).code, 0);
  assert.deepEqual([reminders(a), reminders(i), reminders(40), w.messages.length], [1, 0, 0, 1]);
  assert.equal(w.attention.at(-1), 'waiting');
  assert.equal(w.room(a).state, 'open');
  await answered(w, w.say('ano', { issue: a }));
  assert.equal(stateOf(w, 'android'), 'success', 'the reminder does not change what the answer is bound to');
});

story('a repeated run uses no old answer; a run of another event or branch does nothing', {}, async (w) => {
  await opened(w);
  const c = w.say('chyba: x', { issue: issueOf(w, 'ios').number });
  await answered(w, c, { GITHUB_RUN_ATTEMPT: '2' });
  assert.equal(stateOf(w, 'ios'), 'pending');
  for (const over of [{ GITHUB_REF: 'refs/heads/x' }, { GITHUB_EVENT_NAME: 'pull_request' }]) assert.equal((await w.step('--answer', { command: trial, comment: c, ...over })).code, 1);
  assert.equal((await opened(w, { RELEASE_APPROVAL_HMAC_KEY: '' })).code, 1);
  assert.equal(stateOf(w, 'ios'), 'pending');
});

anyStory('a project with buttons: the trial is an issue as well', {}, async (w) => {
  await w.ask();
  const tap = w.button();
  await w.tap(tap);
  await w.tag(tap);
  w.checks.push(...both());
  assert.equal((await opened(w, { title: `Answer to a release (approve) r=${tap.run} sha=${SHA}` })).code, 0);
  assert.equal((await answered(w, w.say('yes', { issue: issueOf(w, 'ios').number }))).answer.code, 0);
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios')], ['pending', 'success']);
});
