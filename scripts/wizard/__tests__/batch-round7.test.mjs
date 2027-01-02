// T100h (#1184), the third review of #1204: numbers and documents behind a whole Polish account, a Polish telephone between a number and a date. Each rule also runs on a MUTANT without it. All data are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guarded } from './batch-harness.mjs';
import { findPeople, smallWords } from '#core/intake/batch/people.mjs';

const S = 'batch/shapes.mjs', R = 'batch/phones.mjs', P = 'batch/people.mjs';
const enc = new TextEncoder();
const sent = async (line, m) => m.prepareBatch([{ ...await m.readFile({ name: 'a.txt', bytes: enc.encode(line) }, {}), key: 'f0' }], 'cs').found[0].map((cells) => cells.map((pieces) => pieces.map((p) => (typeof p === 'string' ? p : '█')).join('')).join(' · ')).join('|');
const check = (name, cases, ...cuts) => test(name, () => guarded(async (m) => { for (const [line, out] of Object.entries(cases)) assert.equal(await sent(line, m), out, line); }, ...cuts));
const ACCOUNT = '52109010140000074666955509';

check('a number or a document behind a whole Polish account', {
  [`Konto ${ACCOUNT}, 22-831-77-02`]: 'Konto █, █', [`Konto ${ACCOUNT}, 123-456-78-90`]: 'Konto █, █', [`Konto ${ACCOUNT}, 831 77 02`]: 'Konto █, █', [`Konto ${ACCOUNT}, dowód ABC123456`]: 'Konto █, dowód █',
  'Konto 52 1090 1014 0000 0746 6695 5509 831 77 02': 'Konto █ █', [`Konto ${ACCOUNT}, 22-831-77-02, ${ACCOUNT}`]: 'Konto █, █, █', [`Konto ${ACCOUNT}, 831 77 02, 603 123 456, ABC 123456`]: 'Konto █, █, █, █', [`Konto ${ACCOUNT}, NIP 575-521-62-98 200-362-52-40`]: 'Konto █, █',
}, [S, '=== 26, isBare', '=== 260, isBare'], [S, 's.to < end && hidesAll', 'hidesAll']);
check('nor behind a telephone without its sign', { 'Mobil 420.603.123.456, 831 77 02': 'Mobil █, █', 'Telefon 420.603.123.456, 22-831-77-02': 'Telefon █, █', 'Telefon 420.603.123.456, 2026-05-12, 5 ks': 'Telefon █, 2026-05-12, 5 ks' }, [S, '/^42[01][ .-]?\\d/.test(cell', '/^x42[01][ .-]?\\d/.test(cell']);
check('but no date, price or number of an order', {
  [`Konto ${ACCOUNT}, 2026-05-12, 12 500 zł, zam. 2026-0147`]: 'Konto █, 2026-05-12, 12 500 zł, zam. 2026-0147', [`Konto ${ACCOUNT}, 12 500 korun`]: 'Konto █, 12 500 korun', [`Konto ${ACCOUNT}, 12 250,00 zł`]: 'Konto █, 12 250,00 zł', [`Konto ${ACCOUNT}, 12.500,00, 5 ks`]: 'Konto █, 12.500,00, 5 ks',
}, [S, 'if (!ORDER.test(m[0])) ', ''], [S, '(?![ ./-]?\\d|,\\d{1,2}(?!\\d)|${PAID_IN})\\p{Lu}?', '(?![ ./-]?\\d|${PAID_IN})\\p{Lu}?'], [S, '(?![ ./-]?\\d|,\\d{1,2}(?!\\d)|${PAID_IN})\\p{Lu}?', '(?![ ./-]?\\d|,\\d{1,2}(?!\\d))\\p{Lu}?']);
check('behind a label both of them hide the whole value, whatever it is written like', {
  [`Konto: ${ACCOUNT}, 2026-05-12, 1234`]: 'Konto: █', [`Konto: ${ACCOUNT}, dowód ABC123456, 831–77–02`]: 'Konto: █', 'Mobil: ABC123456 420.603.123.456': 'Mobil: █', 'Mobil: pan Novák 831 77 02, 420.603.123.456': 'Mobil: █', 'Mobil: 420.603.123.456, 831–77–02': 'Mobil: █', 'Telefon: ABC564019, 420 678 090 913 246-215-49-77': 'Telefon: █', [`Konto\t${ACCOUNT}, 1234`]: 'Konto · █', 'Mobil: 420.603.123.456 850 Kč': 'Mobil: █ 850 Kč', 'Konto: 55592509954618376221853068; 812 06 12 44 541 Kč': 'Konto: █ 541 Kč',
}, [P, 'if (!own.some((s) => hidesAll(s, cell))) return all;', 'return all;'], [S, '=== 26, isBare', '=== 260, isBare'], [S, '/^42[01][ .-]?\\d/.test(cell', '/^42[01]\\./.test(cell'], [P, 'if (s.from >= from && s.from < to) to = Math.max(to, s.to);', '']);
check('also when it is written with hyphens', { 'Telefon\t420-604-111-222, 816-09-88-183': 'Telefon · █', 'Mobil\t420-603-123-456, 1234': 'Mobil · █', 'Mobil: ABC123456 420-603-123-456': 'Mobil: █' }, [S, '/^42[01][ .-]?\\d/.test(cell', '/^42[01][ .]?\\d/.test(cell']);
check('counts beside a long number stay', { 'EAN 8594001234567, 120 50 20': 'EAN █, 120 50 20', 'IČO 12345678 120 50 20': 'IČO █ 120 50 20' }, [S, "(m.groups.town ? NEED_DIGITS.has(s.kind) : s.kind === 'phone' || (s.kind === 'id' && digits(cell.slice(s.from, s.to)) === 9))", 'NEED_DIGITS.has(s.kind)']);
check('and a price with its sign in front', { '420 607 139 934, € 397.62, 5 ks': '█, € 397.62, 5 ks' }, [S, '(?<![\\p{L}\\p{N}]|[€$£] ?)(?:\\p{Lu}{1,3}[ -]?)?', '(?<![\\p{L}\\p{N}])(?:\\p{Lu}{1,3}[ -]?)?']);
check('a telephone without the code of its town beside another one', { 'Tel. 603123456; 727 95 29 12.5.2026': 'Tel. █; █ 12.5.2026', 'Tel. 420 603 123 456 831 77 02': 'Tel. █ █', '120 50 20 12.5.2026': '120 50 20 12.5.2026', '120 50 20': '120 50 20' }, [S, '(?<town>[1-9]\\d )?[1-9]', '(?<town>[1-9]\\d )[1-9]'], [S, '(m.groups.town || /^ \\d{1,2}(?:\\/|\\. )/.test(cell.slice(m.index + m[0].length)))', 'true']);
check('a Polish telephone behind a number and in front of a date', {
  'IČO: 56726057 22 592 77 60 12/05/2026': 'IČO: █ █ 12/05/2026', 'PESEL: 33155524166 22 293 60 13 12. 5. 2026': 'PESEL: █ █ 12. 5. 2026',
}, [S, '(?<![\\p{L}\\d.,/+-])(?<town>', '(?<![\\p{L}\\d.,/+-]|\\d )(?<town>']);
check('behind a sort code alone the number of an order may be its account', { 'Účet: 15-90-68 5 ks, 2026-0229': 'Účet: █ 5 ks, █' }, [S, 'digits(cell.slice(s.from, s.to)) > 13 && ORDER', 'ORDER']);
check('two things that stay, one behind another, are no account', { 'Sort code: 25-44-10 1,250.00 2026-05-12': 'Sort code: █ 1,250.00 2026-05-12', 'Účet: 69-54-50 20602007 397 ks 2026-05-12': 'Účet: █ 397 ks 2026-05-12' }, [S, '(?!${STAYS}|${AMOUNT}${PAID_IN})(?=', '(?!${AMOUNT}${PAID_IN})(?=']);
check('two Polish telephones in front of one more number are no counts', { '75 160 48 00 79 674 93 87/603 790 259': '█ █/█', '79 211 53 88 40 583 90 03, 603 811 199': '█ █, █' }, [R, '(?!\\d| \\d| ?[/,;(-] ?\\+?\\d{3})/', '(?!\\d)/']);
check('the number of a row behind the word stays', { 'Konto: 3. 603 760 975': 'Konto: 3. █', 'NIP: - 6. 603 717 545': 'NIP: - 6. █' }, [P, '(?<=[\\d ])$/u', '$/u']);

