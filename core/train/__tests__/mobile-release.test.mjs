// T95c2 (#924): the whole way request -> tap -> tag -> watching through the real command, with a small GitHub that remembers. Every criterion of the issue has its test here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionOf } from '#core/train/cli/mobile-release.mjs';
import { NEWER, RELEASE, SHA, built, check, event, story, watched } from './mobile-release-helpers.mjs';

story('the whole way: one message, one approval, one new tag on the approved commit, both platforms told apart', { tags: { 'v1.4.2-rc3': NEWER, 'v1.4.3-rc1': NEWER, nightly: NEWER } }, async (w) => {
  assert.equal((await w.ask()).code, 0);
  assert.equal(w.channel.sent.length, 1);
  const { text } = w.channel.sent[0];
  for (const part of ['version 1.4.3 for Android + iPhone', '2 changes', `compare/v1.4.2-rc3...${SHA}`, 'v1.4.3-rc2', SHA.slice(0, 12), 'Teamwain sends nothing to be published', 'may still upload the app to the testers or as a draft']) assert.ok(text.includes(part), part);
  assert.doesNotMatch(text, /login|Add a page/, 'no text of other people next to a button');
  assert.deepEqual(w.tagWrites(), [], 'a request creates nothing');
  const button = w.button();
  assert.equal((await w.tap(button)).out.approved, 'true');
  assert.deepEqual(w.tagWrites(), [], 'the tap itself creates nothing');
  assert.equal((await w.tag(button)).code, 0);
  assert.deepEqual(w.tagWrites().map((c) => [c.method, c.path, c.body]), [['POST', '/git/refs', { ref: 'refs/tags/v1.4.3-rc2', sha: SHA }]]);
  w.checks.push(built('android', 'failure'), built('ios', 'success'));
  const end = await w.step('--watch', { inputs: button, GITHUB_RUN_ID: '200' });
  assert.equal(end.code, 1, 'a failed platform is a red run');
  const last = w.messages.at(-1);
  for (const part of ['Android could not be built.', 'iPhone is with the testers.', 'https://build.example.test/android', 'needs a new approval', 'Teamwain sent nothing to be published', 'may still have uploaded it']) assert.ok(last.includes(part), part);
});

story('no tag without an approval: no tap, a rejection, a run that did not get the approval, a repeated job', {}, async (w) => {
  await w.ask();
  const button = w.button();
  assert.equal((await w.tag(button)).code, 1, 'nobody tapped');
  assert.equal((await w.tap(button)).out.approved, 'true');
  assert.equal((await w.tag(button, { GITHUB_RUN_ID: '201' })).code, 1, 'another run');
  assert.equal((await w.tag(button, { GITHUB_RUN_ATTEMPT: '2' })).code, 1, 'a repeated job');
  assert.equal((await w.tag(button, { RELEASE_APPROVAL_HMAC_KEY: '' })).code, 1, 'no key');
  assert.equal((await w.tag(button, { RELEASE_APPROVAL_HMAC_KEY: 'z'.repeat(40) })).code, 1, 'another key');
  assert.deepEqual(w.tagWrites(), []);
});

story('a rejection ends the request: nothing is built and the other button no longer works', {}, async (w) => {
  await w.ask();
  const yes = w.button('approve');
  const no = await w.tap(w.button('reject'));
  assert.deepEqual([no.code, no.out.approved], [0, 'false']);
  assert.equal(w.statuses[0].state, 'failure');
  assert.equal((await w.tag(yes)).code, 1, 'not even in the run of the rejection');
  assert.equal((await w.tap(yes, { GITHUB_RUN_ID: '201' })).out.approved, 'false');
  assert.equal((await w.tag(yes, { GITHUB_RUN_ID: '201' })).code, 1);
  assert.deepEqual(w.tagWrites(), []);
});

