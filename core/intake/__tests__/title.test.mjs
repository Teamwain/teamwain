// T73e4 (#882): a sensitive topic known from the title above a table: the title itself, words for people, a title with a note beside it.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sensitiveTopics } from '../sensitive.mjs';
import { readCsv } from '../csv.mjs';
import { privateDescription } from '../private.mjs';
import { describeExcel, readExcel } from '../xlsx/index.mjs';
import { rawOf } from '../xlsx/raw.mjs';
import { absolute, workbook } from './build.mjs';

const SOURCE = readFileSync(join(import.meta.dirname, '..', 'sensitive.mjs'), 'utf8');
const mutant = (from, to) => {
  assert.equal(SOURCE.split(from).length, 2, from);
  return import(`data:text/javascript,${encodeURIComponent(absolute(SOURCE.replace(from, to)))}`);
};
/** What the page for a file hands over (columnsOf and titlesOf in wizard/js/soubor.js). */
const topicsOf = (book, find = sensitiveTopics) => {
  const { sheets } = rawOf(book);
  const columns = sheets.map(({ titles, firstRow, above }) => [...(firstRow.size || above.length ? firstRow : titles).values()]);
  return find({ idea: 'Seznam', columns, titles: sheets.map(({ above }) => above) }).map((t) => t.topic);
};
const csv = (...lines) => readCsv(new TextEncoder().encode(lines.join('\n')), { keepValues: true });
const xlsx = (rows, extra, parts) => readExcel(workbook({ sheets: [{ name: 'List1', rows, extra }], parts }), { keepValues: true });
/** A table made in Excel (Insert > Table) over `ref`. */
const excelTable = (ref) => ({
  'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships><Relationship Id="t" Type="x/table" Target="../tables/t.xml"/></Relationships>',
  'xl/tables/t.xml': `<table name="T" displayName="T" ref="${ref}"><tableColumns><tableColumn name="A"/></tableColumns></table>`,
});
const under = (title, ...columns) => sensitiveTopics({ idea: 'Seznam', columns, titles: [[title]] }).map((t) => t.topic);

describe('the title is the topic itself', () => {
  const FOUND = [['Zdraví', 'Jméno;Skóre', 'health'], ['Health', 'Name;Score', 'health'], ['Resumes', 'Name;Link', 'recruitment'], ['Zdraví 2026', 'Jméno;Skóre', 'health']];
  const SILENT = [['Zdraví', 'Měsíc;Částka'], ['Health', 'Postava;Mana'], ['Resumes', 'Datum;Link'], ['Health bar', 'Name;Score'], ['Osobní rozpočet', 'Jídlo;Zdraví'], ['Rozpočet dětí', 'Jídlo;Zdraví'], ['Statistiky hráčů', 'Jídlo;Zdraví'], ['Klient: Alza', 'Jídlo;Zdraví']];
  test('only above a table with people in a column', async () => {
    for (const [title, columns, topic] of FOUND) assert.deepEqual(topicsOf(await csv(`${title};`, columns, 'x;5')), [topic], title);
    for (const [title, columns] of SILENT) assert.deepEqual(topicsOf(await csv(`${title};`, columns, 'x;5')), [], `${title} / ${columns}`);
    assert.deepEqual(topicsOf(await csv('Domácnost', 'Jídlo', 'Děti', 'Zdraví')), []);
    assert.deepEqual(topicsOf(await csv('Hračka;Zdraví', 'x;5')), []);
    assert.deepEqual(under('Zdraví', ['Měsíc', 'Částka'], ['Jméno', 'Skóre']), [], 'people in another sheet do not count');
    assert.deepEqual(under('Zaměstnanci', ['Oddělení', 'Skóre']), [], 'a title about people is no topic');
  });
  test('mutation: without the condition about columns a budget called "Zdraví" is reported', async () => {
    const { sensitiveTopics: find } = await mutant('tables.filter((t) => hasPeople(t.simple)).flatMap((t) => t.notes', 'tables.flatMap((t) => t.notes');
    assert.deepEqual(topicsOf(await csv('Zdraví;', 'Měsíc;Částka', 'x;5'), find), ['health']);
  });
});

