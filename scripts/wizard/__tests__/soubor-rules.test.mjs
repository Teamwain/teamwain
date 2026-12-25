// T73g (#1104): the page for a file offers the rules hidden in macros and sends none of them by itself. As in soubor-page.test.mjs, every check runs on the real script and on a MUTANT where it must fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { vbaProject, workbook } from '../../../core/intake/__tests__/build.mjs';
import { json, mutant, wiz } from './helpers.mjs';
import { catalogs, run } from './soubor-dom.mjs';

const cs = catalogs.cs;
const vml = (label, macro) => `<xml><v:shape><v:textbox><div>${label}</div></v:textbox><x:ClientData ObjectType="Button"><x:FmlaMacro>[0]!${macro}</x:FmlaMacro></x:ClientData></v:shape></xml>`;
const PRINT = 'Sub TiskKrejci()\n  Worksheets("Tajemstvi").PrintOut\nEnd Sub\n';
const DISCOUNT = 'Function SlevaZelenka(zakaznik)\n  \' sleva pro Novotneho\n  If hotovo >= 8 Then SlevaZelenka = 0.05\nEnd Function\n';
const ROUND = 'Sub Zaokrouhli()\n  If cena > 750 Then cena = 800\nEnd Sub\n';
const long = (name, line) => `Sub ${name}()\n${Array.from({ length: 100 }, (_, i) => `  ${line(i)}`).join('\n')}\nEnd Sub\n`;
const file = (vba, extra) => workbook({ sheets: [{ name: 'Sklad', rows: [['Kód', 'Cena'], ['a', 1]], ...extra }], vba: vbaProject(vba) });
const FILE = file({ Pravidla: PRINT + DISCOUNT + ROUND }, { vml: vml('Spočítat slevu', 'SlevaZelenka') });
const BEHIND = ['Tisk', 'Tisk2'].map((name) => long(name, (i) => `Worksheets("List dlouheho jmena ${i}").PrintOut`)).join('') + 'Sub Sleva()\n  If a > 750 Then b = 800\nEnd Sub\n';
const SECRETS = ['zakaznik', 'Novotn', 'hotovo', '0.05', '750', '800', 'Tajemstvi', 'SlevaZelenka', 'Zaokrouhli', 'TiskKrejci', 'Spočítat'];

async function opened(script, bytes = FILE) { const page = run(script); page.start(); await page.choose('sklad.xlsm', bytes); return page; }
const preview = (page) => page.get('preview').textContent;
/** Ticks everything, sends, and gives the text that left. */
function sentText(page) {
  for (const id of ['consent-description', 'consent-public']) page.tick(id);
  page.press('send');
  assert.equal(page.sent.length, 1);
  return page.sent[0].data.text;
}