story('an approval forged in the status without the key creates no tag', {}, async (w) => {
  await w.ask();
  const button = w.button();
  w.statuses.unshift({ context: 'release-train/mobile-release', state: 'success', creator: { login: 'github-actions[bot]' }, created_at: new Date().toISOString(), target_url: 'https://github.com/acme/demo/actions/runs/200',
    description: `v=1.4.3 g=v1.4.3-rc1 ok=${'0'.repeat(32)} r=200 at=${Math.floor(Date.now() / 1000)}` });
  assert.equal((await w.tag(button)).code, 1);
  assert.deepEqual(w.tagWrites(), []);
});

story('the approval is bound to the commit: the same button for another commit, or the marks copied to it, do nothing', {}, async (w) => {
  await w.ask();
  const button = { ...w.button(), sha: NEWER };
  assert.equal((await w.tap(button)).out.approved, 'false');
  const real = w.button();
  await w.tap(real, { GITHUB_RUN_ID: '201' });
  assert.equal(w.statuses[0].state, 'success');
  assert.equal((await w.tag(button, { GITHUB_RUN_ID: '201' })).code, 1, 'the approval of one commit does not open another');
  assert.deepEqual(w.tagWrites(), []);
});

for (const [what, change] of [
  ['the version', (d) => d.replace('v=1.4.3', 'v=1.4.4')], ['the tag', (d) => d.replace('g=v1.4.3-rc1', 'g=v1.4.3-rc7')],
]) story(`the approval is bound to ${what}: a rewritten request or approval does nothing`, {}, async (w) => {
  await w.ask();
  const button = w.button();
  const honest = w.statuses[0].description;
  w.statuses[0].description = change(honest);
  assert.equal((await w.tap(button)).out.approved, 'false');
  w.statuses[0].description = honest;
  await w.tap(button, { GITHUB_RUN_ID: '201' });
  w.statuses[0].description = change(w.statuses[0].description);
  assert.equal((await w.tag(button, { GITHUB_RUN_ID: '201' })).code, 1);
  assert.deepEqual(w.tagWrites(), []);
});

for (const [what, change, says] of [
  ['the number of the attempt was taken meanwhile', (w) => { w.tags['v1.4.3-rc1'] = NEWER; }, 'Something changed since the request'],
  ['the commit is no longer in the main branch', (w) => { w.compare = 'diverged'; }, 'no longer in the main branch'],
  ['the main branch was moved back before the commit', (w) => { w.compare = 'behind'; }, 'no longer in the main branch'],
  ['the tests turned red', (w) => { w.checks[0] = check('Tests', 'failure'); }, 'did not pass'],
]) story(`something changed between the request and the tap: ${what}`, {}, async (w) => {
  await w.ask();
  change(w);
  const r = await w.tap(w.button());
  assert.deepEqual([r.code, r.out.approved], [1, 'false']);
  assert.ok(w.messages.at(-1).includes(says), w.messages.at(-1));
});

story('a double tap: the second run finds the request answered, says nothing and creates nothing', {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  await w.tag(button);
  const said = w.messages.length;
  const again = await w.tap(button, { GITHUB_RUN_ID: '201' });
  assert.deepEqual([again.code, again.out.approved], [0, 'false']);
  assert.equal(w.messages.length, said);
  assert.equal((await w.tag(button, { GITHUB_RUN_ID: '201' })).code, 1);
  assert.equal(w.tagWrites().length, 1);
});

story('two taps at the same moment: the earlier run wins, the later one gives way', {}, async (w) => {
  await w.ask();
  const button = w.button();
  const run = (id) => ({ id, display_title: `Answer to a release (approve) r=${button.run} sha=${SHA}` });
  w.runs.push({ ...run(200), status: 'in_progress' }, run(201), { id: 150, display_title: 'Answer to a release (approve) r=1000 sha=x' });
  assert.equal((await w.tap(button, { GITHUB_RUN_ID: '201' })).out.approved, 'false');
  assert.equal(w.statuses[0].state, 'pending', 'the later run wrote nothing');
  assert.equal(w.messages.length, 0, 'the first tap is still being answered: nothing to say');
  assert.equal((await w.tap(button, { GITHUB_RUN_ID: '200' })).out.approved, 'true');
});

