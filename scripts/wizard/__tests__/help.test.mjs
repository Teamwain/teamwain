// T136 (#1292): "Something isn't working?": the message for the AI of the person is made of four facts and nothing else, every message of the wizard has an answer, and every answer rests on a sentence that is really there.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { siteFiles } from '../stage.mjs';
import { json, mutant, ROOT, source, wiz, stepsCfg } from './helpers.mjs';

const HANDOVER = ['handover.error', 'handover.error.app', 'handover.error.signin', 'handover.error.unsure', 'handover.error.public'];
const H = wiz('help'), M = wiz('model'), R = wiz('render'), { LANGS, LANG_NAMES } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = stepsCfg(), { answers } = json('core/support/answers.json');
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const at = (o = {}) => { const s = { ...M.initialState('en'), handover: true, ...o }; s.project = { ...M.initialState('en').project, name: 'stock', ...o.project }; return s; };
const steps = (install, ai) => ({ steps: [{ id: 'install', state: install }, { id: 'ai', state: ai }] });
const open = (state, lang = 'en', mod = H) => mod.panel(mod.factsOf({ ...state, lang }, IPHONE), answers, R.makeTr(cat[lang]), cfg, R, { open: true, note: '', look: true });

/** What the person sees -> the code of the message. Every code of help.js is here once at least. */
const SEEN = [
  ...['err.network', 'err.signin', 'err.denied', 'err.linkOther', 'err.expired', 'err.notReady', 'err.starting', 'err.noApp', 'err.repo', 'err.busy', 'err.idea', 'err.otherAi', 'project.make.refused', 'project.name.taken', 'add.gone'].map((problem) => [{ screen: 'project', problem }, problem]),
  [{ errors: { description: 'empty' } }, 'build.empty'], [{ errors: { description: 'long' } }, 'err.field.long'], [{ errors: { description: 'shape' } }, 'err.field.shape'], [{ advisorError: { code: 'x' } }, 'build.paste.err'], [{ web: 'nonsense' }, 'build.web.bad'], [{ web: 'www.company.com' }, ''],
  [{ first: { stale: true } }, 'build.file.changed'], [{ first: { picked: true, warned: true } }, 'build.file.unticked'], [{ first: { picked: true } }, ''], [{ first: { reading: true, warned: true } }, 'build.file.reading'], [{ hasFile: true, first: { text: '' } }, 'build.file.lost'], [{ hasFile: true, first: { text: 'x' } }, ''],
  ...[{ picked: true }, { reading: true }, { asks: true }, { picked: true, stale: true }].flatMap((first) => [[{ web: 'nonsense', first }, 'build.web.bad'], [{ first }, '']]), [{ web: 'nonsense', first: { picked: true, warned: true } }, 'build.file.unticked'], [{ web: 'nonsense', first: { reading: true, warned: true } }, 'build.file.reading'], [{ web: 'nonsense', first: { stale: true } }, 'build.web.bad'],
  [{ screen: 'project', project: { expired: true } }, 'project.expired.title'], [{ screen: 'project', project: { failures: 3 } }, 'project.check.failed'], [{ screen: 'project', project: { lookup: { exists: true, fromTemplate: false } } }, 'project.name.taken'], [{ screen: 'project', errors: { repoName: 'shape' } }, 'project.name.rule'], [{ screen: 'project' }, ''],
  [{ screen: 'building', checkHelp: 'check' }, 'building.trouble.check'], [{ screen: 'building', checkHelp: 'stopped' }, 'building.trouble.stopped'], [{ screen: 'building', aiSlow: true, progress: steps('running', 'pending') }, 'building.trouble.slow'], [{ screen: 'building', aiSlow: true, claudeOpened: 'stock', progress: steps('done', 'pending') }, 'building.ai.slow'], ...[{}, { claudeOpened: 'other' }, { claudeOpened: 'stock', first: { text: 'x' } }].map((o) => [{ screen: 'building', aiSlow: true, progress: steps('done', 'pending'), ...o }, '']),
  [{ screen: 'building', progress: steps('failed', 'pending') }, 'building.failed.title'], [{ screen: 'building', aiExpired: true, progress: steps('done', 'pending') }, 'building.ai.expired'], [{ screen: 'building', aiExpired: true, progress: steps('running', 'pending') }, 'add.signin'],
  ...['failed', 'unsure', 'changed'].map((said) => [{ screen: 'building', progress: steps('done', 'done'), plan: { said } }, `building.plan.${said}`]), [{ screen: 'building', progress: steps('done', 'done'), plan: { said: 'signin' } }, 'notoken.copilot.signin'], [{ screen: 'building', progress: steps('done', 'done'), plan: { said: 'none' } }, ''], [{ screen: 'building', progress: steps('done', 'done'), plan: { at: 'off', said: 'gone' } }, 'add.gone'],
  ...[['', 'add.gone'], ['gone', 'add.gone'], ['failed', 'building.plan.failed']].map(([said, code]) => [{ screen: 'building', visit: true, progress: steps('done', 'done'), plan: { ref: 'stock', at: 'off', said } }, code]), [{ screen: 'building', visit: true, progress: steps('done', 'done'), plan: { ref: 'stock', at: '', said: '' } }, ''], [{ screen: 'building', progress: steps('done', 'done'), plan: { ref: 'stock', at: 'off', said: '' } }, ''],
  ...HANDOVER.map((problem) => [{ screen: 'building', first: { text: 'x', now: 'failed', problem } }, problem]), [{ screen: 'building', first: { text: 'x', now: 'public' } }, 'add.public.title'],
  [{ screen: 'file', addView: 'signin' }, 'add.signin'], [{ screen: 'file', addView: 'public' }, 'add.public.title'], [{ screen: 'wish', addView: 'failed' }, 'err.network'], [{ screen: 'wish', addView: 'gone' }, 'add.gone'], [{ screen: 'file', addView: 'ready' }, ''],
  ...['file', 'wish'].flatMap((screen) => HANDOVER.map((addProblem) => [{ screen, addView: 'ready', addProblem }, addProblem])), [{ screen: 'building', aiExpired: true, first: { text: 'x' }, progress: steps('done', 'pending') }, 'add.signin'],
  ...['aiExpired', 'sessionOver'].flatMap((over) => ['done', 'pending'].map((ai) => [{ screen: 'building', [over]: true, hasFile: true, first: { text: 'x' }, progress: steps('done', ai) }, 'add.signin'])), [{ screen: 'building', sessionOver: true, progress: steps('done', 'done') }, ''], [{ screen: 'building', sessionOver: true, hasFile: true, fileSent: 'stock', first: { text: 'x' }, progress: steps('done', 'done') }, ''],
];

