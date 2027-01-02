// T100e (#1120), fifth review of #1134: one table for every number of a person and every label seen in the reviews, each with every joint and every tail. A new rule has to pass the whole table, so that it does not open what an older one closed. All data are made up.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { findPeople, smallWords } from '#core/intake/batch/people.mjs';
import { guarded } from './batch-harness.mjs';

const HIDDEN = '\u0001';
const show = (text) => { const lines = text.split('\n'); return findPeople(lines, smallWords([lines])).map((cells) => cells.map((c) => c.map((p) => (typeof p === 'string' ? p : HIDDEN)).join('')).join('\t')).join('\n'); };
const count = (s) => s.replace(/\D/g, '').length;
/** No group of three digits of the number may be left. */
const seen = (out, value) => out.includes(value) || value.split(/[ ./-]+/).some((part) => /\d{3}/.test(part) && out.includes(part));

const NUMBERS = {
  phone: ['603 123 456', '+420 603 123 456', '603123456', '0171 2345678', '030/1234567', '603.123.456', '777 12 34 56', '603-123-456', '555.123.4567', '603 123456', '777-123456', '00420 603 123 456', '0664 123 45 67', '+49 171 234 56 78', '01 23 45 67 89', '603 123 456/457', '603 123 456/457/458'],
  account: ['19-2000145399/0800', '9129661088/0800', 'DE89 3704 0044 0532 0130 00', 'CZ65 0800 0000 1920 0014 5399', 'SK31 1200 0000 1987 4263 7541', 'AT61 1904 3002 3457 3201', 'GB29 NWBK 6016 1331 9268 19'],
  id: ['855512/1234', '900101-1234'],
};
const LABELS = {
  phone: ['', 'Tel. ', 'Telefon: ', 'Telefon\t', 'Telefon:\n', 'WhatsApp ', 'WhatsApp: ', 'Viber ', 'volat ', 'mobil ', 'Phone ', 'Kontakt\t', 'Zákazník: Jan Novák, '],
  account: ['', 'Účet ', 'Účet: ', 'Účet\t', 'Konto\t', 'Číslo účtu: ', 'Viber '], id: ['', 'RČ ', 'Rodné číslo: ', 'Rodné číslo\t', 'Skype '],
};
const TAILS = ['', ' (WhatsApp)', ' (mobil)', ', Jan Novák', ' jan novák', ', cena 850 Kč', ', 12. 5. 2026', ',604 111 222', '/604 111 222', ' EUROMONT', ', skype jannovak85', ', VS: 2026-0147', ' 12 500 Kč', ' £850', ' / 12 850 Kč', ' 850 €', '\tCena', ';kancelář'];
/** They look like a date or a size, only the words in front say what they are. */
const NEED_LABEL = [['Telefon', '22-33-44'], ['Telefon', '22-33-44/45'], ['Telefon', '22-33-44/55-66-77'], ['Tel.', '01-23-45-67-89'], ['Tel.', '01-23-45-67-8'], ['Tel.', '06-80-84 82802068'], ['WhatsApp', '22-33-44'], ['WhatsApp', '06-12-34-56-78'], ['WhatsApp', '60 31 23 45'], ['Telefon / fax', '22-33-44'], ['Mobil 2', '22-33-44'],
  ['Účet', '20-15-37'], ['Účet', '10-11-12'], ['Account', '20-15-85 55633783'], ['Account', '20-15-85 5563 3783'], ['Account', '20-15-85 - 55633783'], ['Account', '20-15-85 – 55633783'], ['Account', '20-15-85 | 55633783'], ['Account', '20-15-85; 55633783'], ['Account', '20-15-85   55633783'], ['Account', '20-15-85-556-337'], ['Konto', '20-15-85 556 337 83'], ['Konto', '20-15-85/55633783'], ['Sort code', '20-15-85 55633783'], ['OP', '12345678'], ['Pas/OP', '12345678'], ['OP/pas', 'C01X00T47'], ['Pas', '1200456'], ['Konto', '12.34.5678'], ['Sort code', '10-11-12'], ['Sort code (GB)', '20-15-37'], ['Sort-code', '20-15-37'], ['Sort Code No.', '20-15-37'], ['Telefon č.', '22-33-44'],
  ['Pas', '12345678'], ['Občanka', '123456'], ['Passport', 'AB1234567'], ['Číslo pasu', 'AB123456'], ['Reisepass', 'C01X00T47']];
