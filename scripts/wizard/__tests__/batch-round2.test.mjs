// T100e (#1120), second review of #1134: what stands beside a number behind its label, numbers of orders and prices that must stay whole, people known from tables. All people are made up.
// Every rule has its opposite too: what must stay to be seen. The three rules that failed are also run on a MUTANT without them.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { commonWord } from '#core/intake/batch/vocabulary.mjs';
import { vbaProject, workbook } from '../../../core/intake/__tests__/build.mjs';
import { docx } from '../../../core/intake/__tests__/build-docs.mjs';
import { batch, guarded, readAll } from './batch-harness.mjs';

/** The line of one document as the AI gets it. */
const sent = async (line, m) => (await batch([['a.txt', line]], m)).text.split('\n').slice(3).join('|').replaceAll('`', '');
const all = (cases) => async (m) => { for (const [line, out] of Object.entries(cases)) assert.equal(await sent(line, m), out, line); };
const plainly = (cases) => () => all(cases)();
const PEOPLE = 'batch/people.mjs', SHAPES = 'batch/shapes.mjs', DESCRIBE = 'batch/describe.mjs';

describe('1: what stands beside a number behind its label', () => {
  test('names, addresses and more numbers go', () => guarded(all({
    'Telefon: 603 123 456 (Jan Novák)': 'Telefon: Telefon 1 (Jméno 1)',
    'IČO: 27074358, jednatel Karel Zelenka, Lipová 5': 'IČO: Osobní číslo 1, jednatel Jméno 1, Adresa 1',
    'E-mail: info@zelenka.cz, Petra Malá': 'E-mail: E-mail 1, Jméno 1',
    'Rodné číslo: 855512/1234, Jan Novák, Lipová 12, Brno': 'Rodné číslo: Osobní číslo 1, Jméno 1, Adresa 1, Jméno 2',
    'Číslo účtu: 19-2000145399/0800, majitel Jan Novák': 'Číslo účtu: Účet 1, majitel Jméno 1',
    'Geburtsdatum: 12.05.1985, Klaus Hartung, Hauptstraße 5': 'Geburtsdatum: Osobní číslo 1, Jméno 1, Adresa 1',
    'Telefon\n603 123 456 (Jan Novák)': 'Telefon|Telefon 1 (Jméno 1)',
    'Telefon\t603 123 456, Jan Novák': 'Telefon · Telefon 1, Jméno 1',
  }), [PEOPLE, 'names().filter((s) => s.from >= from)', '[]'], [PEOPLE, 'const all = [...out, ...besides(cell, from, kind, own, dates, names().filter((s) => s.from >= from))];', 'const all = [...out];']));
  test('also without capital letters', () => guarded(all({
    'Telefon: 603 123 456 (jan novák)': 'Telefon: Telefon 1 (Jméno 1)', 'Telefon: 603 123 456 jan novák': 'Telefon: Telefon 1 Jméno 1',
  }), [PEOPLE, 'words.length <= MOST_WORDS', 'false']));
  test('another number behind a slash goes too', () => guarded(all({ 'Tel.: 603 123 456/604 111 222': 'Tel.: Telefon 1/Telefon 2', 'volat 603 123 456/457, platba': 'volat Telefon 1/Telefon 2, platba' }), [SHAPES, 'if (m) put(', 'if (false) put(']));
  test('a bare value in the next cell goes', plainly({ 'Datum narození\t12. 5. 1985': 'Datum narození · Osobní číslo 1', 'IČO\t1234567': 'IČO · Osobní číslo 1' }));
  test('a sentence, a date, a price and a number of an order beside it stay', plainly({
    'IČO: 27074358, smlouva ze dne 12. 5. 2026, cena 12 500 Kč': 'IČO: Osobní číslo 1, smlouva ze dne 12. 5. 2026, cena 12 500 Kč',
    'Telefon: 603 123 456, zakázka 2026-0147': 'Telefon: Telefon 1, zakázka 2026-0147', 'Podpis\t12. 5. 2026': 'Podpis · 12. 5. 2026',
  }));
});

