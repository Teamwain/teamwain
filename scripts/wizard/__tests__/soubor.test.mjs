// T73e (#842): the page for a file without a browser: what may leave it, what the wizard accepts, how the one file is put together. In a real browser: soubor-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { readExcel } from '#core/intake/xlsx/index.mjs';
import { readCsv } from '#core/intake/csv.mjs';
import { knownHeader } from '#core/intake/xlsx/cells.mjs';
import { say } from '#core/intake/xlsx/texts.mjs';
import { privateDescription } from '#core/intake/private.mjs';
import { SENSITIVE_TOPICS, sensitiveTopics } from '#core/intake/sensitive.mjs';
import { redactSecrets, REDACTION_PROBE } from '#core/redact/index.mjs';
import { workbook } from '../../../core/intake/__tests__/build.mjs';
import { headersFor } from '../../../deploy/start/headers.mjs';
import { FILE_SCRIPTS, FILE_PAGES, fileCsp, filePage, linkModules, TEXT_PREFIX } from '../file-page.mjs';
import { siteFiles } from '../stage.mjs';
import { json, mutant, source, wiz } from './helpers.mjs';

const F = wiz('soubor');
const W = wiz('soubor-ram');
const intake = { sensitiveTopics, redactSecrets };
const cs = json('locales/cs/wizard.json');
const tr = (k, vars = {}) => cs[k].replace(/\{(\w+)\}/g, (_, v) => vars[v]);
const NOW = new Date('2026-12-22T20:00:00Z');
const topicsOf = (o) => F.consentsFor({ hidden: [], description: '', lang: 'cs', isPublic: false, ...o }, intake, tr).map((c) => c.topic);

describe('what the person agrees to', () => {
  test('always at least one sentence; a sensitive topic brings its own; a public project one more, also when nobody said which it is', () => {
    assert.deepEqual(topicsOf({ idea: 'Seznam knih' }), ['description']);
    assert.deepEqual(topicsOf({ idea: 'Seznam knih', isPublic: true }), ['description', 'public']);
    assert.deepEqual(topicsOf({ isPublic: undefined }), ['description', 'public']);
    assert.deepEqual(topicsOf({ use: 'Počítám mzdy', isPublic: true }), ['payroll', 'public']);
    assert.deepEqual(topicsOf({ fileName: 'Docházka_2026.xlsx' }), ['attendance']);
  });
  test('names we hid help to recognise a topic, contents of cells do not', () => {
    assert.deepEqual(topicsOf({ hidden: [{ kind: 'column', original: 'Diagnóza' }] }), ['health']);
    assert.deepEqual(topicsOf({ hidden: [{ kind: 'text', original: 'Diagnóza' }, { kind: 'match', original: 'Mzda' }] }), ['description']);
    assert.deepEqual(topicsOf({ hidden: [{ kind: 'column', original: 'Zdraví' }], fileName: 'zdravi.xlsx' }), ['description'], 'a bare word in a table without people');
    assert.deepEqual(topicsOf({ sheets: ['Zdraví'] }), ['health']);
    assert.deepEqual(topicsOf({ columns: [['Jméno', 'Zdraví']] }), ['health']);
    assert.deepEqual(topicsOf({ idea: 'Zdraví', use: 'Zapisuji ráno', pain: 'Trvá to' }), ['health'], 'an answer does not hide a bare word of the idea');
  });
  test('nothing leaves until every box is ticked; the record holds the topic, the version, the sentence and the time', () => {
    const consents = F.consentsFor({ idea: 'Mzdy', hidden: [], description: '', lang: 'cs', isPublic: true }, intake, tr);
    for (const ticked of [[], ['payroll'], ['public'], ['description', 'public']]) assert.equal(F.approvedMessage('text', consents, new Set(ticked), 'cs', NOW), null, ticked.join());
    assert.equal(F.approvedMessage('text', [], new Set(), 'cs', NOW), null);
    const m = F.approvedMessage('text', consents, new Set(['payroll', 'public']), 'cs', NOW);
    assert.deepEqual(m, { type: W.APPROVED, text: 'text', consent: { at: '2026-12-22T20:00:00.000Z', lang: 'cs', items: [
      { topic: 'payroll', version: SENSITIVE_TOPICS.payroll.version, text: SENSITIVE_TOPICS.payroll.consent.cs }, { topic: 'public', version: 1, text: cs['file.consent.public'] }] } });
    assert.ok(W.readApproved(m, true), 'the wizard takes it');
  });
  test('a sentence of this page cannot change without its version', () => {
    const pin = (k) => createHash('sha256').update(JSON.stringify(LANGUAGES.map((l) => json(`locales/${l}/wizard.json`)[k]))).digest('hex').slice(0, 12);
    assert.deepEqual(Object.fromEntries(Object.entries(F.SENTENCES).map(([k, v]) => [k, `${v}:${pin(`file.consent.${k}`)}`])), { description: '1:3da4bb5b9d39', public: '1:e9fdcb11a1b0' });
  });
});

