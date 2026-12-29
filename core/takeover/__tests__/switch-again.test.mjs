// T94u (#1078): a switch that was interrupted and is run again while GitHub fails once: something always does the work, or the person reads what stays off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { switchLines } from '../switch-report.mjs';
import { CAPTAIN, OLD, TOOLS, back, github, over, project } from './switch-helpers.mjs';

const CHECKS = { part: 'checks', notCompared: true, yes: true };
const LANGS = ['cs', 'en', 'de'];
const says = (r, lang = 'en') => switchLines(r, 'acme/app', lang).join('\n');
const isEnable = (file) => (m, p) => m === 'PUT' && p.endsWith(`${file}/enable`);

/** Runs `action` until its `count`-th call (0 = none) is done, then never answers again: the computer went to sleep. @returns {Promise<boolean>} true = it ended before that */
async function interrupted(gh, count, action) {
  let calls = 0; let stop; const asleep = new Promise((go) => { stop = go; });
  const step = (act) => async (...args) => { if (calls >= count) { stop(false); await new Promise(() => {}); } calls += 1; return act(...args); };
  return Promise.race([asleep, action({ ...gh, call: step(gh.call), paginate: step(gh.paginate) }).then(() => true)]);
}
/** The first call that `when` picks fails with 502, once. */
function failsOnce(gh, when) {
  let failed = false;
  const step = (act, method) => async (...args) => { if (!failed && when(...(method ? [method] : []), ...args)) { failed = true; throw Object.assign(new Error('HTTP 502'), { status: 502 }); } return act(...args); };
  return { ...gh, call: step(gh.call), paginate: step(gh.paginate, 'GET'), failed: () => failed };
}

test('checks: switched, returned, interrupted after the first of ours, run again with one failure: theirs run again and it is said', async () => {
  const d = project(); const gh = github(d);
  await over(d, gh, CHECKS); await back(d, gh, CHECKS);
  const { ours } = await over(d, gh, { ...CHECKS, yes: false });
  const first = ours[0]; const last = ours.at(-1);
  assert.ok(ours.length > 1);
  gh.log.length = 0;
  for (let n = 0; gh.state(first) !== 'active'; n += 1) await interrupted(gh, n, (g) => over(d, g, CHECKS));
  assert.deepEqual([gh.state('old-tests.yml'), gh.state(last)], ['disabled_manually', 'disabled_manually']);
  const r = await over(d, failsOnce(gh, isEnable(last)), CHECKS);
  assert.deepEqual([r.state, r.outcome.back.done, gh.state('old-tests.yml'), ...ours.map(gh.state)], ['failed', true, 'active', ...ours.map(() => 'disabled_manually')]);
  assert.equal(gh.vars.TEAMWAIN_CHECKS_BEFORE, undefined);
  for (const lang of LANGS) assert.match(says(r, lang), /old-tests\.yml/);
  assert.match(says(r), /Teamwain is switched off and your workflows run: old-tests\.yml/);
});

test('interrupted after any step and run again with GitHub failing once at any step: exactly one does the work, and one more try finishes it', async () => {
  const d = project();
  for (const [part, theirs] of [['checks', 'old-tests.yml'], ['merge', 'old-train.yml']]) {
    const o = { ...CHECKS, part };
    const { ours } = await over(d, github(d), { ...o, yes: false });
    const off = part === 'checks' ? Object.fromEntries(ours.map((f) => [f, 'disabled_manually'])) : {};
    const runs = (gh) => ours.filter((f) => gh.state(f) === 'active' && (part === 'checks' || gh.vars.TEAMWAIN_MERGE_ENABLED === 'true'));
    let ended = false;
    for (let steps = 0; !ended; steps += 1) {
      for (let at = 1, met = true; met; at += 1) {
        const gh = github(d, { states: off });
        ended = await interrupted(gh, steps, (g) => over(d, g, o));
        const before = [gh.state(theirs), runs(gh)]; let calls = 0;
        const failing = failsOnce(gh, () => (calls += 1) === at);
        const r = await over(d, failing, o).catch((e) => { assert.equal(e.status, 502); return null; });
        met = failing.failed();
        const where = `${part}, interrupted after ${steps}, failure ${met ? at : 'none'}: ${r?.state}`;
        const now = [gh.state(theirs), runs(gh)];
        if (!r) assert.deepEqual(now, before, `${where}: nothing was switched`); // it failed while it only read
        else if (now[0] === 'active') assert.deepEqual(now[1], [], `${where}: both run`);
        else {
          assert.deepEqual(now[1], ours, `${where}: nothing runs, or only a part`);
          if (r.state === 'failed') assert.match(says(r), new RegExp(`stay off[^\\n]*${theirs}`), where);
        }
        assert.ok(['done', 'already'].includes((await over(d, gh, o)).state), where);
        assert.deepEqual([gh.state(theirs), runs(gh)], ['disabled_manually', ours], `${where}, once more`);
      }
    }
  }
});

