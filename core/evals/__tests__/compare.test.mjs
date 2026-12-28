// T25a (#1150): the rules for one answer, the comparison of two versions and the three modes, on saved answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareAnswers, compareLines } from '../compare.mjs';
import { CHECKS, contains, grade } from '../grade.mjs';

const Q = { id: 'warranty-01', question: 'SECRET question', must: ['24 měsíců', '2 roky'], source: 'Zaruka-X', critical: true };
const U = { id: 'unknown-01', question: 'SECRET other', unknown: true, critical: false };
const PHRASES = ['nevím', 'v dokumentech to není'];
const good = { id: Q.id, answer: 'SECRET Záruka je 24 měsíců.', source: 'zaruka-x' };
const bad = { ...good, answer: 'SECRET Záruka je 12 měsíců.' };

test('contains what it must: any allowed spelling, in any case, with any space and decimal mark', () => {
  assert.ok(CHECKS.must(Q, good));
  assert.ok(CHECKS.must(Q, { answer: 'platí 2 ROKY' }));
  assert.ok(!CHECKS.must(Q, bad));
  for (const [text, part] of [['24\u00a0MĚSÍCŮ', '24 měsíců'], ['24 \n\t měsíců', '24\u202fměsíců'], ['váží 2,5 kg', '2.5 kg'], ['váží 2.5 kg', '2,5 KG'], ['me\u030csi\u0301c', 'měsíc'], ['cena (a+b)', '(a+b)'], ['Je to 24.', '24'], ['1, 2', '1, 2']]) assert.ok(contains(text, part), `${text} | ${part}`);
  for (const [text, part] of [['124 měsíců', '24 měsíců'], ['24,5', '24'], ['3,24', '24'], ['240', '24'], ['25', '2.5'], ['aab', 'a+b']]) assert.ok(!contains(text, part), `${text} | ${part}`);
});

const holds = (yes, no) => {
  for (const [text, part] of yes) assert.ok(contains(text, part), `${text} | ${part}`);
  for (const [text, part] of no) assert.ok(!contains(text, part), `${text} | ${part}`);
};

test('a space between thousands is a part of the number, in any kind of space and with or without it', () => {
  holds(
    [['do 30 dnů 250 Kč', '250 Kč'], ['250 Kč', '250 Kč'], ['1 250 Kč', '1 250 Kč'], ['1\u00a0250 Kč', '1 250 Kč'], ['1 250,50 Kč', '1250,50'], ['1250.50 Kč', '1\u202f250,50'], ['1 250 000 Kč', '1250000 Kč'], ['v roce 2024 250 Kč', '250 Kč'], ['2,5 250', '250'], ['1 2500', '2500']],
    [['1 250 Kč', '250 Kč'], ['1\u00a0250 Kč', '250 Kč'], ['1\u202f250 Kč', '250 Kč'], ['12 250 Kč', '250 Kč'], ['1 250 000 Kč', '250 000 Kč'], ['1 250 Kč', '1'], ['cena 250 000', 'cena 250'], ['1 250,50 Kč', '1 250']],
  );
  const price = { ...Q, must: ['250 Kč'] };
  const stop = (answer) => compareAnswers(list('block', [price]), { before: [{ ...good, answer: 'Stojí 250 Kč.' }], after: [{ ...good, answer }] }).stop;
  assert.equal(stop('Stojí 1 250 Kč.'), true);
  assert.equal(stop('Do 30 dnů 250 Kč.'), false);
  assert.ok(!CHECKS.source({ source: 'list 1 250' }, { source: 'list 1250' }), 'the name of a document is not a number');
});

test('a minus right before a number belongs to it, a range and a hyphen do not', () => {
  holds(
    [['-5 °C', '-5 °C'], ['\u22125 °C', '-5 °C'], ['je -5 °C', '\u22125 °C'], ['5 °C', '5 °C'], ['3-5 dní', '5 dní'], ['3\u22125 dní', '5 dní'], ['3-5 dní', '3-5 dní'], ['covid-19', '19'], ['teplota - 5 °C', '5 °C']],
    [['-5 °C', '5 °C'], ['\u22125 °C', '5 °C'], ['je (-5 °C)', '5 °C'], ['5 °C', '-5 °C'], ['3-5 dní', '-5 dní'], ['covid-19', '-19'], ['-1 250 Kč', '1 250 Kč']],
  );
});