story('an older message no longer works after a new request', {}, async (w) => {
  await w.ask();
  const old = w.button();
  await w.ask({ GITHUB_RUN_ID: '101' });
  assert.equal((await w.tap(old)).out.approved, 'false');
  assert.equal((await w.tap(w.button(), { GITHUB_RUN_ID: '201' })).out.approved, 'true');
});

story('a newer message makes the older button invalid, also for another commit; a run of the request that sent nothing does not', {}, async (w) => {
  await w.ask();
  w.requests = [{ id: 101 }];
  const r = await w.tap(w.button());
  assert.deepEqual([r.code, r.out.approved], [1, 'false']);
  assert.match(w.messages.at(-1), /only the buttons in the newest message count/);
  assert.match(w.messages.at(-1), /If you got no newer message, send the request again \(Actions/);
  w.requests = [{ id: 102, head_branch: 'feature' }, { id: 100 }];
  assert.equal((await w.tap(w.button(), { GITHUB_RUN_ID: '201' })).out.approved, 'true');
});

for (const at of [SHA, NEWER]) story(`an existing tag is never moved or overwritten (on ${at === SHA ? 'the same' : 'another'} commit)`, {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  w.tags['v1.4.3-rc1'] = at;
  assert.equal((await w.tag(button)).code, 1);
  assert.deepEqual(w.tagWrites(), []);
  assert.equal(w.tags['v1.4.3-rc1'], at);
});

story('somebody creates the same tag a moment earlier: it stays as it is and the person is told', {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  w.raceTag = NEWER;
  assert.equal((await w.tag(button)).code, 1);
  assert.equal(w.tags['v1.4.3-rc1'], NEWER);
  assert.match(w.messages.at(-1), /never overwrite/);
});

for (const [what, checks, says] of [
  ['a red test', [check('Tests', 'failure')], 'did not pass'], ['no test at all', [check('Lint')], 'did not run'], ['a skipped test', [check('Tests', 'skipped')], 'did not run'],
  ['a test of another app with the same name', [check('Tests', 'success', { app: { id: 5, slug: 'foreign' } })], 'did not run'],
  ['a green run next to a red one', [check('Tests', 'failure'), check('Tests', 'success', { id: 2 })], 'did not pass'],
  ['a running test', [check('Tests', null)], 'still running'], ['another red check', [check('Tests'), check('Security', 'timed_out')], 'Security'],
  ['a green result of another commit', [check('Tests', 'success', { head_sha: NEWER })], 'did not run'],
]) story(`${what} stops the request before anybody is asked`, { checks }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.ok(w.messages.at(-1).includes(says), w.messages.at(-1));
  assert.deepEqual(w.writes(), []);
  assert.equal(w.channel.sent.length, 0);
});

story('a failed earlier build of the service and the release own red run do not forbid the next attempt', { checks: [check('Tests'), built('android', 'failure'), check('mobile_release / Check and write the answer', 'failure', { id: 9 })] }, async (w) => {
  assert.equal((await w.ask()).code, 0);
});

for (const [what, over] of [
  ['a fork', { repository: event({ fork: true }) }], ['another repository in the event', { repository: event({ full_name: 'evil/demo' }) }], ['no event', { GITHUB_EVENT_PATH: '' }],
  ['a pull request', { GITHUB_EVENT_NAME: 'pull_request', GITHUB_REF: 'refs/pull/7/merge' }], ['a push (every change)', { GITHUB_EVENT_NAME: 'push' }], ['another branch', { GITHUB_REF: 'refs/heads/feature' }],
]) story(`${what} starts no step`, {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  const before = w.writes().length;
  for (const step of ['--request', '--tap', '--tag', '--watch']) assert.equal((await w.step(step, { inputs: button, GITHUB_RUN_ID: '200', ...over })).code, 1, step);
  assert.equal(w.writes().length, before);
  assert.equal(w.channel.sent.length, 1);
});

