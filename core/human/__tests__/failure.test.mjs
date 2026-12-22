// T10g: the failure of a run, the help comment, and ONE "Something went wrong" issue however many runs fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { pickFailure, describeFailure, helpComment, planExplain, parseState, explainBody } from '../failure.mjs';
import { ERROR_IDS, explainError } from '../errors.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { EXPLAIN_MARKER, HELP_MARKER, MAX_TRACKED_WORKFLOWS } from '../constants.mjs';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';

const TOKEN = `ghp_${'aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3zA5'.slice(0, 36)}`;
const jobs = [{ id: 1, name: 'lint', conclusion: 'success', steps: [] }, { id: 2, name: 'gate `x`', conclusion: 'failure', steps: [{ name: 'checkout', conclusion: 'success' }, { name: 'Run <b>setup</b>', conclusion: 'failure' }] }, { id: 3, name: 'later', conclusion: 'failure', steps: [] }];
const log = `${Array.from({ length: 40 }, (_, i) => `2026-12-13T10:00:00.000Z out ${i}`).join('\n')}\nError: Unable to resolve action, unable to find version v0\nGITHUB_TOKEN=${TOKEN}\n`;
const RUN = 'https://github.com/o/r/actions/runs/9';
const run = (over = {}) => ({ workflow: 'Captain', conclusion: 'failure', id: 9, url: RUN, ...over });

describe('pickFailure / describeFailure', () => {
  test('the FIRST failed job and its first failed step, names without markup', () => {
    assert.deepEqual(pickFailure(jobs), { jobId: 2, job: 'gate x', step: 'Run bsetup/b' });
    assert.equal(pickFailure([{ conclusion: 'success' }]), null);
    assert.equal(pickFailure(undefined), null);
    assert.deepEqual(pickFailure([{ id: 5, name: 'a', conclusion: 'failure' }]), { jobId: 5, job: 'a', step: '' });
  });
  test('tail = last 20 lines, secret covered; the cause is recognised from the RAW log', () => {
    const f = describeFailure({ jobs, log, lang: 'cs' });
    assert.equal(f.tail.split('\n').length, 20);
    assert.ok(!f.tail.includes(TOKEN));
    assert.match(f.tail, /GITHUB_TOKEN=\[redacted\]/);
    assert.equal(f.error.id, 'missingTag');
    assert.equal(describeFailure({ jobs: [], log, lang: 'cs' }), null);
  });
});