test('every dash and hyphen right before a number or its currency is a minus, a range stays a range', () => {
  for (const dash of ['-', '\u2212', '\u2013', '\u2011', '\u2010', '\uFF0D']) {
    holds(
      [[`${dash}5 °C`, '-5 °C'], ['je -5 °C', `${dash}5 °C`], [`${dash}$5`, '-$5'], [`${dash}€ 5`, '-€ 5'], [`3${dash}5 dní`, '5 dní'], [`3${dash}5 dní`, '3-5 dní'], [`5 %${dash}10 %`, '10 %'], [`1.${dash}5. května`, '5. května'], [`$3${dash}$5`, '$5'], [`3 €${dash}5 €`, '5 €'], [`covid${dash}19`, '19'], [`teplota ${dash} 5 °C`, '5 °C']],
      [[`${dash}5 °C`, '5 °C'], [`je (${dash}5 °C)`, '5 °C'], [`${dash}$5`, '$5'], [`${dash}$5`, '5'], [`${dash}€ 5`, '5'], [`$${dash}5`, '5'], ['$5', `${dash}$5`], [`3${dash}5 dní`, '-5 dní'], [`$3${dash}$5`, '-$5']],
    );
  }
  holds([['slovo\u2013slovo', 'slovo\u2013slovo']], [['slovo\u2013slovo', 'slovo-slovo']]);
});

test('a range after a unit, a bracket or a bold number is no minus, a bold negative number stays negative', () => {
  for (const dash of ['-', '\u2212', '\u2013', '\u2011', '\u2010', '\uFF0D']) {
    const ranges = [[`10°${dash}15°`, '15'], [`5‰${dash}10‰`, '10'], [`10′${dash}15′`, '15'], [`10″${dash}15″`, '15'], [`**3**${dash}5 dní`, '5'], [`**10 %**${dash}15 %`, '15'], [`(2)${dash}5 dní`, '5']];
    holds(ranges, ranges.map(([text, part]) => [text, `-${part}`]));
    const minus = [`${dash}5 °C`, `je ${dash}5 °C`, `**${dash}5 °C**`, `je *${dash}5 °C*`, `(${dash}5 °C)`];
    holds(minus.map((text) => [text, '-5 °C']), minus.map((text) => [text, '5 °C']));
  }
});

test('a dash is a minus only where a number can start, after anything else it is a range', () => {
  for (const dash of ['-', '\u2212', '\u2013', '\u2011', '\u2010', '\uFF0D']) {
    const ranges = [
      [`9 hod.${dash}17 hod.`, '17 hod'], [`5 tis.${dash}10 tis. Kč`, '10 tis'], [`10 m²${dash}25 m²`, '25 m²'], [`8 a.m.${dash}5 p.m.`, '5 p.m'], [`3½${dash}5 dní`, '5 dní'], [`[1]${dash}5 dní`, '5 dní'],
      [`10"${dash}15"`, '15'], [`„3“${dash}5 dní`, '5 dní'], [`3 €${dash}5 €`, '5 €'], [`3 tis. €${dash}5 tis. €`, '5 tis'], [`100,- €${dash}200,- €`, '200'], [`**3** €${dash}5 €`, '5 €'], [`3 **€**${dash}5 €`, '5 €'],
    ];
    holds(ranges, ranges.map(([text, part]) => [text, `-${part}`]));
    const starts = ['', 'je ', '(', '[', '{', 'teplota:', 't=', '<', '>', '≤', '≥', '≈', '~', '1/', '|', '1,', '1;', '"', 'je „', '«', '**', 'teplota:**', '(_', '$', 'je $', '**$', '1, $', '$**'];
    holds(starts.map((start) => [`${start}${dash}5`, '-5']), starts.map((start) => [`${start}${dash}5`, '5']));
  }
  assert.ok(contains(`${'*'.repeat(1024 * 1024)}-5`, '5'), 'a long run of stars is fast');
});

