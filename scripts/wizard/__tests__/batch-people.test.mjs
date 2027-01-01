// T100e (#1120), review of #1134: what must not get to the AI from a document (every example of the review) and what must not be left out in silence. All people are made up.
// Every protection is also run on a MUTANT without it, where the check must fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { findPeople, smallWords } from '#core/intake/batch/people.mjs';
import { BATCH } from '#core/intake/batch/limits.mjs';
import { say } from '#core/intake/xlsx/texts.mjs';
import { workbook } from '../../../core/intake/__tests__/build.mjs';
import { docx, pdf } from '../../../core/intake/__tests__/build-docs.mjs';
import { batch, guarded, readAll } from './batch-harness.mjs';
import { mutant, wiz } from './helpers.mjs';

const lines = (list) => findPeople(list, smallWords([list])).map((cells) => cells.map((c) => c.map((p) => (typeof p === 'string' ? p : `<${p.kind}>`)).join('')).join('|'));
const hide = (text) => lines([text])[0];
const SHAPES = 'batch/shapes.mjs', DESCRIBE = 'batch/describe.mjs';
/** The text for the AI from a few .txt files. */
const textOf = async (files, m, o) => (await batch(files, m, o)).text;

describe('1: a value hidden in one place is hidden in all of them', () => {
  test('without capitals in another file, in the same sentence, with a number behind it', () => guarded(async (m) => {
    const { text, prepared } = await batch([['a.txt', 'Zákazník: jan novák, tel. 603 123 456\nCena je 5 Kč'], ['b.txt', 'ten stůl si vyzvedl jan novák.\nVoláno: JAN  NOVÁK a Jan Novak']], m);
    assert.ok(!prepared.found.flat(3).some((p) => typeof p === 'string' && /nov[áa]k/i.test(p)), 'already in the first pass');
    assert.doesNotMatch(text, /nov[áa]k/i); assert.match(text, /ten stůl si vyzvedl Jméno 1\./); assert.match(text, /Cena je 5 Kč/);
  }, [DESCRIBE, 'cover(pieces, find, kindOf)', 'pieces'], ['batch/spread.mjs', 'if (!hits.length) return pieces;', 'return pieces;']));
  test('the last look at the finished text catches what the first pass missed', () => guarded(async (m) => {
    const docs = await readAll([['a.txt', 'Zákazník: jan novák'], ['b.txt', 'Popis: jan novák']], m), prepared = m.prepareBatch(docs, 'cs');
    prepared.found[1] = [[['Popis: jan novák']]]; // as if the first pass had left it there
    assert.doesNotMatch(m.describeBatch(prepared).text, /novák/);
  }, [DESCRIBE, 'if (!hits.length) return line;', 'return line;']));
  test('nothing hidden and not uncovered stands anywhere in the text, with names in tables, file names, links and differences', async () => {
    const files = [['smlouva jan novák.txt', 'Smlouva 2026-014\nObjednatel: jan novák\nCena: 100 Kč\nPodpis: petra malá'], ['smlouva-2.txt', 'Smlouva 2026-014\nObjednatel: eva tichá\nCena: 200 Kč\nPodpis: jan novák\nplatí petra malá'],
      ['a.xlsx', workbook({ sheets: [{ name: 'hala beta', rows: [['Kód', 'jan novák'], ['2026-014', 'x']] }] })], ['c.txt', 'Zboží leží v hala beta u jan novák.']];
    const { text, hidden, prepared } = await batch(files);
    for (const h of hidden.filter((x) => !['text', 'match', 'number'].includes(x.kind))) assert.ok(!text.toLowerCase().includes(h.original.toLowerCase()), h.original);
    const id = hidden.find((h) => h.original === 'jan novák' && h.kind !== 'file').id, { describeBatch } = await import('#core/intake/batch/describe.mjs');
    const shown = describeBatch(prepared, { reveal: [id] }).text;
    assert.match(shown, /u jan novák\./); assert.doesNotMatch(shown, /petra|tichá|beta/);
  });
  test('ordinary words and short numbers behind a label do not take the same words elsewhere with them', async () => {
    const text = await textOf([['a.txt', 'Podpis: datum\nZákazník: 5\nPřevzal: 12. 5. 2026'], ['b.txt', 'Sleva od 5 kusů, datum dodání 12. 5. 2026.']]);
    assert.match(text, /Sleva od 5 kusů, datum dodání 12\. 5\. 2026\./);
  });
});

