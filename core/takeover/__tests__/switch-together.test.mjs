// T94u (#1078): two people switch and return at the same time, one stopped after every step of the other: in the end exactly one automation runs, and what is off is always written down.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { switchLines } from '../switch-report.mjs';
import { OLD, back, github, over, project } from './switch-helpers.mjs';

const ON = 'TEAMWAIN_MERGE_ENABLED'; const BEFORE = 'TEAMWAIN_MERGE_BEFORE';
const RECORD = JSON.stringify(['old-train.yml']);
const START = {
  theirs: {},
  ours: { variables: { [ON]: 'true', [BEFORE]: RECORD }, states: { 'old-train.yml': 'disabled_manually' } },
  interrupted: { variables: { [BEFORE]: RECORD }, states: { 'old-train.yml': 'disabled_manually' } },
};
/** Two people cannot be kept apart completely: both may be on until the very next look. */
const SHORT = 4;
const STRIDE = 11; // every step of the one, every eleventh of the other, shifted each time
const DO = { over, back };

/** Runs `a` for `first` calls, then `b` for `second` calls, then `a` to its end and `b` to its end. `calls` = what each needed, `both` = the longest time (in calls) both automations were on. */
async function together(d, gh, [a, b], first, second) {
  const plan = [['a', first], ['b', second], ['a', Infinity], ['b', Infinity]];
  const calls = { a: 0, b: 0 }; let waiting = []; let now = 0; let both = 0;
  const wake = () => { const all = waiting; waiting = []; for (const go of all) go(); };
  const skip = () => { while (plan.length && plan[0][1] <= 0) plan.shift(); wake(); };
  const ended = (who) => { for (const p of plan) if (p[0] === who) p[1] = 0; skip(); };
  const turn = (who, act) => async (...args) => {
    while (plan[0][0] !== who) await new Promise((go) => { waiting.push(go); });
    calls[who] += 1; plan[0][1] -= 1;
    try { return await act(...args); } finally {
      now = gh.state('old-train.yml') === 'active' && gh.vars[ON] === 'true' ? now + 1 : 0;
      both = Math.max(both, now); skip();
    }
  };
  const run = async (who, action) => { try { return await action(d, { ...gh, call: turn(who, gh.call), paginate: turn(who, gh.paginate) }, { yes: true }); } finally { ended(who); } };
  skip();
  const [ra, rb] = await Promise.all([run('a', DO[a]), run('b', DO[b])]);
  return { ra, rb, calls, both };
}

test('one person does everything between any two steps of the other, or both are only half way: exactly one runs in the end', async () => {
  const d = project();
  for (const [start, state] of Object.entries(START)) {
    for (const pair of [['over', 'back'], ['back', 'over'], ['over', 'over'], ['back', 'back']]) {
      const alone = async (second) => (await together(d, github(d, state), pair, 0, second)).calls;
      const { a: steps } = await alone(Infinity); const { b: others } = await alone(0);
      for (let first = 0; first <= steps + 12; first += 1) {
        for (const second of [Infinity, ...Array.from({ length: Math.ceil(others / STRIDE) }, (_, n) => n * STRIDE + 1 + (first % STRIDE))]) {
          const gh = github(d, state);
          const { ra, rb, both } = await together(d, gh, pair, first, second);
          const at = `${start}: ${pair.join(' + ')}, ${first}/${second}: ${ra.state}, ${rb.state}`;
          const theirs = gh.state('old-train.yml') === 'active';
          assert.notEqual(theirs, gh.vars[ON] === 'true', `${at}: ${theirs ? 'both run' : 'nothing runs'}`);
          if (!theirs) assert.equal(gh.vars[BEFORE], RECORD, `${at}: nobody knows what to return`);
          assert.ok(both <= SHORT, `${at}: both run for ${both} calls`);
        }
      }
    }
  }
});

const CHECKS = { part: 'checks', notCompared: true, yes: true };
const says = (r, lang = 'en') => switchLines(r, 'acme/app', lang).join('\n');

test('somebody switches over in the moment the record is being deleted: the record is there afterwards', async () => {
  const d = project(); let other;
  const gh = github(d, START.ours);
  const racing = { ...gh, call: async (m, p, b) => { if (m === 'DELETE') other = await over(d, gh, { yes: true }); return gh.call(m, p, b); } };
  await back(d, racing, { yes: true });
  assert.deepEqual([other.state, gh.state('old-train.yml'), gh.vars[ON], gh.vars[BEFORE]], ['done', 'disabled_manually', 'true', RECORD]);
});

test('a return decided before somebody switched over still finds what that switch turned off', async () => {
  const d = project(); const gh = github(d); let other;
  const racing = { ...gh, call: async (m, p, b) => { if (m !== 'GET' && !other) other = await over(d, gh, { yes: true }); return gh.call(m, p, b); } };
  const r = await back(d, racing, { yes: true });
  assert.deepEqual([other.state, r.state, r.files, r.outcome.on], ['done', 'done', [], ['old-train.yml']]);
  assert.deepEqual([gh.state('old-train.yml'), gh.vars[ON]], ['active', 'false']);
});

