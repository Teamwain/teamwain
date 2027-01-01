// T73e (#842): the running page for a file over a small stand-in for the browser, so CI (no browser there) guards when a consent counts and who the page talks to.
// Every check runs on the real script and on a MUTANT with that one protection switched off, where it must fail. In a real browser: soubor-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { SENSITIVE_TOPICS, sensitiveTopics } from '#core/intake/sensitive.mjs';
import { say, TEXTS } from '#core/intake/xlsx/texts.mjs';
import { workbook } from '../../../core/intake/__tests__/build.mjs';
import { json, mutant, wiz } from './helpers.mjs';
import { catalogs, run, SITE } from './soubor-dom.mjs';

const real = wiz('soubor'), L = wiz('langs');

async function opened(script) { const page = run(script); page.start(); await page.choose(); return page; }
const agree = (page) => { page.tick('consent-description'); page.tick('consent-public'); };

/** name -> the check, and the mutation it must notice. */
const GUARDS = {
  'the sentence after the sending is brought into view': {
    from: "sent.scrollIntoView({ block: 'nearest' });", to: '',
    async check(script) {
      const page = await opened(script);
      agree(page);
      page.press('send');
      assert.equal(page.get('sent').seen, catalogs.cs['file.sent']);
    },
  },
  'a changed text takes the ticks back': {
    from: '      state.ticked = new Set();\n', to: '',
    async check(script) {
      const page = await opened(script);
      for (const change of [() => page.type('use', 'Počítám zásoby'), () => { page.tick('show-0'); page.press('ask-yes'); }]) {
        const before = page.get('preview').textContent;
        agree(page);
        assert.equal(page.get('send').disabled, false, 'all ticked');
        change();
        assert.notEqual(page.get('preview').textContent, before, 'the text is another one');
        assert.equal(page.get('consent-description').checked, false);
        assert.equal(page.get('send').disabled, true, 'the old ticks do not count');
        page.press('send');
        assert.deepEqual(page.sent, []);
      }
    },
  },
  'an answer makes the preview and the consent anew': {
    from: 'state[name] = e.target.value; paintApproval();', to: 'state[name] = e.target.value;',
    async check(script) {
      const page = await opened(script);
      assert.equal(page.get('consent-payroll'), null);
      page.type('pain', 'Počítám mzdy ručně');
      assert.match(page.get('preview').textContent, /Počítám mzdy ručně/);
      assert.ok(page.get('consent-payroll'), 'the topic of the answer has its sentence');
      page.type('pain', '');
      assert.equal(page.get('consent-payroll'), null);
    },
  },
  'a sheet called only "Zdraví" brings its sentence, a column of that name in a table without people does not': {
    from: ' sheets: books().flatMap((b) => b.sheets.map((s) => s.name)),', to: '',
    async check(script) {
      for (const [sheet, column, found] of [['Zdraví', 'Cena', true], ['Postavy', 'Zdraví', false]]) {
        const page = run(script);
        page.start();
        await page.choose('hra.xlsx', workbook({ sheets: [{ name: sheet, rows: [[column, 'Datum'], [1, 2]] }] }));
        assert.equal(page.get('consent-health') !== null, found, `${sheet} / ${column}`);
      }
    },
  },
  'a column called only "Zdraví" brings its sentence when the table has a column with people': {
    from: ' columns: columnsOf(books()),', to: '',
    async check(script) {
      for (const [text, found, name = 'tabulka.csv'] of [
        ['Jméno;Oddělení;Zdraví\nJana;Sklad;5\n', true], ['Employee;Team;Health\nJane;A;5\n', true], ['Name;Gesundheit\nJana;5\n', true],
        ['Postava,Health,Mana\nElf,5,6\n', false], ['Jídlo;Bydlení;Zdraví\n1;2;3\n', false], ['Jméno;Částka\nZdraví;5\n', false], ['Název;Cena\nx;5\n', false, 'zdravi.csv'], ['Název;Cena\nx;5\n', false, 'health.csv'],
      ]) {
        const page = run(script);
        page.start();
        await page.choose(name, new TextEncoder().encode(text));
        assert.equal(page.get('consent-health') !== null, found, `${name}: ${text}`);
      }
      const page = run(script);
      page.start();
      await page.choose('lide.xlsx', workbook({ sheets: [{ name: 'Lidé', rows: [['Jméno', 'Zdraví'], ['Jana', 5]], extra: '<autoFilter ref="A1:B2"/>' }] }));
      assert.ok(page.get('consent-health'), 'a workbook too');
      page.tick('consent-health'); page.tick('consent-public');
      page.press('send');
      assert.doesNotMatch(JSON.stringify([page.sent[0].data.text, Object.keys(page.sent[0].data)]), /Zdraví|columns/, 'the name of the column stays here');
    },
  },
  'a table whose header the reader does not recognise is looked at by its first row, which stays here': {
    from: '(firstRow.size || above.length ? firstRow : titles)', to: '(titles)',
    async check(script) {
      const csv = (text) => ['tabulka.csv', new TextEncoder().encode(text)];
      const xlsx = (...rows) => ['tabulka.xlsx', workbook({ sheets: [{ name: 'List1', rows }] })];
      for (const [file, found] of [
        [csv('Jméno;Oddělení;Zdraví\nJana;Sklad;dobré'), true], [csv('Jméno;Diagnóza\nJana;chřipka'), true], [xlsx(['Jméno', 'Zdraví'], ['Jana', 'dobré']), true], [xlsx(['Jméno', 'Zdraví'], ['Jana', 5]), true],
        [xlsx(['Klient', 'Diagnóza'], ['Jana', 'chřipka']), true], [csv('Postava;Health;Mana\nElf;100;50'), false], [csv('Postava;Health;Mana\nElf;plné;malá'), false], [csv('Jídlo;Bydlení;Zdraví\n1200;8000;300'), false], [xlsx(['Jídlo', 'Bydlení', 'Zdraví'], [1200, 8000, 300]), false],
      ]) {
        const page = run(script), name = `${file[0]}: ${found}`;
        page.start();
        await page.choose(...file);
        assert.equal(page.get('consent-health') !== null, found, name);
        if (!found) continue;
        page.tick('consent-health'); page.tick('consent-public');
        page.press('send');
        const { consent, ...rest } = page.sent[0].data;
        assert.doesNotMatch(JSON.stringify(rest), /Jméno|Klient|Oddělení|Zdraví|Diagnóza|firstRow|columns/, name);
        assert.deepEqual(consent.items.map((i) => Object.keys(i).join()), ['topic,version,text', 'topic,version,text']);
      }
    },
  },
  'names of columns under a title are looked at too, and nothing from the first rows leaves in the message': {
    from: '(firstRow.size || above.length ? firstRow : titles)', to: '([...titles.values()].some(Boolean) ? titles : firstRow)',
    async check(script) {
      const csv = (text) => ['tabulka.csv', new TextEncoder().encode(text)];
      const xlsx = (rows, extra) => ['tabulka.xlsx', workbook({ sheets: [{ name: 'List1', rows, extra }] })];
      const title = 'Přehled 2026', head = ['Jméno', 'Diagnóza'], long = `Přehled ${'velmi '.repeat(12)}dlouhý`;
      for (const [name, file, found] of [
        ['csv, text', csv(`${title};\nJméno;Diagnóza\nJana;chřipka\n`), true],
        ['csv, numbers', csv(`${title};\nJméno;Diagnóza;Dny\nJana;chřipka;5\n`), true],
        ['csv, an empty line between', csv(`${title}\n\nJméno;Zdraví;Dny\nJana;dobré;5\n`), true],
        ['csv, a long title', csv(`${long};\nJméno;Diagnóza\nJana;5\n`), true],
        ['xlsx, text', xlsx([[title], head, ['Jana', 'chřipka']]), true],
        ['xlsx, an empty row between', xlsx([[title], [], head, ['Jana', 5]]), true],
        ['xlsx, a filter on the 2nd row', xlsx([[title], head, ['Jana', 5]], '<autoFilter ref="A2:B3"/>'), true],
        ['xlsx, a long title', xlsx([[long], ['Jméno', 'Zdraví'], ['Jana', 5]]), true],
        ['xlsx, a filter on the title', xlsx([[title], head, ['Jana', 5]], '<autoFilter ref="A1:B3"/>'), true],
        ['the title names the topic', csv('Evidence pacientů 2026;\nJméno;Dny\nJana;5\n'), true],
        ['a game', csv('Moje hra;\nPostava;Health;Mana\nElf;5;6\n'), false],
        ['a budget', xlsx([['Rozpočet 2026'], ['Jídlo', 'Bydlení', 'Zdraví'], [1200, 8000, 300]]), false],
        ['one column, a household', csv('Domácnost\nJídlo\nDěti\nZdraví\n'), false],
        ['one column, books', xlsx([['Knihy'], ['Diagnóza']]), false],
      ]) {
        const page = run(script);
        page.start();
        await page.choose(...file);
        assert.equal(page.get('consent-health') !== null, found, name);
        if (!found) continue;
        page.tick('consent-health'); page.tick('consent-public');
        page.press('send');
        const { consent, ...rest } = page.sent[0].data;
        assert.doesNotMatch(JSON.stringify(rest), /Přehled|Evidence|dlouhý|Jméno|Zdraví|Diagnóza|firstRow|columns/, name);
        assert.deepEqual(consent.items.map((i) => Object.keys(i).join()), ['topic,version,text', 'topic,version,text']);
      }
    },
  },
  'a title above the table is handed over apart from the names of columns': {
    from: ' titles: titlesOf(books()),', to: '',
    async check(script) {
      const budget = 'Jídlo;Bydlení;Zdraví\n1200;8000;300\n', teams = 'Oddělení;Zdraví\nSklad;5\n';
      for (const [text, topics] of [
        [`Seznam zaměstnanců;\n${teams}`, ['health']], [`Evidence pacientů;\n${budget}`, ['health']],
        ...['Osobní rozpočet', 'Rozpočet dětí', 'Statistiky hráčů', 'Klient: Alza'].map((title) => [`${title};;\n${budget}`, []]),
        ['Úkoly\nZavolat na nábor\n', []],
      ]) {
        const page = run(script);
        page.start();
        await page.choose('tabulka.csv', new TextEncoder().encode(text));
        assert.deepEqual(['health', 'recruitment'].filter((t) => page.get(`consent-${t}`)), topics, text);
        if (!topics.length) continue;
        page.tick('consent-health'); page.tick('consent-public');
        page.press('send');
        const { consent, ...rest } = page.sent[0].data;
        assert.doesNotMatch(JSON.stringify(rest), /zaměstnanc|Evidence|Zdraví|titles|above/, text);
        assert.deepEqual(consent.items.map((i) => Object.keys(i).join()), ['topic,version,text', 'topic,version,text']);
      }
    },
  },
  'showing a name takes the ticks back, also when no question was answered': {
    from: '      state.ticked = new Set();\n', to: '      if (use || pain) state.ticked = new Set();\n',
    async check(script) {
      const page = await opened(script);
      agree(page);
      page.tick('show-0'); page.press('ask-yes');
      assert.equal(page.get('send').disabled, true);
      page.press('send');
      assert.deepEqual(page.sent, []);
    },
  },
  'a site whose address only begins like ours gets nothing': {
    from: 'e.origin !== win.location.origin', to: '!e.origin.startsWith(win.location.origin)',
    async check(script) {
      const page = run(script);
      page.start({}, { origin: `${SITE}.evil` });
      assert.equal(page.get('file'), null);
    },
  },
  'only the wizard of our own site starts the page': {
    from: ' || e.origin !== win.location.origin', to: '',
    async check(script) {
      const page = run(script);
      for (const origin of ['https://other.example', 'null', '']) page.start({}, { origin });
      assert.equal(page.get('file'), null, 'another site gets nothing');
      page.start();
      assert.ok(page.get('file'));
    },
  },
  'only the window above starts the page': {
    from: 'e.source !== win.parent || ', to: '',
    async check(script) {
      const page = run(script);
      for (const source of [null, page.win, {}]) page.start({}, { source });
      assert.equal(page.get('file'), null);
    },
  },
  'the approved text goes only to the site that started the page': {
    from: 'win.parent.postMessage(approved, wizard)', to: "win.parent.postMessage(approved, '*')",
    async check(script) {
      const page = await opened(script);
      agree(page);
      page.press('send');
      assert.deepEqual(page.sent.map((m) => [m.to, m.data.text]), [[SITE, page.get('preview').textContent]]);
    },
  },
  'an answer with empty lines: the preview shows it in one line and exactly that is sent (T73i)': {
    from: 'oneLine(v).slice(0, max)', to: "String(v || '').trim().slice(0, max)",
    async check(script) {
      const page = await opened(script);
      page.type('use', 'Počítám zásoby.\n\nKaždé ráno.');
      page.type('pain', 'Trvá to.\n\nA pletu se.');
      agree(page);
      page.press('send');
      const [{ data }] = page.sent;
      assert.equal(data.text, page.get('preview').textContent);
      assert.ok(data.text.startsWith('Nápad: Sklad\nK čemu soubor používám: Počítám zásoby. Každé ráno.\nCo mi na něm vadí: Trvá to. A pletu se.\n\n'), data.text.slice(0, 200));
    },
  },
  'a sensitive topic split between two lines of an answer brings its sentence: they are sent as one line (T73i)': {
    from: '[o.idea, o.use, o.pain].map(oneLine)', to: '[o.idea, o.use, o.pain]',
    async check(script) {
      const page = await opened(script);
      page.type('use', 'Zapisuji mental\nhealth');
      assert.match(page.get('preview').textContent, /mental health/);
      assert.ok(page.get('consent-health'));
    },
  },
  'a second start changes nothing': {
    from: ' || project) return;', to: ') return;',
    async check(script) {
      const page = run(script);
      page.start();
      page.start({ lang: 'en', isPublic: false, idea: 'Something else' });
      await page.choose();
      assert.equal(page.win.document.documentElement.lang, 'cs');
      assert.ok(page.get('consent-public'), 'the project stays public');
      assert.match(page.get('preview').textContent, /Sklad/);
    },
  },
};