describe('2: contacts, numbers and addresses as people write them', () => {
  const GONE = {
    'volejte tel.603 123 456 hned': 'volejte tel.<phone> hned', 'mob.777888999': 'mob.<id>', 'Tel.030/1234567': 'Tel.<phone>', 'pište na 603.123.456': 'pište na <phone>', 'pište na 777 12 34 56': 'pište na <phone>', 'pište na 603/123456': 'pište na <phone>', 'call 555.123.4567': 'call <phone>',
    'dílna je 28. října 1234/5': 'dílna je <address>', 'Am Markt 5': 'Am <address>', 'web zelenka-truhlarna.cz je nový': 'web <link> je nový',
    'nar. 12. 5. 1985': 'nar. <id>', 'narozen 12. 3. 1985': 'narozen <id>', 'DOB 03/12/1985': 'DOB <id>',
    'Sort code: 20-00-00, Account no: 55779911': 'Sort code: <account>, Account no: <account>', 'VAT no. GB 123 4567 89': 'VAT no. <id>', 'v obci LS1 4DY': 'v obci <address>', 'Steuernummer 12/345/67890': 'Steuernummer <id>',
    'se sídlem v obci, IČO: 27074358, zapsaná': 'se sídlem v obci, IČO: <id>, zapsaná', 'kód 123456789': 'kód <id>', 'volat 030 1234567': 'volat <phone>', 'volat +420 603 123 456 12. 5. 2026': 'volat <phone> 12. 5. 2026',
  };
  test('all of them go', () => { for (const [from, to] of Object.entries(GONE)) assert.equal(hide(from), to); });
  test('dates, prices, sizes and numbers of orders stay', () => {
    for (const same of ['dodání 28. října 2026 a 28. října 14:00', 'cena 12 500 000 Kč, 120 500 000 Kč, 1 250,50 Kč', '123.456.789,00 €', 'rozměr 120 x 50 x 30 mm', 'zakázka Z-2026-014, 2026/0014, order.no 2026-014', 'DPH 21 %, VAT 20 % 5000', 'ocel S235JR, šroub M8x40', 'od 5. ledna 10 ks', '2026-01-05 a 5/1/2026', 'total 1,250,000.00 USD', 'sešit cenik.xlsx', '2. 5. 2026 17:00 2026-014']) assert.equal(hide(same), same);
    assert.equal(hide('Tloušťka 5 mm, Dlouhá 5'), '<name> 5 mm, <address>');
  });
  const without = (line, ...cut) => test(`the rule for "${line}" is needed`, () => guarded(async (m) => { assert.doesNotMatch(await textOf([['a.txt', line]], m), /\d{3}/); }, [SHAPES, ...cut]));
  without('se sídlem v obci, IČO: 27074358, zapsaná', "['id', behind(`(?:${ID_WORDS})${NO}`, NUMBER)],", '');
  without('kód 123456789', String.raw`\d{9,16}(?![\p{L}\p{N}-])`, String.raw`\d{99}(?![\p{L}\p{N}-])`);
  without('volat 030 1234567', String.raw`0\d{1,4}(?:[ /.-]?\d{2,4}){2,5}`, String.raw`0\d{99}`);
});

describe('3: names', () => {
  test('German: an article or an ending does not make a surname a thing', () => {
    const text = lines(['Das ist im Auftrag der Müller GmbH und wird für den Hof gemacht.', 'Wir haben an den Schneider und mit dem Krause geschrieben.', 'Das ist von der Leyen und nicht für mich.', 'Herr Hornung ist da und Klaus Hartung wird für die Lieferung zahlen.', 'Das Angebot, das Krause schickt, ist die Lieferung.', 'Zeit KG und Nummer GmbH']).join('\n');
    for (const name of ['Müller', 'Schneider', 'Krause', 'Leyen', 'Hornung', 'Hartung', 'Zeit', 'Nummer GmbH']) assert.ok(!text.includes(name), `${name}\n${text}`);
    assert.equal(hide('Die Auftragsbestätigung und die Rechnung ist für das Blech und die Gesamtsumme.'), 'Die Auftragsbestätigung und die Rechnung ist für das Blech und die Gesamtsumme.');
  });
  test('capitals: a first name, and words that also stand with small letters', () => {
    const list = lines(['JAN MALÝ', 'JAN NOVÝ', 'ČERNÝ JAN', 'jan má malý, nový a černý stůl', 'PVC a CNC']);
    assert.deepEqual(list, ['<name>', '<name>', '<name>', 'jan má malý, nový a černý stůl', 'PVC a CNC']);
  });
});

