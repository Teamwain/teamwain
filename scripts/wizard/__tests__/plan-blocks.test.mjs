// The plan as blocks (wizard/js/plan-blocks.js, Filip, 2 January 2027): the person moves the steps, rewrites them or writes one of their own, and the project gets the order as an ordinary "Different: …".
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LIMITS, renderQuestion } from '#core/connections/format.mjs';
import { PLAN_LIMITS } from '#core/connections/plan.mjs';
import { json, mutant, wiz } from './helpers.mjs';
import { rig, SKIP } from './three-steps-harness.mjs';

const PB = wiz('plan-blocks'), PT = wiz('plan-text'), R = wiz('render'), cs = json('locales/cs/wizard.json'), tr = R.makeTr(cs), DOES = ['Převzít tabulku', 'Vzít klíč', 'Vrátit klíč'];
const state = (blocks = null, blockNew = '', room = 8) => ({ plan: { does: DOES, room }, blocks, blockNew }), b = (text, more = {}) => ({ text, own: false, ...more }), html = (s, from = PB) => from.render(s, { esc: R.esc, tr });

describe('the blocks', () => {
  test('until something is changed they are the plan, and there is nothing to send', () => {
    for (const s of [state(), state(DOES.map((x) => b(x))), state([...DOES.map((x) => b(`${x} `)), b('  ', { own: true })])]) { assert.equal(PB.changed(s), false); assert.equal(PB.note(s, tr), ''); }
    assert.deepEqual(PB.list(state()).map((x) => x.text), DOES);
  });
  const order = (from) => assert.equal(from.note(state([b(DOES[2]), b('Vzít klíč a podepsat', { was: DOES[1] }), b('Vedoucí projde seznam', { own: true })]), tr), 'kroky půjdou v tomhle pořadí: 1) Vrátit klíč; 2) Vzít klíč a podepsat; 3) Vedoucí projde seznam (doplněno mnou). Vynechat: Převzít tabulku');
  test('the order, whose the step is and what was left out; a rewritten step was not left out', () => order(PB));
  for (const [from, to] of [['b.was === x', 'false'], ["(x.own ? ' ('", "(false ? ' ('"], ['gone.length ?', 'false ?']]) test(`mutation: ${from}`, () => assert.throws(() => order(mutant('plan-blocks', from, to)), { name: 'AssertionError' }));
  test('every word is escaped, the ends cannot be passed and the last step stays', () => {
    const out = html(state([b('<b>x</b>"')], '"><i>')); assert.ok(out.includes('&lt;b&gt;x&lt;/b&gt;') && out.includes('value="&quot;&gt;&lt;i&gt;"') && !/<b>|<i>/.test(out)); for (const id of ['up', 'down', 'out']) assert.match(out, new RegExp(`id="block-${id}-0"[^>]* disabled>`));
    for (const [room, n] of [[8, 8], [undefined, 5]]) { const of = (k) => html({ ...state(Array.from({ length: k }, (_, i) => b(`k${i}`))), plan: { does: DOES, room } }); assert.ok(!of(n).includes('block-new') && of(n).includes(R.esc(tr('building.plan.blocks.full', { n }))), 'a project of an older version gives back only five'); assert.ok(of(n - 1).includes('block-new')); }
  });
  test('a step that is written and not added yet goes with the others', () => { assert.ok(PB.changed(state(null, ' Podepsat '))); assert.match(PB.note(state(null, ' Podepsat '), tr), /; 4\) Podepsat \(doplněno mnou\)$/); assert.equal(PB.changed(state(null, '  ')), false); });
  test('the project says how many steps it can give back, and the page believes at most what it reads itself', () => {
    const body = (n) => renderQuestion({ plan: { does: Array.from({ length: n }, (_, i) => `krok ${i}`), who: 'a', data: 'b', undo: 'c', check: 'd', flows: 'e', steps: ['x'], not: [] }, links: [], questions: [] }, { files: 0, lang: 'cs' });
    assert.equal(PT.readQuestion(body(8)).room, PLAN_LIMITS.does); assert.equal(PT.readQuestion(body(8)).answers, true); assert.throws(() => body(9)); assert.equal(PT.readQuestion(body(3).replace(/\n<!-- teamwain-plan-room.*/, '')).room, PB.OLD_ROOM); assert.equal(PT.readQuestion(body(3).replace('room v1 8', 'room v1 99')).room, 8);
  });
  test('what is sent is read whole by the project: the order, the note and the answers', () => {
    assert.equal(PB.MAX_TEXT, PLAN_LIMITS.item); const word = (n) => 'x'.repeat(n), answers = [word(300), word(300), word(300)];
    for (const size of [60, 120]) { const does = Array.from({ length: 8 }, (_, i) => `${i}${word(size - 1)}`), s = { plan: { does, room: 8 }, blocks: does.map((_, i) => b(`${7 - i}${word(size - 2)}y`, { own: true })), blockNew: '' }, said = PB.note(s, tr); assert.ok(said.length < 1900, `${said.length}: the steps alone always fit`);
      const text = PT.answerText({ kind: 'plan', yes: 'Ano, postavit', print: '0a1b2c3d', questions: [{}, {}, {}] }, { agree: false, note: said, answers }); assert.equal(PB.fits(said, answers), false); assert.ok(text.length > LIMITS.change - 200, 'it would not fit'); assert.ok(PB.fits(said, answers.slice(0, 1)) && PT.answerText({ kind: 'plan', yes: 'Ano, postavit', print: '0a1b2c3d', questions: [{}] }, { agree: false, note: said, answers: answers.slice(0, 1) }).length <= LIMITS.change, `${size}`); }
  });
});