/** How many digits of the numbers main (7680b7a) left to be seen in each of the random texts below, 9 = nine and more. Made by the same generator; never raise a digit here. */
const MAIN = [
  '9929928299990920299999099992299999922999929999029909092292990009222929909909022992990999099222922990999299099999999829999099200227099922900092292999922999922220699299090909992999929992999999999992999922992299029292292922999999999299999999922999902022',
  '9999929299990990992929292999999299999999299099292999099999999299999909990999990909029992299999999992929990909909990998929920999999999929999290920029992999999994900029999299999299029999022999992992992992299220029099999202999999099902299999099999929922',
  '9299999299999990222999299992299029990990929299622992999299990999299922999909999299922990922922202999999920999999092990920999902992799990999229299990929990999909999992298999029299999999929099909690999929992299990929909909069999929909090929999929299999',
  '0292002920999909990992999092999999202999099902999992999299292022229999999099099299999922999299999999999999229909992292292962002999990299999929299299299920902922299992909222229969092902999999292999929029920029929299000999999999992299229999999999999999',
  '2099900992097999929299929990099999999299090999229929999992992990902992999969999979292999999999290920099999299990290229999929999969099900999999999299299029999999099299999992299099692999929299299999999999999999999999999229229999299299992099929229999929',
  '2609999090982299902999990999999999999999090009699699999229999299099999999099992999992969979999999999290922292999999922089929990929999996999299999999092902929999990229092940999999922969979999099909992020999009999999999499920900099222990999099299299999',
  '2999992990999929026929099999929920929929990022979929999992922999999290999229929229999099999992999099099999999099990909998909099999929229099902292929092999990999699099992999909909299992992600999992999999909229299999999969992902999829899999999999229229',
  '9929992999299898929290099229292099099999999999999996929999299299922299999969692299992209029999999929299929999299922999999999999929999929990929969699999969299090099929999999299292909999099902222299999900929092792890920922999092990299209292909920999200',
  '9099902992999999999999999999999999999929999929999992992002999299948292992999992209999999099992929999990992229200096999909622990999990999909029290999999999292999099929902099900999929992999999999909929090922092999999999299999699990929999099929999299290',
  '9929992229092992290299992929900900299999990992992692299092999999929992999299902999299029099099999022902999999999299999929999099292929902929999829999222999292209229299629992992299992999099992999990999299929999299992999990929992999999909999999969299922',
  '9999290992929999626908999299909929929969999029990299909929222209929092999299929999999099229999990999999992999999998929299909299999999992202022999992992299999299999229099990999999909929909929229429999999999999099999999299229992229999229029929290999999',
  '0999999909909099972999999999929922999029299999999929920990099929999299292992992292990929999928999999999999420999290902049099999999099999922999299999929999999929099299990909922999299229098990999299299992997229999990229999999992290990909969292922999992',
].join('');
let seed = 1184;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)], fill = (shape) => shape.replace(/n/g, () => Math.floor(rnd() * 10)).replace(/d/g, () => 1 + Math.floor(rnd() * 9)); // n = any digit, d = no zero
const POLISH = ['dn nnnn nnnn nnnn nnnn nnnn nnnn', 'dnnnnnnnnnnnnnnnnnnnnnnnnn'], TOWN = ['22 dnn nn nn', 'dn dnn nn nn'];
const BEHIND = [...TOWN, '22-dnn-nn-nn', 'dnn-nnn-nn-nn', 'dnn nn nn', 'dnnnnnnnn', '6dd dnn dnn', '+48 6dd dnn dnn', 'ABC dnnnnn', 'ABCdnnnnn', 'dnnnnnnnnnn'], ENDS = ['', '', ' 2026-05-12', ', 12/05/2026', ' 12. 5. 2026', ', dnn zł', ' dn dnn zł'];
/** An account and what stands behind it, or a number, a telephone and a date -> `[text, own]`; `own` = "1" where a sign belongs to a number. */
function randomText() {
  let text = '', own = '';
  const add = (part, mine = '0') => { text += part; own += mine.repeat(part.length); };
  if (rnd() < 0.6) { add(pick(['Konto: ', 'Nr konta: ', 'Numer konta: ', 'Konto '])); add(fill(pick(POLISH)), '1'); for (let i = 1 + Math.floor(rnd() * 2); i > 0; i--) { add(pick([', ', ', ', ' ', ' / ', ', NIP ', ', tel. ', ', dowód '])); add(fill(pick(BEHIND)), '1'); } add(fill(pick(ENDS))); }
  else { add(pick(['IČO: ', 'PESEL: ', 'NIP: ', 'REGON '])); add(fill(pick(['dnnnnnnn', 'dnnnnnnnnnn', 'dnn-nnn-nn-nn', 'dnnnnnnnn'])), '1'); add(pick([' ', ' ', ', ', ' - '])); add(fill(pick(TOWN)), '1'); add(pick([' 12/05/2026', ' 12. 5. 2026', ' 2026-05-12', ', 12/05/2026'])); }
  return [text, own];
}
/** Digits of the numbers that are left to be seen. */
function left([text, own]) {
  let at = 0, seen = 0;
  for (const piece of findPeople([text], smallWords([[text]])).flat(2)) { const s = typeof piece === 'string' ? piece : ''; for (let i = 0; i < s.length; i++) if (own[at + i] === '1' && /\d/.test(s[i])) seen++; at += s.length || piece.value.length; }
  return seen;
}
test('random invoices: no more of a number is seen than on main', () => {
  const worse = [...MAIN].map((most, i) => { const made = randomText(), now = left(made); return now > +most && most !== '9' ? `${i}: ${made[0]} (${most} -> ${now})` : ''; }).filter(Boolean);
  assert.equal(MAIN.length, 3000);
  assert.deepEqual(worse, []);
});
