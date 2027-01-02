// T100e (#1120), third review of #1134: a number that stays beside a number behind its label (an order, a price), an amount or a date behind "Účet", more telephones in a row. All data are made up.
// The rules that failed are also run on a MUTANT without them.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { batch, guarded } from './batch-harness.mjs';

const sent = async (line, m) => (await batch([['a.txt', line]], m)).text.split('\n').slice(3).join('|').replaceAll('`', '');
const all = (cases) => async (m) => { for (const [line, out] of Object.entries(cases)) assert.equal(await sent(line, m), out, line); };
const PEOPLE = 'batch/people.mjs', SHAPES = 'batch/shapes.mjs';
const DECIMAL = [PEOPLE, '(?:[^,;()]|(?<=\\d),(?=\\d))', '[^,;()]'], DIGITS = [PEOPLE, 'if (!value && /\\d/.test(text))', 'if (false)'];

describe('beside a number behind its label', () => {
  test('numbers of orders and prices stay whole', () => guarded(all({
    'Číslo účtu: 2000145399/0800, VS: 20260147': 'Číslo účtu: Účet 1, VS: 20260147',
    'Číslo účtu: 2000145399/0800, k úhradě 15 125,50 Kč': 'Číslo účtu: Účet 1, k úhradě 15 125,50 Kč',
    'IBAN: DE89 3704 0044 0532 0130 00, Betrag 1.250,50 EUR fällig am 12.05.2026': 'IBAN: Účet 1, Betrag 1.250,50 EUR fällig am 12.05.2026',
    'Telefon: 603 123 456, zakázka č. 2026-0147, cena 12 500 Kč': 'Telefon: Telefon 1, zakázka č. 2026-0147, cena 12 500 Kč',
    'IČO: 27074358, plocha 12,5 m2': 'IČO: Osobní číslo 1, plocha 12,5 m2',
  }), DIGITS));
  test('a comma inside a price does not part it', () => guarded(all({ 'IČO: 27074358, plocha 12,5 m2': 'IČO: Osobní číslo 1, plocha 12,5 m2' }), DECIMAL));
  test('three files are joined by the number of the order, not by a "name"', () => guarded(async (m) => {
    const { text } = await batch([['a.txt', 'Číslo účtu: 2000145399/0800, VS: 2026-0147'], ['b.csv', 'Zakázka;Kusy\n2026-0147;5\n2026-0148;6\n'], ['c.txt', 'platba VS: 2026-0147 dorazila']], m);
    assert.match(text, /\(Soubor 1\).*\(Soubor 2\).*\(Soubor 3\).*`2026-0147`/); assert.doesNotMatch(text, /`Jméno 1`/);
  }, DIGITS));
  test('a name or an address without capital letters still goes', () => guarded(all({
    'Telefon: 603 123 456 jan novák': 'Telefon: Telefon 1 Jméno 1',
    'Telefon: 603 123 456, jan novák, 12': 'Telefon: Telefon 1, Jméno 1, 12',
    'Telefon: 603 123 456, jan novák 850 Kč': 'Telefon: Telefon 1, Jméno 1 850 Kč',
    'Telefon: 603 123 456, lipová 12, brno': 'Telefon: Telefon 1, Adresa 1, Jméno 1',
  }), [PEOPLE, 'return namesBeside(text);', 'return [];'], [PEOPLE, 'if (house > last?.to', 'if (false']));
});

test('only an amount or a date behind the word for an account or a telephone stays, a number goes', () => guarded(all({
  'Účet\t12 500': 'Účet · 12 500', 'Účet\t12. 5. 2026': 'Účet · 12. 5. 2026', 'Účet: 850 Kč': 'Účet: 850 Kč', 'Telefon\t12 500 Kč': 'Telefon · 12 500 Kč',
  'Účet\t123456': 'Účet · Účet 1', 'OP\t12345678': 'OP · Osobní číslo 1', 'Účet\t2000145399/0800': 'Účet · Účet 1', 'Telefon\t603 123 456': 'Telefon · Telefon 1', 'Datum narození\t12. 5. 1985': 'Datum narození · Osobní číslo 1',
}), [PEOPLE, "(['account', 'phone', 'chat'].includes(kind) &&", '(false &&']));

test('a number of a bank or a telephone that only looks like a date goes', () => guarded(all({
  'Sort code\t20-15-37': 'Sort code · Účet 1', 'Sort code:\n20-15-37': 'Sort code:|Účet 1', 'Sort code\t10-11-12': 'Sort code · Účet 1', 'Telefon\t22-33-44': 'Telefon · Telefon 1',
  'Konto\t12.34.5678': 'Konto · Účet 1', 'Účet\t12. 5. 2026': 'Účet · 12. 5. 2026', 'Účet\t2026-05-12': 'Účet · 2026-05-12',
}), [PEOPLE, 'ONLY_DATE.test(value.trim())', '/^[\\d. /-]+$/.test(value.trim())'], [PEOPLE, 'ONLY_DATE.test(value.trim())', 'false']));

test('beside a telephone a price stays, a number of a passport and a nickname go', () => guarded(all({
  'Tel. 603 123 456, 120 500 000 Kč': 'Tel. Telefon 1, 120 500 000 Kč', 'Tel. 603 123 456, 120 500 000,-': 'Tel. Telefon 1, 120 500 000,-', 'Tel. 603 123 456, 120 500 000,50': 'Tel. Telefon 1, 120 500 000,50', 'Rodné číslo: 855512/1234, pas 12345678': 'Rodné číslo: Osobní číslo 1, pas Osobní číslo 2',
  'Telefon: 603 123 456, skype jannovak85': 'Telefon: Telefon 1, skype Odkaz 1',
  'Telefon: 603 123 456, chat @jannovak': 'Telefon: Telefon 1, chat Odkaz 1', 'E-mail: jan@firma.cz': 'E-mail: E-mail 1',
}), [SHAPES, '(?!\\d)${PRICE}|\\d{3}(?:[ .-]\\d{2})', '(?!\\d)|\\d{3}(?:[ .-]\\d{2})'], [SHAPES, '(?:cestovní )?pas|', '']));

test('more telephones in a row all go, to the last digit', () => guarded(all({
  'Tel. +420 603 123 456/777 888 999': 'Tel. Telefon 1/Telefon 2', '603 123 456 604 111 222': 'Telefon 1 Telefon 2', '+420 603 123 456 604 111 222': 'Telefon 1 Telefon 2',
  'volat 603 123 456 604 111 222 777 888 999': 'volat Telefon 1 Telefon 2 Telefon 3', 'Telefon: 603 123 456,604 111 222': 'Telefon: Telefon 1,Telefon 2', 'Tel. +420 603 123 456/457': 'Tel. Telefon 1',
})));

test('behind "ul." a price is no number of a house', () => guarded(all({ 'ul. Lipová 12 500 Kč': 'ul. Jméno 1 12 500 Kč', 'ul. Lipová 1234/5a': 'Adresa 1' }), [SHAPES, '| \\d{3} ?(?:Kč|CZK|€|EUR|zł|PLN))[a-z]?', ')[a-z]?']));

test('a company in the column "Zákazník", without a first name, goes in the text too', () => guarded(async (m) => {
  const { text } = await batch([['a.csv', 'Zákazník;Kusy\nTesklo Vrbno;5\nModrava;6\n'], ['b.txt', 'dodat pro tesklo vrbno zítra']], m);
  assert.match(text, /dodat pro Jméno \d zítra/); assert.doesNotMatch(text, /tesklo|vrbno/i);
}));
