// T89f (#841): sensitive topics - every topic in three languages, ordinary ideas stay silent, concrete consent, no approval by anybody else.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SENSITIVE_TOPICS, sensitiveTopics } from '../sensitive.mjs';
import { TEXTS } from '../xlsx/texts.mjs';
import { absolute } from './build.mjs';

const PINS = {
  payroll: '1:a08a394b7514',
  health: '1:503cd9bfaed0',
  attendance: '1:cd45380ec29f',
  evaluation: '1:5a73efdebe0e',
  recruitment: '2:aff9843607e0',
};
const LANGS = ['cs', 'en', 'de'];
const topics = (idea, file) => sensitiveTopics({ idea, file }).map((t) => t.topic);

const IDEAS = {
  payroll: {
    cs: ['Appka na výpočet mezd', 'Chci spočítat mzdu brigádníků', 'vyplatni pasky pro lidi', 'Přehled platů ve firmě', 'Jaký plat má kdo v týmu', 'Vyplácení brigádníků'],
    en: ['Calculate the salaries of our team', 'A payroll app', 'Print payslips', 'Paychecks'],
    de: ['Eine Lohnabrechnung für die Firma', 'Gehälter berechnen', 'Loehne und Zuschlaege', 'Stundenlohn der Aushilfen'],
  },
  health: {
    cs: ['Deník nemocí dětí', 'Seznam pacientů a jejich léky', 'Zapisovat krevní tlak', 'Zdravotní záznamy', 'Údaje o zdraví dětí', 'Sledovat své zdraví', 'Evidence zdraví', 'Evidence našeho zdraví', 'Zdraví'],
    en: ['A list of patients', 'Track my blood pressure', 'Health records of the family'],
    de: ['Krankheitstage der Kinder', 'Eine Patientenliste', 'Blutdruck notieren'],
  },
  attendance: {
    cs: ['Docházka zaměstnanců', 'Zapisovat odpracované hodiny', 'evidence pracovní doby', 'Příchody a odchody lidí', 'Evidence hodin zaměstnanců'],
    en: ['Staff attendance', 'A timesheet for the team', 'Sum the hours worked', 'Staff can clock in and out', 'Employees clock in by phone', 'Staff clock in by phone'],
    de: ['Arbeitszeiterfassung für fünf Leute', 'Anwesenheit im Kurs', 'Stundenzettel ausfüllen'],
  },
  evaluation: {
    cs: ['Roční hodnocení zaměstnanců', 'Chci hodnotit naše pracovníky', 'Hodnocení lidí v týmu', 'Hodnotící pohovory', 'Hodnocení našich nových zaměstnanců'],
    en: ['A yearly performance review', 'Rate our employees', 'Employee evaluation form', 'Rate our new employees'],
    de: ['Mitarbeiterbewertung einmal im Jahr', 'Mitarbeiter bewerten', 'Beurteilung der Mitarbeiter', 'Bewertung unserer neuen Mitarbeiter'],
  },
  recruitment: {
    cs: ['Třídění životopisů', 'Výběr uchazečů', 'Nábor do skladu', 'Výběr nových zaměstnanců'],
    en: ['Sort job applications', 'Compare the applicants', 'Recruitment for the warehouse', 'Hiring new people', 'Sort résumés', 'Resumes', 'Résumés.'],
    de: ['Bewerber vergleichen', 'Bewerbungen sortieren', 'Lebensläufe vergleichen'],
  },
};
const ORDINARY = [
  'seznam knih', 'Zdravím, chci appku na recepty', 'Hodnocení filmů, které jsme viděli', 'Kdy platí záruka a kolik stojí platba kartou', 'Vyplatí se jezdit vlakem?', 'Lekce angličtiny', 'Kniha jízd',
  'Hodnocení filmů od lidí', 'Hodnocení restaurací. Zaměstnanci mají slevu.',
  'Na zdraví! Seznam piv', 'Appka mě ráno zdraví', 'Evidence hodin klavíru', 'Vyplácení výher ve hře',
  'a list of books', 'A game with a health bar', 'Healthy recipes', 'Rate films I have seen', 'Opening hours of shops', 'Be patient and resume the game', 'People rate restaurants', 'Car diagnostics log',
  'Přání ke štěstí, zdraví a lásce', 'Kategorie: knihy, zdraví, sport', 'Books, health, sport', 'Evidence hostů. Appka je zdraví.', 'The film resumes. Popcorn is ready.',
  'Postava, Health, Mana', 'Jídlo; Bydlení; Zdraví', 'zdravi.xlsx', 'health.csv', 'Name\nHealth',
  'Hiring a car', 'Clock in the kitchen', 'The game resumes',
  'eine Bücherliste', 'Lohnt sich das Auto?', 'Rezepte bewerten', 'Wer hat die Schlüssel behalten und gehalten', 'Ein Wagenbuch',
];

