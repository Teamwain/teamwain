// T100c (#1119): the page for a file as it stands in the first step, over a small stand-in for the browser, so CI (no browser there) guards the one tick. In a real browser: first-file-browser.test.mjs.
// Every protection is also run on a MUTANT without it, where the check must fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { vbaProject, workbook } from '../../../core/intake/__tests__/build.mjs';
import { mutant, wiz } from './helpers.mjs';
import { catalogs, run } from './soubor-dom.mjs';

const F = wiz('soubor-prvni'), W = wiz('soubor-ram'), cs = catalogs.cs;
const page = (from, to) => (from ? mutant('soubor', "'use strict';", "'use strict';", { 'soubor-prvni': mutant('soubor-prvni', from, to) }) : wiz('soubor'));
async function opened(script = page(), idea = 'Sklad') { const p = run(script); p.start({ first: true, isPublic: false, idea }); await p.choose(); return p; }
const said = (p) => p.sent.filter(({ data }) => data.type !== W.IDEA).map(({ data }) => data.state ?? data.type);
const guarded = async (check, from, to) => { await check(page()); await assert.rejects(check(page(from, to)), assert.AssertionError); };

describe('one tick', () => {
  test('nothing but "a file is here" leaves before the tick; the tick sends exactly the text on the screen, in a shape the wizard takes', async () => {
    const p = await opened();
    assert.deepEqual(said(p), ['reading', 'picked']);
    assert.ok(p.get('unticked').textContent === cs['file.first.unticked'] && !p.get('unticked').hidden);
    p.tick('consent');
    const { data } = p.sent.at(-1);
    assert.equal(data.text, p.get('preview').textContent);
    assert.doesNotMatch(JSON.stringify(p.sent), /Nováková|Zelenka|sklad\.csv/);
    assert.ok(W.readApproved(data, false), 'the wizard accepts it');
    assert.equal(p.get('unticked').hidden, true);
    p.tick('consent', false);
    assert.deepEqual(said(p), ['reading', 'picked', W.APPROVED, 'picked']);
  });
  test('another text takes the tick back and the wizard is told at once', () => guarded(async (script) => {
    const p = await opened(script);
    p.tick('consent'); p.tick('show-0'); p.press('ask-yes');
    assert.deepEqual([said(p).at(-1), p.get('consent').checked], ['picked', false]);
  }, 'state.agreed === exact, warnings', '!!state.agreed, warnings'));
  test('an idea that brings another sentence to agree to takes the tick back; one that does not leaves it', async () => {
    const p = await opened();
    const idea = (text) => p.win.dispatchEvent(Object.assign(new Event('message'), { source: p.win.parent, origin: p.win.location.origin, data: { type: W.IDEA, idea: text } }));
    p.tick('consent'); assert.deepEqual(p.sent.at(-2).data, { type: W.IDEA, idea: 'Sklad' }, 'the idea goes before the approval');
    idea('Sklad a dovolené');
    assert.equal(p.get('consent').checked, true); assert.deepEqual(p.sent.at(-1).data, { type: W.IDEA, idea: 'Sklad a dovolené' }, 'the tick holds for this one');
    idea('Počítám mzdy');
    assert.deepEqual([p.get('consent').checked, said(p).at(-1)], [false, 'picked']);
    assert.ok(p.get('warning-payroll'), 'the warning is next to the tick');
    p.tick('consent');
    assert.deepEqual(p.sent.at(-1).data.consent.items.map((i) => i.topic), ['payroll']);
  });
  test('the file taken away: the wizard is told and the place for a file is back', () => guarded(async (script) => {
    const p = await opened(script);
    p.tick('consent'); p.press('remove');
    assert.equal(said(p).at(-1), 'none'); assert.ok(p.get('file'));
  }, "tell(phase === 'reading' ? 'reading' : 'none'); //", '; //'));
});

describe('rules in macros', () => {
  const DECIDE = 'Sub Sleva()\n  If a > 750 Then b = 800\nEnd Sub\nSub Dan()\n  If c > 9 Then d = 5\nEnd Sub\n';
  const book = (vba) => workbook({ sheets: [{ name: 'Sklad', rows: [['Kód', 'Cena'], ['a', 1]] }], vba: vbaProject({ A: vba }) });
  const withMacros = async (script, vba) => { const p = run(script); p.start({ first: true, isPublic: false, idea: 'Sklad' }); await p.choose('sklad.xlsm', book(vba)); return p; };
  test('right under the file one sentence says the AI will not see them; the link opens the list; then it says how many go; nothing goes without a click', () => guarded(async (script) => {
    const p = await withMacros(script, DECIDE);
    assert.equal(p.get('macros-say')?.textContent, cs['file.first.rules.none']); assert.equal(p.get('inside').hidden, true);
    p.press('macros-pick');
    assert.deepEqual([p.get('inside').hidden, !!p.get('rule-0'), p.get('preview').textContent.includes('750')], [false, true, false]);
    p.press('rule-send-0'); p.press('ask-yes');
    assert.equal(p.get('macros-say').textContent, cs['file.first.rules.sent'].replace('{n}', '1').replace('{all}', '2'));
    p.press('rule-send-0'); assert.equal(p.get('macros-say').textContent, cs['file.first.rules.none']);
  }, "show(true); state.open.add('rules');", ''));
  test('a file whose macros decide nothing, and one without macros, has no such sentence', async () => {
    for (const p of [await withMacros(page(), 'Sub Tisk()\n  Range("A1").PrintOut\nEnd Sub\n'), await opened()]) assert.equal(p.get('macros').textContent, '');
  });
});

test('the frame and the wizard name their messages the same; the wizard takes only a whole message with a sane height', () => {
  assert.deepEqual([F.STATE, F.SIZE, F.IDEA], [W.STATE, W.SIZE, W.IDEA]);
  const win = new EventTarget(), told = [], states = [], ideas = [], frame = Object.assign(new EventTarget(), { style: {}, contentWindow: { postMessage: (d) => told.push(d) }, setAttribute() {}, remove() {} });
  const box = { ownerDocument: { documentElement: { getAttribute: () => null }, defaultView: win, createElement: () => frame }, appendChild() {} };
  const close = W.mount(box, { lang: 'cs', first: true, isPublic: false, idea: 'a', onApproved() {}, onState: (s) => states.push(s), onIdea: (i) => ideas.push(i) });
  const say = (data, source = frame.contentWindow) => win.dispatchEvent(Object.assign(new Event('message'), { data, source }));
  close.tell('b'); assert.equal(told.length, 0, 'not before the page is there');
  frame.dispatchEvent(new Event('load')); assert.deepEqual(told.at(-1), { type: W.START, lang: 'cs', isPublic: false, idea: 'b', first: true });
  close.tell('b'); close.tell('c'); assert.deepEqual(told.slice(2), [{ type: W.IDEA, idea: 'c' }]);
  for (const bad of [0, -5, 1.5, '300', 1e9, NaN]) say({ type: W.SIZE, height: bad });
  say({ type: W.SIZE, height: 300, x: 1 }); say({ type: W.STATE, state: 'approved' }); say({ type: W.STATE, state: 'none' }, {});
  assert.deepEqual([frame.style.height, states], [undefined, []]);
  say({ type: W.SIZE, height: 300 }); say({ type: W.STATE, state: 'picked' });
  say({ type: W.STATE, state: 'reading' }); say({ type: W.IDEA, idea: 5 }); say({ type: W.IDEA, idea: 'c' });
  assert.deepEqual([frame.style.height, states, ideas], ['300px', ['picked', 'reading'], ['c']]);
});