const STAY = ['850 Kč', '12 500 Kč', '120 500 000 Kč', '15 125,50 Kč', '1.250,50 EUR', '120 500 000,50 Kč', '2026-0147', '2026/0014', 'Z-2026-014', '12. 5. 2026', '2026-05-12', '120 x 50 x 30 mm', 'S235JR', 'M8x40', '12,5 m2', '21 %'];
const BESIDE = ['', 'zakázka ', 'cena ', 'Cena: ', 'VS: ', 'Telefon: 603 123 456, ', 'Účet: 19-2000145399/0800, ', 'Datum\t', 'Popis: '];

const leaks = () => Object.entries(NUMBERS).flatMap(([kind, values]) => values.flatMap((v) => LABELS[kind].flatMap((l) => TAILS.map((t) => [l + v + t, t.includes('604') ? [v, '604 111 222'] : [v]]))))
  .concat(NEED_LABEL.flatMap(([l, v]) => ['\t', ':\t', ':\n', ': ', ' '].flatMap((joint) => TAILS.filter((t) => !t.includes('604')).map((t) => [l + joint + v + t, [v], count(l + t)]))));

describe('the table of all reviews', () => {
  test('no number of a person is left, whatever stands around it', () => {
    const all = leaks(); assert.ok(all.length > 3000, String(all.length));
    assert.deepEqual(all.filter(([text, values, most = Infinity]) => { const out = show(text); return values.some((v) => seen(out, v)) || count(out) > most; }).map(([text]) => text), []);
  });
  test('the price behind a hidden number is not cut', () => {
    const paid = leaks().map(([text]) => [text, / \/ 12 850 Kč$| 12 500 Kč$| £850$| 850 €$/.exec(text)?.[0].replace(/^[ /]+/, '')]).filter(([, price]) => price);
    assert.ok(paid.length > 500);
    assert.doesNotMatch(show('Rodné číslo\t12 500 Kč'), /\d/, 'behind such a word everything goes');
    assert.deepEqual(paid.filter(([text, price]) => !show(text).endsWith(price)).map(([text]) => text), []);
    for (const [text, end] of [['Tel. 603 123 456/1 250 500 Kč', '1 250 500 Kč'], ['Občanka 983841490 / 6 353 Kč', '6 353 Kč'], ['Účet: 20-15-85 120 x 50', '120 x 50'], ['Účet: 20-15-85 12. 5. 2026', '12. 5. 2026'], ['Účet: 20-15-85 12,5 m2', '12,5 m2'], ['0171 2345 678 850 Kč', '850 Kč'], ['+420 603 123 456 125 500 Kč', '125 500 Kč'], ['IBAN CZ65 0800 0000 1920 0014 5399 12 500 Kč', '12 500 Kč'], ['NO93 8601 1117 947 850 kr', '850 kr'], ['Účet: 20-15-85, 12. 5. 2026', '12. 5. 2026'], ['Účet: 20-15-85 2026-05-12', '2026-05-12']]) { const out = show(text); assert.ok(out.endsWith(end), out); assert.doesNotMatch(out.slice(0, -end.length), /\d/, text); }
  });
  test('the end of a number is not read as a part of the price behind it', () => { // the eighth review: "█ 5399 CZK", "█ 456 850 Kč"
    for (const v of [...NUMBERS.account.slice(2), '00420 603 123 456', '0048 601 222 333', '+33 6 12 34 56 78', '0664 123 45 67', '0171 234 56 78', '+43 664 123 45 67', '01 23 45 67 89', '603 12 34 56'])
      for (const [tail, left] of [[' CZK', ''], [' EUR', ''], [' 850 €', '850'], [' 12 850 €', '12850'], [' 1 250 500 Kč', '1250500']]) if (left || !/^[1-9]/.test(v)) for (const l of /^[A-Z]/.test(v) ? ['', 'IBAN: ', 'Účet\t'] : ['', 'Tel. ', 'Telefon\t']) assert.equal(show(l + v + tail).replace(/\D/g, ''), left, l + v + tail);
    assert.doesNotMatch(show('XK05 1212 0123 4567 8906 850 €'), /\d/, 'a country whose length is not known');
  });
  test('a known number in front of a known price: only the end of the price may be seen', () => {
    const PHONES = ['603 123 456', '+420 603 123 456', '00420 603 123 456', '603123456', '777 12 34 56', '756 003 879', '756 089 879', '603-123-456', '0171 234 56 78', '0171 2345678', '030/1234567', '+49 171 234 56 78', '+43 664 123 45 67', '01 23 45 67 89', '+33 6 12 34 56 78', '+44 7911 123456', '603 123 456/457', '22-33-44/45', '60 31 23 45'];
    const ACCOUNTS = [...NUMBERS.account, 'CZ6508000000192000145399', '20-15-85 55633783', '20-15-85 5563 3783', '20-15-85 556 337 83', '20-15-85-556-337', '20-15-85 55 63 37 83'];
    const PRICES = ['850', '6 353', '12 850', '125 500', '1 250 500', '12 850,50', '850,50'], cut = [];
    for (const [values, labels] of [[PHONES, ['Tel. ', 'Telefon\t', 'WhatsApp: ']], [ACCOUNTS, ['Účet ', 'Účet\t', 'Account: ']]])
      for (const v of values) for (const l of labels) for (const p of PRICES) for (const c of ['Kč', '€', 'EUR']) for (const j of [' ', ' / ', '/', ', ', ' - ']) {
        const out = show(`${l}${v}${j}${p} ${c}`), left = out.replace(/\D/g, ''), price = p.replace(/\D/g, '');
        if (!out.includes(HIDDEN) || !price.endsWith(left)) cut.push(`${l}${v}${j}${p} ${c}`);
      }
    assert.deepEqual(cut, []);
  });
  test('two known numbers and a known price: no digit of the numbers, whatever stands between them', () => { // the ninth review: "█, 792 983 613 850 Kč"
    const SECOND = ['792 983 613', '+420 792 983 613', '792983613', '0664 123 45 67', '+49 171 2345678', '777 12 34 56', '792-983-613'], FIRST = [...SECOND.map((v) => v.replace(/9(?=\d\d.?6|\d*3$)/, '8')), '603 123 456/457', 'IČO 48704160', '9129661088/0800', '19-2000145399/0800', '855512/1234', 'CZ65 0800 0000 1920 0014 5399'];
    const cut = [];
    for (const a of FIRST) for (const b of SECOND) for (const j of [', ', ' / ', '/', '; ', ' a ', ' ']) for (const p of ['', '850', '12 500', '125 500', '1 250 500', '125 500,50']) for (const [l, k] of [['Tel. ', ' '], ['', ', '], ['Telefon\t', ' / ']]) {
      const text = `${l}${a}${j}${b}${p && `${k}${p} Kč`}`, out = show(text);
      if (!out.includes(HIDDEN) || !p.replace(/\D/g, '').endsWith(out.replace(/\D/g, ''))) cut.push(`${text} -> ${out}`);
    }
    assert.deepEqual(cut, []);
  });
  test('an account with its bank and a telephone or a price behind it, also in brackets', () => { // the tenth review: "█/█ 456)"
    const wrong = [], ACCOUNTS = ['2801234567', '19-2000145399', '978728208', '10273921'], BANKS = ['0100', '0300', '0600', '0710', '0800', '2010', '5500'], PHONES = ['603 123 456', '+420 603 123 456', '420 603 123 456', '603123456', '0664 123 45 67', '777 12 34 56'];
    for (const l of ['', 'Účet ', 'Účet\t', 'Platbu poslat na ']) for (const a of ACCOUNTS) for (const bank of BANKS) for (const [open, close] of [['', ''], ['(', ')'], ['- ', ''], ['(tel. ', ')']]) {
      const text = (v) => `${l}${a}/${bank} ${open}${v}${close}`;
      for (const v of PHONES) if (/[1-9]/.test(show(text(v)).replace('tel. 420 ', ''))) wrong.push(`${text(v)} -> ${show(text(v))}`); // the code of the country alone says nothing
      if (!open.includes('tel')) for (const v of ['12 500', '850', '12 500 Kč', '125 500 Kč']) if (!show(text(v)).endsWith(`${open}${v}${close}`) || /\d{4}/.test(show(text(v)))) wrong.push(`${text(v)} -> ${show(text(v))}`);
    }
    assert.deepEqual(wrong, []);
  });
  test('a telephone in groups is no account, whatever stands behind its slash; the code of a country without its sign belongs to the number', () => { // the eleventh review: "777 █ 123 456", "█/█ 222 850 Kč"
    const wrong = [], clean = (v) => show(v).replace(/^((?:Tel\. |volat |\+)?)42[01](?= )/, '$1');
    for (const l of ['', 'Tel. ', 'volat ']) for (const a of ['777 123456', '603-123456', '+420 603123456', '+420 603 123 456', '00420 603123456', '0171 2345678', '+49 171 2345678', '642 649942']) for (const b of ['0800 123 456', '0800 123 4567', '0600 111 222', '0300 123 456', '0710 123 456', '0136 726 06 70', '0664 123 45 67']) if (/\d/.test(show(`${l}${a}/${b}`))) wrong.push(`${l}${a}/${b} -> ${show(`${l}${a}/${b}`)}`);
    for (const l of ['', 'Tel. ', 'volat ']) for (const a of ['', '603 123 456/', '603 123 456, ']) for (const b of ['420 604 111 222', '421 904 111 222']) for (const p of ['850', '12 500', '125 500', '1 250 500']) { const text = `${l}${a}${b} ${p} Kč`, left = clean(text).replace(/\D/g, ''); if (!p.replace(/\D/g, '').endsWith(left)) wrong.push(`${text} -> ${show(text)}`); }
    // the twelfth review: an account whose first part is filled up with zeros, a count, a letter or a slash in front of it is no telephone
    for (const [text, out] of Object.entries({
      '12 123457/0800 (603 123 456)': '12 █ (█)', '20 ks, 123457/0800 (603 123 456)': '20 ks, █ (█)', '420 250 300 Kč': '420 250 300 Kč', '000019-2000145399/0800/0171 2345678': '█/█', '000019-2000145399/0800/+420 603 123 456': '█/█', '0019-2000145399/0800 0171 2345678': '█ █',
      'Účet 000019-5813997116/0600/0800 007 959': 'Účet █/█', '00012 1234567/0800/0171 2345678': '█ █/█', '0017 123456/0800/0171 2345678': '0017 █/█', '2026 123457/0800/0171 2345678': '2026 █/█', 'B250 123456/0800/0171 2345678': 'B250 █/█', '5/777 123456/0800/0171 2345678': '5/777 █/█', '12,777 123456/0800/0171 2345678': '12,777 █/█',
      '420 250 300 850 000 Kč': '█ 850 000 Kč', '2801234567/08001234567': '█/█', '603 123 456/420 604 111 2223 ks': '█/█ 2223 ks',
    })) if (show(text).replaceAll('\u0001', '█') !== out) wrong.push(`${text} -> ${show(text)}`);
    assert.deepEqual(wrong, []);
  });
  test('T100h: what stands between two numbers or in front of a price opens neither of them', () => { // the review of #1204: main hid all of these numbers
    for (const [text, out] of Object.entries({
      'Acc: 000019-2000145399': '█: █', 'Sort code: 20-15-85 Acc: 000019-2000145399': 'Sort code: █ █: █', 'Účet: 000019-2000145399/0900/270': 'Účet: █',
      'Sort code: 40-11-22 12/05/2026 12345678': 'Sort code: █ 12/05/2026 █', 'Účet: 40-11-22 678,- 12345678': 'Účet: █ 678,- █',
      '603 123 456 (604 111 222-605 333 444)': '█ (█-█)', '+420 603 123 456 (0905 123 456-0905 123 457)': '█ (█-█', '603 123 456 (0905 451 315-5431944102/0800)': '█ (█-█)',
      '(01 23 45 67 89 850,-)': '█ 850,-)', '01 23 06 85 30 12/05/2026 25 136 04 90': '█ 12/05/2026 █', 'Tel.420 267 659 981 863293/0100 23-7909676093/0800 - 38 179 €': 'Tel.█ █ █ - 38 179 €',
      'SKU 22-507-47-67': 'SKU 22-507-47-67', 'objednávka 12-345-67-89': 'objednávka 12-345-67-89', 'Tel. 22-507-47-67': 'Tel. █', 'Telefon\t22-507-47-67': 'Telefon\t█', '22 507 47 67': '█',
    })) assert.equal(show(text).replaceAll(HIDDEN, '█'), out, text);
  });
  test('T100h: a Polish telephone beside a number, a Polish account, and what looks like them', () => { // the second review of #1204
    for (const [text, out] of Object.entries({
      'NIP: 123-456-78-90 22 507 47 67': 'NIP: █', 'NIP: 123-45-67-890 601 234 567': 'NIP: █ █', 'Konto: 52109010140000074666955509 22 507 47 67': 'Konto: █', 'IČO: 12 34 56 78 22 507 47 67': 'IČO: █', 'IČO: 12 34 56 78 601 234 567': 'IČO: █ █',
      'Nr konta: 47 3852 8341 6762 6322 4769 2540 2026-05-12': 'Nr konta: █ 2026-05-12', 'Nr konta: 47 3852 8341 6762 6322 4769 2540': 'Nr konta: █', 'Tel. 48 674 802 455 850,-': 'Tel. █ 850,-', '22 507 47 67': '█',
      'Účet: 20-15-85 55633783, 2026-05-12, 2026-0147': 'Účet: █, 2026-05-12, 2026-0147',
    })) assert.equal(show(text).replaceAll(HIDDEN, '█'), out, text);
    for (const same of ['Obj. 45 123 45 67', 'Nr kat. 22 507 47 67', '10 200 25 10 2 500,00 zł', 'Cena 673,73 €/08.08.2026']) assert.equal(show(same), same);
  });
  test('prices, dates, sizes and numbers of orders stay whole', () => {
    const all = STAY.flatMap((v) => BESIDE.flatMap((l) => ['', ', Jan Novák', ' EUROMONT', ', tel. 603 123 456', '\tks'].map((t) => [l + v + t, v])));
    assert.deepEqual(all.filter(([text, v]) => !show(text).includes(v)).map(([text]) => text), []);
    for (const same of ['Instagram 850 Kč', 'Pás\t120 x 50', 'Pás\t1200x800', 'pás 1200x800', 'Pás: 120 mm', 'Účet\t12 500', 'Účet\t12. 5. 2026', 'Zákazník č.\t12345', 'Jméno\tTelefon\tCena 1\tCena 2', 'Telefon\tCena 2026', 'Tax\t12500', 'OP 10', 'OP\t20', 'WhatsApp\tano', 'OP 12500000 Kč', 'OP\t12500000 Kč', 'OP 1\t120000', 'Pas\t12500000 Kč', 'WhatsApp\t120 500 Kč', 'WhatsApp\t12. 5. 2026', 'Adresa 1\t120 x 50', '120 500 000 Kč, 850 Kč']) assert.equal(show(same), same);
  });
  test('a nickname on a messenger goes, the word in front of it stays', () => { for (const t of ['WhatsApp: jannovak85', 'skype jan.novak']) assert.doesNotMatch(show(t), /novak/); });
});