describe('4: the name of a file goes through the same rules', () => {
  test('a number in it hides it and it is in the list of what is hidden', () => guarded(async (m) => {
    for (const name of ['faktura 603123456.txt', 'smlouva 8555121234.txt', 'smlouva_855512_1234.txt', 'faktura-27074358.txt', 'konto 55779.txt', 'smlouva Novák.txt']) {
      const { text, hidden } = await batch([[name, 'Popis a cena'], ['cenik.txt', 'Cena a datum']], m);
      assert.ok(!text.includes(name) && !/\d{4}/.test(text), name); assert.equal(hidden.find((h) => h.kind === 'file')?.original, name);
    }
  }, [DESCRIBE, 'if (plainName(doc.name, find)) return', 'if (true) return'], [DESCRIBE, 'some((p) => typeof p !== \'string\')', 'some(() => false)']));
  test('an ordinary one with a date or a number of an order stays', async () => {
    const text = await textOf([['objednavka-2026-014.txt', 'Popis a cena'], ['faktura 2026-01-15.txt', 'Cena a datum'], ['cenik_20260115.txt', 'Cena']]);
    for (const name of ['objednavka-2026-014', 'faktura 2026-01-15', 'cenik_20260115']) assert.ok(text.includes(name), name);
  });
});

describe('6: files that look the same', () => {
  const form = (...more) => ['Smlouva o dílo', 'Číslo: 2026-01', 'Cena: 100 Kč', 'dodání do deseti dnů', 'platba předem', 'záruka dva roky', ...more].join('\n');
  test('a line only one of them has is told, also a row of items without a colon and a missing line', () => guarded(async (m) => {
    const text = await textOf([['a.txt', form('ocel 3 kusy 360 Kč')], ['b.txt', form('ocel 9 kusy 990 Kč', 'objednatel neplatí nic a pokuta je 10 % denně').replace('2026-01', '2026-02').replace('záruka dva roky\n', '')]], m);
    assert.match(text, /Stejně vypadají/); assert.match(text, /`Číslo: 2026-01, 2026-02`/);
    assert.match(text, /Soubor 2: `objednatel neplatí nic a pokuta je 10 % denně`/); assert.match(text, /Soubor 2: `ocel 9 kusy 990 Kč`/);
    assert.ok(text.includes(`${say('cs', 'batch.lacks')}\nSoubor 2: \`záruka dva roky\``), text);
    assert.doesNotMatch(text, /Soubor 2: `Číslo/, 'what stands among the differences is not said twice');
  }, ['batch/similar.mjs', 'if (!isTold(filled[file][n])) put(', 'if (false) put(']));
  test('what does not fit is counted, and all stays under the cap', () => guarded(async (m) => {
    const long = (n) => form(...Array.from({ length: 700 }, (_, i) => `řádek ${i} v souboru ${n} má vlastní dlouhé znění a číslo ${n * 1000 + i}`));
    const text = await textOf([['a.txt', long(1)], ['b.txt', long(2)], ['c.txt', long(3)]], m), rest = /Odlišných řádků, které se sem nevešly: (\d+)/.exec(text);
    assert.ok(text.length <= BATCH.allChars); assert.ok(rest, 'said'); assert.equal((text.match(/^Soubor [23]: `/gm) ?? []).length + Number(rest[1]), 1400);
  }, [DESCRIBE, 'left += lines.length - kept.length;', '']));
  test('tables of one form too: a formula only the second one has', async () => {
    const book = (rows) => workbook({ sheets: [{ name: 'Ceník', rows }] }), head = ['Kód', 'Cena', 'Popis', 'Stav', 'Datum', 'Množství'];
    const { text } = await batch([['a.xlsx', book([head, ['x', 1, 'a', 'b', 'c', 2]])], ['b.xlsx', book([[...head, 'Sleva'], ['x', 1, 'a', 'b', 'c', 2, 3], ['y', 1, 'a', 'b', 'c', 2, 3]])]]);
    assert.match(text, /Stejně vypadají/); assert.match(text, /Soubor 2: .*Sleva/);
  });
});