const GUARDS = {
  'without a click nothing of the macros is sent, not even after the list and a text were opened': {
    from: 'reveal: new Set(), open', to: 'reveal: new Set(intake.privateDescription(book, {}).hidden.map((h) => h.id)), open',
    async check(script) {
      for (const look of [false, true]) {
        const page = await opened(script);
        if (look) { page.press('rules-open'); page.press('look-0'); page.press('look-1'); }
        const text = sentText(page);
        for (const secret of SECRETS) assert.ok(!text.includes(secret), secret);
      }
    },
  },
  'looking at a text does not send it': {
    from: 'state.open.add(what); state.asking', to: 'state.open.add(what); state.reveal.add(what); refresh(id); state.asking',
    async check(script) {
      const page = await opened(script);
      page.press('rules-open'); page.press('look-0');
      assert.ok(!preview(page).includes('hotovo'));
      assert.ok(page.get('rules-none'));
    },
  },
  'the list shows every macro, those with rules first, with its button and its whole text': {
    from: '[...rules.filter((r) => r.decides), ...rules.filter((r) => !r.decides)]', to: 'rules.filter((r) => r.decides)',
    async check(script) {
      const page = await opened(script);
      assert.equal(page.get('rule-0'), null, 'closed at first');
      page.press('rules-open');
      assert.deepEqual([0, 1, 2].map((i) => page.get(`rule-${i}`)?.textContent), ['SlevaZelenka', 'Zaokrouhli', 'TiskKrejci']);
      assert.ok(page.get('rules').textContent.includes(cs['file.rules.buttons'].replace('{list}', 'Spočítat slevu')));
      page.press('look-0');
      assert.equal(page.get('rule-text-0').textContent, DISCOUNT.trimEnd());
      page.press('look-0');
      assert.equal(page.get('rule-text-0'), null);
    },
  },
  'one macro is sent only after the question, alone, and can be taken back': {
    from: '(on ? cover(list, id) : ask(what))', to: '(on ? cover(list, id) : reveal(list, id))',
    async check(script) {
      const page = await opened(script);
      page.press('rules-open'); page.press('rule-send-0');
      assert.ok(page.get('ask')?.textContent.includes(cs['file.rules.ask']));
      assert.ok(!preview(page).includes('hotovo'), 'asked, not sent');
      page.press('ask-no');
      assert.ok(!preview(page).includes('hotovo') && !page.get('ask'));
      page.press('rule-send-0'); page.press('ask-yes');
      assert.ok(preview(page).includes('`If hotovo >= 8 Then SlevaZelenka = 0.05`'));
      assert.doesNotMatch(preview(page), /750|Tajemstvi/);
      page.press('rule-send-0');
      assert.ok(!preview(page).includes('hotovo'));
    },
  },
  'all at once: only in the open list, after one question; the preview is exactly what is sent': {
    from: "isOpen ? sender('rules-all'", to: "true ? sender('rules-all'",
    async check(script) {
      const page = await opened(script);
      assert.equal(page.get('rules-all'), null);
      page.press('rules-open'); page.press('rules-all');
      assert.equal(page.get('ask').textContent, cs['file.rules.many'].replace('{n}', '3'));
      assert.ok(!preview(page).includes('hotovo'));
      page.press('ask-yes');
      for (const text of ['hotovo >= 8', 'cena > 750', 'Tajemstvi']) assert.ok(preview(page).includes(text), text);
      const shown = preview(page);
      assert.equal(sentText(page), shown);
      page.press('rules-all');
      assert.doesNotMatch(preview(page), /hotovo|750|Tajemstvi/);
    },
  },
  'sending a macro takes the ticks back, and its topic brings its own consent': {
    from: '      state.ticked = new Set();\n', to: '',
    async check(script) {
      const page = await opened(script, file({ A: 'Sub Vypocet()\n  \' mzdy zaměstnanců\n  If a > 8 Then b = 5\nEnd Sub\n' }));
      page.tick('consent-description'); page.tick('consent-public');
      page.press('rules-open'); page.press('rule-send-0'); page.press('ask-yes');
      assert.ok(page.get('consent-payroll'));
      page.tick('consent-payroll');
      assert.equal(page.get('send').disabled, true);
    },
  },
  'nothing sent: one sentence says that the app will not know the rules, until something is sent': {
    from: "sent ? null : el('p', { id: 'rules-none' }", to: "true ? null : el('p', { id: 'rules-none' }",
    async check(script) {
      const page = await opened(script);
      assert.equal(page.get('rules-none')?.textContent, 'Appka tahle pravidla znát nebude, napiš je do přání.');
      page.press('rules-open'); page.press('rule-send-0'); page.press('ask-yes');
      assert.equal(page.get('rules-none'), null);
      page.press('rule-send-0');
      assert.ok(page.get('rules-none'));
    },
  },
  'a macro that did not fit whole says so': {
    from: "split('\\n').length < place.lines", to: "split('\\n').length < 0",
    async check(script) {
      const long = `Sub Dlouhe()\n${Array.from({ length: 200 }, (_, i) => `  If cena > ${i + 100} Then sleva = ${i}`).join('\n')}\nEnd Sub\n`;
      const page = await opened(script, file({ A: long + ROUND }));
      page.press('rules-open'); page.press('look-0');
      assert.equal(page.get('rule-text-0').textContent, long.trimEnd(), 'the person sees all of it');
      page.press('rules-all'); page.press('ask-yes');
      const said = page.get('rules').textContent;
      assert.ok(said.includes(cs['file.rules.cut']) && said.includes(cs['file.rules.sent']), 'the long one is cut, the short one is whole');
    },
  },
  'a rule behind two long macros without one reaches the AI, whole': {
    from: "decides: holds !== 'other'", to: "decides: holds === 'other'",
    async check(script) {
      const page = await opened(script, file({ A: BEHIND }));
      page.press('rules-open'); page.press('rules-all'); page.press('ask-yes');
      assert.ok(preview(page).includes('`If a > 750 Then b = 800`'));
      assert.ok(page.get('rules').children.at(-1).children[0].textContent.includes(cs['file.rules.sent']), 'the rule is first and whole');
    },
  },
  'a macro of which nothing went says so, with the advice, and not that the AI gets it or a part of it': {
    from: "!place.shown ? 'file.rules.left' : ", to: '',
    async check(script) {
      const rule = (i) => `If cena > ${i + 100} Then sleva = ${i} * dlouheJmenoPromenne`;
      const page = await opened(script, file({ A: long('Prvni', rule) + long('Druhe', rule) + long('Treti', rule) + long('Ctvrte', rule) }));
      page.press('rules-open'); page.press('rules-all'); page.press('ask-yes');
      const [first, , , last] = page.get('rules').children.at(-1).children.map((c) => c.textContent);
      assert.ok(first.includes(cs['file.rules.cut']) && !first.includes(cs['file.rules.left']));
      assert.ok(last.includes(cs['file.rules.left']), last);
      for (const k of ['sent', 'cut']) assert.ok(!last.includes(cs[`file.rules.${k}`]), k);
      for (const k of ['left', 'cut']) assert.match(cs[`file.rules.${k}`], /napiš do přání/);
    },
  },
  'the texts of macros are no rows of the table of names': {
    from: ".filter((h) => h.kind !== 'code')", to: '',
    async check(script) {
      const page = await opened(script);
      assert.ok(page.get('hidden').textContent.includes('SlevaZelenka'), 'the name stays there');
      assert.ok(!page.get('hidden').textContent.includes('hotovo'));
    },
  },
  'macros that only do things, and a file without macros, show no such part': {
    from: 'rules.some((r) => r.decides)', to: 'rules.length',
    async check(script) {
      assert.equal((await opened(script, file({ A: PRINT }))).get('rules').textContent, '');
      const page = run(script);
      page.start(); await page.choose();
      assert.equal(page.get('rules').textContent, '');
    },
  },
};

