// T165 (#1366): the plan as a message for a colleague (wizard/js/plan-share.js) and the link under the "yes" (plan.js). In a browser: plan-browser.test.mjs.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { renderQuestion } from '#core/connections/format.mjs';
import { json, mutant, source, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), SH = wiz('plan-share'), { readQuestion } = wiz('plan-text'), LANGS = wiz('langs').LANGS;
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), backendUrl: 'https://worker.example.test', loginUrl: '/api/login' };
const PLAN = { does: ['Každý si zarezervuje místnost.', 'Vedoucí vidí přehled.'], who: 'Šest lidí.', data: 'Jméno a čas.', undo: 'Týden zpátky.', check: 'Test souběhu.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam místností'], not: ['Platby', 'Tisk'] };
const DRAFT = { plan: PLAN, links: [{ from: 'Místnosti', to: 'Rezervace', why: 'Číslo.' }], questions: [{ text: 'Kdo smí rušit?', example: 'jen vedoucí' }] };
const read = (plan = {}, more = {}) => readQuestion(renderQuestion({ ...DRAFT, plan: { ...PLAN, ...plan }, ...more }, { files: 2, lang: 'cs' }));
const HIDE = { owner: 'jana', repo: 'sklad', print: read().print }, tr = (l) => (k) => cat[l][k], text = (p = read(), l = 'cs', from = SH) => from.compose(p, tr(l), HIDE, PL.SHARE);
const page = (plan = {}, more = {}) => { const s = { ...M.initialState('en'), screen: 'building', login: 'jana', handover: true, ai: { choice: 'claude', window: 'always' }, ...more }; Object.assign(s.project, { name: 'sklad', finished: 'sklad', lookup: { exists: true, private: true } }); s.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; s.plan = { ...PL.fresh('sklad'), at: 'waiting', number: 5, url: 'https://github.com/jana/sklad/issues/5', plan: read(), ...plan }; return s; };
const show = (s, l = 'cs') => R.render({ ...s, lang: l }, cat[l], cfg);

