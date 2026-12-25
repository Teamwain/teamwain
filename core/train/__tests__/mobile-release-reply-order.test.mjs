// T95c4 (#936), review round 1: which request is the newest, a "no" after a "yes", and an earlier answer whose run crashed.
import assert from 'node:assert/strict';
import { markLine } from '#core/mobile/reply.mjs';
import { KEY, NEWER, SHA, check, story as anyStory } from './mobile-release-helpers.mjs';

const story = (name, opts, fn) => anyStory(name, { approve: 'none', ...opts }, fn);
const stranger = { login: 'stranger', type: 'User' };

/** A second request, of another commit when `sha` is given. The titles are the same, the short commit tells them apart. */
async function askNewer(w, sha) { w.head = sha ?? SHA; if (sha) w.checks.push(check('Tests', 'success', { id: 3, head_sha: sha })); assert.equal((await w.ask({ GITHUB_RUN_ID: '101' })).code, 0); }

for (const sha of [undefined, NEWER]) story(`a newer request (${sha ? 'another' : 'the same'} commit) closes the older one with a link; even when the closing fails only the newest one can be answered`, {}, async (w) => {
  await w.ask();
  w.refuseClose = true;
  await askNewer(w, sha);
  assert.equal(w.issues[40].state, 'open');
  assert.equal((await w.answer(w.say('ano', { issue: 40 }))).tag, undefined);
  assert.deepEqual(w.tagWrites(), []);
  w.refuseClose = false;
  w.comments[40] = [];
  await w.ask({ GITHUB_RUN_ID: '102' });
  for (const n of [40, 41]) { assert.equal(w.issues[n].state, 'closed', n); assert.match(w.room(n).last, /newer one replaced it\. Answer there: .*\/issues\/42/); }
  assert.equal(w.issues[42].state, 'open');
  assert.equal((await w.answer(w.say('ano', { issue: 42 }), { GITHUB_RUN_ID: '201' })).tag.code, 0);
});

story('a newer request that was closed or whose text was changed still replaces the older one', {}, async (w) => {
  await w.ask();
  w.refuseClose = true;
  await askNewer(w, NEWER);
  w.refuseClose = false;
  Object.assign(w.issues[41], { state: 'closed', title: 'x', body: `${w.issues[41].body}\nx` });
  assert.equal((await w.answer(w.say('ano', { issue: 40 }))).tag, undefined);
  assert.match(w.room(40).last, /newer one replaced it/);
});

story('an issue that only looks newer blocks nothing and is never closed: a stranger, a forged signature, a copy by the same bot', {}, async (w) => {
  await w.ask();
  const at = (number, user, line) => { w.issues[number] = { ...structuredClone(w.issues[40]), number, user, body: w.issues[40].body.replace(/^.*\n/, `${line}\n`) }; w.comments[number] = []; };
  const bot = w.issues[40].user;
  at(50, stranger, markLine(KEY, { sha: SHA, run: '999' }));
  at(51, bot, markLine('z'.repeat(40), { sha: SHA, run: '999' }));
  at(52, bot, w.issues[40].body.split('\n')[0]);
  at(53, bot, markLine(KEY, { sha: SHA, run: '100' }).replace('run=100', 'run=999'));
  assert.equal((await w.answer(w.say('ano', { issue: 40 }))).tag.code, 0);
  await askNewer(w, NEWER);
  for (const n of [50, 51, 53]) assert.equal(w.issues[n].state, 'open', n);
});

story('an older request that is already approved stays open: its result is still to come', {}, async (w) => {
  await w.ask();
  await w.answer(w.say('ano'));
  await askNewer(w, NEWER);
  assert.equal(w.issues[40].state, 'open');
});

story('a newer request made between the approval and the tag stops the older one', {}, async (w) => {
  await w.ask();
  const jobs = await w.answer(w.say('ano', { issue: 40 }), { between: () => askNewer(w, NEWER) });
  assert.equal(jobs.tag.code, 1);
  assert.deepEqual(w.tagWrites(), []);
  assert.match(w.room(40).last, /newer one replaced it/);
});

