// T95d2 (#945), review round 1: a result belongs to one attempt only, a fault GitHub does not show yet, an answer that could not be written, a half-made issue, and a copy of an issue.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIAL_MARK, confirmTrial, parseTrial, refuseTrial, trialOf } from '#core/mobile/trial.mjs';
import { KEY, SHA, watched } from './mobile-release-helpers.mjs';
import { ago, answered, anyStory, issueOf, opened, stateOf, story, trial } from './mobile-trial-helpers.mjs';

const BOT = { login: 'github-actions[bot]', type: 'Bot' };
const STRANGER = { login: 'stranger', type: 'User' };
const LATER = '2099-01-01T00:00:00Z';
const tasks = (w) => Object.values(w.issues).filter((i) => /MOBILE-FIX-/.test(i.body));

// ── 1 ──
test('two attempts on one commit: the result of one never becomes the result of the other, in any order', async () => {
  const RC = { 200: 'v1.4.3-rc1', 700: 'v1.4.3-rc2' };
  const world = () => {
    const list = [];
    const gh = { call: async (_, __, body) => list.unshift({ ...body, creator: { login: BOT.login } }) };
    const mark = (run) => ({ platform: 'ios', sha: SHA, run });
    const ask = (run) => list.unshift({ context: 'release-train/mobile-trial-ios', state: 'pending', description: `r=${run} t=1234567890 v=1.4.3 g=${RC[run]} n=${'a'.repeat(32)}`, creator: { login: BOT.login } });
    ask('200'); ask('700');
    return { yes: (run) => confirmTrial(gh, { key: KEY, mark: mark(run), version: '1.4.3', tag: RC[run], runId: '900', url: 'https://github.com/x' }), bad: (run) => refuseTrial(gh, { mark: mark(run), url: 'https://github.com/x' }), of: (run) => trialOf(list, mark(run)) };
  };
  for (const [late, want] of [['yes', 'pending'], ['bad', 'pending']]) {
    const w = world();
    await w[late]('200');
    assert.deepEqual([w.of('700').state, w.of('700').waiting], [want, true], `a late ${late} of the older attempt`);
    assert.equal(w.of('200').state, late === 'yes' ? 'success' : 'failure');
  }
  for (const [newer, older, want] of [['yes', 'bad', 'success'], ['bad', 'yes', 'failure']]) for (const olderLast of [true, false]) {
    const w = world();
    const steps = [() => w[newer]('700'), () => w[older]('200')];
    for (const step of olderLast ? steps : steps.reverse()) await step();
    assert.equal(w.of('700').state, want, `${newer} of the newer one, ${older} of the older one ${olderLast ? 'after' : 'before'} it`);
  }
});

// ── 2 ──
/** The comment of the event shows up in the list only after so many waits. */
const hidden = (w, n, rounds) => { const all = w.comments[n]; w.comments[n] = all.slice(0, -1); const waits = []; return { waits, deps: { sleep: async (ms) => { waits.push(ms); if (waits.length === rounds) w.comments[n] = all; } } }; };

for (const step of ['--check', '--answer']) story(`a fault GitHub does not show yet is waited for (${step})`, {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  const c = w.say('chyba: x', { issue: number });
  const h = hidden(w, number, 2);
  const r = await w.step(step, { command: trial, comment: c, GITHUB_RUN_ID: '400', deps: h.deps });
  assert.equal(h.waits.length, 2);
  assert.equal(r.code, 0);
  if (step === '--check') assert.equal(r.out.proceed, 'true'); else assert.equal(stateOf(w, 'ios'), 'failure');
});

story('a fault whose comment never shows up ends red; the job with the key says it too', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  const c = w.say('chyba: x', { issue: number });
  const h = hidden(w, number, 99);
  const jobs = await answered(w, c, { deps: h.deps });
  assert.deepEqual([jobs.check.code, jobs.check.out.proceed, jobs.answer], [1, undefined, undefined]);
  assert.ok(h.waits.length > 0 && h.waits.reduce((a, b) => a + b, 0) <= 60_000, 'a short wait');
  assert.equal(w.comments[number].length, 0, 'the job without rights writes nothing');
  assert.equal((await w.step('--answer', { command: trial, comment: c, deps: h.deps })).code, 1);
  assert.match(w.room(number).last, /write the answer once more/);
});

story('nobody waits for a missing word of anybody else, a missing "yes", or an answer that is there', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  for (const [body, o] of [['chyba: x', { user: STRANGER }], ['chyba: x', { user: { login: 'acme-owner', type: 'Bot' } }], ['chyba: x', { performed_via_github_app: { id: 5 } }], ['ano', {}]]) {
    const c = w.say(body, { issue: number, ...o });
    const h = hidden(w, number, 99);
    assert.equal((await answered(w, c, { deps: h.deps })).check.code, 0, body);
    assert.equal(h.waits.length, 0, JSON.stringify([body, o]));
  }
});

// ── 3 ──
for (const [what, down] of [['the comment', 'POST'], ['the closing', 'PATCH']]) story(`${what} cannot be written into the issue of the trial: the run is red, the result on the commit stays`, {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  w.down = (method, n) => method === down && n === number;
  assert.equal((await answered(w, w.say('ano', { issue: number }))).answer.code, 1);
  assert.equal(stateOf(w, 'ios'), 'success');
  assert.match(w.messages.at(-1), /tried and confirmed/, 'the message still goes out');
});