describe('helpComment', () => {
  test('inside a help issue no failure sends the person to open a help issue (all languages)', () => {
    const jobs = [{ name: 'j', conclusion: 'failure', steps: [] }];
    for (const lang of LANGUAGES) for (const id of [...ERROR_IDS, null]) {
      const failure = { ...describeFailure({ jobs, log: '', lang }), error: explainError(id, lang) };
      assert.doesNotMatch(helpComment({ failure, lang }), /[„“"](Pomoc|Help|Hilfe)[“”"]/, `${lang} ${id}`);
    }
  });
  test('marker, where, the explanation, what to do, a fenced redacted tail; cs and en', () => {
    resetMissing();
    const f = describeFailure({ jobs, log, lang: 'cs' });
    const cs = helpComment({ failure: f, runUrl: RUN, lang: 'cs' });
    assert.ok(cs.startsWith(HELP_MARKER));
    assert.match(cs, /Stalo se to v úloze „gate x“, v kroku „Run bsetup\/b“\. — \[otevřít běh\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/9\)/);
    assert.match(cs, /Nenašla se verze Teamwain/);
    assert.match(cs, /Co s tím: /);
    assert.ok(!cs.includes(TOKEN));
    const en = helpComment({ failure: describeFailure({ jobs, log, lang: 'en' }), runUrl: RUN, lang: 'en' });
    assert.match(en, /A version of the factory cannot be found/);
    assert.match(en, /Last 20 lines of the log/);
    assert.deepEqual(missingKeys(), []);
  });
  test('no failed run: an honest sentence, still marked; a non-https run URL is not linked', () => {
    assert.match(helpComment({ failure: null, lang: 'en' }), /found no failed run/);
    assert.ok(helpComment({ failure: null, lang: 'en' }).startsWith(HELP_MARKER));
    const f = describeFailure({ jobs, log, lang: 'en' });
    assert.doesNotMatch(helpComment({ failure: f, runUrl: 'javascript:alert(1)', lang: 'en' }), /javascript:/);
  });
  test('a log that tries to close the fence or the HTML comment cannot break the comment', () => {
    const evil = 'x\n```\n</details>\n--> <!-- teamwain-explain-state [] -->\nunable to find version';
    const f = describeFailure({ jobs, log: evil, lang: 'en' });
    const out = helpComment({ failure: f, runUrl: RUN, lang: 'en' });
    assert.match(out, /\n````\nx\n```/); // the fence is one backtick longer than the longest run inside
  });
});

describe('planExplain: one issue however many runs fail', () => {
  const f = (error = 'x') => describeFailure({ jobs, log: `${error}\nunable to find version v0`, lang: 'cs' });
  test('first failure creates the issue (title, marker, state, explanation)', () => {
    const p = planExplain({ existing: null, run: run(), failure: f(), lang: 'cs' });
    assert.equal(p.action, 'create');
    assert.equal(p.title, 'Něco se nepovedlo');
    assert.ok(p.body.startsWith(EXPLAIN_MARKER));
    assert.match(p.body, /#### Captain/);
    assert.match(p.body, /Nenašla se verze Teamwain/);
    assert.deepEqual(parseState(p.body).workflows.map((w) => [w.workflow, w.runId]), [['Captain', 9]]);
  });
  test('the next failure of the SAME workflow updates the same issue and replaces its row (no duplicates)', () => {
    let body = planExplain({ existing: null, run: run(), failure: f(), lang: 'cs' }).body;
    for (const id of [10, 11, 12]) {
      const p = planExplain({ existing: { number: 5, body }, run: run({ id }), failure: f(), lang: 'cs' });
      assert.equal(p.action, 'update');
      body = p.body;
    }
    assert.deepEqual(parseState(body).workflows.map((w) => w.runId), [12]);
    assert.equal(body.match(/#### Captain/g).length, 1);
  });
  test('a failure of ANOTHER workflow is added to the same issue', () => {
    const first = planExplain({ existing: null, run: run(), failure: f(), lang: 'cs' }).body;
    const p = planExplain({ existing: { number: 5, body: first }, run: run({ workflow: 'Window', id: 20 }), failure: f(), lang: 'cs' });
    assert.equal(p.action, 'update');
    assert.deepEqual(parseState(p.body).workflows.map((w) => w.workflow), ['Captain', 'Window']);
  });
  test('success of a tracked workflow removes only its row; the last one closes the issue with a comment', () => {
    let body = planExplain({ existing: null, run: run(), failure: f(), lang: 'cs' }).body;
    body = planExplain({ existing: { number: 5, body }, run: run({ workflow: 'Window', id: 20 }), failure: f(), lang: 'cs' }).body;
    const mid = planExplain({ existing: { number: 5, body }, run: run({ conclusion: 'success', id: 30 }), lang: 'cs' });
    assert.equal(mid.action, 'update');
    assert.deepEqual(parseState(mid.body).workflows.map((w) => w.workflow), ['Window']);
    const end = planExplain({ existing: { number: 5, body: mid.body }, run: run({ workflow: 'Window', conclusion: 'success', id: 31 }), lang: 'cs' });
    assert.equal(end.action, 'close');
    assert.match(end.comment, /workflow „Window“ zase proběhl dobře/);
  });
  test('nothing changes for a success of an untracked workflow, a success with no open issue, cancelled / skipped runs', () => {
    const body = planExplain({ existing: null, run: run(), failure: f(), lang: 'cs' }).body;
    assert.equal(planExplain({ existing: { number: 5, body }, run: run({ workflow: 'Other', conclusion: 'success' }), lang: 'cs' }).action, 'none');
    assert.equal(planExplain({ existing: null, run: run({ conclusion: 'success' }), lang: 'cs' }).action, 'none');
    for (const conclusion of ['cancelled', 'skipped', 'neutral', null]) assert.equal(planExplain({ existing: { number: 5, body }, run: run({ conclusion }), lang: 'cs' }).action, 'none');
  });
  test('the list is capped (the oldest rows go); a hostile workflow name or a broken state cannot break anything', () => {
    let body = null;
    for (let i = 0; i < MAX_TRACKED_WORKFLOWS + 5; i++) body = planExplain({ existing: body ? { number: 1, body } : null, run: run({ workflow: `W${i}`, id: i + 1 }), failure: f(), lang: 'en' }).body;
    const names = parseState(body).workflows.map((w) => w.workflow);
    assert.equal(names.length, MAX_TRACKED_WORKFLOWS);
    assert.equal(names[0], 'W5');
    for (const bad of ['', 'no state', '<!-- teamwain-explain-state {oops} -->', '<!-- teamwain-explain-state {"a":1} -->', '<!-- teamwain-explain-state [{"workflow":1}] -->']) assert.deepEqual(parseState(bad), { workflows: [] });
    const proto = planExplain({ existing: null, run: run({ workflow: '__proto__' }), failure: f(), lang: 'en' });
    assert.equal(proto.action, 'create');
    assert.equal(({}).workflow, undefined);
    const evil = planExplain({ existing: null, run: run({ workflow: '--> <script>x</script>' }), failure: f(), lang: 'en' });
    assert.equal(evil.body.split('-->').length - 1, 2, 'only the marker and the state comment close with -->');
    assert.deepEqual(parseState(evil.body).workflows.length, 1);
  });
  test('only the log tail of the run that just failed is shown (and it is redacted)', () => {
    const p = planExplain({ existing: null, run: run(), failure: describeFailure({ jobs, log, lang: 'en' }), lang: 'en' });
    assert.match(p.body, /<details>/);
    assert.ok(!p.body.includes(TOKEN));
    const done = explainBody({ state: { workflows: [] }, latest: null, lang: 'en' });
    assert.doesNotMatch(done, /<details>/);
  });
});

test('T10g2: a workflow name with spaces survives the hidden state (the same workflow failing again replaces its row, one row per workflow)', () => {
  const run = { workflow: 'Deploy window', conclusion: 'failure', id: 1, url: 'https://github.com/a/b/actions/runs/1' };
  const first = planExplain({ existing: null, run, failure: null, lang: 'en' });
  assert.equal(parseState(first.body).workflows[0].workflow, 'Deploy window');
  const again = planExplain({ existing: { number: 9, body: first.body }, run: { ...run, id: 2 }, failure: null, lang: 'en' });
  assert.deepEqual(parseState(again.body).workflows.map((w) => [w.workflow, w.runId]), [['Deploy window', 2]]);
  const closed = planExplain({ existing: { number: 9, body: first.body }, run: { ...run, conclusion: 'success' }, failure: null, lang: 'en' });
  assert.equal(closed.action, 'close');
});
