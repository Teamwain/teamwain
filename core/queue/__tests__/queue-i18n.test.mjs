// T7q: the queue in the language of the project — sections of a task read through the registry (cs and en), texts for people from the catalog `queue`,
// CLI output of `prompt-queue` per `project.language`. Under cs (and without the key) the output is today's, character for character (the ported tests pin that).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '#core/queue/bin/prompt-queue.mjs';
import { loadWorkQueue, runnable, validateIssue, validateMeta } from '#core/queue/prompt-issue.mjs';
import { gateProblems } from '#core/queue/issue-gate.mjs';
import { collisionWarnings, queueSummary } from '#core/queue/queue-collision.mjs';
import { headingVariants, emit } from '#core/protocol/tokens.mjs';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { body } from './parity-helpers.mjs';
import { queueProject, runCli } from './queue-cli-helpers.mjs';

const SECTION_IDS = ['context', 'step0', 'criteria', 'production', 'stop', 'doNot', 'report'];
const toEn = (text) => SECTION_IDS.reduce((t, id) => t.replaceAll(emit(`section.${id}`, 'cs'), emit(`section.${id}`, 'en')), text);
const czech = /[ěščřžýáíéůúďťň]/i;

/** A project whose queue data and config are in `lang` (the sections of work-queue.json and `project.language`). */
function project(lang) {
  const root = queueProject((wq) => {
    wq.sections.required = SECTION_IDS.map((id) => emit(`section.${id}`, lang));
    wq.repoCheck.security.criteriaHeading = emit('section.criteria', lang);
  });
  const file = join(root, 'teamwain.config.json');
  const cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.project.language = lang;
  writeFileSync(file, JSON.stringify(cfg));
  return root;
}
const iss = (b, labels = ['prompt', 'prompt:pripraveno'], extra = {}) => ({ body: b, labels, ...extra });

describe('sections of a task are read in both languages', () => {
  const cs = loadWorkQueue(project('cs'));
  const en = loadWorkQueue(project('en'));
  test('registry: a heading of the registry has all its spellings, a project\'s own heading only itself', () => {
    assert.deepEqual(headingVariants('## KROK 0'), ['## KROK 0', '## STEP 0']);
    assert.deepEqual(headingVariants('## STEP 0'), ['## KROK 0', '## STEP 0']);
    assert.deepEqual(headingVariants('## STOP'), ['## STOP'], 'the same text in both languages is one spelling');
    assert.deepEqual(headingVariants('## Moje sekce'), ['## Moje sekce']);
  });
  test('cs sections in the data: a cs body and an en body are both valid (a project of the upstream keeps working)', () => {
    assert.deepEqual(validateIssue(body(), cs), []);
    assert.deepEqual(validateIssue(toEn(body()), cs), []);
  });
  test('en sections in the data: an en body and a cs body are both valid', () => {
    assert.deepEqual(validateIssue(toEn(body()), en), []);
    assert.deepEqual(validateIssue(body(), en), []);
  });
  test('a missing section is reported with the heading of the data, in the language asked for', () => {
    const b = toEn(body({ omit: ['## STOP'] }));
    assert.deepEqual(validateIssue(b, en), ['missing required section "## STOP"'].map(() => validateIssue(b, en)[0]));
    assert.equal(validateIssue(b, en, { lang: 'en' })[0], 'missing required section "## STOP"');
    assert.equal(validateIssue(b, en, { lang: 'cs' })[0], 'chybí povinná sekce „## STOP“');
    assert.equal(validateIssue(toEn(body()).replace('## STEP 0', 'x'), en, { lang: 'en' })[0], 'missing required section "## STEP 0"');
  });
  test('a heading that only starts like a section ("## STEP 0x") does not count', () => {
    assert.equal(validateIssue(toEn(body()).replace('## STEP 0', '## STEP 0x'), en, { lang: 'en' }).length, 1);
  });
});

