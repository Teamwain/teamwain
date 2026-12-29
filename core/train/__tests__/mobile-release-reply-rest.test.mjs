// T95c5 (#941): a newer request whose issue is gone or damaged, a "yes" after an approval whose run crashed, a "yes" under a version that is already being built, and the bindings no test held before.
import assert from 'node:assert/strict';
import { hmac } from '#core/approval/b-approval-ok.mjs';
import { markLine, newerRequest, replyCodes } from '#core/mobile/reply.mjs';
import { KEY, NEWER, SHA, check, story as anyStory } from './mobile-release-helpers.mjs';

const story = (name, fn) => anyStory(name, { approve: 'none' }, fn);
const byHand = (id, conclusion) => ({ id, event: 'workflow_dispatch', status: 'completed', conclusion, display_title: 'Mobile app - release a version' });
async function askNewer(w) {
  w.head = NEWER;
  w.checks.push(check('Tests', 'success', { id: 3, head_sha: NEWER }));
  assert.equal((await w.ask({ GITHUB_RUN_ID: '101' })).code, 0);
  w.runs.unshift(byHand(101, 'success'));
}
const WHERE = /Send the request again \(Actions → Mobile app - release a version → Run workflow\)/;

for (const [what, damage] of [['deleted', (w) => { delete w.issues[41]; }], ['its hidden line changed', (w) => { w.issues[41].body = w.issues[41].body.replace('run=101', 'run=1'); }], ['its hidden line removed', (w) => { w.issues[41].body = 'x'; }]]) {
  story(`the newer request is damaged (${what}): the older one stays invalid even when somebody opens it again`, async (w) => {
    await w.ask();
    await askNewer(w);
    damage(w);
    w.issues[40].state = 'open';
    const jobs = await w.answer(w.say('ano', { issue: 40 }));
    assert.deepEqual([jobs.answer.code, jobs.answer.out.approved, jobs.tag], [1, undefined, undefined]);
    assert.match(w.room(40).last, /a newer run of the release went through later, but we cannot see its request/);
    assert.match(w.room(40).last, WHERE);
    assert.deepEqual([w.room(40).state, w.tagWrites()], ['closed', []]);
  });
}

story('a later run that failed or ran on another branch, an older run and the run of the request itself do not block the valid request', async (w) => {
  await w.ask();
  w.runs.push(byHand(103, 'failure'), byHand(102, 'cancelled'), byHand(100, 'success'), byHand(99, 'success'), { ...byHand(104, 'success'), head_branch: 'feature' });
  assert.equal((await w.answer(w.say('ano'))).tag.code, 0);
});

/** The issue of a newer request exists, its run crashed before it wrote the request on the commit. */
async function halfMade(w) {
  await askNewer(w);
  w.runs.shift();
  w.statuses.shift();
  Object.assign(w.issues[40], { state: 'open' });
  w.comments[40] = [];
}
story('a newer issue whose request never got to the commit does not block the valid older one, neither at the answer nor before the tag', async (w) => {
  await w.ask();
  await halfMade(w);
  assert.equal((await w.answer(w.say('ano', { issue: 40 }))).tag.code, 0);
  assert.equal(w.tagWrites().length, 1);
});
story('behind a half-made newest issue the real newer one is still found', async (w) => {
  await w.ask();
  await askNewer(w);
  w.issues[42] = { ...structuredClone(w.issues[41]), number: 42, body: `${markLine(KEY, { sha: NEWER, run: '102' })}\nx` };
  w.comments[42] = [];
  w.issues[40].state = 'open';
  await w.answer(w.say('ano', { issue: 40 }));
  assert.match(w.room(40).last, /newer one replaced it\. Answer there: .*\/issues\/41/);
});
for (const step of ['the answer', 'the tag']) story(`the request of a newer issue cannot be read before ${step}: that never means "nothing newer"`, async (w) => {
  await w.ask();
  const down = async () => { await halfMade(w); w.statusesDown = NEWER; };
  if (step === 'the answer') await down();
  const jobs = await w.answer(w.say('ano', { issue: 40 }), step === 'the tag' ? { between: down } : {});
  assert.equal((jobs.tag ?? jobs.answer).code, 1);
  assert.deepEqual(w.tagWrites(), []);
  assert.match(w.room(40).last, /stopped on an error/);
});

/** Approved, and the run ended before it made the tag. */
async function crashed(w) {
  await w.ask();
  const yes = w.say('ano');
  w.runOf(yes, 'completed');
  assert.equal((await w.step('--answer', { comment: yes, GITHUB_RUN_ID: '200' })).out.approved, 'true');
  return yes;
}
story('the approved run crashed before the tag: a second "yes" hears that nothing was built and where to go on, and the issue is closed', async (w) => {
  await crashed(w);
  const jobs = await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201' });
  assert.deepEqual([jobs.answer.code, jobs.answer.out.approved, jobs.tag], [1, undefined, undefined]);
  assert.match(w.room().last, /Version 1\.4\.3 was approved, but the run stopped before it prepared it\. Nothing was built\./);
  assert.match(w.room().last, WHERE);
  assert.deepEqual([w.room().state, w.tagWrites()], ['closed', []]);
});
story('the comment of the approval is gone and its run is not known: nobody claims that nothing was built', async (w) => {
  await crashed(w);
  w.comments[40] = [];
  const second = w.say('ano');
  await w.answer(second, { GITHUB_RUN_ID: '201' });
  assert.match(w.room().last, /being handled/);
  assert.equal(w.room().state, 'open');
});

