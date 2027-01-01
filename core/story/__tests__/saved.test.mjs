// T194 (#1400): what a person says about the time of their work, before the app and a month after. Three things must never slip: a guess, a word of the answer in the output, and an answer that holds the build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { anyIdea, loadLaunch, loadStory } from '../load.mjs';
import { storyLines } from '../report.mjs';
import { MONTH_MS, asksTime, isMonthOver, readTime, timeQuestion } from '../saved.mjs';
import { buildStory } from '../story.mjs';
import { CONFIG, OWNER, SECRET, ai, askAfter, askBefore, at, cared, clientFor, idea, person, plan, pull, smooth, stranger, task, unclear } from './fixtures.mjs';

const CTX = { actors: [OWNER] }, MONTH = MONTH_MS / 60_000, LIVE = 130;
const tell = async (world, issue = null) => buildStory(await loadStory(clientFor(world), { issue, config: CONFIG }), { ...CTX, now: Date.parse(at(LIVE + MONTH + 5000)) });
/** The smooth way with the two questions and what came after each of them. */
function asked(before, after, make = smooth) {
  const w = make(), later = LIVE + MONTH;
  w.comments[5] = [plan(10), person(30, 'ano'), askBefore(40), ...before.map((x, i) => (typeof x === 'string' ? person(50 + i, x) : x)), ...(after ? [askAfter(later), ...after.map((x, i) => (typeof x === 'string' ? person(later + 1 + i, x) : x))] : [])];
  return w;
}
const times = async (...a) => { const { care } = await tell(asked(...a)); return [care.timeBefore, care.timeNow, care.timeSaved]; };
const NONE = { value: null, reason: 'noAnswer' };

test('the fixed rule reads a number and a period in three languages', () => {
  for (const [text, minutes, per] of [
    ['3 hodiny týdně', 180, 'week'], ['20 minut denně', 20, 'day'], ['půl dne', 240, null], ['Půl hodiny denně.', 30, 'day'], ['hodinu týdně', 60, 'week'], ['asi 1,5 hodiny za týden', 90, 'week'], ['Teď: 10 min denně', 10, 'day'], ['měsíčně 2 dny', 960, 'month'], ['dvě hodiny týdně', 120, 'week'], ['„3 hodiny týdně“', 180, 'week'], ['0 minut týdně', 0, 'week'], ['3h týdně', 180, 'week'], ['> kolik?\n\n5 hodin měsíčně', 300, 'month'],
    ['3 h/týden', 180, 'week'], ['3 hod. týdně', 180, 'week'], ['1 h 30 min týdně', 90, 'week'], ['1 hod. a 30 min. týdně', 90, 'week'], ['hodinu a půl týdně', 90, 'week'], ['2 a půl hodiny týdně', 150, 'week'], ['20 min / den', 20, 'day'], ['7 dní týdně', 3360, 'week'], ['Oprava: 1 den', 480, null],
    ['3 hours/week', 180, 'week'], ['3 hrs a week', 180, 'week'], ['an hour and a half a week', 90, 'week'], ['3 Std./Woche', 180, 'week'], ['eine Stunde und 30 Minuten pro Woche', 90, 'week'],
    ['3 hours a week', 180, 'week'], ['about 20 minutes a day', 20, 'day'], ['half a day', 240, null], ['an hour a week', 60, 'week'], ['half an hour daily', 30, 'day'], ['2.5 hours per month', 150, 'month'],
    ['3 Stunden pro Woche', 180, 'week'], ['etwa 20 Minuten täglich', 20, 'day'], ['einen halben Tag', 240, null], ['eine halbe Stunde am Tag', 30, 'day'], ['fünf Stunden wöchentlich', 300, 'week'], ['2 Tage im Monat', 960, 'month'],
  ]) assert.deepEqual(readTime(text), { minutes, per }, text);
});

test('anything else is not known, never a guess', () => {
  for (const text of ['', 'nevím', 'hodně', 'málo', '3', 'týdně', '3 týdně', 'hodiny týdně', '2-3 hodiny týdně', '2 až 3 hodiny týdně', '-3 hodiny týdně', '3 hodiny týdně, někdy víc', '3 hodiny týdně?', '3 hodiny týdně\n5 hodin týdně', 'týdně 3 hodiny denně', '30 hodin denně', '200 hodin týdně', '3× týdně hodinu', '1.500 minut týdně', '3 lidi týdně', '20-30 minut denně', '1 h 20-30 min týdně', '8 dní týdně', '2 dny denně', '1 h 75 min týdně', '1,5 h 30 min týdně', '2 dny 30 min týdně', '3/týden', '3 h/týden denně', 'ano', 'a lot', 'viel', undefined]) assert.equal(readTime(text), null, String(text));
});

test('before, now and the difference; more work than before is shown too', async () => {
  assert.deepEqual(await times(['3 hodiny týdně'], ['20 minut týdně']), [{ value: 180, per: 'week' }, { value: 20, per: 'week' }, { value: 160, per: 'week' }]);
  assert.deepEqual((await times(['1 hodinu týdně'], ['2,5 hodiny týdně']))[2], { value: -90, per: 'week' });
  assert.deepEqual((await times(['půl dne'], ['1 hodina']))[2], { value: 180, per: null });
  assert.deepEqual((await times(['3 hodiny týdně'], ['20 minut denně']))[2], { value: null, reason: 'periods' }, 'nobody said how many days a week');
});