describe('topics', () => {
  for (const [topic, byLang] of Object.entries(IDEAS)) for (const lang of LANGS) {
    test(`${topic} is recognised in ${lang}`, () => { for (const idea of byLang[lang]) assert.deepEqual(topics(idea), [topic], idea); });
  }
  test('every topic has its ideas here', () => assert.deepEqual(Object.keys(IDEAS), Object.keys(SENSITIVE_TOPICS)));
  test('an ordinary idea says nothing, and neither does the same text in a file', () => {
    for (const text of ORDINARY) { assert.deepEqual(topics(text), [], text); assert.deepEqual(topics('Seznam', text), [], `file: ${text}`); }
  });
  test('the fixed sentences of a file description say nothing by themselves', () => {
    for (const [lang, texts] of Object.entries(TEXTS)) for (const [k, v] of Object.entries(texts)) assert.deepEqual(topics('', v), [], `${lang} ${k}`);
  });
  test('the file counts too, whatever the language of the texts is; more topics come together', () => {
    assert.deepEqual(topics('Seznam', 'Sloupce: Jméno, Mzda, Docházka'), ['payroll', 'attendance']);
    assert.deepEqual(sensitiveTopics({ file: '| Gehalt |', lang: 'cs' })[0].consent, SENSITIVE_TOPICS.payroll.consent.cs);
  });
  test('a bare word counts as the whole idea or as the whole name of a sheet, never as a cell or the name of the file', () => {
    const inSheets = (...sheets) => sensitiveTopics({ idea: 'Seznam', sheets }).map((t) => t.topic);
    for (const [word, topic] of [['Zdraví', 'health'], ['Health', 'health'], ['Resumes', 'recruitment']]) {
      assert.deepEqual(topics(word), [topic], word);
      assert.deepEqual(inSheets('List1', word), [topic], `sheet ${word}`);
      for (const file of [word, `| ${word} |`, `Name\n${word}\nNote`, `${word}.xlsx`]) assert.deepEqual(topics('Seznam', file), [], file);
    }
    for (const sheet of ['Zdraví prosperující firma', 'Health bar', 'Game resumes', 'Knihy, zdraví']) assert.deepEqual(inSheets(sheet), [], sheet);
  });
  const inColumns = (find, ...columns) => find({ idea: 'Seznam', columns }).map((t) => t.topic);
  const PEOPLE_TABLES = [
    ['Jméno', 'Oddělení', 'Zdraví'], ['Employee', 'Team', 'Health'], ['Name', 'Gesundheit'], ['Kind', 'Gesundheit'], ['Příjmení a jméno', 'Zdraví'], ['Jméno zaměstnance', ' ZDRAVÍ: '],
    ['Dítě', 'Zdraví'], ['Děti', 'Zdraví'], ['Osoba', 'Zdraví'], ['Klient', 'Zdraví'], ['Pracovník', 'Zdraví'], ['Child', 'Health'], ['Person', 'Health'], ['Client', 'Health'], ['Worker', 'Health'], ['Staff', 'Health'], ['Member', 'Health'],
    ['Člen', 'Zdraví'], ['Členové', 'Zdraví'], ...['Hráč', 'Hráči', 'Hráče', 'Hráčů', 'Přezdívka hráče', 'Seznam členů', 'Člena', 'Členka'].map((c) => [c, 'Zdraví']), ['Brigádník', 'Zdraví'],
    // German words for people stand next to "Health": "Gesundheit" is found without them, so it would guard nothing
    ...['Kinder', 'Namen', 'Kundenname', 'Familienname', 'Rufname', 'Vorname', 'Nachname', 'Mitarbeiter', 'Schüler', 'Schueler'].map((c) => [c, 'Health']),
    ['Jméno', 'Zdraví: 1-5'], ['Jméno', 'Zdraví 1 až 5'], ['Name', 'Health 1 to 5'], ['Kinder', 'Health: 1 bis 5'],
    ['Jméno', 'Zdraví (1-5)'], ['Name', 'Health (%)'], ['Name', 'Health [%]'], ['Jméno', 'Zdraví 1-5'], ['Jméno', 'Zdraví %'], ['Jméno', 'Zdraví (1-5'],
    ['Žák', 'Zdraví'], ['Student', 'Health'], ['Surname', 'Health'],
  ];
  const OTHER_TABLES = [['Postava', 'Health', 'Mana'], ['Jídlo', 'Bydlení', 'Zdraví'], ['Název', 'Zdraví'], ['Detail', 'Zdraví'], ['Postava', 'Health (%)'], ['Produktname', 'Health'], ['Kind', 'Health'], ['Jméno', 'Health bar 1 to 5'], ['Jméno', '(Zdraví)'], ['Jméno', 'Health bar'], ['Jméno', 'Oddělení'], ['Hračka', 'Zdraví'], ['Hračky', 'Zdraví'], ['Členění', 'Zdraví', 'Bydlení']];
  test('a bare word is also the whole name of a column, when the same sheet has a column with people', () => {
    for (const columns of PEOPLE_TABLES) assert.deepEqual(inColumns(sensitiveTopics, columns), ['health'], columns.join());
    for (const columns of OTHER_TABLES) assert.deepEqual(inColumns(sensitiveTopics, columns), [], columns.join());
    assert.deepEqual(inColumns(sensitiveTopics, ['Jméno', 'Oddělení'], ['Postava', 'Health']), [], 'people in another sheet do not count');
    assert.deepEqual(inColumns(sensitiveTopics, ['Postava', 'Health'], ['Jméno', 'Zdraví']), ['health'], 'every sheet is looked at');
  });
  const BUDGET = ['Jídlo', 'Bydlení', 'Zdraví'], TEAMS = ['Oddělení', 'Zdraví'];
  const under = (find, title, ...columns) => find({ idea: 'Seznam', columns, titles: [[title]] }).map((t) => t.topic);
  const ORDINARY_TITLES = ['Osobní rozpočet', 'Rozpočet dětí', 'Statistiky hráčů', 'Klient: Alza', 'Student budget', 'Zdraví'];
  test('a title above the table makes it a table of people only by a word that names them', () => {
    for (const title of ['Zaměstnanci', 'Seznam zaměstnanců 2026', 'Žáci', 'Employees', 'Students', 'Mitarbeiter', 'Schüler']) assert.deepEqual(under(sensitiveTopics, title, TEAMS), ['health'], title);
    for (const title of ['Uchazeči', 'Applicants', 'Bewerber']) assert.deepEqual(under(sensitiveTopics, title, TEAMS), ['health', 'recruitment'], title);
    for (const title of ORDINARY_TITLES) assert.deepEqual(under(sensitiveTopics, title, BUDGET), [], title);
    assert.deepEqual(under(sensitiveTopics, 'Evidence pacientů 2026', ['Datum']), ['health'], 'the title may name the topic itself');
    assert.deepEqual(under(sensitiveTopics, 'Krevní', ['Tlak']), [], 'a pair of words never spans the title and a column');
    assert.deepEqual(under(sensitiveTopics, 'Zaměstnanci', ['Datum'], TEAMS), [], 'the title of another sheet does not count');
    assert.deepEqual(inColumns(sensitiveTopics, ['Osobní', 'Zdraví']), ['health'], 'without titles as before');
  });
  test('mutation: a title judged like a column reports an ordinary budget', async () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'sensitive.mjs'), 'utf8');
    assert.equal(source.split('hasPeople(t.above, TITLE_MATCHERS)').length, 2);
    const mutant = await import(`data:text/javascript,${encodeURIComponent(absolute(source.replace('hasPeople(t.above, TITLE_MATCHERS)', 'hasPeople(t.above)')))}`);
    for (const title of ORDINARY_TITLES.slice(0, 4)) assert.deepEqual(under(mutant.sensitiveTopics, title, BUDGET), ['health'], title);
  });
  test('a long name of a column full of numbers takes no quadratic time', () => {
    const started = performance.now();
    for (const long of [`Zdraví${' 1'.repeat(200_000)} x`, `Zdraví${' .'.repeat(200_000)} x`]) assert.deepEqual(inColumns(sensitiveTopics, ['Jméno', long]), []);
    assert.deepEqual(inColumns(sensitiveTopics, ['Jméno', `Zdraví${' 1'.repeat(200_000)}`]), ['health']);
    assert.ok(performance.now() - started < 5000);
  });
  const FILTER = '.filter((t) => hasPeople(t.simple) || hasPeople(t.above, TITLE_MATCHERS))';
  test('mutation: without the condition about people an ordinary table is reported', async () => {
    const source = readFileSync(join(import.meta.dirname, '..', 'sensitive.mjs'), 'utf8');
    assert.equal(source.split(FILTER).length, 2);
    const mutant = await import(`data:text/javascript,${encodeURIComponent(absolute(source.replace(FILTER, '')))}`);
    assert.deepEqual(inColumns(mutant.sensitiveTopics, OTHER_TABLES[0]), ['health']);
  });
  test('an ordinary word is found in the name of a column too, with or without people, and a pair of words never spans two columns', () => {
    for (const columns of [['Jméno', 'Diagnóza'], ['Klient', 'Diagnóza'], ['Datum', 'Krevní tlak']]) assert.deepEqual(inColumns(sensitiveTopics, columns), ['health'], columns.join());
    assert.deepEqual(inColumns(sensitiveTopics, ['Jméno', 'Mzda (Kč)']), ['payroll']);
    assert.deepEqual(inColumns(sensitiveTopics, ['Krevní', 'Tlak']), []);
    for (const text of ORDINARY) assert.deepEqual(inColumns(sensitiveTopics, [text]), [], text);
  });
  test('the idea and every answer are looked at on their own', () => {
    for (const idea of [['Zdraví', 'Ukládám knihy'], ['Seznam', '', 'Zdraví']]) assert.deepEqual(topics(idea), ['health'], idea.join());
    assert.deepEqual(topics(['Krevní', 'tlak']), []);
  });
  test('a real case is still found in a column, a sheet and the name of a file', () => {
    for (const file of ['Jméno, Diagnóza, Poznámka', 'Name\nBlood pressure', 'Evidence zdraví.xlsx', 'Zdravotní stav']) assert.deepEqual(topics('Seznam', file), ['health'], file);
    assert.deepEqual(sensitiveTopics({ sheets: ['Evidence zdraví', 'Mzdy'] }).map((t) => t.topic), ['payroll', 'health']);
  });
  test('capitals, missing diacritics and a decomposed text do not matter', () => {
    for (const idea of ['DOCHÁZKA', 'dochazka', 'docházka'.normalize('NFD')]) assert.deepEqual(topics(idea), ['attendance'], idea);
  });
  test('nothing in, nothing out; an unknown language gets English', () => {
    for (const input of [undefined, null, {}, { idea: '', file: null }]) assert.deepEqual(sensitiveTopics(input), []);
    for (const lang of ['xx', 'toString', '__proto__', null, undefined]) {
      const [{ warning, consent }] = sensitiveTopics({ idea: 'payroll', lang });
      assert.deepEqual([warning, consent], [SENSITIVE_TOPICS.payroll.warning.en, SENSITIVE_TOPICS.payroll.consent.en], String(lang));
    }
  });
});

