// The look of the app inside its plan: checked when written and when read back, covered by the print of the question, carried into the tasks. A plan without it stays as it was.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestion, printOf, renderQuestion } from '../format.mjs';
import { LOOK, lookLines, readLook } from '../look.mjs';
import { planContext, readPlan } from '../plan.mjs';
import { connectionState, taskText } from '../state.mjs';
import { ACTORS, comment, idea } from './fixture.mjs';

const LOOKS = { primary: '#2F6B3A', onPrimary: '#ffffff', background: '#ffffff', style: 'calm', layout: 'list', title: 'Půjčovna', menu: ['Nářadí', 'Moje'], rows: ['Vrtačka · volná'], button: 'Půjčit', why: 'Zelená a jednoduchý seznam jsou u půjčoven obvyklé.' };
const PLAN = { does: ['Půjčíte si nářadí.'], who: 'Vy.', data: 'Smyšlené.', undo: 'Týden zpět.', check: 'Test.', flows: 'Nic neposílá.', steps: ['Seznam'], not: [] };
const DRAFT = { plan: { ...PLAN, look: LOOKS }, links: [], questions: [] };
const render = (draft, lang = 'cs') => renderQuestion(draft, { files: 0, lang });

describe('plan.look', () => {
  test('optional, cleaned, and refused when a value is not what the picture can show', () => {
    assert.equal(readPlan(PLAN).look, undefined);
    assert.equal(readPlan(DRAFT.plan).look.primary, '#2f6b3a');
    const bad = { primary: 'red', onPrimary: '#2f6b3a', background: '#000000', style: 'neon', layout: 'map', title: '', menu: Array(5).fill('a'), rows: 'x', button: 7, why: undefined };
    for (const [key, value] of Object.entries(bad)) assert.throws(() => readLook({ ...LOOKS, [key]: value }), /plan\.look/, key);
    assert.throws(() => readLook({ ...LOOKS, primary: '#eeeeee', onPrimary: '#000000' }), /seen on background/);
    const out = readLook({ ...LOOKS, title: '<img src=x>\n-->', why: 'w'.repeat(500) });
    assert.doesNotMatch(out.title, /[<>\n]/);
    assert.equal(out.why.length, LOOK.why);
    assert.deepEqual(readLook(out), out, 'reading again changes nothing');
  });
  test('written for people and for the machine, read back the same in every language, and counted by the print', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const text = render(DRAFT, lang), [line, machine] = lookLines(readLook(LOOKS), lang), found = parseQuestion(text);
      assert.ok(text.includes(`${line}\n${machine}\n`), lang);
      assert.deepEqual(found.plan.look, readLook(LOOKS), lang);
      assert.equal(found.plan.areas.length, 5, lang);
      assert.ok(text.includes(`\`${printOf(found)}\``), lang);
      assert.notEqual(printOf(found), printOf(parseQuestion(render({ ...DRAFT, plan: PLAN }, lang))), lang);
      assert.match(text.split('\n')[3], /✅ .+ → ✅ .+ → 🔵 \*\*.+\*\* → ⚪ .+ → ⚪ /, 'the five stages at the top');
    }
  });
  test('a changed, doubled or unread line leaves the plan whole and without a look', () => {
    const text = render(DRAFT), [line, machine] = lookLines(readLook(LOOKS), 'cs');
    for (const changed of [text.replace(machine, `${machine}\n${machine}`), text.replace(machine, machine.replace('#2f6b3a', '#7a1f1f')), text.replace(line, ''), text.replace(machine, '<!-- teamwain-look v1 {oops} -->')]) {
      const found = parseQuestion(changed);
      assert.equal(found.plan.look, undefined);
      assert.equal(found.plan.areas.length, 5);
    }
    const fewer = text.replace(/^\*\*Kdo ji uvidí:\*\*.*\n/m, '');
    assert.equal(parseQuestion(fewer).plan.areas.length, 3, 'the line of the look never stands in for the missing area');
  });
  test('the "yes" carries the look into the tasks, with a criterion for the main colour', () => {
    const asked = comment(1, render(DRAFT)), now = connectionState(idea({ body: 'Chci appku' }), [asked, comment(2, 'Ano, postavit')], ACTORS, { plan: true });
    assert.equal(now.state, 'confirmed');
    const { context, criteria } = taskText(now, 'cs', { profile: 'web-pwa' });
    for (const part of ['`#2f6b3a` (`color.primary`)', '`#ffffff` (`color.surface`)', 'Inter', '12px', 'design/tokens.json', LOOKS.why, 'Půjčit']) assert.ok(context.includes(part), part);
    assert.match(criteria, /záhlaví .*`#2f6b3a` \(obrázek: \/\)/);
    assert.ok(!context.includes('Vrtačka'), 'sample rows are no data to build');
    assert.ok(!planContext(readPlan(PLAN), 'cs').join('\n').includes('color.primary'));
  });
  test('every word of the look is in the line a person reads; a changed one drops the look', () => {
    for (const lang of ['cs', 'en', 'de']) {
      const [line] = lookLines(readLook(LOOKS), lang);
      for (const word of [LOOKS.title, ...LOOKS.menu, ...LOOKS.rows, LOOKS.button, '#2f6b3a', '#ffffff', LOOKS.why]) assert.ok(line.includes(word), `${lang} ${word}`);
    }
    const text = render(DRAFT);
    for (const [key, value] of Object.entries({ title: 'Platba kartou', menu: ['Zaplatit'], rows: ['x'], button: 'Zaplatit kartou', background: '#fafafa', given: true })) {
      const changed = text.replace(/(<!-- teamwain-look v1 ).*( -->)/, (m, a, b) => `${a}${JSON.stringify({ ...readLook(LOOKS), [key]: value })}${b}`);
      assert.equal(parseQuestion(changed).plan.look, undefined, key);
    }
  });
  test('the look of the person is a picture only: no colour in the task and no colour criterion', () => {
    const given = { plan: { ...PLAN, look: { ...LOOKS, given: true } }, links: [], questions: [] };
    const now = connectionState(idea({ body: 'Chci appku' }), [comment(1, render(given)), comment(2, 'Ano, postavit')], ACTORS, { plan: true });
    assert.equal(now.plan.look.given, true);
    const { context, criteria } = taskText(now, 'cs', { profile: 'web-pwa' });
    assert.ok(context.includes('Půjčit') && !context.includes('#2f6b3a') && !context.includes('12px') && !context.includes('color.primary'));
    assert.doesNotMatch(criteria, /#2f6b3a/);
    assert.throws(() => readLook({ ...LOOKS, given: 'yes' }), /given/);
  });
  test('a photo is asked for of a web app only', () => {
    const now = connectionState(idea({ body: 'Chci appku' }), [comment(1, render(DRAFT)), comment(2, 'Ano, postavit')], ACTORS, { plan: true });
    for (const profile of ['expo', 'flutter', 'python', undefined]) {
      const { criteria } = taskText(now, 'cs', { profile });
      assert.match(criteria, /\(vyzkouší člověk\)/, String(profile));
      assert.doesNotMatch(criteria, /obrázek/);
    }
  });
});