describe('rules hidden in macros', () => {
  for (const [name, { from, to, check }] of Object.entries(GUARDS)) {
    test(name, () => check(wiz('soubor')));
    test(`mutation: ${name}`, () => assert.rejects(async () => check(mutant('soubor', from, to)), { name: 'AssertionError' }));
  }
  test('two macros of one name in two modules: the button belongs to the one it names', () => {
    const book = { sheets: [{ buttons: [{ label: 'Sleva', macro: 'B.Stejne' }] }], macros: { modules: [{ name: 'A' }, { name: 'B' }] } };
    const code = [[{ text: 'a', holds: 'rules' }], [{ text: 'b', holds: 'rules' }]], hidden = ['a', 'b'].map((id) => ({ id, kind: 'code', macro: 'Stejne' }));
    assert.deepEqual(wiz('soubor').rulesOf(book, code, hidden).map((r) => [r.text, r.place.id, r.buttons]), [['a', 'a', []], ['b', 'b', ['Sleva']]]);
  });
  test('the part is in every language of its own', () => {
    const keys = Object.keys(cs).filter((k) => k.startsWith('file.rules.'));
    assert.equal(keys.length, 18);
    for (const lang of wiz('langs').LANGS.filter((l) => l !== 'en')) for (const k of keys) assert.notEqual(json(`locales/${lang}/wizard.json`)[k], catalogs.en[k], `${lang}: ${k}`);
  });
});