describe('the text for the AI', () => {
  test('it always fits under the cap of the wizard, and a password in an answer is covered', () => {
    const long = 'a '.repeat(5000);
    const text = F.composeText({ idea: long, use: long, pain: long, description: 'x'.repeat(F.MAX.description) }, intake, tr);
    assert.ok(text.length <= W.MAX_TEXT, String(text.length));
    assert.ok(!F.composeText({ use: `heslo ${REDACTION_PROBE}`, description: 'x' }, intake, tr).includes(REDACTION_PROBE));
    assert.equal(F.composeText({ idea: ' ', description: 'x' }, intake, tr), 'x', 'an empty answer leaves no heading');
  });
  test('we ask again about every name and number; only common words of tables go without a question', () => {
    for (const s of ['Novák', 'novak', 'OdmenaNovakova', 'Plat Novák', '48200', 'Cena 5', '…', 'Leden']) assert.equal(F.needsQuestion(s, knownHeader), true, s);
    for (const s of ['Cena', 'Přehled faktury']) assert.equal(F.needsQuestion(s, knownHeader), false, s);
  });
  test('what was found and what was not read is said', async () => {
    const book = await readExcel(workbook({ sheets: [{ name: 'A', rows: [['x', { f: '1+1' }]] }] }), { keepValues: true });
    book.unread.push('charts');
    book.macros.status = 'locked';
    const { left } = privateDescription(book, { lang: 'cs' });
    const { counts, notes } = F.findings(book, [...left, 'List 9'], 'cs', say);
    assert.deepEqual(counts, { sheets: 1, formulas: 1, macros: 0, buttons: 0 });
    for (const part of [/grafy/, /zamčený heslem/, /List 9/]) assert.match(notes.join('\n'), part);
  });
});