describe('the answers', () => {
  const check = (list) => {
    assert.equal(new Set(list.map((a) => a.id)).size, list.length);
    for (const a of list) {
      const { not = [], byHand, back, ready, ...rest } = a; assert.ok([undefined, true, false].includes(byHand) && [back, ready].every((x) => [undefined, false].includes(x)), a.id); assert.ok(not.every((c) => H.CODES.includes(c) && !a.codes.includes(c)), a.id); assert.deepEqual(Object.keys(rest).sort(), ['codes', 'id', 'since', 'source', 'steps', 'text'], a.id);
      assert.match(a.since, /^\d+\.\d+\.\d+$/, a.id); assert.ok(a.since.localeCompare(json('package.json').version, 'en', { numeric: true }) <= 0, `${a.id}: a version that is not here yet`);
      assert.ok(a.steps.length || a.codes.length, `${a.id}: nobody would ever see it`); assert.ok(a.steps.every((s) => [1, 2, 3, 4].includes(s)), a.id); for (const c of a.codes) assert.ok(H.CODES.includes(c), `${a.id}: ${c}`);
      assert.ok(a.source.length, a.id);
      for (const s of a.source) { assert.ok(!/^docs\/rozhodnuti|^CLAUDE|^\.claude/.test(s.file) && existsSync(join(ROOT, s.file)), `${a.id}: ${s.file}`); assert.ok(readFileSync(join(ROOT, s.file), 'utf8').includes(s.find), `${a.id}: "${s.find}" is not in ${s.file} any more: check the answer`); }
      assert.equal(cat.en[`help.answer.${a.id}`], a.text, `${a.id}: the page says the same`);
    }
    for (const c of H.CODES) assert.ok(list.some((a) => a.codes.includes(c)), `${c} has no answer`);
    for (const s of [1, 2, 3, 4]) assert.ok(H.pick(list, { step: s, code: '' }).length >= 2, `step ${s}`);
  };
  test('each one has a source that is there, a version, a place, and stands on the page too', () => {
    check(answers); assert.deepEqual(Object.keys(cat.en).filter((k) => k.startsWith('help.answer.')).sort(), answers.map((a) => `help.answer.${a.id}`).sort());
  });
  test('mutations: a source that is gone, a code without an answer, another text on the page', () => {
    const [first, ...rest] = answers;
    for (const bad of [[{ ...first, source: [{ file: 'README.md', find: 'no such sentence' }] }, ...rest], [{ ...first, source: [{ file: 'docs/none.md', find: '' }] }, ...rest], [{ ...first, text: 'x' }, ...rest], [{ ...first, since: '99.0.0' }, ...rest], answers.map((a) => ({ ...a, codes: a.codes.filter((c) => c !== 'err.busy') }))]) assert.throws(() => check(bad), assert.AssertionError);
  });
  /** Texts that sound like trouble and have no code of their own. Whoever adds a message to the wizard either gives it an answer or says here why not. */
  const WITHOUT = [
    [/^(owner|office|gate|server|budget)\./, 'switched off, or only for IT: nothing is said about a part that is off'], [/^(notoken|ai\.(finish|copilot|soon))\./, 'other AIs are "coming soon"'], [/^ai\.window\.(need|same)$/, 'own hours are off'],
    [/^file\./, 'said inside the page for a file, which tells the wizard nothing'], [/copyFail$|\.self$/, 'says itself what to do'], [/^project\.expired\.|^building\.failed\./, 'the rest of a card whose title has the code'], [/^building\.(claude\.(wait|locked)|file\.locked)$/, 'why a button waits'], [/^building\.(state\.failed|plan\.unclear)$|unsure$/, 'a word, not a message'],
    [/^project\.mine\.failed$/, 'T261: the field it asks to fill in stands right there, with "Try again"'],
    [/^apps\.changed$/, '0.14.0: the day of the last change on a card of the gallery'],
    [/^links\./, 'T283: a state on the page "Connections", or a way out of it; the sentence and the button that helps stand beside it'],
    [/^building\.(?:steps|change)\./, 'T153, T156: how far the steps are; the sentence stands beside the one button that helps'],
  ];
  test('every message of the wizard has a code, and so an answer', () => {
    const trouble = /(?:^|\.)(?:err(?:or)?|trouble|failed|expired|refused|taken|rule|gone|slow|late|down|bad\w*|missing|unsure|unclear|lost|denied|unknown|self|empty|changed|copyFail|over|locked|unticked|reading|need|same|wait)(?:\.|$)/;
    const left = (dict) => Object.keys(dict).filter((k) => !k.startsWith('help.') && trouble.test(k) && !H.CODES.includes(k) && !WITHOUT.some(([re]) => re.test(k)));
    assert.deepEqual(left(cat.en), []); assert.deepEqual(left({ ...cat.en, 'err.new': 'x' }), ['err.new']);
    for (const c of H.CODES) assert.ok(c in cat.en, c);
  });
});

