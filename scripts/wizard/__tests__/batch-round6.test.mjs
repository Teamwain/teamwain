// T100h (#1184), the second review of #1204: a Polish telephone and a Polish account, and what only looks like them. Each rule also runs on a MUTANT without it. All data are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guarded } from './batch-harness.mjs';
import { findPeople, smallWords } from '#core/intake/batch/people.mjs';

const S = 'batch/shapes.mjs', R = 'batch/phones.mjs', P = 'batch/people.mjs';
const enc = new TextEncoder();
const sent = async (line, m) => m.prepareBatch([{ ...await m.readFile({ name: 'a.txt', bytes: enc.encode(line) }, {}), key: 'f0' }], 'cs').found[0].map((cells) => cells.map((pieces) => pieces.map((p) => (typeof p === 'string' ? p : '█')).join('')).join(' · ')).join('|');
const check = (name, cases, ...cuts) => test(name, () => guarded(async (m) => { for (const [line, out] of Object.entries(cases)) assert.equal(await sent(line, m), out, line); }, ...cuts));

check('a number in front of the found telephone goes too', { 'NIP: 123-45-67-890 601 234 567': 'NIP: █ █', 'IČO: 12 34 56 78 601 234 567': 'IČO: █ █' }, [P, 'Math.min(...own.map((s) => s.from))', 'cell.length']);
check('also its last two digits', { 'IČO: 78 08 73 36 420-669-451-941': 'IČO: █ █-█' }, [P, "kind === 'id' || kind === 'account' ? /", 'false ? /']);
check('a Polish account', { 'Nr konta: 47 3852 8341 6762 6322 4769 2540 2026-05-12': 'Nr konta: █ 2026-05-12', '47 3852 8341 6762 6322 4769 2540 12 500 Kč': '█ 12 500 Kč', '52109010140000074666955509': '█', '47-3852-8341-6762-6322-4769-2540': '█' }, [S, '\\d{2}([ -]?)\\d{4}(?:\\1\\d{4}){5}(?!\\d)/gu]', 'x\\d{2}([ -]?)\\d{4}(?:\\1\\d{4}){5}(?!\\d)/gu]']);
check('a telephone behind it', { '47 3852 8341 6762 6322 4769 2540/603 123 456': '█/█', 'Konto 77760662760909159513214222/+49 171 3730131': 'Konto █/█' }, [R, '|\\d{2}([ -]?)\\d{4}(?:\\1\\d{4}){5}|', '|']);
check('a Polish telephone beside another number', { '2801234567/0800 12/05/2026 22 507 47 67': '█ 12/05/2026 █', 'Tel. 603 123 456 22 507 47 67': 'Tel. █ █' }, [S, 'of split.matchAll(TOWNS)', 'of []']);
check('and in front of a date', { 'NIP 182-75-40-930 - 22 984 55 92 12/05/2026': 'NIP █ - █ 12/05/2026', 'Recepce 831 77 02 12/05/2026': 'Recepce █ 12/05/2026', 'Recepce 831 77 02 12. 5. 2026': 'Recepce █ 12. 5. 2026', 'Kusy 120 50 20 12.5.2026': 'Kusy 120 50 20 12.5.2026' }, [S, '(m.groups.town || /^ \\d{1,2}(?:\\/|\\. )/.test(cell.slice(m.index + m[0].length)))', 'false'], [S, '(?:\\/|\\. )/.test', '\\//.test'], [S, '(m.groups.town || /^ \\d{1,2}(?:\\/|\\. )/.test(cell.slice(m.index + m[0].length)))', 'm.groups.town']);
check('behind the word for a telephone, more of them and with the code of Poland', { 'Tel. 22 507 47 67 22 507 47 68': 'Tel. █', 'volat 22 507 47 67': 'volat █', 'Tel. 48 674 802 455 850,-': 'Tel. █ 850,-' }, [S, '(?:48 [4-9]\\d{2} \\d{3} \\d{3}|${TOWN}', '(?:x|x${TOWN}']);
check('no price begins in the middle of it', { 'Tel. 48 674 802 455 850 Kč': 'Tel. █ 850 Kč' }, [S, 'if (/^48 [4-9]', 'if (/^x48 [4-9]']);
check('counts in a table are no telephones', { '10 200 25 10 20 300 15 10': '10 200 25 10 20 300 15 10', '10 200 25 10 2 500,00 zł': '10 200 25 10 2 500,00 zł' }, [R, '!COUNTS.test(cell.slice(m.index)) && ', '']);
check('nor behind the number of an order', { '20260147 10 200 25 10': '20260147 10 200 25 10' }, [R, 'if (/^\\d{8}$/.test(text) && COUNT', 'if (false && COUNT']);
check('nor behind an order in words', { 'Obj. 45 123 45 67': 'Obj. 45 123 45 67', 'Nr kat. 22 507 47 67': 'Nr kat. 22 507 47 67' }, [S, '(?<=^[\\s(]*)${TOWN}', '${TOWN}']);
check('the number of an order behind a whole account', { 'Účet: 20-15-85 55633783, 2026-05-12, 2026-0147': 'Účet: █, 2026-05-12, 2026-0147', 'Účet: 20-15-85 55633783 12/05/2026 19817030': 'Účet: █ 12/05/2026 █' }, [S, 'ORDER.test(more.groups.v)', 'false'], [S, 'ORDER.test(more.groups.v)', 'true']);
check('a date behind the slash of a price', { 'Cena 673,73 €/08.08.2026': 'Cena 673,73 €/08.08.2026' }, [S, 'of split.matchAll(DATE)', 'of cell.matchAll(DATE)']);
check('a date or more things between a sort code and its account', { 'Sort code: 40-11-22 2026-05-12 12345678': 'Sort code: █ 2026-05-12 █', 'Účet: 40-11-22 678,- 12/05/2026 12345678': 'Účet: █ 678,- 12/05/2026 █' }, [S, '|\\d{4}-\\d\\d-\\d\\d|\\d{1,3}(?:,', '|\\d{1,3}(?:,'], [S, '^(?:[ ,;|/–-]{0,3}${STAYS})+', '^(?:[ ,;|/–-]{0,3}${STAYS})']);
test('thousands of prices in one cell are read in a moment', () => guarded(async (m) => {
  const doc = await m.readFile({ name: 'a.txt', bytes: enc.encode('x') }, {}), time = (line) => { let best = Infinity; for (let i = 0; i < 4; i++) { const t = performance.now(); m.prepareBatch([{ ...doc, key: 'f0', lines: [line] }], 'cs'); best = Math.min(best, performance.now() - t); } return best; };
  const prices = time('123 456 korun '.repeat(9000)), words = time('stodvacet tisíc '.repeat(9000)); // about 140 and 40 ms; without the rule 1200
  assert.ok(prices < 10 * words + 60, `${prices} ms, words ${words} ms`);
}, [S, 'if (digits(front.slice(front.search(SINCE_PRICE))) < 5) continue;', '']));

