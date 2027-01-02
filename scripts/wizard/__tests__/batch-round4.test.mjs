// T100h (#1184): the shapes of numbers and names left over from the reviews of #1134, each also on a MUTANT without its rule. All data are made up.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { batch, guarded } from './batch-harness.mjs';
import { findPeople, smallWords } from '#core/intake/batch/people.mjs';

const S = 'batch/shapes.mjs', R = 'batch/phones.mjs', P = 'batch/people.mjs', V = 'batch/vocabulary.mjs';
/** The line as it goes on, a hidden thing is "█". */
const sent = async (line, m) => (await batch([['a.txt', line]], m)).prepared.found[0].map((cells) => cells.map((pieces) => pieces.map((p) => (typeof p === 'string' ? p : '█')).join('')).join(' · ')).join('|');
const all = (cases) => async (m) => { for (const [line, out] of Object.entries(cases)) assert.equal(await sent(line, m), out, line); };
const check = (name, cases, ...cuts) => test(name, () => guarded(all(cases), ...cuts));

describe('numbers behind a telephone', () => {
  check('a second telephone in brackets', { '+420 603 123 456 (604 111 222)': '█ (█)', '00420 603 123 456 (604 111 222)': '█ (█)', '+49 171 2345678 (0664 123 45 67)': '█ (█' },
    [R, '| ?\\(|', '|']);
  check('an account or a personal number', { '603 123 456/2801234567/0800': '█/█', '603 123 456/840216/6564': '█/█', '603 123 456/840216/656': '█/█', '+420 603 123 456/19-2000145399/0800': '█/█', '603 123 456/2801234567/0800/603 111 222': '█/█/█' },
    [R, 'for (let m; (m = accountBehind(cell, to)); )', 'for (let m; (m = null); )']);
  check('nor behind a number of a company', { 'IČO 613318055/0748 1140848/0246 152 70 43': 'IČO █/█/█' }, [R, '(?!\\d| \\d(?!\\d*-))', '']);
  check('a number with a sign of its own behind a space', { '79 992 44 40/0905 959 268 420-359-775-814': '█/█ █' }, [R, '|([.-])\\d{3}\\2\\d{3}\\2\\d{3}(?!\\d))|^-', ')|^-']);
  check('an account behind a space', { '603 123 456 2801234567/0800': '█ █', '20 ks, 420 671 516 209 000026-7219124119/0300': '20 ks, █ █' }, [R, '(?: ?\\/ ?|-| \\(?(?=\\d+-|\\d+\\/\\d+(?!\\d| \\d(?!\\d*-))))(?!', '(?: ?\\/ ?|-)(?!']);
  check('an account behind an account', { '2801234567/0200/000026-6782759127/0900': '█/█', '2801234567/0200 000026-6782759127/0900': '█ █', '2801234567/0800/19-2000145399/0100': '█/█' }, [R, ' || accountBehind(cell, m.index + n)', '']);
  check('two more telephones there are no account', { '603 123 456/375691219/0951 241 838': '█/█/█', '0664 123 45 67/065-127580/0157 8942634': '█/█/█' }, [R, '(?!(?:[2-9]\\d{8}|0\\d{2,3}-\\d{6,8})\\/0\\d{3} \\d{3})', '']);
  check('the bank stands in front of the bracket', { '777 123456/0800 (603 123 456)': '█/█ (█)', '777 123456/0800 (0664 123 45 67)': '█/█ (█', '063-692709/0800 (603 123 456)': '█/█ (█)' }, [R, 'LONG.exec(toBracket(text.slice(0, 40)))', 'LONG.exec(text.slice(0, 40))']);
  check('a group of three is left behind any sign', { '223 469055/0300/784-291-803': '█/█/█', '015 78632880/0136/794.502.964': '█/█/█' }, [R, 'const TORN = /^([ .-])', 'const TORN = /^( )']);
  check('the end of "020-816904" is left behind it', { '98584620/0600/743 268 736 020-816904': '█/█ █' }, [R, '|^-\\d{6}(?!\\d)/;', '/;']);
  check('a telephone behind a personal number of nine digits', { '814173/600/0309 763 11 87': '█/█' }, [R, '|\\d{6}\\/\\d{3}(?! \\d{3} \\d{3})|\\d{8,10})', '|\\d{8,10})']);
  check('the front of an account is no end of a telephone', { 'volat 420 338 990 778 000029-5965361402/0800': 'volat █ █' }, [R, ' || accountBehind(cell, from + e)) ?? may[0]', ') ?? may[0]']);
  check('Slovak banks', { 'Účet: 000019-2000145399/0900 (0905 123 456)': 'Účet: █ (█', 'Účet: 000019-2000145399/0200 (0905 123 456)': 'Účet: █ (█' }, [R, '| ?\\(|', '|']);
  check('behind a bank an amount stays', { 'Účet 2801234567/0800 (12 500)': 'Účet █ (12 500)' }, [R, 'BANK.test(', 'false && BANK.test(']);
  check('five pairs are a whole telephone', { '01 23 45 67 89 603 123 456': '█ █', 'Fax 01-23-45-67-89, 603 123 456 850 Kč': 'Fax █, █ 850 Kč' }, [R, 'if (pairs) return [pairs[0].length];', 'if (pairs) return [];'], [R, 'if (pairs) return [pairs[0].length];', 'if (pairs) return [long.length];']);
});