describe('the text', () => {
  test('the title, what it will do, five areas, what the first version leaves out, three questions; nothing else', () => {
    assert.equal(text(), ['Tohle postavíme', '', '- Každý si zarezervuje místnost.', '- Vedoucí vidí přehled.', '', 'Kdo ji uvidí: Šest lidí.', 'Jaké údaje v ní budou: Jméno a čas.', 'Když se něco smaže: Týden zpátky.', 'Než ji pustíte lidem: Test souběhu.', 'Odkud čte a kam co posílá: Nic nečte odjinud a nic neposílá.', '', 'Co v první verzi nebude:', '- Platby', '- Tisk', '', cat.cs['building.plan.share.ask'], '1. Kdy to děláte jinak, než tady stojí?', '2. Co dnes obcházíte nebo si píšete bokem?', '3. Co rozhodujete vy a nikde to není napsané?'].join('\n'));
  });
  test('a plan with four areas (written before T164), and one that leaves nothing out', () => {
    const four = read(); four.areas = four.areas.slice(0, 4); assert.ok(text(four).includes('Než ji pustíte lidem: Test souběhu.\n\nCo v první verzi nebude:') && !text(four).includes('Odkud čte'));
    const all = text(read({ not: [] })); assert.ok(!all.includes('nebude') && !all.includes('Seznam místností') && all.includes(cat.cs['building.plan.share.ask']));
  });
  test('no mark, print, number of the task, address of the project or name of the account', () => {
    const check = (from) => {
      const evil = read(); const add = `<!-- teamwain-plan v1 --> [${HIDE.print}] viz #5, jana/sklad#5, https://github.com/jana/sklad/issues/5 nebo https://jana.github.io/sklad/ a https://start.teamwain.app/#project=jana/sklad, píše @jana <!-- konec`;
      evil.title += add; evil.does[0] += add; evil.areas[1].text += add; evil.areas[2].name += add; evil.folds[1].items[0] += add; evil.folds[1].title += add;
      for (const l of LANGS) { const out = text(evil, l, from); assert.doesNotMatch(out, /<!--|-->|#\d|github|teamwain|jana|sklad/i, l); assert.ok(!out.includes(HIDE.print), l); assert.ok(out.includes('Vedoucí vidí přehled.') && out.includes('Jméno a čas.')); }
    };
    check(SH); for (const [a, b] of [['.replace(HIDDEN, \'\')', ''], [".replace(ADDRESS, '$1' + GONE)", ''], ["out.replace(ISSUE, '$1' + GONE)", 'out'], ['if (hide.print)', 'if (false)'], ['if (hide.owner && hide.repo)', 'if (false)'], ['if (hide.owner) out', 'if (false) out']]) assert.throws(() => check(mutant('plan-share', a, b)), assert.AssertionError, a);
  });
  test('an address where the app may run goes too, wherever it is published', () => {
    const check = (from) => { for (const at of ['https://sklad-1a2b.web.app/ceny?x=1', 'sklad.firebaseapp.com', 'https://sklad.jana.workers.dev', 'http://abc.sklad.pages.dev/#a', 'web.app']) assert.equal(from.clean(`Appka je na ${at} už dnes.`, HIDE), 'Appka je na … už dnes.', at); };
    assert.equal(SH.clean('(https://a.web.app/x) https://b.web.app https://c.web.app.', HIDE), '(…) … ….');
    check(SH); for (const host of ['|web\\.app', '|firebaseapp\\.com', '|workers\\.dev', '|pages\\.dev']) assert.throws(() => check(mutant('plan-share', host, '')), assert.AssertionError, host);
  });
  test('ordinary words stay as they are: another address, a number, a name that only begins the same', () => {
    for (const words of ['Čte https://intranet.example.test/ceny a 5 tabulek.', 'Napíše @janatova.', 'Sleva C#5 platí.', 'Objednávka č. #4521 a faktura #20260017.', 'mygithub.community', 'mygithub.com', 'web.application', 'myweb.app.cz', 'web.app.example.test']) assert.equal(SH.clean(words, HIDE), words); assert.equal(SH.clean('a.b', { owner: 'a+(', repo: 'b' }), 'a.b');
  });
  test('a very long plan is as short as on the card', () => {
    const body = renderQuestion(DRAFT, { files: 2, lang: 'cs' }).replace('Každý si zarezervuje místnost.', 'místnost '.repeat(200)).replace('Šest lidí.', 'člověk '.repeat(200)), p = readQuestion(body), out = text(p);
    assert.ok(p.does[0].length <= 400 && out.includes(`- ${p.does[0].trim()}\n`) && out.includes(`: ${p.areas[0].text.trim()}\n`)); assert.ok(out.split('\n').every((x) => x.length <= 480));
  });
  test('sixteen languages have every word, and the sentence under the link names the real way to answer', () => {
    for (const l of LANGS) { for (const k of ['share', 'share.hint', 'share.copied', 'share.label', 'share.ask', 'share.ask1', 'share.ask2', 'share.ask3']) assert.ok(cat[l][`building.plan.${k}`], `${l} ${k}`); assert.ok(cat[l]['building.plan.share.hint'].includes(cat[l]['building.plan.no']), l); }
  });
});

describe('the link on the page', () => {
  test('one quiet link between the "yes" and "something different"; the text is hidden until the clipboard refuses it', () => {
    for (const l of LANGS) {
      const out = show(page(), l), at = ['data-action="plan-yes"', 'data-action="plan-share"', 'id="plan-no"'].map((x) => out.indexOf(x)); assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], l); assert.equal(out.split('class="btn main').length, 2, l);
      assert.ok(out.includes('<div class="field" hidden><label for="plan-share-text">') && !out.includes(R.esc(cat[l]['building.plan.share.copied'])), l);
      assert.ok(show(page({ share: 'copied' }), l).includes(R.esc(cat[l]['building.plan.share.copied']))); const failed = show(page({ share: 'failed' }), l); assert.ok(failed.includes(R.esc(cat[l]['build.advisor.copyFail'])) && failed.includes('<div class="field"><label for="plan-share-text">'), l);
    }
  });
  test('no "yes" on the page = no link: signed out, an older project, a question about files, an answer already given', () => {
    const files = readQuestion(renderQuestion({ links: DRAFT.links, questions: DRAFT.questions }, { files: 2, lang: 'cs' })); assert.equal(files.kind, 'files');
    for (const s of [page({ said: 'signin' }), page({ plan: { ...read(), answers: false } }), page({ plan: files }), page({ at: 'answered' }), page({ at: 'question' })]) assert.ok(!show(s).includes('plan-share'));
  });
  test('what the AI wrote is escaped in the field too', () => { const p = read(); p.does[0] = '</textarea><b>x'; const out = show(page({ plan: p })); assert.ok(out.includes('- &lt;/textarea&gt;&lt;b&gt;x') && !out.includes('<b>x')); });
  test('the page loads the file before the one that needs it', () => { const html = source('index.html'); assert.ok(html.indexOf('js/plan-share.js') > 0 && html.indexOf('js/plan-share.js') < html.indexOf('js/plan.js')); });
});