/** How many digits of the numbers main (5ecc613) left to be seen in each of the random texts below, 9 = nine and more. Made by the same generator; never raise a digit here. */
const MAIN = [
  '9009090000009099902099099929900099099000000009090000990990009099999090909800099000090909009002090000999999999990090990700990000099090299990909090900990990990999009990099902099009900990009999080999900070000000099999009000909908090000099099090990990000',
  '9990999993999000990909099890020000000999099990099990009099909999099000909200099090909029009090090909800090000000000009099090000099990699009999909999990099009009900900999090900000209090000799000009900090990909090090090900009099000900090090080009990000',
  '9990909009099902090000090090209098000009900090990990090800030990090002000999897009900090998090009990098092909909090999909009200099909060900990090909900099900099099000000009990900999000000090990999900000090000990090099990000900200009000909092900008909',
  '9009009009999090089990909090090900979900990999900909998000099090009009999900099000990090900000090099900009999099090909009909900900099709000088009090990090000000009990000999990900909009009908090809000790089020800020090990999092000990099908980900090909',
  '2009009099000000900002999699900090990009900000099090900009799090009900000999009900000900099900000090290020999900000099908909909220992900909909909099099900000090890900800900990090099009099939909090099909000992090090009900202000090900089990000090909009',
  '0999990909099090099099000090090909099000990099900897999009990909000090000009909999000099009009090000902900800909902090900000000929009300090008000002090090990000090009900907009090900900900900909900209900900090000999909099999298070890907000990999099909',
  '0009099098899999900090909099099008900990999920096099000098999009909900970900000990000900099809499909990020090090090090909009990000900099909909099000000909009000909999900009890909009900000099000000900080000900090009990000399000909909009000009090990900',
  '9092900099990990009090990009990090990000099090000999002800000999990900090909990099002090000999000092090099909000809999999099990900080090099000000099200099900909909999990980000090090003990390009999209990029090009990929990990400990900229098009979909909',
  '0009000099909000290090008929099090009200800209009900990990000999909299000009009909909990000900990900090099900990990999009290960009099990790200000990090999990900090000000690990909909000009909990000409009090289099090030900900909009090079090090900099209',
  '0099009009799929990008099090090000909904990090809000009990990099009009099000909209907909009999900090900900999900929009990099080009290990909002900999990090909990000009000000009000902008090000950090099990009900000099908009000999090909890990999989009999',
  '0999009099027099990900000008902099909000009099099900909900990908000000200909020090000990009990009000999092909000000999000090090000900900292998099090490900090909009008999009099000009090200900009099000990890909909099090000090090090090090900999090099090',
  '0090009009000000020989999900099998099000990029999090000090000000990229990909009000000900009090008000009902909990990400709000000099990009099900092070990990999090000899929000909990999090999000900900909000009008990090909938000000990902000990929909902090',
].join('');
let seed = 1207;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (list) => list[Math.floor(rnd() * list.length)], fill = (shape) => shape.replace(/n/g, () => Math.floor(rnd() * 10)).replace(/d/g, () => 1 + Math.floor(rnd() * 9)); // n = any digit, d = no zero
const PHONES = ['6dd dnn dnn', '+420 7dd dnn dnn', '6ddnnnnnn', '7dd-nnn-nnn', '0664 nnn nn nn', '+49 171 dnnnnnn', '22 dnn nn nn'], POLISH = ['dn nnnn nnnn nnnn nnnn nnnn nnnn', 'dnnnnnnnnnnnnnnnnnnnnnnnnn'];
const OWN = [[['NIP: ', 'NIP '], ['ddd-dnn-nn-nn', 'ddd-nn-nn-nnn', 'dddnnnnnnn']], [['IČO: ', 'IČO '], ['dnnnnnnn', 'dn nn nn nn']], [['Konto: ', 'Nr konta: ', 'Účet: ', ''], POLISH], [['Tel. ', 'volat '], PHONES]];
const PLAIN = [() => `${pick(['Obj. ', 'Nr kat. ', 'zakázka '])}${fill('dd dnn dn dn')}`, () => `${fill('d0 d00 dn dn')} ${fill('d dnn,nn')} zł`, () => `${fill('d0 d00 dn dn')} ${fill('d0 d00 dn dn')}`, () => `Obj. 2026-${fill('0dnn')}, ${fill('dnn')} Kč`];
/** A number behind its word, up to two more behind it, a date or a price at the end -> `[text, own]`; `own` = "1" where a sign belongs to a number. */
function randomText() {
  let text = '', own = '';
  const add = (part, mine = '0') => { text += part; own += mine.repeat(part.length); }, [words, shapes] = pick(OWN);
  add(pick(words)); add(fill(pick(shapes)), '1');
  for (let i = Math.floor(rnd() * 3); i > 0; i--) { add(pick([' ', ' ', ', ', '/', ' - '])); add(fill(pick(rnd() < 0.8 ? PHONES : POLISH)), '1'); }
  if (rnd() < 0.5) add(pick([' ', ', ']) + pick(['2026-05-12', '12/05/2026', '12. 5. 2026', fill('dnn Kč'), fill('dn dnn Kč'), fill('dnn,-')]));
  return [text, own];
}
const pieces = (text) => findPeople([text], smallWords([[text]])).flat(2);
/** Digits of the numbers that are left to be seen. */
function left([text, own]) {
  let at = 0, seen = 0;
  for (const piece of pieces(text)) { const s = typeof piece === 'string' ? piece : ''; for (let i = 0; i < s.length; i++) if (own[at + i] === '1' && /\d/.test(s[i])) seen++; at += s.length || piece.value.length; }
  return seen;
}
test('random invoices: no more of a number is seen than on main', () => {
  const worse = [...MAIN].map((most, i) => { const made = randomText(), now = left(made); return now > +most && most !== '9' ? `${i}: ${made[0]} (${most} -> ${now})` : ''; }).filter(Boolean);
  assert.equal(MAIN.length, 3000);
  assert.deepEqual(worse, []);
});
test('random orders and rows of a table stay whole', () => { for (let i = 0; i < 1000; i++) { const text = pick(PLAIN)(); assert.deepEqual(pieces(text), [text]); } });