const goes = (line, digits) => async (m) => { const docs = [{ ...await m.readFile({ name: 'a.txt', bytes: new TextEncoder().encode(line) }, {}), key: 'f0' }]; assert.ok(!m.describeBatch(m.prepareBatch(docs, 'cs')).text.includes(digits), line); };
describe('each rule that closed a leak is needed', () => {
  const S = 'batch/shapes.mjs', R = 'batch/phones.mjs', P = 'batch/people.mjs', V = 'batch/vocabulary.mjs';
  const CASES = [
    ['volat 606 123 456,607 ks', '606', [S, '(?!,\\d{1,2}(?!\\d)|', '(?!,\\d|']],
    ['601 111 222 EUROMONT', '601', [S, "|kr)(?![\\p{L}\\d])`;", "|kr)(?![\\d])`;"]],
    ['Telefon\t22-33-44 (mobil)', '22-33', [P, '(holdsNumber(kind, value) && !LABEL.test(value)) ||', '']],
    ['DIČ\t22-82-42 a WhatsApp 603 123 456', '22-82', [P, 'if (lead && !notNumber', 'if (false && !notNumber']],
    ['OP\tAB 123456', '123456', [V, "card: 'op'", "card: 'xx'"]],
    ['Account\t20-15-85, 55633783, tel. 603 123 456', '55633783', [P, "said: !from && kind === 'account' ? SAID : ''", "said: ''"]],
    ['Pas\t12345678', '12345678', [V, "pass: 'pas|", "pass: '"]],
    ['OP\t12345678', '12345678', [V, "card: 'op'", "card: 'xx'"]],
    ['Sort code (GB)\t20-15-37', '20-15', [V, "text.replace(/ ?\\([^()]*\\)$/, '')", 'text']],
    ['Účet: 420-604-111-222 840216/656 850 Kč', '656', [S, 'ways.find(fits)', 'ways[0]']],
    ['603 123 456 125 500 Kč', '603', [S, '!b.torn && ', '']],
    ['Tel. 603 123 456/0664 123 45 67', '0664', [S, 'of phonesInRow(split)', 'of []'], [R, 'if (row.length > 1)', 'if (row.length > 9)']],
    ['040 123456 604 111 222 850 Kč', '222', [R, 'nextTo(cell, from + e) || accountBehind(cell, from + e)', 'false']],
    ['IČO 48704160/0137 480 508', '480', [R, '...(slash > 7 ? [slash] : [])', '']],
    ['777 123456/0800 123 456', '456', [R, ' && !isPhoneEnd(cell, more)', '']],
    ['Tel. +420 603123456/0800 111 222', '222', [R, "|(?:\\+|(?<!\\d)00(?!\\d{0,4}-\\d+$)(?=[1-9]))\\d(?:[ .-]?\\d){8,13})$/u", ')$/u']],
    ['volat 642 649942/0136 726 06 70 20 692,50 CZK', '642', [R, ' || (slash > 0 && isPhoneEnd(cell, m.index + slash))', '']],
    ['603 123 456/420 604 111 222 850 Kč', '222', [S, '/^42[01]([ .-])', '/^43[01]([ .-])']],
    ['Tel. 603 123 456, 421 904 111 222 850 Kč', '222', [S, '/^42[01]([ .-])', '/^420([ .-])']],
    ['Účet 2801234567/5500 - 421 904 123 456', '456', [R, '/^42[01]([ .-])', '/^420([ .-])']],
    ['Účet 2801234567/0800 - 420 603 123 456', '456', [R, '...(NO_SIGN.exec(text) ?? []).slice(0, 1), ', '']],
    ['19-2000145399/0800/690 14 96 15', '2000145399', [R, 'if (length === text.length && ACCOUNT.test(text))', 'if (false)']],
    ['Tel. CZ65 0800 0000 1920 0014 5399 792-983-613', '983', [R, 'iban || text.length, ', 'text.length, ']],
    ['CZ21 8244 0609 3127 3698 0898/690 501 009', '0898', [R, 'if (/^[A-Z]/.test(text)) ibans.push', 'if (false) ibans.push']],
    ['603 123 456/457/604 111 222', '222', [R, 'of [at, ...cuts]', 'of [at]']],
    ['603 123 456/457 792 983 613', '457', [R, 'if (next?.more > to) row.push', 'if (false) row.push']],
    ['603 123 456/457 792 983 613', '613', [R, 'found.find((x) => !x.torn) ?? ', '']],
    ['9129661088/0800 CZK', '0800', [S, '(next === 4 && glued[1].length > 5)', 'false']],
    ['Tel. +49 40 123 456 78 850 €', '78', [S, 'all < (length ? 12 : 11)', 'all < 5']],
    ['603 123456 12 500 Kč', '603', [S, '/\\d/.test(cell) ? withoutPrices(cell) : cell', 'cell']],
    ['Tel. 756 003 879/197 850 Kč', '756', [S, '(?<!\\d (?=00\\d ))', '']],
    ['Tel. 683 02 49 29/21 321 €', '683', [S, '0\\d(?!\\d|(?: ', 'x(?!\\d|(?: ']],
    ['Tel. 756 089 879/197 850 Kč', '756', [S, '|0\\d\\d \\d{3}(?!', '|x(?!']],
    ['Tel. 0664 123 45 67 850 €', '67', [S, 'if (!number || goesOn(', 'if (!number || !goesOn(']],
    ['IBAN: SK31 1200 0000 1987 4263 541 EUR', '541', [R, 'SK: 24', 'SK: 20']],
    ['Tel. +420 603 123 456 850 Kč', '456', [R, '420: 12', '420: 9']],
    ['Sort code 20-15-85,604 111 222', '604', [S, 'if (NEED_DIGITS.has(s.kind)) {', "if (s.kind === 'phone') {"], [S, '`^(?:\\\\)? ?[/,] ?', '`^(?:\\\\)? ?[/] ?']],
    ['Account: 20-15-85 55633783', '55633783', [S, '| ?[x×] ?\\d))*(?!\\d)`;', '| ?[x×] ?\\d)){0}(?!\\d)`;']],
    ['Konto 20-15-85 556 337 83', '337', [S, '(?:[ /-]|[ ,;|/–-]{1,3}', '(?:[/-]|[ ,;|/–-]{1,3}']],
    ['Account: 20-15-85 - 55633783', '55633783', [S, '[ ,;|/–-]{1,3}(?=', '[ ](?=']],
    ['Account: 20-15-85 55633783 £850', '55633783', [S, "|kr)(?![\\p{L}\\d])`;", "|kr)(?![\\p{L}])`;"]],
    ['S 235 603 123 456 850 Kč', '456', [S, '[ELPS] $/u', '[X] $/u']],
    ['Tel. 01-23-45-67-89', '67', [S, String.raw`\d{2}(?:-\d{2}){2,4}(?:-\d)?(?!\d)`, String.raw`\d{2}(?:-\d{2}){2}(?!\d)`]],
    ['Účet 10-11-12', '11', [S, "  ['account', behind(`(?:${ACCOUNT_WORDS})${NO}`, String.raw`\\d{2}-\\d{2}-\\d{2}${ACCOUNT_END}`)],", '']],
    ['WhatsApp 22-33-44', '33', [S, '|whatsapp|viber)(?: ', ')(?: ']],
    ['WhatsApp 60 31 23 45', '31', [S, "  ['phone', behind(`(?:whatsapp|viber)${NO}`", "  ['phone', behind(`(?:xx)${NO}`"]],
    ['WhatsApp\t22-33-44', '33', [V, "chat: 'whatsapp|viber'", "chat: 'xx'"]],
    ['volat 603 123 456/457', '457', [S, "(s.kind === 'phone' || (s.kind === 'id'", "(false || (s.kind === 'id'"]],
    ['Tel. 603 123 456/457 850 €', '457', [S, 'next > 1 && next', 'next > 9 && next']],
    ['Telefon / fax\t22-33-44', '33', [V, "if (text.includes('/'))", 'if (false)']],
    ['Konto 12.34.5678', '5678', [S, 'canBeDate(m[0]) && free(', 'free(']],
  ];
  for (const [line, digits, ...cuts] of CASES) test(JSON.stringify(line), () => guarded(goes(line, digits), ...cuts));
});