describe('where the person is', () => {
  test('every message is recognised, and only the known ones are passed on', () => {
    for (const [o, code] of SEEN) assert.equal(H.codeOf(at(o)), code, JSON.stringify(o));
    assert.deepEqual(H.CODES.filter((c) => !SEEN.some(([, code]) => code === c)), []);
    assert.equal(H.codeOf(at({ problem: 'my secret idea' })), '');
  });
  test('T140: an older plan.js in the memory of the browser (no `sentence`) does not take the help down', () => {
    const { sentence, ...older } = wiz('plan'), check = (from) => { for (const said of ['failed', 'unsure', 'changed', 'signin', 'none', '']) { const s = at({ screen: 'building', progress: steps('done', 'done'), plan: { said } }); assert.equal(from.codeOf(s), H.codeOf(s), said); } assert.equal(from.codeOf(at({ screen: 'building', progress: steps('done', 'done'), plan: undefined })), ''); };
    assert.equal(typeof sentence, 'function'); check(mutant('help', "'use strict';", "'use strict';", { plan: older })); assert.throws(() => check(mutant('help', 'PL.sentence ? PL.sentence(said) :', 'true ? PL.sentence(said) :', { plan: older })), TypeError);
  });
  test('the number of the step', () => {
    for (const [o, n] of [[{}, 1], [{ screen: 'project' }, 2], [{ screen: 'building' }, 3], [{ screen: 'ai' }, 3], [{ screen: 'building', progress: steps('done', 'done') }, 4], [{ screen: 'file' }, 4], [{ screen: 'wish' }, 4]]) assert.equal(H.stepOf(at(o)), n, JSON.stringify(o));
  });
  test('the browser in fixed words', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
    for (const [ua, want] of [[IPHONE, 'Safari, phone'], [chrome, 'Chrome, computer'], [`${chrome} Edg/143.0`, 'Edge, computer'], ['Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 'Firefox, phone'], ['jana@example.com', 'other, computer'], [undefined, 'other, computer']]) assert.equal(H.browserOf(ua), want);
  });
  test('first the answers about the message, then the ones about the step', () => {
    const ids = (step, code) => H.pick(answers, { step, code }).map((a) => a.id);
    assert.equal(ids(3, 'building.failed.title')[0], 'failed'); assert.ok(ids(3, 'building.trouble.slow').includes('claude')); assert.ok(!ids(1, '').includes('failed')); assert.ok(H.pick(answers, { step: 2, code: 'err.signin' }).length <= H.MAX_ANSWERS);
  });
});

describe('an answer holds where it is shown', () => {
  const ids = (step, code) => H.pick(answers, { step, code }).map((a) => a.id), text = (id) => answers.find((a) => a.id === id).text;
  test('GitHub refused to make the project: nothing says that the wizard makes it', () => {
    for (const code of ['project.make.refused', 'project.name.taken']) assert.ok(!ids(2, code).includes('one-press'), code);
    assert.ok(ids(2, '').includes('one-press')); assert.equal(ids(2, 'project.make.refused')[0], 'by-hand');
    const m = mutant('help', "&& (a.not || []).indexOf(facts.code) < 0", ''); assert.ok(m.pick(answers, { step: 2, code: 'project.make.refused' }).some((a) => a.id === 'one-press'), 'the mutation is seen');
  });
  test('a project started another way, or a failed one: nothing says to send the message in Claude or to wait', () => { for (const code of ['err.otherAi', 'building.failed.title']) for (const id of ['claude', 'preparing']) assert.ok(!ids(3, code).includes(id), `${code}: ${id}`); });
  test('each of these messages has its own advice first', () => {
    for (const [step, code, id] of [[4, 'err.linkOther', 'other-account'], [4, 'handover.error.app', 'app-out'], [4, 'add.gone', 'gone'], [4, 'handover.error', 'not-sent'], [4, 'handover.error.unsure', 'look-first'], [1, 'build.file.unticked', 'file-tick'], [1, 'build.file.reading', 'file-wait'], [4, 'handover.error.signin', 'repeat'], [4, 'handover.error.public', 'file-sent'], [1, 'build.paste.err', 'paste'], [3, 'building.trouble.stopped', 'preparing'], [3, 'err.otherAi', 'other-ai']]) assert.equal(ids(step, code)[0], id, code);
    assert.match(text('preparing'), /press “Try again”/); assert.match(text('other-ai'), /Do not send the message/); assert.match(text('keys'), /Claude/); assert.match(text('file-sent'), /free GitHub/);
  });
  test('it may have arrived: look into the project, then sign in; nothing about the internet or a button that is not there', () => { assert.match(text('look-first'), /Look there first.*sign in again/); assert.doesNotMatch(text('look-first'), /internet|try again/i); assert.ok(!ids(4, 'handover.error.unsure').includes('not-sent')); });
  test('who makes the project by hand: the two steps, never that the wizard makes it; the message does not say it', () => {
    const list = (o, mod = H) => mod.pick(answers, mod.factsOf(at({ screen: 'project', ...o }), IPHONE)).map((a) => a.id), hand = { project: { byHand: true } };
    const check = (mod) => { assert.equal(list(hand, mod)[0], 'by-hand'); for (const o of [hand, { ...hand, problem: 'err.busy' }, { project: { byHand: true, expired: true } }]) { assert.ok(!list(o, mod).includes('one-press')); assert.ok(list(o, mod).includes('by-hand')); } assert.ok(list({}, mod).includes('one-press') && !list({}, mod).includes('by-hand')); };
    check(H); assert.equal(list({ ...hand, problem: 'err.busy' })[0], 'wait', 'the message on the page goes first'); assert.ok(!H.pick(answers, H.factsOf(at({ screen: 'building', ...hand }), IPHONE)).some((a) => a.id === 'by-hand'), 'only on the step with the project');
    for (const [from, to] of [["state.screen === 'project' && state.project.byHand === true", 'false'], ["['byHand', 'back', 'ready']", "['back', 'ready']"]]) assert.throws(() => check(mutant('help', from, to)), assert.AssertionError, from);
  });
  test('the page has no way to Claude: nothing says to send the message there or that the button unlocks by itself', () => {
    const page = (s) => R.render(s, cat.en, cfg), seen = new Set();
    const stands = [...['err.network', 'err.expired', 'err.noApp', 'err.repo', 'err.notReady', 'err.starting', 'err.idea', 'err.busy', 'err.otherAi'].map((problem) => ({ problem })), { progress: steps('failed', 'pending') }, { aiExpired: true, progress: steps('running', 'pending') },
      ...HANDOVER.map((problem) => ({ hasFile: true, progress: steps('done', 'pending'), first: { text: 'x', now: 'failed', problem } })), { hasFile: true, progress: steps('done', 'pending'), first: { text: 'x', now: 'public' } }, { hasFile: true, sessionOver: true, progress: steps('done', 'pending'), first: { text: 'x' } }];
    for (const o of stands) {
      const s = at({ screen: 'building', login: 'jana', ...o }), code = H.codeOf(s); seen.add(code); assert.ok(code, JSON.stringify(o));
      assert.doesNotMatch(page(s), /<a[^>]*data-action="open-claude"/, code); for (const id of ['claude', 'preparing']) assert.ok(!ids(3, code).includes(id), `${code}: ${id}`);
    }
    assert.equal(seen.size, stands.length - 1, 'both expired sign-ins say the same'); for (const code of ['building.ai.slow', 'building.ai.expired']) { assert.equal(ids(3, code)[0], 'claude'); assert.ok(!ids(3, code).includes('preparing'), code); }
  });
  test('Claude is slow only where the page says so', () => {
    const page = (s) => R.render(s, cat.en, cfg);
    for (const o of [{}, { claudeOpened: 'stock' }, { claudeOpened: 'other' }, { claudeOpened: 'stock', hasFile: true, first: { text: 'x' } }]) { const s = at({ screen: 'building', login: 'jana', aiSlow: true, progress: steps('done', 'pending'), ...o }); assert.equal(H.codeOf(s) === 'building.ai.slow', page(s).includes(R.esc(cat.en['building.ai.slow'])), JSON.stringify(o)); }
  });
  const shown = (o, mod = H) => mod.pick(answers, mod.factsOf(at(o), IPHONE)).map((a) => a.id);
  test('T147: the project is getting ready only until it is ready; behind it comes what to do in Claude', () => {
    const check = (mod) => { for (const checkHelp of ['stopped', 'check', '']) { const on = (install) => shown({ screen: 'building', checkHelp, progress: steps(install, 'pending') }, mod); assert.ok(on('running').includes('preparing'), checkHelp); assert.ok(!on('done').includes('preparing'), checkHelp); assert.ok(on('done').includes('claude')); } assert.equal(shown({ screen: 'building', checkHelp: 'stopped', progress: steps('running', 'pending') }, mod)[0], 'preparing'); assert.equal(shown({ screen: 'building', checkHelp: 'stopped', progress: steps('done', 'pending') }, mod)[0], 'claude'); };
    check(H); assert.throws(() => check(mutant('help', ', ready: installed(state)', '')), assert.AssertionError);
  });
  test('T147: who came back to a project they have is not told that the wizard makes one; nobody on the page with the project is sent back to it', () => {
    const check = (mod) => { assert.ok(!shown({ screen: 'project', returning: true }, mod).includes('one-press')); assert.ok(shown({ screen: 'project' }, mod).includes('one-press')); };
    check(H); assert.throws(() => check(mutant('help', 'back: state.returning === true', 'back: false')), assert.AssertionError); assert.doesNotMatch(text('by-hand'), /go back|return/i);
  });
  test('own hours are off: no answer speaks about them', () => { if (!cfg.hours) for (const a of answers) assert.doesNotMatch(a.text, /hours you/, a.id); });
});

describe('adding a file and writing a wish', () => {
  const P = wiz('predat'), settle = () => new Promise((ok) => { setTimeout(ok, 5); });
  /** The real screens over a page of plain objects; `lend` = what our server answers to each sending, in turn. GitHub never answers. */
  async function walk(t, screen, lend, script = P) {
    t.mock.method(globalThis, 'fetch', async () => { throw new Error('network'); });
    const nodes = [], el = () => { const n = { on: {}, value: 'more bread', append() {}, remove() {}, setAttribute() {}, addEventListener(type, f) { n.on[type] = f; } }; nodes.push(n); return n; }, box = { ownerDocument: { createElement: el }, append() {} };
    const s = at({ screen, login: 'jana' }), codes = [], mounts = [], look = { exists: true, appInstalled: true, private: true };
    const api = { lookup: async () => look, endHandover: async () => {}, handover: async () => { const a = lend.shift(); if (a) throw Object.assign(new Error('x'), a); return { token: 't' }; } };
    const screens = script.createScreens({ state: s, config: { handover: true, loginUrl: '/api/login' }, api, tr: (k) => k, issueTr: (k) => k, langNote: () => '', frame: { mount: (b, o) => { mounts.push(o); return () => {}; } }, hours: () => null, ideaHere: () => '', ready: () => true, box: () => box, paint: () => { codes.push(H.codeOf(s)); screens.attach(); } });
    await screens.enter(); await settle();
    const send = () => (screen === 'file' ? mounts[0].onApproved({ text: 'x', consent: { at: '', items: [] } }) : nodes.find((n) => n.textContent === 'handover.wish.send').on.click());
    return { s, codes, screens, send };
  }
  const CASES = [[{ status: 502 }, 'handover.error'], [{ status: 409, code: 'app-not-installed' }, 'handover.error.app'], [{ status: 401 }, 'handover.error.signin'], [{ status: 409, code: 'project-public' }, 'handover.error.public']];
  const check = async (t, script) => {
    for (const screen of ['file', 'wish']) {
      for (const [answer, code] of CASES) { const w = await walk(t, screen, [answer], script); assert.equal(H.codeOf(w.s), ''); w.send(); await settle(); assert.equal(H.codeOf(w.s), code, `${screen}: ${code}`); assert.equal(w.codes.at(-1), code, 'the page was painted with it'); w.screens.leave(); assert.equal(w.s.addProblem, '', 'the next page starts clean'); }
      const w = await walk(t, screen, [null, { status: 401 }], script); w.send(); await settle(); assert.equal(H.codeOf(w.s), 'handover.error'); w.send(); assert.equal(H.codeOf(w.s), '', 'sent again: the old problem is gone from the page'); await settle(); assert.equal(H.codeOf(w.s), 'handover.error.unsure', screen);
      const late = await walk(t, screen, [{ status: 502 }], script); late.send(); late.screens.leave(); await settle(); assert.equal(late.s.addProblem, '', 'a late answer says nothing about the next page');
    }
  };
  test('all five problems of the sending have their code on both screens', (t) => check(t, P));
  test('mutations: the problem is not told, or told too late', async (t) => {
    for (const [from, to] of [['tell(wrong);', ''], ["tell('');", ''], ['mine === visit && key', 'key']]) await assert.rejects(check(t, mutant('predat', from, to)), assert.AssertionError, from);
  });
});

describe('the message', () => {
  const SECRET = 'xSECRETx';
  /** Every text of the state is the secret one, on every screen; what steers the page (screen, codes, states) stays. */
  const STEERS = new Set(['screen', 'problem', 'lang', 'checkHelp', 'addView', 'addProblem', 'said', 'now', 'state', 'id', 'kind', 'choice', 'window', 'description:error']);
  const fill = (v, key = '') => (typeof v === 'string' ? (STEERS.has(key) ? v : SECRET) : Array.isArray(v) ? v.map((x) => fill(x, key)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, key === 'errors' ? x : fill(x, k)])) : v);
  const full = (o) => { const s = at({ company: 'c', login: 'l', gateLogin: 'g', issueUrl: 'u', claudeOpened: 'c', briefNote: 'n', runnerToken: { token: 't' }, known: 'k', office: { email: 'e' }, advisorResult: { appName: 'a', why: 'w' }, ...o }); return fill({ ...s, web: o.web ?? 'https://company.example/', build: { ...s.build, description: 'd', firstWin: 'f', name: 'n' }, first: { text: 'x', problem: 'p', ...o.first }, plan: { url: 'u', plan: { title: 't' }, ...o.plan }, progress: { pulpitUrl: 'p', ...(o.progress ?? steps('running', 'pending')) } }); };
  const check = (mod) => {
    for (const [o] of SEEN) for (const l of ['en', 'cs', 'ja']) {
      const s = full(o); assert.ok(JSON.stringify(s).split(SECRET).length > 15, 'the state is full of it');
      const facts = mod.factsOf({ ...s, lang: l }, `${SECRET} Safari/1`), c = mod.compose(facts, answers, R.makeTr(cat[l]), cfg);
      for (const text of [JSON.stringify(facts), c.text, open(s, l, mod), decodeURIComponent(c.links.claude)]) assert.ok(!text.includes(SECRET), `${l}: ${JSON.stringify(o)}`);
    }
  };
  test('a secret word in every field of the unfinished work is nowhere in it', () => check(H));
  test('mutations: the code not checked, the browser passed on as it is, the name of the project beside the facts', () => {
    for (const [from, to] of [['return CODES.indexOf(code) >= 0 ? code : \'\';', 'return code || state.build.description;'], ["(hit ? hit[1] : 'other')", 'ua'], ['step: stepOf(state), code', 'step: stepOf(state) + state.project.name, code']]) assert.throws(() => check(mutant('help', from, to)), assert.AssertionError, from);
  });
  test('it says the place, the language, the rules and the address, in every language', () => {
    for (const l of LANGS) {
      const facts = H.factsOf(at({ screen: 'project', problem: 'err.busy', lang: l }), IPHONE), { text, picked } = H.compose(facts, answers, R.makeTr(cat[l]), cfg);
      for (const part of ['err.busy', LANG_NAMES[l], 'Safari, phone', 'hello@teamwain.app', ...picked.map((a) => a.text)]) assert.ok(text.includes(part), `${l}: ${part}`);
      assert.equal(picked[0].id, 'wait', l); assert.doesNotMatch(text, /[{}\u00a0\u202f]/, l);
    }
  });
  test('it fits into the link in every language and on every place; the answers get shorter, the instructions never', () => {
    const huge = answers.map((a) => ({ ...a, text: a.text.repeat(3) })), giant = answers.map((a) => ({ ...a, text: 'x'.repeat(M.LIMITS.message) }));
    for (const l of LANGS) {
      const tr = R.makeTr(cat[l]), rules = cat[l]['help.message'].split('\n').at(-1).replace('{email}', cfg.contactEmail);
      for (const [o] of SEEN) for (const [n, list] of [answers, huge, giant, null].entries()) {
        const facts = H.factsOf(at({ ...o, lang: l }), IPHONE), c = H.compose(facts, list, tr, cfg);
        assert.ok(c.links.claude.startsWith('https://claude.ai/new?q=') && c.links.chatgpt.startsWith('https://chatgpt.com/?q='), `${l}: ${JSON.stringify(o)}`);
        assert.ok(Array.from(c.text).length <= M.LIMITS.message, l); assert.ok(c.text.endsWith(`\n${rules}`), l); assert.equal(c.text.split('\n')[0], cat[l]['help.message'].split('\n')[0], l);
        if (n === 0) assert.ok(c.picked.length >= Math.min(4, H.pick(answers, facts).length), `${l}: ${c.picked.length} answers for ${JSON.stringify(o)}`); if (n === 1) assert.ok(c.picked.length < H.MAX_ANSWERS); if (n > 1) assert.equal(c.picked.length, 0);
      }
    }
  });
});