describe('what the wizard accepts from the frame', () => {
  const item = { topic: 'public', version: 1, text: 'Vím.' };
  const good = (o = {}, c = {}) => ({ type: W.APPROVED, text: 'x', consent: { at: '2026-12-22T20:00:00.000Z', lang: 'cs', items: [item], ...c }, ...o });
  test('both sides use the same names', () => { assert.equal(W.START, F.START); assert.equal(W.APPROVED, F.APPROVED); const B = wiz('soubor-davka'); for (const k of ['LIB', 'FILES', 'DRAG']) assert.equal(W[k], B[k], k); });
  test('exactly the approved shape, nothing more', () => {
    assert.deepEqual(W.readApproved(good(), true), { text: 'x', consent: good().consent });
    assert.ok(W.readApproved(good({ text: 'x'.repeat(W.MAX_TEXT) }), true));
    const bad = {
      nothing: null, text: 'x', otherType: good({ type: 'x' }), extra: good({ original: 'Jana' }), tooLong: good({ text: 'x'.repeat(W.MAX_TEXT + 1) }), empty: good({ text: ' ' }), notText: good({ text: { length: 1 } }),
      noConsent: good({ consent: null }), noItems: good({}, { items: [] }), manyItems: good({}, { items: Array(11).fill(item) }), itemExtra: good({}, { items: [{ ...item, original: 'Jana' }] }),
      longSentence: good({}, { items: [{ ...item, text: 'x'.repeat(501) }] }), topic: good({}, { items: [{ ...item, topic: 'Jana Nováková' }, item] }), version: good({}, { items: [{ ...item, version: '1' }] }),
      lang: good({}, { lang: 'xx' }), time: good({}, { at: 'yesterday' }), consentExtra: good({}, { hidden: [] }),
    };
    for (const [name, data] of Object.entries(bad)) assert.equal(W.readApproved(data, true), null, name);
  });
  test('a public project, or one we do not know, needs its own sentence', () => {
    const m = good({}, { items: [{ ...item, topic: 'description' }] });
    assert.equal(W.readApproved(m, true), null);
    assert.equal(W.readApproved(m, undefined), null);
    assert.ok(W.readApproved(m, false));
  });
  test('only the window of the frame is heard; a file dropped beside it does not replace the wizard; after removal nobody listens', () => {
    const win = new EventTarget(), attributes = {}, told = [], got = [];
    let look = 'light';
    const frame = Object.assign(new EventTarget(), { setAttribute: (k, v) => { attributes[k] = v; }, contentWindow: { postMessage: (m) => told.push(m) }, remove() {} });
    const box = { ownerDocument: { documentElement: { getAttribute: () => look }, defaultView: win, createElement: () => frame }, appendChild() {} };
    const remove = W.mount(box, { lang: 'cs', idea: 'Sklad', title: 'x', onApproved: (a) => got.push(a) });
    const say = (source) => win.dispatchEvent(Object.assign(new Event('message'), { source, data: good() }));
    const drop = () => { const e = new Event('drop', { cancelable: true }); win.dispatchEvent(e); return e.defaultPrevented; };
    assert.deepEqual(attributes, { sandbox: 'allow-scripts' });
    frame.dispatchEvent(new Event('load'));
    assert.deepEqual(told, [{ type: W.LOOK, dark: false }, { type: W.START, lang: 'cs', isPublic: true, idea: 'Sklad' }], 'only this goes into the frame');
    look = 'dark'; win.dispatchEvent(new Event('teamwain-look'));
    assert.deepEqual(told.splice(2), [{ type: W.LOOK, dark: true }], 'T100a: the switch in the wizard holds for the frame too');
    say(win); say(null); say({});
    assert.deepEqual(got, []);
    say(frame.contentWindow);
    assert.equal(got.length, 1);
    assert.equal(drop(), true);
    remove(); say(frame.contentWindow);
    assert.equal(got.length, 1); assert.equal(drop(), false);
    win.dispatchEvent(new Event('teamwain-look')); assert.equal(told.length, 2);
  });
  test('the frame has scripts only and no origin; the wizard loads the frame and the sending before its glue, never the reader itself (T73f)', () => {
    assert.deepEqual(source('js/soubor-ram.js').match(/setAttribute\('sandbox', '[^']*'\)/g), ["setAttribute('sandbox', 'allow-scripts')"]);
    const scripts = [...source('index.html').matchAll(/<script src="js\/([\w-]+)\.js">/g)].map((m) => m[1]);
    for (const f of ['soubor-ram', 'predat']) assert.ok(scripts.includes(f) && scripts.indexOf(f) < scripts.indexOf('app'), f);
    assert.ok(!scripts.includes('soubor'), 'the reader runs only inside the frame');
  });
});

describe('the page as one file', () => {
  const page = filePage();
  test('no connection allowed, nothing to load, and the policy fits its own script and style', () => {
    const csp = fileCsp();
    assert.match(csp, /default-src 'none';/); assert.match(csp, /connect-src 'none';/);
    assert.doesNotMatch(csp, /unsafe|\*|https?:|'self'/);
    assert.ok(!/<(?:script|link|img|iframe)[^>]*\s(?:src|href)=|url\((?!data:font\/woff2;base64,)|\{\{S/.test(page), 'nothing to load, no part left out');
    for (const [tag, directive] of [['script', 'script-src'], ['style', 'style-src']]) {
      const text = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(page)[1];
      assert.ok(csp.includes(`${directive} 'sha256-${createHash('sha256').update(text).digest('base64')}'`), tag);
    }
    assert.ok(!page.includes(cs['build.placeholder']), 'only its own texts');
    for (const f of FILE_SCRIPTS) assert.ok(!siteFiles().some((s) => JSON.stringify(s).includes(f)), 'its scripts are inside it, not published on their own');
  });
  test('everything the script takes from the reader is written into the page', () => {
    for (const [, name] of (source('js/soubor.js') + source('js/soubor-prvni.js') + source('js/soubor-davka.js')).matchAll(/\bintake\.(\w+)/g)) assert.match(page, new RegExp(`\\b${name}: m\\d+\\.${name}\\b`), name);
  });
  test('every text the page asks for exists, and none is left unused', () => {
    const asked = new Set([...(source('js/soubor.js') + source('js/soubor-prvni.js') + source('js/soubor-davka.js')).matchAll(/'(file(?:\.[a-z]+)+)'/g)].map((m) => m[1]));
    for (const q of ['use', 'pain']) for (const part of ['label', 'hint']) asked.add(`file.${q}.${part}`); // built from the question
    assert.deepEqual([...asked].sort(), Object.keys(cs).filter((k) => k.startsWith(TEXT_PREFIX)).sort());
  });
  test('only this page may be framed, only by our own site; the rest stays as it was', () => {
    const rules = headersFor('').split(/\n(?=\/)/);
    const pages = Object.entries(FILE_PAGES).flatMap(([name, lang]) => [[`/${name}`, lang], [`/${name.replace('.html', '')}`, lang]]);
    assert.deepEqual(rules.map((r) => r.split('\n')[0]), ['/*', ...pages.map(([path]) => path)], 'Cloudflare serves the page without .html');
    assert.ok(rules.length <= 100 && rules.join('\n').split('\n').every((l) => l.length < 2000), 'the limits of Cloudflare');
    assert.match(rules[0], /frame-ancestors 'none'\n[\s\S]*X-Frame-Options: DENY/);
    for (const [i, r] of rules.slice(1).entries()) {
      assert.ok(r.includes(`\n  ! Content-Security-Policy\n  ! X-Frame-Options\n  Content-Security-Policy: ${fileCsp(pages[i][1])}; frame-ancestors 'self'\n  X-Frame-Options: SAMEORIGIN`), r);
    }
  });
  test('modules are put together, and a form we do not know stops the build', () => {
    const files = { 'a.mjs': "import { b as c } from './b.mjs';\nexport const a = c + 1;\nexport { b } from './b.mjs';\n", 'b.mjs': 'export const b = 1;\n' };
    assert.deepEqual({ ...new Function(`return ${linkModules({ 'a.mjs': ['a', 'b'] }, (f) => files[f])}`)() }, { a: 2, b: 1 });
    for (const [text, why] of [["import x from './b.mjs';", /not supported/], ["export default 1;", /not supported/], ["import { readFileSync } from 'node:fs';", /only relative/], ["import { a } from './a.mjs';", /circle/]]) assert.throws(() => linkModules({ 'a.mjs': [] }, () => `${text}\n`), why, text);
  });
});

describe('an empty file', () => {
  const book = (rows, o) => readExcel(workbook({ sheets: [{ name: 'List1', rows }, { name: 'List2', rows: [] }], ...o }), { keepValues: true });
  test('a workbook without any cell is known before it is handed over; one cell is enough to be a file with something in it', async () => {
    const check = async (F2) => {
      assert.equal(F2.isEmpty(await book([])), true);
      assert.equal(F2.isEmpty(await book([[5]])), false);
      assert.equal(F2.isEmpty({ sheets: [{ columns: [], buttons: [{}] }], macros: { modules: [] } }), false, 'a button');
      assert.equal(F2.isEmpty({ sheets: [{ columns: [], buttons: [] }], macros: { modules: [{}] } }), false, 'a macro');
    };
    await check(F);
    await assert.rejects(check(mutant('soubor', '!s.columns.length && !s.buttons.length', 'false')), assert.AssertionError);
  });
  test('0 bytes say so in every language, in Excel and in text', async () => {
    for (const read of [readExcel, readCsv]) await assert.rejects(read(new Uint8Array()), (e) => e.code === 'empty');
    const said = LANGUAGES.map((l) => say(l, 'error.empty'));
    assert.equal(new Set(said).size, LANGUAGES.length);
    for (const l of LANGUAGES) assert.notEqual(say(l, 'error.empty'), say(l, 'error.broken'));
  });
});