story('who may approve does not change: a tap by an account outside `trust.actors` does nothing', {}, async (w) => {
  await w.ask();
  for (const over of [{ GITHUB_ACTOR: 'stranger' }, { GITHUB_TRIGGERING_ACTOR: 'stranger' }]) assert.equal((await w.tap(w.button(), over)).code, 1);
  assert.equal(w.statuses[0].state, 'pending');
});

for (const release of [null, { ...RELEASE, enabled: false }]) story(`off (${release ? 'enabled: false' : 'no settings'}) = no call to GitHub and no message`, { release }, async (w) => {
  for (const step of ['--request', '--tap', '--tag', '--watch']) assert.equal((await w.step(step)).code, 0, step);
  assert.deepEqual([w.calls.length, w.messages.length, w.channel.sent.length], [0, 0, 0]);
});

story('when the channel does not deliver, the request is closed and the person hears it', { approve: 'broken' }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.equal(w.statuses[0].state, 'error');
  assert.match(w.messages.at(-1), /could not be delivered/);
});

story('a problem in the settings stops every step in plain words', { release: { ...RELEASE, tests: [], service: { ...RELEASE.service, url: 'https://user:hidden-value@build.example.test' } } }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.match(w.messages[0], /names of the tests/);
  assert.ok(!w.log.concat(w.messages).join('\n').includes('hidden-value'));
  assert.deepEqual(w.writes(), []);
});

story('a version typed by the person that differs from the project is said in the message; nonsense is refused', {}, async (w) => {
  assert.equal((await w.ask({ inputs: { version: '1.4.3; rm -rf' } })).code, 1);
  assert.equal(w.channel.sent.length, 0);
  assert.equal((await w.ask({ inputs: { version: '1.5.0' } })).code, 0);
  assert.match(w.channel.sent[0].text, /version 1\.5\.0[\s\S]*the project says version 1\.4\.3/);
});

test('versionOf: the files decide only when they agree', () => {
  const r = (platform, value) => ({ platform, field: 'version', value });
  const of = (readings, given) => versionOf({ given, readings, platforms: ['android', 'ios'] });
  assert.deepEqual(of([r('android', '1.0.0'), r('ios', '1.0.0')]), { version: '1.0.0', inFiles: '1.0.0' });
  for (const list of [[], [r('android', '1.0.0'), r('ios', '1.0.1')], [r('android', '1.0.0'), { platform: 'ios', field: 'version', problem: 'badVersion' }]]) {
    assert.deepEqual(of(list), { reason: 'askVersion' });
    assert.deepEqual(of(list, '1.0.2'), { version: '1.0.2', inFiles: null });
  }
});

story('no sign of the build: look first, then the guide with the exact tag, and the end says that we do not know', {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  await w.tag(button);
  const unknown = { state: 'nezname', reason: 'noCheck' };
  const r = await w.step('--watch', { inputs: button, GITHUB_RUN_ID: '200', deps: { watchBuild: async ({ onNotStarted }) => { await onNotStarted(['android', 'ios']); return { android: unknown, ios: unknown }; } } });
  assert.equal(r.code, 1);
  const [guide, end] = w.messages.slice(-2);
  for (const part of ['Android, iPhone', 'https://build.example.test', 'exactly v1.4.3-rc1', '15 minutes', 'we still do not see', 'whether it is already running']) assert.ok(guide.includes(part), part);
  assert.doesNotMatch(guide, /did not start/, 'we do not claim what we cannot see');
  assert.match(end, /Android: we do not know yet[\s\S]*iPhone: we do not know yet/);
});

story('only a run with its own approval watches; both platforms fine = a green run', {}, async (w) => {
  await w.ask();
  const button = w.button();
  const rows = { android: { state: 'nahrano-jako-koncept' }, ios: { state: 'u-testeru' } };
  assert.equal((await watched(w, button, rows)).code, 1);
  await w.tap(button);
  assert.equal((await watched(w, button, rows)).code, 0);
  assert.match(w.messages.at(-1), /waiting for your click in the store/);
  assert.doesNotMatch(w.messages.at(-1), /new approval/);
});
