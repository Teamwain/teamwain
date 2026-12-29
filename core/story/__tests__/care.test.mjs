// T160 (#1361): how much care an app needed since its launch, over invented data. The launch is at minute 130; nothing from before it may slip into the block, and "not known" is never 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WAITING_LABEL } from '#core/human/constants.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { loadStory } from '../load.mjs';
import { EARLY_DAYS, storyLines } from '../report.mjs';
import { buildStory } from '../story.mjs';
import { CONFIG, OWNER, SECRET, at, cared, clientFor, commit, head, label, person, plan, pull, review, run, smooth, task, unclear } from './fixtures.mjs';

const KEYS = ['days', 'tasks', 'changes', 'returns', 'failedChecks', 'person', 'waitingMinutes', 'lastChangeDays'], TIMES = ['timeBefore', 'timeNow', 'timeSaved'], DAY = 1440;
async function tell(world, { issue = null, maxGets, config = CONFIG, now = 10_000, ...client } = {}) {
  return buildStory(await loadStory(clientFor(world, { config, ...client }), { issue, config, ...(maxGets ? { maxGets } : {}) }), { actors: [OWNER], now: Date.parse(at(now)) });
}
const values = ({ care }) => KEYS.map((k) => care[k].value);
const allUnknown = ({ care }, reason) => assert.deepEqual(care, Object.fromEntries([...KEYS, ...TIMES].map((k) => [k, { value: null, reason }])));

test('two repairs after the launch, one returned, three interventions; the work before it is left out', async () => {
  const s = await tell(cared());
  assert.deepEqual(Object.keys(s.care), [...KEYS, ...TIMES]);
  assert.deepEqual(values(s), [6, 2, 2, 1, 1, 3, 20, 4]);
  assert.deepEqual([s.schema, s.counts.tasks.value, s.counts.changes.value, s.person.yes.value], ['teamwain-story/1', 3, 3, 2], 'the whole story still counts everything');
  const w = cared(); w.comments[6].push(person(50)); w.comments[7].push(review(70, 'review.fix')); w.runs.push(run(9, `t/6-${SECRET}`, 70, 3, 'failure'));
  assert.deepEqual(values(await tell(w)), values(s), 'more work before the launch changes nothing');
  w.comments[6].push(person(5000));
  assert.equal((await tell(w)).care.person.value, 4, 'a word after the launch counts also in an older task');
});

test('a change belongs by the date of its task, not by the date it was finished', async () => {
  const w = smooth();
  w.issues.push(task(8, 131), task(9, 100)); w.pulls.push(pull(10, 8, 61, 125), pull(11, 9, 101, 4000), pull(12, 8, 140, null));
  const { care } = await tell(w);
  assert.deepEqual([care.tasks.value, care.changes.value], [1, 1]);
  assert.equal(care.lastChangeDays.value, 6, 'the last finished change of the new tasks');
});

test('an app nobody touched since: no new task is a known 0, what is made from changes is not known', async () => {
  const { care } = await tell(smooth());
  assert.deepEqual([care.tasks.value, care.changes.value, care.person.value, care.waitingMinutes.value], [0, 0, 0, 0]);
  for (const k of ['returns', 'failedChecks', 'lastChangeDays']) assert.deepEqual(care[k], { value: null, reason: 'noChange' }, k);
});

test('no launch, one idea only, a list not read whole: every number is not known, with its reason', async () => {
  const w = cared(); w.statuses[1] = [];
  const quiet = await tell(w); allUnknown(quiet, 'noDeployment'); assert.equal(quiet.minutes.toLive.reason, 'noDeployment');
  allUnknown(await tell(w, { refuse: (p) => p.endsWith('/comments') }), 'noDeployment');
  allUnknown(await tell(cared(), { config: { ...CONFIG, adapters: { deploy: 'none' } } }), 'noDeployAdapter');
  w.pulls = []; allUnknown(await tell(w), 'noChange');
  for (const issue of [5, 8]) allUnknown(await tell(cared(), { issue }), 'wholeProject');
  allUnknown(await tell(cared(), { maxGets: 1 }), 'limit');
  for (const list of ['/issues', '/pulls', '/deployments']) allUnknown(await tell(cared(), { refuse: (p) => p === list }), 'notRead');
  const { care } = await tell(cared(), { refuse: (p) => p.endsWith('/comments') });
  for (const k of ['returns', 'person', 'waitingMinutes']) assert.deepEqual(care[k], { value: null, reason: 'notRead' }, k);
  assert.equal(care.changes.value, 2, 'what was read whole stays');
});