describe('a label or a price beside a number', () => {
  check('"Acc:"', { 'Sort code: 20-15-85 Acc: 55633783': 'Sort code: █ █: █' }, [S, '|acct|acc|', '|acct|']);
  check('behind a sort code an amount, a date and a count stay', { 'Sort code: 20-15-85 1,250.00 GBP': 'Sort code: █ 1,250.00 GBP', 'Sort code: 20-15-85 55633783 1,250.00 GBP': 'Sort code: █ 1,250.00 GBP' }, [S, '|\\d{1,3}(?:,\\d{3})+\\.\\d\\d(?!\\d)', '']);
  check('a date', { 'Sort code: 20-15-85 12/05/2026': 'Sort code: █ 12/05/2026', 'Sort code: 20-15-85 55633783 12/05/2026': 'Sort code: █ 12/05/2026' }, [S, '|\\d{1,2}/\\d{1,2}/(?:19|20)\\d\\d(?!\\d)|', '|']);
  check('a count, but no piece of an account', { 'Sort code: 20-15-85 2 pcs': 'Sort code: █ 2 pcs', 'Sort code: 20-15-85 55633783 2 pcs': 'Sort code: █ 2 pcs', 'Sort code: 20-15-85 556 337 83 pcs': 'Sort code: █ pcs' },
    [S, '(?:pcs|ks|kus[yů]?|stk|stück)(?![\\p{L}\\p{N}]))`', '(?:xx)(?![\\p{L}\\p{N}]))`'], [S, '|(?:\\d[ ,;|/–-]{0,3}){13})', '|(?:\\d[ ,;|/–-]{0,3}){9})']);
  check('"850,-" and "850 korun"', { '603 123 456 850,-': '█ 850,-', 'Tel. 603 123 456 12 850,-': 'Tel. █ 12 850,-', '603 123 456 850 korun': '█ 850 korun', 'Tel. +420 603 123 456 850 korun': 'Tel. █ 850 korun', '601 111 222 korun': '█ korun' },
    [S, '\\d])| ?,-)`;', '\\d]))`;'], [S, '| ?korun[ay]?(?![\\p{L}\\d])', '']);
  check('a price in front of it', { '849 CZK/501 615 045': '849 CZK/█', '849 €/501 615 045': '849 €/█', '849,-/+420 501 615 045': '849,-/█' }, [S, "cell.replace(PRICE_SLASH, ';')", 'cell']);
  check('a price behind its slash', { 'tel. 0664 5984212/4642 Kč': 'tel. █/4642 Kč', '777 123456/4642 Kč': '█/4642 Kč', '777 123456/0800 Kč': '777 █ Kč' }, [S, "&& !(rest[0] !== '0' && PHONE_SLASH.test(number))", ''], [S, "!(rest[0] !== '0' && ", '!(']);
  check('a price behind the slash of an account', { '840216/6564/9787 €': '█/9787 €' }, [S, 'if (glued && BANKED.test(number)) return false;', '']);
  check('nobody pays that much', { '372101/292 420 232 701 100 167 CZK': '█ █ 167 CZK', 'Účet: 20-15-85 55633783/00420 603 123 456 850,-': 'Účet: █ 850,-' }, [S, " && digits(text.slice(at).replace(/,\\d+/, '')) < 10)", ')']);
  check('a label stuck to a number', { 'Tel.0171 2345678/0136 726 06 70': 'Tel.█/█', 'Tel.777 123456/0800/0171 2345678': 'Tel.█/█/█', '5-777 123456/0800/0171 2345678': '5-777 █/█', '1.777 123456/0800/0171 2345678': '1.777 █/█', '1.250 300 400 604 111 222': '1.250 300 400 █' }, [R, '/(?:(?<![\\p{L}\\p{N},/+-])(?<!(?<!\\p{L})\\.)', '/(?:(?<![\\p{L}\\p{N},/+.-])'], [R, 'STARTS = /(?<![\\p{L}\\p{N},/+-])(?<!(?<!\\p{L})\\.)', 'STARTS = /(?<![\\p{L}\\p{N},/+-])']);
});

