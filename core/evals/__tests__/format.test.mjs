// T25a (#1150): the list of questions and the saved answers: what is refused, on which line, and that no text of the file is in a problem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAnswers, parseQuestions } from '../format.mjs';
import { grade } from '../grade.mjs';
import { JsonLineError, parseWithLines, plain } from '../json-lines.mjs';

const NORMAL = '{ "id": "warranty-01", "question": "How long?", "must": ["24 months", "2 years"], "source": "sheet-x", "critical": true }';
const UNKNOWN = '{ "id": "unknown-01", "question": "Who won?", "unknown": true }';
/** The questions start on line 5, one on each line. */
const file = (questions, head = '"mode": "report",') => `{\n  "schemaVersion": 1,\n  ${head}\n  "questions": [\n${questions.join(',\n')}\n  ]\n}\n`;
const problems = (text) => parseQuestions(text).problems;

test('a right list: the values, `mode` is off and `critical` false when they are not there', () => {
  const { list, problems: none } = parseQuestions(file([NORMAL, UNKNOWN], '"unknownPhrases": ["I do not know"],'));
  assert.deepEqual(none, []);
  assert.equal(list.mode, 'off');
  assert.deepEqual(list.questions, [
    { id: 'warranty-01', question: 'How long?', must: ['24 months', '2 years'], source: 'sheet-x', critical: true },
    { id: 'unknown-01', question: 'Who won?', unknown: true, critical: false },
  ]);
  for (const mode of ['off', 'report', 'block']) assert.equal(parseQuestions(file([NORMAL], `"mode": "${mode}",`)).list.mode, mode);
  assert.deepEqual(problems(`\uFEFF${file([NORMAL])}`), [], 'a mark of the encoding at the start is fine');
});

test('an empty list, the same id twice and a damaged file each have their own problem with a line', () => {
  assert.deepEqual(problems('{\n"schemaVersion": 1,\n"questions": []\n}'), [{ code: 'empty', line: 3, field: 'questions' }]);
  assert.deepEqual(problems(file([NORMAL, NORMAL.replace('01', '02'), NORMAL])), [{ code: 'sameId', line: 7, other: 5 }]);
  assert.deepEqual(problems(file([NORMAL, NORMAL.replace('"must"', 'must')])), [{ code: 'json', line: 6 }]);
  assert.deepEqual(problems(''), [{ code: 'json', line: 1 }]);
  assert.deepEqual(problems(file([NORMAL.replace('"critical"', '"id"')])), [{ code: 'twice', line: 5 }]);
});

test('a wrong question: the code, the line and the name of the field', () => {
  const one = (from, to) => problems(file([NORMAL, NORMAL.replace('01', '02').replace(from, to)]));
  assert.deepEqual(one('"source": "sheet-x", ', ''), [{ code: 'missing', line: 6, field: 'source' }]);
  assert.deepEqual(one('"must": ["24 months", "2 years"], ', ''), [{ code: 'missing', line: 6, field: 'must' }]);
  assert.deepEqual(one('"id": "warranty-02", ', ''), [{ code: 'missing', line: 6, field: 'id' }]);
  assert.deepEqual(one('["24 months", "2 years"]', '[]'), [{ code: 'empty', line: 6, field: 'must' }]);
  assert.deepEqual(one('["24 months", "2 years"]', '"24 months"'), [{ code: 'type', line: 6, field: 'must' }]);
  assert.deepEqual(one('"24 months"', '"\u00a0"'), [{ code: 'value', line: 6, field: 'must' }], 'a blank text would be in every answer');
  assert.deepEqual(one('warranty-02', 'Mr. Smith'), [{ code: 'value', line: 6, field: 'id' }]);
  assert.deepEqual(one('true', '"yes"'), [{ code: 'type', line: 6, field: 'critical' }]);
  assert.deepEqual(one('"critical"', '"critcal"'), [{ code: 'unknownField', line: 6 }]);
  assert.deepEqual(one('"critical"', '"__proto__"'), [{ code: 'unknownField', line: 6 }]);
  assert.deepEqual(problems(file([NORMAL], '"mode": "stop",')), [{ code: 'value', line: 3, field: 'mode' }]);
  assert.deepEqual(problems('[]'), [{ code: 'type', line: 1, field: 'file' }]);
});