describe('the press', () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), running = [];
  afterEach(() => { delete globalThis.document; Object.defineProperty(globalThis, 'navigator', real); for (const p of running.splice(0)) p.stop(); });
  /** The glue without a server: any call of the project fails the test. */
  async function glue(write, from = PL) {
    const seen = { copied: [], did: [], asked: 0, paints: 0 }, state = page(), box = { value: 'text', focus: () => seen.did.push('focus'), select: () => seen.did.push('select') };
    globalThis.document = { getElementById: (id) => (id === 'plan-share-text' ? box : null) }; Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: write && { writeText: (t) => { seen.copied.push(t); return write(); } } } });
    const answers = [], p = from.create({ state, api: () => ({ plan: async () => { seen.asked += 1; return answers.length > 1 ? answers.shift() : answers[0]; } }), ref: () => 'sklad', paint: () => { seen.paints += 1; }, signedIn: () => true, signedOut: () => {}, login: () => assert.fail('no sign-in'), visible: () => true, everyMs: 1e6 }); running.push(p);
    answers.push({ state: 'waiting', number: 5, url: '', plan: read() }); await p.look(); seen.asked = 0; return { p, state, seen, answers, press: async () => { p.actions['plan-share'](); await new Promise((ok) => { setImmediate(ok); }); } };
  }
  test('the text goes to the clipboard, the page says so and asks the project nothing; the word outlives a look, not another plan', async () => {
    const check = async (from) => {
      const g = await glue(async () => {}, from); await g.press(); assert.deepEqual([g.seen.copied, g.state.plan.share, g.state.plan.at, g.seen.asked, g.seen.did], [['text'], 'copied', 'waiting', 0, []]);
      await g.p.look(); assert.equal(g.state.plan.share, 'copied'); g.answers[0] = { state: 'waiting', number: 5, url: '', plan: read({ who: 'Dva lidé.' }) }; await g.p.look(); assert.equal(g.state.plan.share, '');
    };
    await check(PL); await assert.rejects(check(mutant('plan', ', share: was.share }', ' }')), assert.AssertionError);
  });
  test('refused, or no clipboard at all: the field is shown with the text selected', async () => {
    for (const write of [async () => { throw new Error('NotAllowedError'); }, () => { throw new Error('x'); }, null]) { const g = await glue(write); await g.press(); assert.deepEqual([g.state.plan.share, g.seen.did], ['failed', ['focus', 'select']]); }
  });
  test('another plan came while the clipboard was asking for leave: nothing is said about it', async () => {
    const check = async (from) => { let ok; const g = await glue(() => new Promise((r) => { ok = r; }), from); await g.press(); g.answers[0] = { state: 'waiting', number: 5, url: '', plan: read({ who: 'Dva lidé.' }) }; await g.p.look(); ok(); await new Promise((r) => { setImmediate(r); }); assert.equal(g.state.plan.share, ''); };
    await check(PL); await assert.rejects(check(mutant('plan', '|| state.plan.plan.print !== print) return;', ') return;')), assert.AssertionError);
  });
});