describe('7, 8 and what had no quick test', () => {
  test('filled fields of a form in a PDF are read in their place and hidden as any text', () => guarded(async (m) => {
    const form = pdf([['Objednávka', 'Zákazník:', 'Popis:']], { fields: [{ x: 200, line: 1, value: 'jan novák' }, { x: 200, line: 2, value: 'stůl na míru' }, { x: 200, line: 4, value: 'skryté pole', more: '/F 2' }] });
    const [doc] = await readAll([['a.pdf', form]], m), text = await textOf([['a.pdf', form]], m);
    assert.ok(doc.lines.includes('Zákazník:\tjan novák'), doc.lines.join('\n')); assert.match(text, /stůl na míru/); assert.doesNotMatch(text, /novák/);
  }, ['batch/pdf.mjs', '...filledIn(await within(page.getAnnotations(), tick))', '']));
  test('one number on every line of two long listings does not hold the page', () => guarded(async (m) => {
    const word = (n) => [...String(n)].map((d) => 'abcdefghij'[d]).join(''), list = (name) => Array.from({ length: 1500 }, (_, i) => `${name}${word(i)} 2026-014 kus`).join('\n');
    const docs = await readAll([['a.txt', list('alfa')], ['b.txt', list('beta')]], m), prepared = m.prepareBatch(docs, 'cs'), from = performance.now();
    assert.match(m.describeBatch(prepared).text, /2026-014/);
    assert.ok(performance.now() - from < 2500, `${Math.round(performance.now() - from)} ms`);
  }, ['batch/links.mjs', 'if (list.length < BATCH.linkPlaces ||', 'if (true ||']));
  test('invisible signs go', () => guarded(async (m) => assert.deepEqual((await readAll([['a.txt', 'jedna\u200bdva\u202etři']], m))[0].lines, ['jedna dva tři']), ['batch/lines.mjs', "c.replace(INVISIBLE, ' ')", 'c']));
  test('the header and the footer of a Word file are read', () => guarded(async (m) => {
    const part = (t) => `<w:hdr><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:hdr>`;
    assert.deepEqual((await readAll([['a.docx', docx(['tělo'], { parts: { 'word/header1.xml': part('nahoře'), 'word/footer1.xml': part('dole') } })]], m))[0].lines.sort(), ['dole', 'nahoře', 'tělo']);
  }, ['batch/docx.mjs', 'zip.names.filter((n) => REST.test(n))', '[]']));

  /** The list of files with a made-up page around it: only what is taken and what is said. */
  function list(script, caps) {
    const state = { items: [], problem: '' }, h = { win: { setTimeout }, tr: (k, v) => (v ? `${k}=${v.n}` : k), intake: { BATCH: caps, LIMITS: { fileBytes: 1e9 } }, getState: () => state, say: String, changed() {}, settled() {}, post() {} };
    return { state, batch: script.create(h) };
  }
  const file = (name, size = 1) => ({ file: { name, size, lastModified: 1, arrayBuffer: () => new Promise(() => {}) } });
  const caps = async (check, ...cuts) => { check(wiz('soubor-davka')); for (const [from, to] of cuts) assert.throws(() => check(mutant('soubor-davka', from, to)), assert.AssertionError, from); };
  test('the caps on the number and the size of files hold and are said', () => caps((script) => {
    const many = list(script, { files: 2, bytes: 100 }); many.batch.add([file('a'), file('b'), file('c')]);
    assert.deepEqual([many.state.items.length, many.state.problem], [2, 'file.over=1']);
    const big = list(script, { files: 9, bytes: 100 }); big.batch.add([file('a', 60), file('b', 60), file('c', 30)]);
    assert.deepEqual([big.state.items.map((i) => i.name), big.state.problem], [['a', 'c'], 'file.over=1']);
  }, ['count + 1 > MOST ||', ''], ['|| bytes + file.size > MOST_BYTES', '']));
  test('a dropped folder: what would not open and what is behind the cap is counted by the wizard and said by the list', async () => {
    const FR = wiz('soubor-ram'), one = (name, fails) => ({ isFile: true, fullPath: `/d/${name}`, file: (ok, no) => (fails ? no() : ok({ name })) });
    const dir = (list, broken) => ({ createReader: () => { let read = false; return { readEntries: (ok, no) => { if (broken) no(); else { ok(read ? [] : list); read = true; } } }; } });
    assert.deepEqual(await FR.walk([dir([one('a'), one('b', true), dir([], true)])]), { files: [{ file: { name: 'a' }, path: 'd/a' }], missed: 2, more: false });
    const all = await FR.walk([dir(Array.from({ length: FR.MAX_ENTRIES + 5 }, (_, i) => one(`f${i}`)))]);
    assert.deepEqual([all.files.length, all.more], [FR.MAX_ENTRIES, true]);
    const l = list(wiz('soubor-davka'), { files: 9, bytes: 100 }); l.batch.add([file('a')], { missed: 2, more: true });
    assert.equal(l.state.problem, 'file.folder.missed=2 file.folder.big=1');
  });
});