describe('other shapes', () => {
  check('the code of a country without its plus', { '420-604-111-222': '█', '420.603.123.456': '█', 'Tel. 420.603.123.456': 'Tel. █', '420.603.123.456 Kč': '420.603.123.456 Kč' }, [S, '`42[01]([ .-])', '`43[01]([ .-])']);
  check('a Polish telephone', { '22 507 47 67': '█' }, [S, '(?<=^[\\s(]*)${TOWN}', '(?<=^[\\s(]*)x${TOWN}']);
  check('a Polish telephone in a row', { '12 507 47 67/22 507 47 68': '█/█', '603 123 456/22 507 47 67': '█/█' }, [R, '/^(?:[1-9]\\d \\d{3} ', '/^(?:x\\d \\d{3} ']);
  check('a Polish telephone in front of a price', { 'Tel. 22 781 29 33 63 176 Kč': 'Tel. █ 63 176 Kč', 'Tel. 0664 123 45 67 777 12 34 56 850 Kč': 'Tel. █ █ 850 Kč', '19 343 29 54 23 679 korun': '19 343 29 54 23 679 korun' }, [S, '!(b.start === a.start + 3 && ', '!(false && '], [S, " && !/\\d ?$/.test(out.slice(0, a.start))", '']);
  check('small letters in a column with a number', { 'Jméno 1\tjan novák': 'Jméno 1 · █', 'Adresa 1\tlipová 12': 'Adresa 1 · █' }, [V, 'const column = isNumbered(text) ?', 'const column = false ?']);
  check('and behind a colon', { 'Jméno 1: jan novák': 'Jméno 1: █' }, [P, ' ?? NUMBERED.exec(cell)', '']);
  check('a size there stays, a number of a customer too', { 'Adresa 1\t120 x 50 mm': 'Adresa 1 · 120 x 50 mm', 'Jméno 1\tJméno 2': 'Jméno 1 · Jméno 2', 'Zákazník č.\t12345': 'Zákazník č. · 12345' }, [P, 'saysWho(label, kind, value) &&', '']);
  test('a column of a table with a number in its heading', () => guarded(async (m) => {
    const { text } = await batch([['a.csv', 'Jméno 1;Kusy\njan novák;5\npetr dvořák;6\n'], ['b.txt', 'stůl si vyzvedne jan novák zítra']], m);
    assert.doesNotMatch(text, /novák/);
  }, [V, 'const column = isNumbered(text) ?', 'const column = false ?']));
  test('two e-mails stuck together', () => guarded(async (m) => assert.doesNotMatch((await batch([['a.txt', 'a.novak@firma.cz_b.maly@firma.cz']], m)).text, /novak|maly|firma/), [S, '(?:\\.[\\p{L}\\p{N}-]+)+)+/gu]', '(?:\\.[\\p{L}\\p{N}-]+)+)/gu]']));
  test('a cell of thousands of digits takes no longer than one with spaces', () => guarded(async (m) => {
    const doc = await m.readFile({ name: 'a.txt', bytes: new TextEncoder().encode('x') }, {}), time = async (line) => { let best = Infinity; for (let i = 0; i < 2; i++) { const t = performance.now(); m.prepareBatch([{ ...doc, key: 'f0', lines: [line] }], 'cs'); best = Math.min(best, performance.now() - t); } return best; };
    const glued = await time(`${'6'.repeat(6000)} Kč`), spaced = await time(`${'603 '.repeat(1500)}Kč`);
    assert.ok(glued < 4 * spaced + 50, `${glued} ms, with spaces ${spaced} ms`);
  }, [S, '(?<![\\p{L}\\p{N}._%+-])(?:[\\p{L}\\p{N}._%+-]+@', '(?:[\\p{L}\\p{N}._%+-]+@']));
});