describe('the page', () => {
  test('closed it is one quiet button; open: Claude, ChatGPT, the message itself and the same answers in the language of the person', () => {
    for (const l of LANGS) {
      const tr = R.makeTr(cat[l]), facts = H.factsOf(at({ screen: 'building', lang: l }), IPHONE), closed = H.panel(facts, answers, tr, cfg, R, { open: false }), out = open(at({ screen: 'building' }), l), c = H.compose(facts, answers, tr, cfg);
      assert.ok(closed.startsWith('<button') && closed.endsWith('</button>') && !closed.includes('https://'), l); assert.doesNotMatch(out, /class="btn main/, 'the main button of the step stays the only one');
      assert.ok(out.includes(R.esc(c.links.claude)) && out.includes(R.esc(c.links.chatgpt)) && out.includes(R.esc(c.text)), l);
      for (const a of c.picked) assert.ok(out.includes(`<li>${R.esc(cat[l][`help.answer.${a.id}`])}</li>`), `${l}: ${a.id}`);
    }
  });
  test('beside an older part of the page: no link of render.js is needed, and an answer without a text is left out, never its key', () => {
    const facts = H.factsOf(at({ screen: 'building' }), IPHONE), old = Object.fromEntries(Object.entries(cat.en).filter(([k]) => k !== 'help.answer.claude')), out = H.panel(facts, answers, R.makeTr(old), cfg, { esc: R.esc }, { open: true });
    assert.ok(out.includes('href="https://claude.ai/new?q=')); assert.doesNotMatch(out, /help\.answer/); assert.ok(out.includes(`<li>${R.esc(cat.en['help.answer.keys'])}</li>`));
    const none = Object.fromEntries(Object.entries(cat.en).filter(([k]) => !k.startsWith('help.answer.'))); assert.doesNotMatch(H.panel(facts, answers, R.makeTr(none), cfg, { esc: R.esc }, { open: true }), /help\.|<h3>|<li>/);
  });
  test('off in the released config, published with its answers, and app.js asks the switch', () => {
    assert.equal(cfg.askForHelp, false); assert.ok(siteFiles().some(([, to]) => to === 'support/answers.json')); assert.match(source('js/app.js'), /if \(cfg\.askForHelp === true && window\.WizardHelp\) window\.WizardHelp\.paint\(/); assert.ok(source('js/app.js').trimEnd().split('\n').length <= 349);
  });
});