test('an uncertain intervention after the launch gives no smaller number; one from before it does not matter', async () => {
  const w = cared(); w.comments[6].push(unclear(60));
  assert.equal((await tell(w)).care.person.value, 3);
  w.comments[8].push(unclear(2020));
  assert.deepEqual((await tell(w)).care.person, { value: null, reason: 'uncertain' });
  const label_ = cared(); label_.events[8] = [label(2001, 'prompt:navrh'), label(2005, 'prompt:pripraveno')]; label_.comments[8] = [];
  assert.equal((await tell(label_)).care.person.reason, 'uncertain', 'released by a label');
  const review_ = cared(); review_.reviews[10] = [{ user: { login: OWNER, type: 'User' }, state: 'APPROVED', body: SECRET, submitted_at: at(2060) }];
  assert.equal((await tell(review_)).care.person.reason, 'uncertain', 'a formal review under the login');
  review_.reviews = { 7: [{ ...review_.reviews[10][0], submitted_at: at(100) }] };
  assert.equal((await tell(review_)).care.person.value, 3);
});

test('repairs by hand: the signature of the AI is looked for in the whole change, only the commits after the launch count', async () => {
  const w = cared(), byHand = (min) => ({ ...commit(), commit: { ...commit().commit, committer: { date: at(min) } } });
  w.pulls.push(pull(12, 6, 100, 400)); w.commits[12] = [head('d', 100), byHand(110), byHand(300)];
  assert.equal((await tell(w)).care.person.value, 4);
  w.commits[12] = [byHand(110), byHand(300)];
  assert.equal((await tell(w)).care.person.reason, 'uncertain');
});

test('waiting: only the part after the launch, also of a question asked before it; an old doubt matters only while that question is open', async () => {
  const w = smooth(), waited = async () => (await tell(w)).care.waitingMinutes;
  w.events[6] = [label(100, WAITING_LABEL), label(230, WAITING_LABEL, 'unlabeled')];
  assert.deepEqual(await waited(), { value: 100 });
  w.comments[6].push(unclear(110));
  assert.deepEqual(await waited(), { value: null, reason: 'uncertain' });
  w.events[6] = [label(100, WAITING_LABEL), label(120, WAITING_LABEL, 'unlabeled')];
  assert.deepEqual(await waited(), { value: 0 }, 'that question was closed before the launch');
  w.comments[5] = [plan(10), person(30, 'ano'), plan(9000)];
  assert.deepEqual(await waited(), { value: 1000 }, 'a question still open waits until now');
});

test('the text: its own block, a warning while the app is young, no word from GitHub, every line in every language', async () => {
  resetMissing();
  const early = 'Appka běží krátce, na závěr je brzo.', text = async (o) => storyLines(await tell(cared(), o), 'cs').join('\n');
  const young = await text({ now: 130 + EARLY_DAYS * DAY - 1 }), old = await text({ now: 130 + EARLY_DAYS * DAY });
  assert.match(young, /Kolikrát zasáhl člověk\n[^]*\n\nOd spuštění\n- jak dlouho appka běží: 29 d\n- nová zadání: 2\n[^]*- čekání na člověka: 20 min\n[^]*\n\nCo to spotřebovalo/);
  assert.ok(young.includes(early)); assert.ok(old.includes('30 d')); assert.ok(!old.includes(early));
  const one = await text({ issue: 5 }); assert.ok(!one.includes(early), 'not known is not a short time'); assert.match(one, /neznáme \(počítá se jen pro celý projekt\)/);
  for (const lang of LANGUAGES) for (const o of [{}, { issue: 5 }]) assert.ok(!storyLines(await tell(cared(), o), lang).join('\n').includes(SECRET));
  assert.deepEqual(missingKeys(), []);
});