describe('the running page for a file', () => {
  for (const [name, { from, to, check }] of Object.entries(GUARDS)) {
    test(name, () => check(real));
    test(`mutation: ${name}`, () => assert.rejects(check(mutant('soubor', from, to)), { name: 'AssertionError' }));
  }
});

describe('one language on the page for a file (T92r, #1052)', () => {
  const all = Object.fromEntries(L.LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
  const PAY = new TextEncoder().encode('Jméno;Mzda\nJana Nováková;5\n');
  /** What the wizard side sends into the frame for a person with the wizard in `lang`, and what it takes back. */
  function wizardSide(ram, lang) {
    const told = [], got = [], win = new EventTarget();
    const frame = Object.assign(new EventTarget(), { setAttribute() {}, contentWindow: { postMessage: (m) => told.push(m) } });
    ram.mount({ ownerDocument: { documentElement: { getAttribute: () => 'light' }, defaultView: win, createElement: () => frame }, appendChild() {} }, { lang, isPublic: true, idea: 'Sklad', title: 'x', onApproved: (a) => got.push(a) });
    frame.dispatchEvent(new Event('load'));
    return { start: told.find((m) => m.type === ram.START), got, reply: (data) => win.dispatchEvent(Object.assign(new Event('message'), { source: frame.contentWindow, data })) };
  }
  async function check(ram) {
    for (const own of L.LANGS) {
      const side = wizardSide(ram, own), page = run(real, all);
      page.start(side.start);
      const lang = page.win.document.documentElement.lang, tr = all[lang];
      page.get('file').listeners.change({ target: { files: [{ name: 'x.csv', size: 0, arrayBuffer: async () => new ArrayBuffer(0) }] } });
      await new Promise((ok) => { setTimeout(ok, 30); });
      assert.ok(page.get('files').textContent.includes(say(lang, 'error.empty')));
      assert.ok(Object.values(TEXTS[lang] ?? {}).includes(say(lang, 'error.empty')), `${own}: the error is in ${lang}`);
      await page.choose('mzdy.csv', PAY);
      const [{ warning, consent }] = sensitiveTopics({ idea: 'payroll', lang });
      assert.equal(lang, own);
      assert.equal(warning === SENSITIVE_TOPICS.payroll.warning.en, own === 'en', `${own}: not in English`);
      assert.equal(page.get('title').textContent, tr['file.found.title']);
      assert.equal(page.get('warning-payroll').textContent, warning, `${own}: the warning is in ${lang}`);
      const consents = [consent, tr['file.consent.public']];
      for (const text of consents) assert.ok(page.get('approval').textContent.includes(text), `${own}: ${text}`);
      page.tick('consent-payroll'); page.tick('consent-public'); page.press('send');
      side.reply(page.sent[0].data);
      assert.equal(side.got.length, 1, `${own}: the wizard takes it`);
      assert.equal(side.got[0].consent.lang, lang);
      assert.deepEqual(side.got[0].consent.items.map((i) => i.text), consents);
    }
  }
  test('for every language of the wizard the texts, errors, warnings and consents are in one language, and the record names it', () => check(wiz('soubor-ram')));
  test('mutation: the language of a project sent into the frame instead of the one of the wizard', () => assert.rejects(check(mutant('soubor-ram', 'lang: o.lang', 'lang: L.projectLang(o.lang)')), { name: 'AssertionError' }));
});
