// T95c2 (#924), review round 1: what the person is told is true (dead buttons, a changed tag, a build we cannot see), and the limits of the readings.
import assert from 'node:assert/strict';
import { NEWER, SHA, built, check, story, watched } from './mobile-release-helpers.mjs';

story('the main branch went on since the request: the approved commit is still released', {}, async (w) => {
  await w.ask();
  w.compare = 'ahead';
  assert.equal((await w.tap(w.button())).out.approved, 'true');
});

story('a repeated run of the request sends no buttons and says how to go on', {}, async (w) => {
  assert.equal((await w.ask({ GITHUB_RUN_ATTEMPT: '2' })).code, 1);
  assert.deepEqual([w.writes().length, w.channel.sent.length], [0, 0]);
  assert.match(w.messages[0], /repeated run[\s\S]*from the beginning/);
});

story('a dead button: the earlier run ended without an answer and the request still waits, so the person hears it', {}, async (w) => {
  await w.ask();
  const button = w.button();
  w.runs.push({ id: 150, status: 'completed', display_title: `Answer to a release (approve) r=${button.run} sha=${SHA}` });
  const r = await w.tap(button);
  assert.deepEqual([r.code, r.out.approved], [1, 'false']);
  assert.match(w.messages.at(-1), /button is no longer valid, send the request again/);
  assert.equal(w.statuses[0].state, 'pending', 'the reason is new, the decision is not');
  assert.equal((await w.tap({ ...button, nonce: 'x'.repeat(22) })).code, 0, 'a foreign code learns nothing');
});

for (const policy of [null, { custom_branch_policies: false }]) story(`an environment open to every branch (${JSON.stringify(policy)}) stops the request and the tap`, { policy }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.equal((await w.tap({ action: 'approve', sha: SHA, run: '100', nonce: 'x'.repeat(22) })).code, 1);
  assert.deepEqual([w.writes().length, w.channel.sent.length], [0, 0]);
  for (const m of w.messages) assert.match(m, /not set up safely/);
});

for (const [what, post, code, says, tagged] of [
  ['GitHub refuses the tag (a rule of the project)', () => ({ status: 422, data: {} }), 1, /did not allow/, false],
  ['the connection breaks after the tag was made', (w) => (name, body) => { w.tags[name] = body.sha; throw new Error('reset'); }, 0, /approved and ready/, true],
  ['the connection breaks and there is no tag', () => { throw new Error('reset'); }, 1, /not sure/, false],
]) story(`${what}: the message says what is true`, {}, async (w) => {
  await w.ask();
  const button = w.button();
  await w.tap(button);
  w.post = tagged ? post(w) : post;
  assert.equal((await w.tag(button)).code, code);
  assert.match(w.messages.at(-1), says);
  assert.equal('v1.4.3-rc1' in w.tags, tagged);
});

/** A world with an approved version, ready to be watched. */
async function approved(w) { await w.ask(); const button = w.button(); await w.tap(button); return button; }
const UNKNOWN = (reason) => ({ state: 'nezname', reason });

for (const [what, tagNow] of [['moved', NEWER], ['deleted', undefined]]) story(`the tag was ${what} during the build: its own message, no state of the build and no advice to build again`, {}, async (w) => {
  const button = await approved(w);
  if (tagNow) w.tags['v1.4.3-rc1'] = tagNow;
  w.checks.push(built('android', 'success'), built('ios', 'success'));
  const { watchBuild } = await import('#core/mobile/watch.mjs');
  assert.equal((await w.step('--watch', { inputs: button, GITHUB_RUN_ID: '200', deps: { watchBuild: (o) => watchBuild({ ...o, sleep: async () => {} }) } })).code, 1);
  assert.match(w.messages.at(-1), /changed or deleted the label of the version, v1\.4\.3-rc1\. Do not use the build\./);
  assert.doesNotMatch(w.messages.at(-1), /testers|request again|could not be built/);
});

for (const [what, rows, again, open] of [
  ['the time is over and both may still run', { android: UNKNOWN('stavi-se'), ios: UNKNOWN('noCheck') }, false, true],
  ['one failed, the other may still run', { android: { state: 'selhalo', reason: 'failure' }, ios: UNKNOWN('stavi-se') }, false, true],
  ['one failed, the other is ready', { android: { state: 'selhalo', reason: 'failure' }, ios: { state: 'u-testeru' } }, true, false],
  ['the shared build failed', { android: UNKNOWN('sharedFailed'), ios: UNKNOWN('sharedFailed') }, true, false],
  ['green, but nobody said what it means', { android: UNKNOWN('noDelivery'), ios: UNKNOWN('noDelivery') }, false, false],
]) story(`the advice at the end: ${what}`, {}, async (w) => {
  const button = await approved(w);
  assert.equal((await watched(w, button, rows)).code, 1);
  assert.equal(/send the request again/.test(w.messages.at(-1)), again);
  assert.equal(/may still be running[\s\S]*Do not send a new request yet/.test(w.messages.at(-1)), open);
});

for (const [version, says] of [['1.4.3', true], ['1.10.0', false], ['1.11.0', false]]) story(`a version below the highest labelled one (${version}) is ${says ? '' : 'not '}said next to the button`, { tags: { 'v1.9.0-rc1': NEWER, 'v1.10.0-rc1': NEWER } }, async (w) => {
  await w.ask({ inputs: { version } });
  assert.equal(w.channel.sent[0].text.includes('a higher version 1.10.0'), says);
});

story('names of foreign checks come into the message as plain text', { checks: [check('Tests'), check('`Lint` <b> @someone', 'failure'), check('[Fix](https://evil.example/x) evil.example #12 ht<tps://evil.example\u200b\u202e', 'failure', { id: 2 })] }, async (w) => {
  await w.ask();
  assert.match(w.messages[0], /Lint b someone/);
  assert.match(w.messages[0], /Fix/);
  assert.doesNotMatch(w.messages[0].split('\n')[0], /[`<>@[\]\u200b\u202e]|:\/\/|evil\.example|#\d/);
});

story('a red check on a later page is seen, and a list without an end stops the request', { checks: [check('Tests'), ...Array.from({ length: 99 }, (_, i) => check(`c${i}`)), check('Late', 'failure')] }, async (w) => {
  assert.equal((await w.ask()).code, 1);
  assert.match(w.messages.at(-1), /Late/);
  w.checks = Array.from({ length: 1001 }, (_, i) => check(i ? `c${i}` : 'Tests'));
  assert.equal((await w.ask()).code, 1);
  assert.match(w.messages.at(-1), /stopped on an error[\s\S]*Send the request again/);
  assert.equal(w.channel.sent.length, 0);
});

story('the one-time code is masked before anything else is printed, and the key leaves the environment', {}, async (w) => {
  await w.ask();
  const button = w.button();
  w.log.length = 0;
  const r = await w.tap(button);
  assert.equal(w.log[0], `::add-mask::${button.nonce}`);
  for (const x of [r, await w.tag(button), await w.ask({ GITHUB_RUN_ID: '102' })]) assert.ok(!('RELEASE_APPROVAL_HMAC_KEY' in x.env));
});