const later = (w, body = 'ne', o = {}) => w.say(body, { issue: 40, ...o });
story('"no" between the approval and the tag stops the build; a "no" of a stranger does not', {}, async (w) => {
  await w.ask();
  const jobs = await w.answer(w.say('ano'), { between: async () => {
    const no = await w.answer(later(w), { GITHUB_RUN_ID: '201' });
    assert.deepEqual([no.answer.code, no.tag, w.room().last], [0, undefined, null], 'the run of the approval says how it ended');
  } });
  assert.equal(jobs.tag.code, 1, 'red, so nothing is watched');
  assert.deepEqual(w.tagWrites(), []);
  assert.match(w.room().last, /will not be built/);
  assert.equal(w.room().state, 'closed');
});
story('"no" of a stranger between the approval and the tag changes nothing', {}, async (w) => {
  await w.ask();
  assert.equal((await w.answer(w.say('ano'), { between: () => { later(w, 'ne', { user: stranger }); } })).tag.code, 0);
  assert.match(w.room().last, /approved and ready/);
});

const LATE = /came too late: version 1\.4\.3 is already prepared \(v1\.4\.3-rc1\)[\s\S]*Open https:\/\/build\.example\.test, find the build v1\.4\.3-rc1[\s\S]*cancel it there/;
story('"no" at the very moment of the tag: the run that made it says that it was too late', {}, async (w) => {
  await w.ask();
  w.post = (name, body) => { w.tags[name] = body.sha; later(w); return { status: 201, data: { object: { sha: body.sha } } }; };
  assert.equal((await w.answer(w.say('ano'))).tag.code, 0);
  assert.match(w.room().last, LATE);
  assert.equal(w.room().state, 'open', 'the results still come');
});
for (const closed of [false, true]) story(`"no" after the tag (${closed ? 'the issue is already closed' : 'while it is being built'}) gets the truth and where to stop it`, {}, async (w) => {
  await w.ask();
  await w.answer(w.say('ano'));
  if (closed) w.issues[40].state = 'closed';
  const no = await w.answer(later(w), { GITHUB_RUN_ID: '201' });
  assert.deepEqual([no.answer.code, no.tag], [0, undefined]);
  assert.match(w.room().last, LATE);
  assert.equal(w.room().state, closed ? 'closed' : 'open');
  assert.equal(w.tagWrites().length, 1);
});
story('"no" after an approval whose run ended without a tag: nothing is built and the person hears it', {}, async (w) => {
  await w.ask();
  const yes = w.say('ano');
  w.runOf(yes, 'completed');
  await w.step('--answer', { comment: yes, GITHUB_RUN_ID: '200' });
  await w.answer(later(w), { GITHUB_RUN_ID: '201' });
  assert.match(w.room().last, /will not be built/);
  assert.equal(w.room().state, 'closed');
});

story('the first reading crashed: a second "yes" is accepted at once, and repeating the crashed run approves nothing more', {}, async (w) => {
  await w.ask();
  const first = w.say('ano');
  w.runOf(first, 'completed', '199');
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201' })).tag.code, 0);
  assert.equal((await w.answer(first, { GITHUB_RUN_ID: '199', GITHUB_RUN_ATTEMPT: '2' })).tag, undefined);
  assert.equal(w.tagWrites().length, 1);
  assert.equal(w.room().state, 'open', 'the real result still comes here');
});
story('three answers: nobody takes over while one of the earlier ones is still being handled', {}, async (w) => {
  await w.ask();
  w.runOf(w.say('ano'), 'completed', '198');
  w.runOf(w.say('ano'), 'in_progress', '199');
  assert.equal((await w.answer(w.say('ano'), { GITHUB_RUN_ID: '201' })).tag, undefined);
  assert.match(w.room().last, /being handled/);
  assert.equal(w.statuses[0].state, 'pending');
});

story('an answer of somebody without the role `approvers` counts for nothing, not even as an earlier one or as a "no"', { trust: { actors: ['acme-owner', 'second'], roles: { approvers: ['second'] } } }, async (w) => {
  await w.ask();
  w.say('ne');
  w.say('ano');
  assert.equal((await w.answer(w.say('ano', { user: { login: 'second', type: 'User' } }), { between: () => { w.say('ne'); } })).tag.code, 0);
});