describe('words for people', () => {
  // both columns must be found: "pacienti" are a health topic and "uchazeči" a recruitment one by themselves, so one alone would not show that the title counts
  const COLUMNS = ['Datum', 'Resumes', 'Zdraví'], BOTH = ['health', 'recruitment'];
  // written out here, so a word that disappears from the source is missed
  const WORDS = [
    'zamestnanci', 'zamestnancu', 'pacienti', 'pacientu', 'zaci', 'zaku', 'uchazeci', 'uchazecu',
    'pracovnici', 'pracovniku', 'pracovnikum', 'pracovniky', 'pracovnicich', 'studenti', 'studentu', 'studentum', 'studenty', 'studentech',
    'zamestnankyne', 'zamestnankyn', 'zamestnankynim', 'zamestnankynich', 'zakyne', 'zakyn', 'zakynim', 'zakynich',
    'employees', 'patients', 'students', 'pupils', 'applicants', 'employee list', 'student list', 'staff list',
    'studenten', 'studentenliste', 'personalliste',
    'mitarbeiter', 'mitarbeitern', 'mitarbeiterliste', 'patienten', 'schuler', 'schulern', 'schulerliste', 'schueler', 'schuelern', 'schuelerliste', 'bewerber', 'bewerbern', 'bewerberliste',
  ];
  test('every word of the title makes the table one of people', () => {
    for (const word of WORDS) assert.deepEqual(under(word, COLUMNS), BOTH, word);
    for (const title of ['Pracovníci', 'Seznam pracovníků', 'Pracovníkům', 'Pracovníky', 'O pracovnících', 'Studenti', 'Seznam studentů 2026', 'Studentům', 'Studenty', 'O studentech', 'Zaměstnankyně', 'Seznam zaměstnankyň', 'Žákyně', 'Seznam žákyň',
      'Employee list', 'Student list 2026', 'Staff list', 'Studenten', 'Studentenliste', 'Personalliste', 'Mitarbeiterliste', 'Schülerliste', 'Pacienti', 'Seznam pacientů', 'Patienten']) assert.deepEqual(under(title, COLUMNS), BOTH, title);
  });
  test('words that also stand above other tables stay out', () => {
    for (const title of ['Klienti', 'Děti', 'Členové', 'Hráči', 'Employee budget', 'Student budget', 'Staff costs', 'Studentský rozpočet', 'Pracovní plán', 'Studentenrabatt', 'Shopping list']) assert.deepEqual(under(title, COLUMNS), [], title);
  });
  test('a column "O hráčích" is about people', () => {
    assert.deepEqual(sensitiveTopics({ columns: [['O hráčích', 'Zdraví']] }).map((t) => t.topic), ['health']);
  });
});