test('theirs is on again after the wait: ours is not switched on even for a moment', async () => {
  const d = project(); const gh = github(d); let woken = false;
  const tools = { redact: (e) => e.message, wait: { rounds: 2, ms: 1 }, sleep: async () => { if (!woken) { woken = true; await gh.call('PUT', '/actions/workflows/old-train.yml/enable'); } } };
  const r = await over(d, gh, { yes: true, tools });
  assert.equal(r.state, 'failed');
  assert.match(r.outcome.detail, /switched on meanwhile: old-train\.yml/);
  assert.ok(!gh.log.some((l) => l.endsWith(`${ON} true`)), gh.log.join('\n'));
});

test('a switch of the checks that fails leaves our checks as they were, and says so', async () => {
  const d = project(); const busy = (f, log) => f === 'old-tests.yml' && log.some((l) => l.includes('disable'));
  const gh = github(d, { busy });
  const r = await over(d, gh, CHECKS);
  assert.deepEqual([r.state, gh.state('old-tests.yml'), gh.state('pr-tests.yml'), r.outcome.kept], ['failed', 'active', 'active', r.ours]);
  assert.ok(!gh.log.some((l) => l.includes('pr-tests.yml')), 'they were never off');
  for (const lang of ['cs', 'en', 'de']) assert.match(says(r, lang), /pr-tests\.yml/);
  assert.doesNotMatch(says(r), /Teamwain is switched off/);
  const off = github(d, { busy, states: { 'pr-tests.yml': 'disabled_manually' } }); // ours did not run before: it does not run after either
  assert.deepEqual([(await over(d, off, CHECKS)).outcome.kept.includes('pr-tests.yml'), off.state('pr-tests.yml'), off.state('old-tests.yml')], [false, 'disabled_manually', 'active']);
  const stuck = github(d, { busy, fail: (m, p) => (p.endsWith('old-tests.yml/enable') ? 500 : null) });
  assert.match(says(await over(d, stuck, CHECKS)), /not switched on[^]*old-tests\.yml[^]*keep running: [^]*pr-tests\.yml/);
});

test('a second switch of the checks that fails returns the state before it, not the one before the first', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/more-tests.yml': OLD['.github/workflows/old-tests.yml'] } });
  const gh = github(d, { variables: { TEAMWAIN_CHECKS_BEFORE: '["old-tests.yml"]' }, states: { 'old-tests.yml': 'disabled_manually' }, busy: (f, log) => f === 'more-tests.yml' && log.some((l) => l.includes('disable')) });
  await over(d, gh, CHECKS);
  assert.deepEqual(['old-tests.yml', 'more-tests.yml', 'pr-tests.yml'].map(gh.state), ['disabled_manually', 'active', 'active']);
  assert.match(gh.vars.TEAMWAIN_CHECKS_BEFORE, /old-tests\.yml/);
});

const MAGIC = 'on: push\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: ./magic\n';
test('an interrupted `switch --old x.yml` run again waits for the run of x.yml, with the record and without it', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/x.yml': MAGIC } }); let running = true;
  const busy = (f, log) => running && f === 'x.yml' && log.some((l) => l.includes('x.yml/disable'));
  const gh = github(d, { busy });
  const dies = { ...gh, paginate: async (path) => { if (gh.log.length) await new Promise(() => {}); return gh.paginate(path); } }; // the computer went to sleep while it waited
  void over(d, dies, { old: ['x.yml'], yes: true });
  while (gh.state('x.yml') === 'active' || gh.state('old-train.yml') === 'active') await new Promise((go) => { setImmediate(go); });
  for (const old of [['x.yml'], []]) assert.deepEqual((await over(d, gh, { old, yes: true })).problems, [{ code: 'busy', items: ['x.yml'] }]);
  assert.notEqual(gh.vars[ON], 'true');
  const unrecorded = github(d, { states: { 'x.yml': 'disabled_manually' }, busy: (f) => running && f === 'x.yml' });
  assert.deepEqual((await over(d, unrecorded, { old: ['x.yml'], yes: true })).problems, [{ code: 'busy', items: ['x.yml'] }]);
  running = false;
  assert.equal((await over(d, gh, { old: ['x.yml'], yes: true })).state, 'done');
  await back(d, gh, { yes: true });
  assert.deepEqual([gh.state('x.yml'), gh.state('old-train.yml')], ['active', 'active']);
});

test('whatever we find, the person hears that something we cannot see may do the work too', async () => {
  const d = project(); const gh = github(d);
  const results = [await over(d, gh), await over(d, gh, { keep: ['none.yml'] }), await over(d, gh, { yes: true }), await over(d, gh, { yes: true })];
  assert.deepEqual(results.map((r) => r.state), ['ready', 'refused', 'done', 'already']);
  for (const r of results) assert.match(says(r), /anything else does this work today/, r.state);
});
