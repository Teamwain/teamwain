// T94l (#967): two people switch at the same time, or GitHub stops answering in the middle: never both at once, and what is said is true.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { switchLines } from '../switch-report.mjs';
import { CAPTAIN, OLD, TOOLS, back, github, over, project } from './switch-helpers.mjs';

const ON = 'TEAMWAIN_MERGE_ENABLED'; const BEFORE = 'TEAMWAIN_MERGE_BEFORE';
const RECORD = JSON.stringify(['old-train.yml']);
const switched = (d, o = {}) => github(d, { variables: { [ON]: 'true', [BEFORE]: RECORD }, states: { 'old-train.yml': 'disabled_manually' }, ...o });
const once = (f) => { let done = false; return async () => { if (!done) { done = true; await f(); } }; };
const state = (gh) => [gh.state('old-train.yml'), gh.vars[ON], gh.vars[BEFORE]];
const text = (r) => switchLines(r, 'acme/app', 'en').join('\n');

test('somebody switches over while the way back waits: theirs stays off, the record stays, and it is not "done"', async () => {
  const d = project(); const gh = switched(d); let other;
  const r = await back(d, gh, { yes: true, tools: { ...TOOLS, sleep: once(async () => { other = await over(d, gh, { yes: true }); }) } });
  assert.deepEqual([other.state, r.state, r.outcome.taken], ['done', 'failed', true]);
  assert.deepEqual(state(gh), ['disabled_manually', 'true', RECORD]);
  assert.match(text(r), /somebody switched Teamwain on again/);
});

test('somebody switches over while a failed switch is returning: only one runs', async () => {
  const d = project(); let busy = true; let other;
  const gh = github(d, { busy: (f, log) => busy && f === 'old-train.yml' && log.some((l) => l.includes('disable')) });
  const sleep = async () => { if (gh.vars[ON] === 'false' && busy) { busy = false; other = await over(d, gh, { yes: true }); } };
  const r = await over(d, gh, { yes: true, tools: { ...TOOLS, sleep } });
  assert.deepEqual([other.state, r.state, r.outcome.back.taken], ['done', 'failed', true]);
  assert.deepEqual(state(gh), ['disabled_manually', 'true', RECORD]);
});

test('switched over in the very moment theirs is being switched on: ours goes off again and has to finish', async () => {
  const d = project();
  for (const late of [false, true]) {
    let raced = false;
    const gh = switched(d, { busy: (f) => late && raced && f === CAPTAIN });
    const racing = { ...gh, call: async (m, p, b) => { const r = await gh.call(m, p, b); if (p.endsWith('old-train.yml/enable')) { gh.vars[ON] = 'true'; raced = true; } return r; } };
    const r = await back(d, racing, { yes: true });
    assert.deepEqual([r.state, r.outcome.busy, ...state(gh)], late ? ['failed', [CAPTAIN], 'active', 'false', RECORD] : ['done', [], 'active', 'false', undefined]);
    if (late) assert.match(text(r), /your workflows run, but this is still finishing/);
  }
  const gh = switched(d); let stuck = false; // and it cannot be switched off any more
  const racing = { ...gh, call: async (m, p, b) => { if (stuck && m === 'PATCH') return null; const r = await gh.call(m, p, b); if (p.endsWith('/enable')) { gh.vars[ON] = 'true'; stuck = true; } return r; } };
  const r = await back(d, racing, { yes: true });
  assert.deepEqual([r.state, r.outcome.oursStillOn, gh.vars[BEFORE]], ['failed', true, RECORD]);
});

test('GitHub stops answering after ours is off: it says that nobody may be doing the work, and which workflows to switch on', async () => {
  const d = project(); const gh = switched(d); let confirmed = false;
  const dead = () => gh.log.includes(`PATCH variables/${ON} false`) && confirmed;
  const dying = { ...gh, paginate: async () => { throw new Error('HTTP 502'); }, call: async (m, p, b) => { if (dead()) throw new Error('HTTP 502'); confirmed = m === 'GET' && gh.log.length > 0; return gh.call(m, p, b); } };
  const r = await back(d, dying, { yes: true });
  assert.deepEqual([r.state, r.outcome.missing], ['failed', ['old-train.yml']]);
  assert.match(text(r), /Maybe nobody does this work now[^]*old-train\.yml/);
});

test('when even the first reading of the record fails, the result still names what an earlier run had switched off', async () => {
  const d = project(); let reads = 0;
  const gh = github(d, { variables: { [BEFORE]: RECORD }, states: { 'old-train.yml': 'disabled_manually' }, fail: (m, p) => (m === 'GET' && p.endsWith(BEFORE) && (reads += 1) > 1 ? 502 : null) });
  const r = await over(d, gh, { yes: true });
  assert.deepEqual([r.state, r.outcome.files, gh.state('old-train.yml')], ['failed', ['old-train.yml'], 'active']);
});

test('a missing variable is written as off, because one of the whole organisation would count; without the right to write it nothing breaks', async () => {
  const d = project(); const gh = github(d);
  assert.equal((await back(d, gh, { yes: true })).state, 'done');
  assert.equal(gh.vars[ON], 'false');
  const readOnly = github(d, { fail: (m, p) => (m !== 'GET' && p.includes('variables') ? 403 : null) });
  const r = await over(d, readOnly, { yes: true });
  assert.deepEqual([r.state, r.outcome.back.done, readOnly.state('old-train.yml')], ['failed', true, 'active']);
});

test('merging needs our checks: it is not switched on while they are off on GitHub, and taking the checks back while it runs is said', async () => {
  const d = project({ files: OLD });
  assert.deepEqual((await over(d, github(d, { states: { 'pr-tests.yml': 'disabled_manually' } }))).problems, [{ code: 'checksOff', items: ['pr-tests.yml'] }]);
  const warned = await back(d, switched(d), { part: 'checks' });
  assert.equal(warned.mergeStays, true);
  assert.match(text(warned), /would lose its checks/);
  assert.equal((await back(d, github(d), { part: 'checks' })).mergeStays, false);
});