test('random numbers with a known answer: only the end of the price may be seen', () => {
  let seed = 1184;
  const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (list) => list[Math.floor(rnd() * list.length)], fill = (shape) => shape.replace(/n/g, () => Math.floor(rnd() * 10)).replace(/d/g, () => 1 + Math.floor(rnd() * 9)); // n = any digit, d = no zero
  const PHONES = ['6dd dnn dnn', '+420 7dd dnn dnn', '420-6dd-dnn-dnn', '420.7dd.dnn.dnn', '6dd nnnnnn', '7dd-nnn-nnn', '0dnn dnnnnnn', '0664 nnn nn nn', '+49 171 dnnnnnn', '22 nnn nn nn', '0905 nnn nnn'];
  const ACCOUNTS = ['0100', '0200', '0300', '0600', '0800', '0900', '2010', '5500'].flatMap((bank) => [`dnnnnnnnnn/${bank}`, `dn-dnnnnnnnnn/${bank}`]).concat('dnnnnn/dnnn'), PRICES = ['dnn', 'dnnn', 'd nnn', 'dn nnn', 'dnn nnn', 'd nnn nnn'];
  const number = () => fill(pick(rnd() < 0.7 ? PHONES : ACCOUNTS));
  const cut = [];
  for (let i = 0; i < 6000; i++) {
    const joint = rnd() < 0.5 ? pick(['/', ', ', ' (', ' / ']) : '', price = rnd() < 0.7 ? fill(pick(PRICES)) : '';
    const word = pick(['', 'Tel. ', 'volat ', 'Tel.']), first = number(); // alone with a price a Polish one looks like the counts of a table
    const text = `${word || (/^22 \d{3} \d\d \d\d$/.test(first) ? 'Tel. ' : '')}${first}${joint && joint + number() + (joint === ' (' ? ')' : '')}${price && pick([' ', '/', ', ']) + price + pick([' Kč', ' €', ',-', ' korun'])}`;
    const out = findPeople([text], smallWords([[text]])).flat(2).filter((p) => typeof p === 'string').join('█');
    if (!price.replace(/\D/g, '').endsWith(out.replace(/\D/g, ''))) cut.push(`${text} -> ${out}`);
  }
  assert.deepEqual(cut, []);
});