test('a question the documents do not answer: no `must`, no `source`, and the list says how the app admits it', () => {
  assert.deepEqual(problems(file([UNKNOWN])), [{ code: 'noPhrases', line: 5 }]);
  assert.deepEqual(problems(file([UNKNOWN.replace('true', 'true, "source": "x"')], '"unknownPhrases": ["no idea"],')), [{ code: 'notWithUnknown', line: 5, field: 'source' }]);
  assert.deepEqual(problems(file([NORMAL.replace('"critical"', '"unknown"')], '"unknownPhrases": ["no idea"],')).map((p) => p.field), ['must', 'source']);
});

test('an item of `must` or `unknownPhrases` has a limit of length, and the longest one can be compared', () => {
  const longest = '.'.repeat(1000);
  const must = (text) => file([NORMAL.replace('24 months', text)]);
  const phrases = (text) => file([UNKNOWN], `"unknownPhrases": ["${text}"],`);
  assert.deepEqual(problems(must(`${longest}.`)), [{ code: 'tooLong', line: 5, field: 'must', max: 1000 }]);
  assert.deepEqual(problems(phrases(`${longest}.`)), [{ code: 'tooLong', line: 3, field: 'unknownPhrases', max: 1000 }]);
  assert.deepEqual(problems(must('\u{1F600}'.repeat(1000))), [], 'characters are counted as in JSON Schema');
  assert.equal(grade(parseQuestions(must(longest)).list.questions[0], { answer: longest, source: 'sheet-x' }), 'good');
  const { questions, unknownPhrases } = parseQuestions(phrases(longest)).list;
  assert.equal(grade(questions[0], { answer: longest }, unknownPhrases), 'good');
});

test('saved answers: a record without an answer is allowed, a damaged file and the same id twice are not', () => {
  const answers = (...records) => parseAnswers(`{ "schemaVersion": 1, "answers": [\n${records.join(',\n')}\n] }`);
  assert.deepEqual(answers('{ "id": "a", "answer": "24", "source": "x" }', '{ "id": "b" }'), { problems: [], answers: [{ id: 'a', answer: '24', source: 'x' }, { id: 'b' }] });
  assert.deepEqual(answers(), { problems: [], answers: [] });
  assert.deepEqual(answers('{ "id": "a" }', '{ "id": "a" }'), { problems: [{ code: 'sameId', line: 3, other: 2 }] });
  assert.deepEqual(answers('{ "id": "a", "answer": 24 }'), { problems: [{ code: 'type', line: 2, field: 'answer' }] });
  assert.deepEqual(answers('{ "id": "a", '), { problems: [{ code: 'json', line: 3 }] });
});

test('no problem holds a text of the file, wherever the file is wrong', () => {
  const secret = /tajn/i;
  const good = file(['{ "id": "a", "question": "Tajna otazka?", "must": ["tajny udaj"], "source": "tajny-list" }']);
  assert.deepEqual(problems(good), []);
  let wrong = 0;
  for (let i = 0; i < good.length; i++) {
    for (const text of [good.slice(0, i), good.slice(0, i) + good.slice(i + 1), `${good.slice(0, i)}"${good.slice(i)}`]) {
      const found = problems(text);
      wrong += found.length;
      assert.doesNotMatch(JSON.stringify(found), secret);
    }
  }
  assert.ok(wrong > good.length);
  for (const text of ['{ "tajne pole": 1 }', file(['{ "id": "Tajna Firma", "question": "x", "must": ["y"], "source": "z" }']), file([NORMAL], '"mode": "tajny",')]) {
    assert.ok(problems(text).length);
    assert.doesNotMatch(JSON.stringify(problems(text)), secret);
  }
});

test('the reader takes and refuses the same texts as JSON.parse', () => {
  const right = ['{}', '[]', ' [1, -2.5e3, 0, true, false, null, "a\\"\\u00e1\\n"] ', '{"a":{"b":[{}]},"":""}', '"x"', '\r\n[\t1 ]\n', '{"__proto__":{"a":1}}'];
  const wrong = ['', ' ', '{', '[1,]', '{"a":1,}', '{a:1}', "['a']", '[01]', '[1 2]', '[] []', '"a\nb"', '"\\x"', '[1.]', '[+1]', 'nul', 'nullx', '{"a" 1}', '{"a":}', '{1:1}', '[}', '\u00a0[]'];
  for (const text of right) assert.deepEqual(plain(parseWithLines(text)), JSON.parse(text), text);
  for (const text of wrong) { assert.throws(() => JSON.parse(text)); assert.throws(() => parseWithLines(text), JsonLineError, text); }
  assert.throws(() => parseWithLines('['.repeat(50000)), JsonLineError, 'deep nesting is a problem of the file, not a crash');
  assert.equal(parseWithLines(`"${'a'.repeat(4_000_000)}"`).value.length, 4_000_000);
});