describe('a title with a note beside it', () => {
  const PEOPLE = ['Jméno', 'Zdraví'], ROWS = [PEOPLE, ['Jana', '5']], TEXT = [PEOPLE, ['Jana', 'dobré']];
  const both = async (rows, expected, name = rows[0].join(';')) => {
    assert.deepEqual(topicsOf(await csv(...rows.map((r) => r.join(';')))), expected, `csv: ${name}`);
    assert.deepEqual(topicsOf(await xlsx(rows.map((r) => r.map((v) => (/^\d+$/.test(v) ? Number(v) : v))))), expected, `xlsx: ${name}`);
  };
  test('the names of columns are the row under it', async () => {
    for (const title of [['Přehled 2026', 'k 1. 1. 2026'], ['Přehled', 'ke dni 5.1.2026'], ['Přehled', 'strana 1'], ['Strana 1', 'Přehled'], ['Report', 'page 2 of 3'], ['Report', 'as of 1 January 2026'], ['Übersicht', 'Stand 1.1.2026'], ['Přehled 2026', '1. 1. 2026'], ['Přehled', 'k lednu 2026']]) {
      await both([title, ...ROWS], ['health']);
      await both([title, ...TEXT], ['health']);
    }
    await both([['Přehled', 'k 1. 1. 2026', 'strana 1'], ['Jméno', 'Tým', 'Zdraví'], ['Jana', 'A', '5']], ['health'], 'two notes');
    await both([['Zdraví', 'k 1. 1. 2026'], ['Jméno', 'Skóre'], ['Jana', '5']], ['health'], 'the title is the topic');
    assert.deepEqual(topicsOf(await xlsx([['Firma'], ['Přehled 2026', 'k 1. 1. 2026'], [], ...ROWS])), ['health'], 'more rows above');
    assert.deepEqual(topicsOf(await xlsx([...Array.from({ length: 8 }, () => ['Firma']), ['Přehled', 'strana 1'], ...ROWS])), ['health'], 'the names are the tenth row, the last one looked at');
  });
  test('content is not taken for names of columns', async () => {
    const body = [['Nábor', 'Popis'], ['Faktury', '5']]; // "Popis" is a usual name, so only the condition under test keeps the row out
    for (const [name, rows] of Object.entries({
      'a year in the name of a column': [['Úkol', 'Rok 2026'], ...body],
      'a date in the name of a column': [['Úkol', 'Stav k 1. 1. 2026'], ...body],
      'a day as the name of a column': [['Úkol', '1. 1. 2026'], ...body],
      'a balance as the name of a column': [['Konto', 'Stand 2026'], ...body],
      'two dates are columns': [['Úkol', 'k 1. 1. 2026', 'k 31. 12. 2026'], ['Nábor', 'Popis', 'ano'], ['Faktury', '5', '6']],
      'two names beside the note': [['Úkol', 'Tým', 'k 1. 1. 2026'], ['Nábor', 'A', 'Popis'], ['Faktury', 'B', '5']],
      'a usual name of a column beside the note': [['Položka', 'k 1. 1. 2026'], ...body],
      'nothing but text': [['Úkol', 'k 1. 1. 2026'], ['Nábor', 'hotovo'], ['Faktury', 'ne']],
      'numbers below content': [['Úkol', 'k 1.1.2026'], ['Nábor', 'hotovo'], ['Faktury', '5']],
      'a topic that is a usual name, "Mzdy"': [['Účet', 'k 1.1.2026'], ['Mzdy', 'aktivní'], ['Nájem', '5000']],
      'content of a book': [['Kapitola', 'Strana 1'], ['Diagnóza', 'úvod'], ['Léčba', '12']],
      'a topic that is a usual name, "Docházka"': [['Projekty 2026', 'k 1.1.2026'], ['Docházka', 'běží'], ['Web', '80']],
      'no usual name of a column, so in doubt': [['Přehled', 'k 1. 1. 2026'], ['Žák', 'Zdraví'], ['Jana', '5']],
      'nothing below': [['Přehled 2026', 'k 1. 1. 2026'], ['Nábor', 'Popis']],
      'digits in the next row': [['Kniha', 'strana 1'], ['Nábor 7', 'Popis'], ['Zdraví', '5']],
      'a long text in the next row': [['Přehled', 'strana 1'], ['Nábor', 'Popis', 'x'.repeat(61)], ['Faktury', '5', '6']],
      'a long text beside the note': [['x'.repeat(61), 'strana 1'], ...body],
      'a wider first row': [['Přehled', 'strana 1', 'k 1. 1. 2026'], ['Nábor', 'Popis'], ['Faktury', '5']],
      'a form': [['Platnost', 'k 1. 1. 2026'], ['Poznámka', 'Nábor'], ['Cena', '5']],
    })) await both(rows, [], name);
    const task = [['Úkol', 'k 1.1.2026'], ['Nábor', 'Popis'], ['Faktury', 5]];
    assert.deepEqual(topicsOf(await xlsx(task)), ['recruitment'], 'without a filter or a table the row under it holds the names');
    assert.deepEqual(topicsOf(await xlsx(task, '<autoFilter ref="A1:B3"/>')), [], 'a filter says where the names are');
    assert.deepEqual(topicsOf(await xlsx(task, '', excelTable('A1:B3'))), [], 'a table made in Excel says where the names are');
    assert.deepEqual(topicsOf(await xlsx([['Firma'], ...task], '', excelTable('A2:B4'))), [], 'the same under a title');
    assert.deepEqual(topicsOf(await xlsx([['Přehled', 'k 1. 1. 2026'], ['Nábor', 'Popis', NaN], ['Faktury', 5]])), [], 'a cell with an error is no name');
    await both([['Jméno', 'Zdraví 2026'], ['Jana', 'dobré'], ['Petr', '5']], ['health'], 'a real header stays one');
  });
  test('the title is kept aside only: no result and no description has it', async () => {
    for (const book of [await csv('Přehled 2026;k 1. 1. 2026', 'Jméno;Zdraví', 'Jana;5'), await xlsx([['Přehled 2026', 'k 1. 1. 2026'], ...ROWS])]) {
      const { firstRow, above, ...rest } = rawOf(book).sheets[0];
      assert.deepEqual([[...firstRow.values()], above], [PEOPLE, ['Přehled 2026', 'k 1. 1. 2026']]);
      assert.deepEqual(Object.keys(rest).sort(), ['formulas', 'name', 'sources', 'tables', 'titles', 'values']);
      for (const lang of ['cs', 'en', 'de']) assert.doesNotMatch(JSON.stringify([book, describeExcel(book, lang), privateDescription(book, { lang }).text]), /Přehled 2026|k 1\. 1\.|Zdraví|firstRow|above/);
    }
  });
});

test('titles that are no list are left out and nothing fails', () => {
  const columns = [['Jméno', 'Zdraví']];
  for (const titles of [null, undefined, 'Zdraví', 5, {}, true, [], [null], [5], [[null]], ['Zdraví']]) assert.deepEqual(sensitiveTopics({ columns, titles }).map((t) => t.topic), ['health'], JSON.stringify(titles));
  for (const titles of ['Zdraví', { 0: ['Zdraví'] }]) assert.deepEqual(sensitiveTopics({ columns: [['Jméno', 'Skóre']], titles }), []);
});