test('ours all ran and theirs were off from an earlier switch: a failure leaves it so and names what stays off, also when GitHub does not answer any more', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/more-tests.yml': OLD['.github/workflows/old-tests.yml'] } });
  const start = { variables: { TEAMWAIN_CHECKS_BEFORE: '["old-tests.yml"]' }, states: { 'old-tests.yml': 'disabled_manually' } };
  const once = github(d, { ...start, busy: (f, log) => f === 'more-tests.yml' && log.some((l) => l.includes('disable')) });
  const r = await over(d, once, CHECKS);
  assert.deepEqual([r.outcome.kept, r.outcome.asleep, r.outcome.back.on], [r.ours, ['old-tests.yml'], ['more-tests.yml']]);
  const dead = github(d, { ...start, fail: (m, p, log) => (log.some((l) => l.includes('more-tests.yml/disable')) ? 502 : null) });
  const broken = await over(d, dead, CHECKS);
  assert.equal(broken.state, 'failed');
  for (const lang of LANGS) for (const x of [r, broken]) assert.match(says(x, lang), /old-tests\.yml/);
});

test('only some of ours ran and nothing was recorded: a failure returns just that', async () => {
  const d = project(); let on = false;
  const gh = github(d, { states: { 'pr-tests.yml': 'disabled_manually' } });
  const failing = failsOnce(gh, (m, p) => { if (on) return true; on = isEnable('pr-tests.yml')(m, p); return false; });
  const r = await over(d, failing, CHECKS);
  assert.deepEqual([r.state, gh.state('pr-tests.yml'), gh.state('old-tests.yml')], ['failed', 'disabled_manually', 'active']);
  assert.deepEqual(r.outcome.kept, r.ours.filter((f) => f !== 'pr-tests.yml'));
  assert.ok(r.outcome.kept.length);
});

test('theirs is switched on while we switch on our workflow: the variable is not written even for a moment', async () => {
  const d = project(); const gh = github(d, { states: { [CAPTAIN]: 'disabled_manually' } });
  const racing = { ...gh, call: async (m, p, b) => { const r = await gh.call(m, p, b); if (isEnable(CAPTAIN)(m, p)) await gh.call('PUT', '/actions/workflows/old-train.yml/enable'); return r; } };
  const r = await over(d, racing, { yes: true });
  assert.equal(r.state, 'failed');
  assert.ok(!gh.log.some((l) => l.endsWith('TEAMWAIN_MERGE_ENABLED true')), gh.log.join('\n'));
});

test('ours is still finishing and one of theirs could not be switched on: both are said', async () => {
  const d = project({ files: { ...OLD, '.github/workflows/a-train.yml': OLD['.github/workflows/old-train.yml'] } }); let raced = false;
  const gh = github(d, {
    variables: { TEAMWAIN_MERGE_ENABLED: 'true', TEAMWAIN_MERGE_BEFORE: '["a-train.yml","old-train.yml"]' }, states: { 'a-train.yml': 'disabled_manually', 'old-train.yml': 'disabled_manually' },
    busy: (f) => raced && f === CAPTAIN, fail: (m, p) => (isEnable('a-train.yml')(m, p) ? 500 : null),
  });
  const racing = { ...gh, call: async (m, p, b) => { const r = await gh.call(m, p, b); if (isEnable('old-train.yml')(m, p)) { gh.vars.TEAMWAIN_MERGE_ENABLED = 'true'; raced = true; } return r; } };
  const r = await back(d, racing, { yes: true, tools: TOOLS });
  assert.deepEqual([r.state, r.outcome.busy, r.outcome.on, r.outcome.missing], ['failed', [CAPTAIN], ['old-train.yml'], ['a-train.yml']]);
  assert.match(says(r), /still finishing: teamwain-captain\.yml[^]*not switched on[^\n]*a-train\.yml/);
});

test('the way back reminds of a service outside GitHub the person stopped; a failed switch that returned too, one that left ours running does not', async () => {
  const d = project(); const REMINDS = /outside GitHub Actions/;
  const gh = github(d); await over(d, gh, { yes: true });
  for (const yes of [false, true]) assert.match(says(await back(d, gh, { yes })), REMINDS);
  const stuck = github(d, { busy: (f) => f === CAPTAIN });
  const partly = await back(d, stuck, { yes: true });
  assert.equal(partly.state, 'failed');
  assert.match(says(partly), REMINDS);
  const fail = (m, p) => (p.endsWith('/disable') ? 403 : null);
  assert.match(says(await over(d, github(d, { fail }), { yes: true })), REMINDS);
  assert.doesNotMatch(says(await over(d, github(d, { fail }), CHECKS)), REMINDS);
});