const PLAN = { plan: { does: DOES, who: 'Šest lidí.', data: 'Jména.', undo: 'Týden zpátky.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: [] }, links: [], questions: [] }, AT = '2026-12-27T08:00:00Z', NAME = 'zakazky-jednom-miste';
const said = (id, body) => ({ id, body, author_association: 'OWNER', user: { login: 'jana', type: 'User' }, performed_via_github_app: { id: 1236702 }, created_at: AT, updated_at: AT, html_url: `https://github.com/jana/${NAME}/issues/5#issuecomment-${id}` });
describe('the blocks in the browser', { skip: SKIP }, () => {
  const { open, press, says, back } = rig(), texts = (page) => page.$$eval('.block textarea', (x) => x.map((t) => t.value));
  const plan = async (context, asks = PLAN) => {
    const t = await open({ ai: 'done', install: 'done', issue: true, made: true, installed: true, project: NAME, signedIn: true, ideas: [{ number: 5, labels: [{ name: 'teamwain:idea' }], body: 'Klíče' }], said: [said(1, renderQuestion(asks, { files: 0, lang: 'cs' }))] }, `#project=jana/${NAME}`, context);
    await press(t.page, 'plan-look'); await t.page.waitForSelector('.block'); return t;
  };
  for (const width of [320, 1280]) test(`${width} px: dragged, moved by a key, rewritten, added, put back and sent`, async () => {
    const { ctx, page, errors } = await plan({ viewport: { width, height: 900 } }); assert.deepEqual(await texts(page), DOES); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'nothing sticks out');
    await page.locator('#block-grip-2').scrollIntoViewIfNeeded(); const from = await page.locator('#block-grip-2').boundingBox(), to = await page.locator('#block-grip-0').boundingBox();
    await page.mouse.move(from.x + 15, from.y + 15); await page.mouse.down(); await page.mouse.move(from.x + 15, from.y - 20, { steps: 4 }); await page.mouse.move(to.x + 15, to.y - 5, { steps: 6 }); await page.mouse.up();
    assert.deepEqual(await texts(page), [DOES[2], DOES[0], DOES[1]]); assert.equal(await page.locator('[data-action="plan-yes"]').count(), 0, 'a yes would throw the new order away');
    await page.focus('#block-grip-0'); await page.keyboard.press('ArrowDown'); assert.deepEqual(await texts(page), [DOES[0], DOES[2], DOES[1]]); assert.equal(await page.evaluate(() => document.activeElement.id), 'block-grip-1');
    await press(page, 'block-back'); assert.deepEqual(await texts(page), DOES); assert.equal(await page.locator('[data-action="plan-yes"]').count(), 1);
    await page.fill('#block-new', 'Vedoucí projde seznam'); await page.keyboard.press('Enter'); await page.fill('#block-1', 'Vzít klíč a podepsat'); await page.click('#block-out-0');
    if (process.env.PLAN_SHOTS) await page.screenshot({ path: `${process.env.PLAN_SHOTS}/blocks-${width}.png`, fullPage: true });
    await press(page, 'plan-blocks-send'); await says(page, 'building.plan.sent');
    assert.match(back().said[1].body, /^Jinak: kroky půjdou v tomhle pořadí: 1\) Vzít klíč a podepsat; 2\) Vrátit klíč; 3\) Vedoucí projde seznam \(doplněno mnou\)\. Vynechat: Převzít tabulku\n\[[0-9a-f]{8}\]$/); assert.deepEqual(errors, []); await ctx.close();
  });
  test('the sign-in ends under the press: what was written stays on the page to be copied; a half written step is sent with the rest', async () => {
    const { ctx, page, errors } = await plan({ viewport: { width: 390, height: 844 } }); await page.fill('#block-1', 'Vzít klíč a podepsat'); await page.fill('#block-new', 'Rozepsaný krok'); assert.equal(await page.locator('[data-action="plan-yes"]').count(), 0);
    back().signedIn = false; await press(page, 'plan-blocks-send'); await says(page, 'building.plan.copyFirst'); const shown = await page.textContent('#plan'); for (const text of ['Vzít klíč a podepsat', 'Rozepsaný krok']) assert.ok(shown.includes(text), text); assert.equal(back().said.length, 1); assert.deepEqual(errors, []); await ctx.close();
    const again = await plan(); await again.page.fill('#block-new', 'Rozepsaný krok'); await press(again.page, 'plan-blocks-send'); await says(again.page, 'building.plan.sent'); assert.match(back().said[1].body, /4\) Rozepsaný krok \(doplněno mnou\)/); await again.ctx.close();
  });
  test('by the keyboard to the first place: the focus stays with the same step; too long an answer is not sent', async () => {
    const { ctx, page } = await plan(undefined, { ...PLAN, questions: [1, 2, 3].map((n) => ({ text: `Otázka ${n}?`, example: 'ano' })) }); await page.focus('#block-up-1'); await page.keyboard.press('Enter'); assert.deepEqual(await texts(page), [DOES[1], DOES[0], DOES[2]]); assert.equal(await page.evaluate(() => document.activeElement.id), 'block-grip-0');
    for (let i = 0; i < 3; i += 1) await page.fill(`#block-${i}`, `${i}${'x'.repeat(119)}`); for (let i = 0; i < 4; i += 1) { await page.fill('#block-new', `${i}${'y'.repeat(119)}`); await press(page, 'block-add'); }
    await page.fill('#block-new', 'Poslední'); await page.keyboard.press('Enter'); assert.equal(await page.evaluate(() => document.activeElement.id), 'block-7', 'the list is full: the focus stays at the last step'); await page.click('#block-out-7');
    await page.click('#plan-no summary'); await page.fill('#plan-note', 'z'.repeat(500)); for (const n of [0, 1, 2]) await page.fill(`#plan-answer-${n}`, 'q'.repeat(300)); await page.fill('#block-new', 'w'.repeat(120)); await press(page, 'plan-blocks-send');
    await says(page, 'building.plan.long'); assert.equal(back().said.length, 1); await ctx.close();
  });
  test('every step erased: nothing is sent, the first one waits for words; one erased is named as left out; a new plan over changed steps says so', async () => {
    const { ctx, page, errors } = await plan(); for (const n of [0, 1, 2]) await page.fill(`#block-${n}`, ''); await press(page, 'plan-blocks-send'); assert.equal(await page.evaluate(() => document.activeElement.id), 'block-0'); assert.equal(back().said.length, 1);
    await page.fill('#block-0', DOES[0]); await page.fill('#block-2', DOES[2]); back().said.push(said(2, renderQuestion({ ...PLAN, plan: { ...PLAN.plan, does: ['Nový krok'] } }, { files: 0, lang: 'cs' }))); await press(page, 'plan-blocks-send'); await page.waitForFunction(() => document.querySelectorAll('.block').length === 1); await says(page, 'building.plan.changed'); assert.deepEqual(await texts(page), ['Nový krok']);
    await page.fill('#block-0', 'Jinak'); back().said.push(said(3, renderQuestion({ ...PLAN, plan: { ...PLAN.plan, does: ['Druhý'] } }, { files: 0, lang: 'cs' }))); await press(page, 'plan-blocks-send'); await page.waitForFunction(() => document.querySelector('#block-0').value === 'Druhý'); await says(page, 'building.plan.changed');
    assert.equal(back().said.length, 3); assert.deepEqual(errors, []); await ctx.close(); assert.match(PB.note(state([b(DOES[0]), b('', { was: DOES[1] }), b(DOES[2])]), tr), /Vynechat: Vzít klíč$/);
  });
});