anyStory('the same for a release answered in an issue, but never in the job that made the tag: the watching must go on', { approve: 'none' }, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  w.down = (method) => method === 'POST';
  const jobs = await w.answer(yes);
  assert.deepEqual([jobs.tag.code, w.tagWrites().length], [0, 1]);
  const rows = { android: { state: 'u-testeru' }, ios: { state: 'u-testeru' } };
  assert.equal((await watched(w, undefined, rows, { comment: yes })).code, 1);
  w.down = null;
  assert.equal((await watched(w, undefined, rows, { comment: yes })).code, 0);
});
anyStory('a "no" to a release that cannot be answered in its issue is a red run', { approve: 'none' }, async (w) => {
  await w.ask();
  w.down = (method) => method === 'POST';
  const jobs = await w.answer(w.say('ne'));
  assert.deepEqual([jobs.answer.code, jobs.answer.out.approved, jobs.tag], [1, 'false', undefined]);
});

// ── 4 ──
/** An issue whose run crashed before it wrote the signed line. */
const orphan = (w, number, line, over = {}) => { w.issues[number] = { number, title: 'Try it', body: `${line}\nx`, state: 'open', user: BOT, created_at: ago(1000), ...over }; w.comments[number] = []; };

for (const line of [`${TRIAL_MARK} preparing platform=ios run=200 -->`, `${TRIAL_MARK} platform=ios sha=${SHA} run=200 sig=${'a'.repeat(32)} -->`]) for (const body of ['ano', 'chyba: x']) story(`"${body}" under an issue whose line cannot be read (${line.includes('sig') ? 'an older shape' : 'half-made'}): it belongs to no version, and the issue is closed`, {}, async (w) => {
  orphan(w, 90, line);
  assert.equal((await answered(w, w.say(body, { issue: 90, user: STRANGER }))).answer, undefined);
  assert.equal((await answered(w, w.say(body, { issue: 90 }))).answer.code, 1);
  assert.match(w.room(90).last, /belongs to no version/);
  assert.equal(w.room(90).state, 'closed');
  assert.equal((await answered(w, w.say('ano', { issue: 90 }))).answer, undefined, 'closed: only a fault still hears it');
  assert.equal((await answered(w, w.say('chyba: y', { issue: 90 }))).answer.code, 1);
  for (const [was, now] of [['chyba: x', 'omyl'], ['hm', 'chyba: x']]) { // edited before we read it
    const c = w.say(was, { issue: 90 });
    Object.assign(w.comments[90].at(-1), { body: now, updated_at: LATER });
    assert.equal((await answered(w, c)).answer.code, 1, was);
  }
  assert.equal(tasks(w).length, 0);
});

story('the repeated run closes what its crashed attempt left, and nothing of anybody else', {}, async (w) => {
  const half = (platform, run) => `${TRIAL_MARK} preparing platform=${platform} run=${run} -->`;
  orphan(w, 90, half('ios', 200));
  orphan(w, 91, half('ios', 2001));
  orphan(w, 92, half('ios', 200), { user: STRANGER });
  assert.equal((await opened(w)).code, 0);
  const ios = issueOf(w, 'ios');
  assert.deepEqual([90, 91, 92, ios.number].map((n) => w.issues[n].state), ['closed', 'open', 'open', 'open']);
  assert.match(w.room(90).last, new RegExp(`issues/${ios.number}`));
});

// ── 5 ──
story('an edited fault in a copy of a confirmed trial: no promise that a new comment there stops it, but the way to the right issue', {}, async (w) => {
  await opened(w);
  const real = issueOf(w, 'ios');
  await answered(w, w.say('ano', { issue: real.number }));
  real.updated_at = ago(10_000);
  w.issues[90] = { ...real, number: 90, state: 'open', created_at: ago(0), updated_at: ago(0) };
  w.comments[90] = [];
  const c = w.say('chyba: x', { issue: 90 });
  Object.assign(w.comments[90][0], { body: 'chyba: y', updated_at: LATER });
  assert.equal((await answered(w, c)).answer.code, 1);
  assert.match(w.room(90).last, new RegExp(`issues/${real.number}`));
  assert.doesNotMatch(w.room(90).last, /still confirmed|write a new comment/);
  w.issues[90].state = 'open';
  await answered(w, w.say('it crashes', { issue: 90 }));
  assert.match(w.room(90).last, new RegExp(`issues/${real.number}`), 'an unclear word there too');
  assert.equal(trialOf(w.statuses, parseTrial(real.body)).state, 'success');
});

story('the right issue with a changed text is no copy: an edited fault there hears that the version is still confirmed', {}, async (w) => {
  await opened(w);
  const { number } = issueOf(w, 'ios');
  await answered(w, w.say('ano', { issue: number }));
  w.issues[number].title += '!';
  const c = w.say('chyba: x', { issue: number });
  Object.assign(w.comments[number].at(-1), { body: 'chyba: y', updated_at: LATER });
  await answered(w, c);
  assert.match(w.room(number).last, /still confirmed[\s\S]*even now/);
  await answered(w, w.say('chyba: y', { issue: number }), { GITHUB_RUN_ID: '402' });
  assert.equal(stateOf(w, 'ios'), 'failure', 'and the advice is true');
});

story('a list that still shows the text from before the signed line: the cleaning closes neither the new issue nor the one of the other platform', {}, async (w) => {
  orphan(w, 90, `${TRIAL_MARK} preparing platform=ios run=200 -->`);
  w.lagging = true;
  assert.equal((await opened(w)).code, 0);
  w.lagging = false;
  const [android, ios] = [issueOf(w, 'android').number, issueOf(w, 'ios').number];
  assert.deepEqual([android, ios, 90].map((n) => w.issues[n].state), ['open', 'open', 'closed']);
  assert.deepEqual([w.comments[android].length, w.comments[ios].length], [0, 0]);
  for (const n of [android, ios]) assert.equal((await answered(w, w.say('ano', { issue: n }))).answer.code, 0);
  assert.deepEqual([stateOf(w, 'android'), stateOf(w, 'ios')], ['success', 'success']);
});