describe('2: a number of an order with four digits at the end', () => {
  test('it is whole wherever it stands and joins the files', () => guarded(async (m) => {
    await all({ 'Číslo zakázky: 2026-0147': 'Číslo zakázky: 2026-0147', 'OBJ-2026-0147': 'OBJ-2026-0147', 'FV2026-0147': 'FV2026-0147', 'kód 1234-5678': 'kód 1234-5678', 'Stůl Oslo 2026-0147': 'Jméno 1 2026-0147' })(m);
    const { text } = await batch([['a.docx', docx(['Číslo zakázky: 2026-0147'])], ['b.csv', 'Zakázka;Cena\n2026-0147;120\n2026-0148;150\n'], ['c.txt', 'poznámka k zakázce 2026-0147 je zde']], m);
    const link = text.split('\n').find((l) => l.startsWith('- ')) ?? '';
    for (const n of [1, 2, 3]) assert.ok(link.includes(`Soubor ${n}`), link);
    assert.match(link, /2026-0147/); assert.match(text, /`poznámka k zakázce 2026-0147 je zde`/);
  }, [SHAPES, String.raw`(?<![\p{N}\p{Script=Latin}.,/_-])\d{3}-\d{4}(?![\p{N}-])/gu, (v, cell) => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(cell)`, String.raw`\d{3}-\d{4}(?!\d)/gu`]));
  test('a Japanese postcode still goes', plainly({ '〒100-0001 東京都千代田区': 'Adresa 1 Adresa 2', '住所は100-0001です': '住所はAdresa 1です', '郵便番号\t100-0001': '郵便番号 · Adresa 1' }));
});

describe('3: a number behind a name', () => {
  test('a price, a date, a time, a year and a telephone are no number of a house', () => guarded(all({
    'Stůl Oslo 12 500 Kč': 'Jméno 1 12 500 Kč', 'Eva Tichá 12. 5. 2026': 'Jméno 1 12. 5. 2026', 'Objednal Jan Novák 603 123 456': 'Jméno 1 Telefon 1',
    'Eva Tichá 12. 5.': 'Jméno 1 12. 5.', 'Eva Tichá 12. května 2026': 'Jméno 1 12. května 2026', 'Stůl Oslo 14:30': 'Jméno 1 14:30', 'Stůl Oslo 500,-': 'Jméno 1 500,-', 'Stůl Oslo 500 CZK': 'Jméno 1 500 CZK', 'Stůl Oslo 2026': 'Jméno 1 2026', 'Jan Novák 5/2026': 'Jméno 1 5/2026', '110 00 Praha 12 500 Kč': 'Adresa 1 12 500 Kč',
  }), [PEOPLE, '!free(at, to) || ', ''], [PEOPLE, String.raw`/^ \d/.test(cell.slice(to)) && free(to, to + 2)`, 'false'], [PEOPLE, 'GOES_ON.test(cell.slice(to))', 'false']));
  test('uncovered, the line is the one of the file', async () => {
    const line = 'Objednal Jan Novák 603 123 456', { prepared, hidden } = await batch([['a.txt', line]]), { describeBatch } = await import('#core/intake/batch/describe.mjs');
    assert.ok(describeBatch(prepared, { reveal: hidden.map((h) => h.id) }).text.includes(`\`${line}\``));
  });
  test('a number of a house goes, also in front of a postcode', plainly({ 'Am Markt 5': 'Am Adresa 1', 'bydlí Lipová 12.': 'bydlí Adresa 1.', 'sídlo Lipová 1234/5a': 'sídlo Adresa 1', 'Karel Zelenka, Lipová 12 110 00 Praha 1': 'Jméno 1, Adresa 1 Adresa 2' }));
});