for (const newer of [false, true]) story(`"yes" under a version that is already prepared${newer ? ', though a newer request exists' : ''}: the truth, and the issue stays open for the result`, async (w) => {
  await w.ask();
  await w.answer(w.say('ano'));
  if (newer) await askNewer(w);
  const jobs = await w.answer(w.say('ano', { issue: 40 }), { GITHUB_RUN_ID: '201' });
  assert.deepEqual([jobs.answer.code, jobs.tag], [0, undefined]);
  assert.match(w.room(40).last, /already approved and prepared \(v1\.4\.3-rc1\)[\s\S]*https:\/\/build\.example\.test/);
  assert.doesNotMatch(w.room(40).last, /replaced|too late/);
  assert.equal(w.room(40).state, 'open');
  assert.equal(w.tagWrites().length, 1);
});

story('the signature covers the commit, and the signature and the codes are made for different purposes', async (w) => {
  await w.ask();
  const issue = w.issues[40];
  const line = markLine(KEY, { sha: SHA, run: '101' });
  const newest = (text) => newerRequest({ paginate: async (path) => (path.startsWith('/commits/') ? [{ ...w.statuses[0], description: w.statuses[0].description.replace('r=100', 'r=101') }] : [{ ...issue, number: 41, body: `${text}\nx` }]) }, { key: KEY, issue, run: '100' });
  assert.equal((await newest(line)).number, 41);
  assert.equal(await newest(line.replace(SHA, NEWER)), null, 'the line moved to another commit');
  assert.ok(line.endsWith(` sig=${hmac(KEY, `mr-ask:101:${SHA}`)} -->`));
  assert.equal(replyCodes(KEY, { issue: { number: 40, title: 'a', body: 'b' }, sha: SHA, run: '101' }).approve, hmac(KEY, `mr-reply:approve:40:101:${SHA}:["a","b"]`));
});

story('the run of an earlier answer is found by the whole number of its comment', async (w) => {
  await w.ask();
  const { comment } = w.say('ano');
  w.runs.push({ id: 190, event: 'issue_comment', status: 'completed', display_title: `Mobile app - release a version (answer in #7) (c=${comment.id}1)` });
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201' })).tag, undefined);
  assert.match(w.room().last, /being handled/);
  assert.equal(w.statuses[0].state, 'pending');
});

story('"no" under a closed request that was never approved writes nothing at all', async (w) => {
  await w.ask();
  w.issues[40].state = 'closed';
  const writes = w.writes().length;
  const jobs = await w.answer(w.say('ne'));
  assert.deepEqual([jobs.check.out.proceed, jobs.answer.code, jobs.answer.out.approved], ['true', 0, undefined]);
  assert.deepEqual([w.writes().length, w.statuses[0].state], [writes, 'pending']);
});

story('a crashed run repeated between the approval and the tag of a later answer does not close the issue', async (w) => {
  await w.ask();
  const first = w.say('ano');
  w.runOf(first, 'completed', '199');
  const jobs = await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201', between: async () => {
    assert.equal((await w.answer(first, { GITHUB_RUN_ID: '199', GITHUB_RUN_ATTEMPT: '2' })).tag, undefined);
    assert.match(w.room().last, /repeated run starts nothing/);
    assert.equal(w.room().state, 'open');
  } });
  assert.equal(jobs.tag.code, 0);
});

story('a stranger who copies the signed line of a real request is never taken for the newer one, and the issue of the stranger is not closed', async (w) => {
  await w.ask();
  const line = w.issues[40].body.split('\n')[0];
  await askNewer(w);
  const copy = (number, body) => { w.issues[number] = { ...structuredClone(w.issues[41]), number, body, user: { login: 'stranger', type: 'User' }, state: 'open' }; w.comments[number] = []; };
  copy(50, w.issues[41].body);
  copy(51, `${line}\nx`);
  delete w.issues[41];
  w.issues[40].state = 'open';
  w.comments[40] = [];
  await w.answer(w.say('ano', { issue: 40 }));
  assert.doesNotMatch(w.room(40).last, /issues\/50/, 'no link to the stranger');
  await w.ask({ GITHUB_RUN_ID: '103' });
  assert.deepEqual([50, 51].map((n) => [w.issues[n].state, w.comments[n].length]), [['open', 0], ['open', 0]]);
});