test('the first answer holds until the person plainly changes it', async () => {
  const first = async (...said) => (await times(said, []))[0], three = { value: 180, per: 'week' };
  for (const later of ['1 den', 'nevím', 'hodně']) assert.deepEqual(await first('3 hodiny týdně', later), three, later);
  assert.deepEqual(await first('nevím', '3 hodiny týdně'), three);
  assert.deepEqual(await first('3 hodiny týdně', '4 hodiny týdně'), { value: 240, per: 'week' });
  assert.deepEqual(await first('3 hodiny týdně', 'Oprava: 1 den'), { value: 480, per: null });
  assert.deepEqual(await first('3 hodiny týdně', 'Oprava: nevím'), NONE);
});

test('no answer, "I do not know" and "a lot" give no number; only a person of the project speaks', async () => {
  for (const said of [[], ['nevím'], ['hodně']]) assert.deepEqual(await times(said, said), [NONE, NONE, NONE], String(said));
  assert.deepEqual(await times(['3 hodiny týdně'], null), [{ value: 180, per: 'week' }, NONE, NONE], 'not asked yet');
  const text = '3 hodiny týdně';
  for (const other of [stranger(51, text), unclear(51, text), { ...ai(51, ''), body: text }]) assert.deepEqual((await times([other], []))[0], NONE);
  const never = smooth(); never.comments[5].push(person(60, text)); assert.deepEqual((await tell(never)).care.timeBefore, NONE, 'nobody asked');
  const fake = smooth(); fake.comments[5].push(stranger(50, timeQuestion('before', 'cs')), person(60, text)); assert.deepEqual((await tell(fake)).care.timeBefore, NONE, 'a stranger asks nothing');
  assert.equal((await tell(asked([text], [text]), 5)).care.timeSaved.reason, 'wholeProject');
});

test('an answer to our own question is no care of the app, another comment still is', async () => {
  const count = async (after) => (await tell(asked(['3 hodiny týdně'], after, cared))).care.person.value;
  assert.equal(await count(['20 minut týdně']), await count([])); assert.equal(await count(['nevím']), await count([]));
  assert.equal(await count(['Tlačítko nefunguje']), await count([]) + 1);
});

test('the text: hours and periods, "an estimate, not a measurement", no word of the answer, every language', async () => {
  resetMissing();
  const text = async (before, after, lang = 'cs') => storyLines(await tell(asked(before, after)), lang).join('\n');
  const good = await text(['40 hodin týdně', SECRET], ['41,5 hodiny týdně']);
  assert.match(good, /- práce člověka před appkou: 40 h týdně\n- práce člověka teď: 41 h 30 min týdně\n- rozdíl \(před minus teď\): -1 h 30 min týdně\n[^\n]*odhad člověka, ne měření/);
  const none = await text([`hodně ${SECRET}`], ['hodně']);
  assert.match(none, /práce člověka teď: neznáme \(chybí odpověď s číslem\)/); assert.doesNotMatch(none, /odhad člověka|hodně/);
  for (const lang of LANGUAGES) for (const [b, a] of [['2 dny měsíčně', '1 den měsíčně'], ['20 minut denně', '3 hodiny týdně'], ['půl dne', 'půl dne']]) { const s = await text([b, SECRET], [a], lang); assert.ok(!s.includes(SECRET) && !s.includes(a), `${lang}: ${a}`); }
  assert.deepEqual(missingKeys(), []);
});

test('a month after the first publication of that idea, once, whatever came back', async () => {
  const launch = (w, o = {}) => loadLaunch(clientFor(w, o), { config: o.config ?? CONFIG, fits: (list) => list.some((c) => asksTime(c, CTX, 'before')) });
  const over = async (w, min, o) => isMonthOver(await launch(w, o), CTX, Date.parse(at(min))), w = asked([], null);
  assert.deepEqual([await over(w, LIVE + MONTH - 1), await over(w, LIVE + MONTH)], [false, true]);
  assert.deepEqual([(await launch(w)).idea, (await launch(w)).live], [5, at(LIVE)]);
  assert.equal(await over(asked([], []), LIVE + 3 * MONTH), false, 'asked already, nobody answered');
  assert.equal(await launch(smooth()), null, 'the first question was never there');
  const dark = asked([], null); dark.statuses[1] = []; assert.equal(await over(dark, LIVE + MONTH), false, 'not published');
  for (const config of [{ ...CONFIG, adapters: { deploy: 'none' } }]) assert.equal(await over(w, LIVE + MONTH, { config }), false);
  for (const list of ['/issues', '/issues/5/comments', '/pulls', '/deployments']) assert.equal(await launch(w, { refuse: (p) => p === list }), null, `${list} not read: nobody is asked`);
  const second = smooth(); second.issues.push(idea({ number: 9, created_at: at(500) }), task(10, 510, { body: '<!-- teamwain-idea-source: #9 -->' })); second.comments[9] = [plan(510), person(520, 'ano'), askBefore(530)];
  assert.deepEqual([(await launch(second)).idea, (await launch(second)).live], [9, undefined], 'the launch of older work is not the launch of this one');
  const later = asked([], null); later.pulls = [pull(12, 11, 600, 700)]; later.issues.push(idea({ number: 9, created_at: at(500) }), task(11, 510, { body: '<!-- teamwain-idea-source: #9 -->' })); later.deployments = [{ id: 2, created_at: at(705) }]; later.statuses = { 2: [{ state: 'success', created_at: at(710) }] };
  assert.deepEqual([(await launch(later)).idea, (await launch(later)).live], [5, at(710)], 'the first idea was never published, a later one was: asked where the first answer stands');
});

test('was any idea asked: yes, no, or not known when a list could not be read', async () => {
  const any = (w, o) => anyIdea(clientFor(w, o), { fits: (list) => list.some((c) => asksTime(c, CTX)) });
  assert.deepEqual([await any(asked([], null)), await any(smooth())], [true, false]);
  for (const list of ['/issues', '/issues/5/comments']) assert.equal(await any(smooth(), { refuse: (p) => p === list }), null, list);
});