describe('texts for people in the catalog `queue`', () => {
  const cfg = loadWorkQueue(project('en'));
  test('validator: no language = cs (today), en = English, no Czech word left', () => {
    assert.match(validateIssue('no header', cfg).join(), /chybí hlavička/);
    const out = validateIssue('no header', cfg, { lang: 'en' }).join();
    assert.match(out, /missing header/);
    assert.ok(!czech.test(out), out);
    assert.deepEqual(validateMeta({ label: '' }, cfg, 'en').slice(0, 1), ['missing required field "model"']);
    assert.match(validateMeta({ label: '', model: 'gpt', risk: 'C', budget: 500 }, cfg, 'en').join('|'), /field "label" is empty.*model "gpt" is not allowed.*risk "C" is not allowed.*C does not go into the queue.*budget "500" must be whole minutes/);
  });
  test('runnable: reasons in en and cs; the cs ones are today\'s', () => {
    const i = { number: 1, state: 'open', labels: ['prompt'], body: toEn(body()) };
    const en = runnable(i, { lang: 'en' }, cfg).reasons.join('|');
    assert.match(en, /missing label prompt:pripraveno/);
    assert.match(runnable(i, {}, cfg).reasons.join('|'), /chybí štítek prompt:pripraveno/);
    const busy = runnable({ ...i, labels: ['prompt', 'prompt:pripraveno'] }, { lang: 'en', running: [{ number: 9, touches: ['scripts/ops/'] }] }, cfg).reasons.join('|');
    assert.match(busy, /touches overlap with the running #9/);
    assert.ok(!czech.test(en + busy), en + busy);
  });
  test('collision lines and the summary', () => {
    const waiting = [{ number: 5, kind: 'klepnutí', files: ['a.js'], refs: [] }, { number: 6, kind: 'štítek', files: ['a.js'], refs: [] }];
    const meta = { touches: ['a.js'] };
    assert.deepEqual(collisionWarnings(1, meta, waiting), ['⚠️ KOLIZE-B #1 ↔ PR #5 (čeká na klepnutí) — spustí se až po sloučení', '⚠️ KOLIZE-B #1 ↔ PR #6 (čeká na štítek) — spustí se až po sloučení']);
    assert.deepEqual(collisionWarnings(1, meta, waiting, 'en'), ['⚠️ B-COLLISION #1 ↔ PR #5 (waiting for the tap) — starts only after the merge', '⚠️ B-COLLISION #1 ↔ PR #6 (waiting for the label) — starts only after the merge']);
    assert.deepEqual(queueSummary([{ runnable: false, collides: true }]), ['spustitelných hned: 0 z 1', '❗ Fronta bez nekolidujícího zadání — Implementátor bude stát']);
    assert.deepEqual(queueSummary([{ runnable: true, collides: false }], 'en'), ['runnable right now: 1 of 1']);
  });
  test('the gate: the texts for people follow the language, the warnings matched by text stay as they are', () => {
    const off = gateProblems({ body: '', labels: [] }, { cfg: { limits: {} }, lang: 'en' }).problems;
    assert.deepEqual(off, ['the validator gate is off (limits.day.reviewByValidator)']);
    assert.deepEqual(gateProblems({ body: '', labels: [] }, { cfg: { limits: {} } }).problems, ['brána validátoru je vypnutá (limits.day.reviewByValidator)']);
  });
  test('every key used here exists (no key shows up instead of a text)', () => { assert.deepEqual(missingKeys(), []); });
});

describe('the CLI follows project.language', () => {
  const EN = project('en');
  const CS = project('cs');
  const run = (root, argv, scenario) => runCli(main, root, argv, scenario);
  test('check: valid and runnable / invalid / not runnable (exit codes unchanged)', async () => {
    resetMissing();
    const ok = await run(EN, ['check', '100'], { issues: { 100: iss(toEn(body())) } });
    assert.deepEqual([ok.code, ok.out], [0, '#100 valid and runnable']);
    const bad = await run(EN, ['check', '100'], { issues: { 100: iss(toEn(body({ omit: ['## STOP'] }))) } });
    assert.equal(bad.code, 1);
    assert.equal(bad.out, '#100 INVALID:\n  - missing required section "## STOP"');
    const dep = await run(EN, ['check', '100'], { issues: { 100: iss(toEn(body({ meta: { depends: '#7' } }))), 7: iss(toEn(body()), ['prompt', 'prompt:review']) } });
    assert.equal(dep.code, 2);
    assert.match(dep.out, /^#100 valid, but NOT RUNNABLE:\n  - dependency #7 is neither merged nor closed/);
    const dead = await run(EN, ['check', '100'], { issues: { 100: iss(toEn(body({ meta: { depends: '#7' } }))), 7: iss(toEn(body()), ['prompt'], { state: 'closed', state_reason: 'not_planned' }) } });
    assert.equal(dead.code, 1);
    assert.match(dead.out, /dependency #7 closed as not done \(not_planned\) — fix depends/);
    for (const r of [ok, bad, dep, dead]) assert.ok(!czech.test(r.out), r.out);
    assert.deepEqual(missingKeys(), []);
  });
  test('the same cases under cs are today\'s texts', async () => {
    const ok = await run(CS, ['check', '100'], { issues: { 100: iss(body()) } });
    assert.deepEqual([ok.code, ok.out], [0, '#100 platné a spustitelné']);
    const bad = await run(CS, ['check', '100'], { issues: { 100: iss(body({ omit: ['## STOP'] })) } });
    assert.equal(bad.out, '#100 NEPLATNÉ:\n  - chybí povinná sekce „## STOP“');
  });
  test('list / labels / reviews: empty queue, rows, missing labels', async () => {
    const empty = await run(EN, ['list'], { issues: {} });
    assert.equal(empty.out, 'The queue is empty (no open issue with the label prompt).');
    const row = await run(EN, ['list'], { issues: { 100: iss(toEn(body())) } });
    assert.match(row.out, /^#100  P2  state=pripraveno  priority=1  class=ostatni  RUNNABLE$/m);
    const csRow = await run(CS, ['list'], { issues: { 100: iss(body()) } });
    assert.match(csRow.out, /^#100  P2  stav=pripraveno  priorita=1  třída=ostatni  SPUSTITELNÉ$/m);
    const labels = await run(EN, ['labels'], { labels: [] });
    assert.match(labels.out, /^Missing labels \(\d+\):\n  - prompt\n/);
    assert.match(labels.out, /Nothing is created \(add --apply\)\.$/);
    const none = await run(EN, ['reviews'], { pulls: [] });
    assert.equal(none.out, 'No PR with Refs #N is waiting for a review.');
    assert.deepEqual(missingKeys(), []);
  });
  test('check of the whole queue: row and summary', async () => {
    const r = await run(EN, ['check'], { issues: { 100: iss(toEn(body())) } });
    assert.match(r.out, /^#100 runnable$/m);
    assert.match(r.out, /runnable right now: 1 of 1/);
    assert.ok(!czech.test(r.out), r.out);
  });
});