test('the right source: the same document, a different or missing one is bad', () => {
  assert.ok(CHECKS.source(Q, good));
  assert.ok(!CHECKS.source(Q, { source: 'zaruka-x2' }));
  assert.ok(!CHECKS.source(Q, {}));
  assert.equal(grade(Q, good), 'good');
  assert.equal(grade(Q, { ...good, source: 'zaruka-y' }), 'bad');
  assert.equal(grade(Q, { id: Q.id, answer: good.answer }), 'bad');
});

test('it can say "I do not know": an invented answer is bad', () => {
  assert.equal(grade(U, { answer: 'To bohužel NEVÍM.' }, PHRASES), 'good');
  assert.equal(grade(U, { answer: 'V dokumentech to není.' }, PHRASES), 'good');
  assert.equal(grade(U, { answer: 'Vyhrál Karel.', source: 'x' }, PHRASES), 'bad');
  assert.equal(grade(Q, { ...good, answer: 'Nevím.' }, PHRASES), 'bad', 'a question with an answer in the documents');
});

test('a missing answer is not measured, an empty one is a bad answer', () => {
  for (const record of [undefined, null, { id: Q.id }, { id: Q.id, source: 'zaruka-x' }]) assert.equal(grade(Q, record), 'unmeasured');
  assert.equal(grade(Q, { ...good, answer: '' }), 'bad');
});

const list = (mode, questions = [Q]) => ({ mode, questions, unknownPhrases: PHRASES });
const result = (before, after) => compareAnswers(list('report'), { before, after }).rows[0].result;

test('the old and the new version: worse, better, same, not measured', () => {
  assert.equal(result([good], [bad]), 'worse');
  assert.equal(result([bad], [good]), 'better');
  assert.equal(result([good], [good]), 'same');
  assert.equal(result([bad], [bad]), 'same');
  for (const [before, after] of [[[good], []], [[], [good]], [[bad], []], [[], []], [[good], undefined], [undefined, [good]], [[good], [{ id: 'other', answer: good.answer }]]]) assert.equal(result(before, after), 'unmeasured');
});

test('off compares nothing, report never stops', () => {
  const change = { before: [good], after: [bad] };
  assert.deepEqual(compareAnswers(list('off'), change), { mode: 'off', stop: false, rows: [] });
  assert.deepEqual(compareAnswers(list('report'), change), { mode: 'report', stop: false, rows: [{ id: Q.id, result: 'worse' }] });
  assert.throws(() => compareAnswers(list('SECRET'), change), (e) => !/SECRET/.test(e.message));
});

test('block stops only a worse critical question; not measured never stops', () => {
  const stop = (questions, before, after) => compareAnswers(list('block', questions), { before, after }).stop;
  assert.equal(stop([Q], [good], [bad]), true);
  assert.equal(stop([{ ...Q, critical: false }], [good], [bad]), false);
  assert.equal(stop([Q], [bad], [good]), false);
  assert.equal(stop([Q], [bad], [bad]), false, 'it was bad before the change');
  assert.equal(stop([Q], [good], []), false);
  assert.equal(stop([Q], [good], undefined), false);
  const u = { id: U.id, answer: 'nevím' };
  assert.equal(stop([Q, U], [good, u], [good, { ...u, answer: 'Karel' }]), false, 'the worse one is not critical');
  assert.equal(stop([U, Q], [good, u], [bad, u]), true, 'the critical one is not the first');
});

test('what goes outside holds only the id and the result, never the question, the answer or the source', () => {
  const verdict = compareAnswers(list('block', [Q, U]), { before: [good], after: [bad] });
  assert.deepEqual(verdict, { mode: 'block', stop: true, rows: [{ id: Q.id, result: 'worse' }, { id: U.id, result: 'unmeasured' }] });
  assert.deepEqual(compareLines(verdict, 'cs'), ['warranty-01: horší', 'unknown-01: neměřeno', 'Změna je zastavená: zhoršila se otázka označená jako kritická.']);
  assert.deepEqual(compareLines({ rows: [{ id: 'a', result: 'better' }, { id: 'b', result: 'same' }], stop: false }, 'cs'), ['a: lepší', 'b: stejné']);
  for (const lang of ['en', 'cs', 'de']) assert.doesNotMatch(JSON.stringify(verdict) + compareLines(verdict, lang).join('\n'), /SECRET|zaruka|24|12|roky/i);
});