describe('texts', () => {
  const all = Object.entries(SENSITIVE_TOPICS).flatMap(([topic, t]) => LANGS.map((lang) => ({ topic, lang, warning: t.warning[lang], consent: t.consent[lang] })));
  const FIRST_PERSON = { cs: /^Vím, že appka bude pracovat s/, en: /^I know that the app will work with /, de: /^Ich weiß, dass die App mit / };
  const GENERAL = /souhlasím|podmínk|I agree|terms|stimme zu|einverstanden|Bedingungen/i;
  /** Somebody else who would have to know or agree. */
  const SOMEBODY = /\bIT\b|[Ss]právc|[Vv]edouc|[Nn]adřízen|[Ss]chv[aá]l|[Aa]dministrator|[Mm]anager|[Ss]upervisor|[Aa]pprov|Vorgesetzt|[Gg]enehmig|Freigabe/;

  test('the consent is one concrete sentence of its topic in the first person, never a general "I agree"', () => {
    for (const { topic, lang, consent } of all) {
      assert.match(consent, FIRST_PERSON[lang], `${topic} ${lang}`);
      assert.doesNotMatch(consent, GENERAL, `${topic} ${lang}`);
      assert.ok(topics(consent).includes(topic), `${topic} ${lang}: names its own data`);
    }
    for (const field of ['warning', 'consent']) assert.equal(new Set(all.map((t) => t[field])).size, all.length, `${field}: no text is shared by two topics`);
  });
  test('no text and no step of the block wants anybody else to know or approve', () => {
    for (const { topic, lang, warning, consent } of all) for (const text of [warning, consent]) assert.doesNotMatch(text, SOMEBODY, `${topic} ${lang}`);
    const block = readFileSync(join(import.meta.dirname, '..', '..', '..', 'templates', 'blocks', 'consent', 'BLOCK.md'), 'utf8');
    const [before, never] = block.split('\n## Never\n');
    assert.doesNotMatch(before, SOMEBODY);
    assert.match(never, /^- Require a confirmation or an approval from anybody else/);
  });
  test('the warning about applicants does not claim that the strict EU rules already apply', () => {
    const { warning } = SENSITIVE_TOPICS.recruitment;
    for (const [lang, soon] of Object.entries({ cs: 'pro která EU zavádí přísná pravidla', en: 'for which the EU is introducing strict rules', de: 'dafür führt die EU strenge Regeln ein' })) assert.ok(warning[lang].includes(soon), lang);
  });
  // Apps ask again only when the version moves: a changed text with the old version would never be shown. Changed a text? Raise its `version`, then the pin.
  test('a text cannot change without its version', () => {
    const pins = Object.fromEntries(Object.entries(SENSITIVE_TOPICS).map(([topic, { version, warning, consent }]) => [topic, `${version}:${createHash('sha256').update(JSON.stringify([warning, consent])).digest('hex').slice(0, 12)}`]));
    assert.deepEqual(pins, PINS);
  });
});
