// core/evals/grade.mjs — T25a (#1150): is one answer good? Fixed rules only, no AI as a judge, no network. Limit: the rules look for text, they do not understand it
// ("not 24 months" holds "24 months"). Tried on saved answers only, not verified live with a model.
export const GRADES = Object.freeze({ good: 'good', bad: 'bad', unmeasured: 'unmeasured' });

/** One spelling for the comparison: letter case, every kind of space (also the no-break one), the decimal comma, composed accents. Nothing smarter. */
export const normalize = (text) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim().replace(/(?<=\d),(?=\d)/g, '.');

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Numbers in one spelling: a space between thousands goes away ("1 250" = "1250") and a dash or a hyphen of any kind right before a number (or its currency) is one minus. Not used for `source`: a name is not a number.
 *  Limits: "1.250", "24,00" and "**24**" stay as they are (write more spellings in `must`), and two numbers side by side look like one ("room 1 250 CZK", "+420 777 123 456"). */
const normalizeNumbers = (text) => normalize(text).replace(/\u2212|[\u2010\u2011\u2013\uFF0D](?=(?:\p{Sc} ?)?\d)/gu, '-').replace(/(?<!\d|\d\.)\d{1,3}(?: \d{3})+(?!\d)/g, (number) => number.replaceAll(' ', ''));

// A dash right before a number or its currency is a minus only where a number can start: at the start of the text, after a space or one of `( [ { : = < > ≤ ≥ ≈ ~ / | , ;`,
// with an opening quote or bold mark in between ("**-5 °C**"), or after a currency that no amount stands before ("$-5"). After anything else it is a range or a hyphen
// ("3-5 days", "10 m²-25 m²", "9 a.m.-5 p.m.", "**3**-5", "3 €-5 €", "covid-19"). The counts have a limit so that a long run of stars stays fast.
const OPENING = '[*_`"\'„“”‚‘’«»‹›]{0,8}';
const AMOUNT = '\\d(?:[.,][-–—]{1,2}|[^\\d\\s:;,/=(]{0,8}) ?\\*{0,3}(?:\\p{L}{1,20}\\.? ?)?';
const MINUS_START = `(?<=(?:^|[\\s(\\[{:=<>≤≥≈~/|,;])${OPENING}|(?<!${AMOUNT})\\p{Sc}\\*{0,3})`;
const MINUS = `${MINUS_START}-(?:\\p{Sc} ?)?`;

/** Is `part` in `text`? A number must be the whole number: "24" is not in "124", "24.5", "3.24", "24 000", "-24" or "-$24". Endings of words are free ("month" is in "months"). */
export function contains(text, part) {
  const p = normalizeNumbers(part);
  const before = /^\d/.test(p) ? `(?<!\\d|\\d\\.|${MINUS})` : /^\p{Sc} ?\d/u.test(p) ? `(?<!${MINUS_START}-)` : /^-(?:\p{Sc} ?)?\d/u.test(p) ? MINUS_START : '';
  const after = /\d$/.test(p) ? '(?!\\.?\\d)' : '';
  return new RegExp(before + escaped(p) + after, 'u').test(normalizeNumbers(text));
}

/** The three checks by name, so that a test (and later the server) can tell which one failed. */
export const CHECKS = Object.freeze({
  must: (question, { answer }) => question.must.some((spelling) => contains(answer, spelling)),
  source: (question, { source }) => source !== undefined && normalize(source) === normalize(question.source),
  unknown: (_question, { answer }, phrases) => phrases.some((phrase) => contains(answer, phrase)),
});

/** @returns {'good'|'bad'|'unmeasured'} no record or no `answer` in it = unmeasured; an empty answer is an answer, and a bad one */
export function grade(question, record, phrases = []) {
  if (typeof record?.answer !== 'string') return GRADES.unmeasured;
  const checks = question.unknown ? ['unknown'] : ['must', 'source'];
  return checks.every((name) => CHECKS[name](question, record, phrases)) ? GRADES.good : GRADES.bad;
}