describe('4 to 8', () => {
  test('4: more ways to write a telephone and a date of birth', plainly({
    'pište na 603 123456': 'pište na Telefon 1', 'pište na 777-123456': 'pište na Telefon 1', 'pište na 603 123 456/604 111 222': 'pište na Telefon 1/Telefon 2', 'narozený dne: 12. 5. 1985': 'narozený dne: Osobní číslo 1', 'nar 12.5.1985': 'nar Osobní číslo 1',
    'cena 603 123456 Kč': 'cena 603 123456 Kč', 'ocel 100 250000 ks': 'ocel 100 250000 ks', 'smlouva ze dne: 12. 5. 2026': 'smlouva ze dne: 12. 5. 2026', 'zakázka 2026-014777': 'zakázka 2026-014777',
  }));
  test('5: a surname that is an ordinary word only with its accent', async () => {
    for (const w of ['Lange', 'LANGE', 'Stuck', 'Hohe', 'Grosse']) assert.ok(!commonWord(w), w);
    for (const w of ['Länge', 'LÄNGE', 'Stück', 'Höhe', 'Größe', 'Breite']) assert.ok(commonWord(w), w);
    const { text } = await batch([['faktura Lange.txt', 'Popis a cena'], ['cenik.txt', 'Cena a datum']]);
    assert.ok(!text.includes('Lange')); assert.ok(text.includes('cenik.txt'));
  });
  test('6: a person from the cells of a table goes in a document without a capital letter, ordinary cells do not', () => guarded(async (m) => {
    const { text } = await batch([['a.csv', 'Zákazník;Stav;Kdo\nJan Novák;Police;Petra Malá\nEva Tichá;Šuplík;Karel Zelenka\n'], ['b.txt', 'volal jan novák\nstačí police a šuplík, řekla petra malá']], m);
    assert.doesNotMatch(text, /novák|malá/i); assert.match(text, /stačí police a šuplík, řekla /);
  }, [DESCRIBE, 'for (const p of peopleOf(d.book)) know(p.kind, p.value);', ';']));
  test('7: a thousand different people in every file do not hold the page', () => guarded(async (m) => {
    const word = (n) => [...String(n)].map((d) => 'abcdefghij'[d]).join('');
    const docs = await readAll(Array.from({ length: 15 }, (_, f) => [`s${f}.txt`, Array.from({ length: 1000 }, (_, i) => `Převzal Jan Q${word(f * 1000 + i)}`).join('\n')]), m);
    // names compared with each other are counted, that is the same on every machine: twice more people = twice more work, not four times
    const compared = (list) => {
      const { startsWith, endsWith } = String.prototype; let n = 0;
      String.prototype.startsWith = function (...a) { n += 1; return startsWith.apply(this, a); }; String.prototype.endsWith = function (...a) { n += 1; return endsWith.apply(this, a); };
      try { m.prepareBatch(list, 'cs'); } finally { Object.assign(String.prototype, { startsWith, endsWith }); }
      return n;
    };
    const few = compared(docs.slice(0, 1)), more = compared(docs.slice(0, 2));
    assert.ok(more < few * 3, `twice more people: ${few} -> ${more} comparisons`);
    // the time of the processor, the best of three: a busy machine does not change it
    const spent = (list) => { const from = process.cpuUsage(); m.prepareBatch(list, 'cs'); const { user, system } = process.cpuUsage(from); return (user + system) / 1000; };
    const time = (list) => Math.min(spent(list), spent(list), spent(list));
    const part = time(docs.slice(0, 3)), once = time(docs);
    assert.ok(once < part * 10, `5 times more people: ${Math.round(part)} -> ${Math.round(once)} ms`);
  }, [DESCRIBE, 'nameIn(value);', '[...whole].find((n) => n.length < value.length && (value.endsWith(` ${n}`) || value.startsWith(`${n} `)));']));
  test('8: an uncovered macro of the second of two like tables goes whole', () => guarded(async (m) => {
    const book = (limit) => workbook({ sheets: [{ name: 'Ceník', rows: [['Kód', 'Cena'], ['x', 1]] }], vba: vbaProject({ A: `Sub Sleva()\nIf a > ${limit} Then\nb = 5\nEnd If\nEnd Sub\n` }) });
    const { text, hidden, prepared } = await batch([['a.xlsm', book(8)], ['b.xlsm', book(9)]], m), code = hidden.find((h) => h.kind === 'code' && h.doc === 1);
    assert.match(text, /Stejně vypadají/, 'covered, they are described once');
    const open = m.describeBatch(prepared, { reveal: [code.id] }), shown = open.hidden.find((h) => h.id === code.id).shown;
    assert.equal(shown.split('\n').length, code.lines); assert.ok(open.text.includes(shown.split('\n').map((l) => `\`${l}\``).join('\n')), open.text);
    const tight = m.describeBatch(prepared, { reveal: [code.id], max: 1500 }), told = tight.hidden.find((h) => h.id === code.id).shown.split('\n').filter(Boolean);
    assert.ok(told.every((l) => tight.text.includes(`\`${l}\``)), 'what is said to have gone out is there');
  }, [DESCRIBE, "const alone = (i) => !!full[i]", 'const alone = (i) => false && !!full[i]']));
});
