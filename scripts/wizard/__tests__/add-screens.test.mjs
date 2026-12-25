// T73f (#844): "I already have a file": the choice on the build screen, the buttons at the end and for a person who came back, and the check of the sign-in before anything is picked or written.
// Every protection is also run on a MUTANT with it switched off, where the check must fail. In a real browser: add-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model');
const R = wiz('render');
const P = wiz('predat');
const cat = Object.fromEntries(wiz('langs').LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const READY = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true };
const st = (o = {}) => ({ ...M.initialState('cs'), login: 'jana', handover: true, build: { ...M.initialState('cs').build, description: 'Hlídat sklad' }, project: { ...M.initialState('cs').project, name: 'sklad', lookup: READY }, ideaFor: 'sklad', ...o });
const html = (state, l = 'cs', render = R) => render.render({ ...state, lang: l }, cat[l], cfg);
const steps = (last, state = 'done') => ({ steps: [...['repo', 'issue', 'install'].map((id) => ({ id, state: 'done' })), { id: last, state }], pulpitUrl: 'https://jana.github.io/sklad/' });
const deps = { model: M, notoken: wiz('notoken'), server: wiz('server'), budget: wiz('budget'), build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') };

describe('the first task waits for the file', () => {
  const firstWin = (state, model = M) => { const r = parseAdvisorResult(model.buildAnswers(state).advisor); assert.ok(r.ok, JSON.stringify(r)); return r.result.firstWin; };
  const check = (model) => { assert.ok(!firstWin(st({ hasFile: true }), model)); assert.equal(firstWin(st(), model), 'Hlídat sklad'); };
  test('with a file no `firstWin` is sent and the block still reads; without it as today', () => {
    check(M);
    assert.throws(() => check(mutant('model', 'if (idea && !withFile(state))', 'if (idea)')), assert.AssertionError);
  });
  test('switched off: a choice left in an old draft changes nothing', () => {
    const off = (model) => assert.equal(firstWin(st({ handover: false, hasFile: true }), model), 'Hlídat sklad');
    off(M);
    assert.throws(() => off(mutant('model', 'return state.handover === true && state.hasFile === true;', 'return state.hasFile === true;')), assert.AssertionError);
  });
});

describe('the screens', () => {
  /** Every state of the main path where the new buttons may be. */
  const places = (o) => [st({ screen: 'project', ...o }), st({ screen: 'project', project: { ...st().project, lookup: { ...READY, installed: true } }, ...o }), st({ screen: 'build', ...o }), st({ screen: 'ai', ...o }),
    st({ screen: 'building', progress: steps('ai', 'pending'), ...o }), st({ screen: 'building', progress: steps('ai'), ...o }), st({ screen: 'building', progress: steps('ai', 'pending'), aiExpired: true, ...o }), st({ screen: 'building', progress: steps('secret', 'pending'), ...o })];

  test('switched off: nothing of it is on any screen and the first wish is the form as before', () => {
    const check = (render) => {
      for (const hasFile of [false, true]) for (const s of places({ handover: false, hasFile })) assert.doesNotMatch(html(s, 'cs', render), /hasFile|add-file|add-wish/);
      assert.match(html(st({ handover: false, screen: 'building', progress: steps('ai') }), 'cs', render), /issues\/new\?template=new-idea\.yml/);
    };
    check(R);
    assert.throws(() => check(mutant('render', "if (state.handover && look.installed === true && M.projectReady(look)", "if (look.installed === true && M.projectReady(look)", deps)), assert.AssertionError);
    assert.throws(() => check(mutant('render', '(state.handover ? addButtons(tr, file) : link(', '(true ? addButtons(tr, file) : link(', deps)), assert.AssertionError);
    assert.throws(() => check(mutant('render', "(state.handover && allDone ? '<section", "(allDone ? '<section", deps)), assert.AssertionError);
  });
  test('switched on: no screen of the main path leads to a form on GitHub, in any language', () => {
    const check = (render) => { for (const l of LANGUAGES) for (const hasFile of [false, true]) for (const s of [...places({ hasFile }), ...['checking', 'signin', 'failed', 'gone', 'ready'].flatMap((addView) => ['file', 'wish'].map((screen) => st({ screen, addView })))]) assert.doesNotMatch(html(s, l, render), /issues\/new/); };
    check(R);
    assert.throws(() => check(mutant('render', '(state.handover ? addButtons(tr, file) : link(', '(false ? addButtons(tr, file) : link(', deps)), assert.AssertionError);
  });
  test('the end offers what the person asked for as the ONE main button, also for an AI without the step `ai`', () => {
    for (const last of ['ai', 'secret']) for (const [hasFile, main] of [[true, 'add-file'], [false, 'add-wish']]) {
      const out = html(st({ screen: 'building', hasFile, progress: steps(last) }));
      assert.deepEqual([...out.matchAll(/class="primary[^"]*"[^>]*?(?:data-action="([\w-]+)"|>)/g)].map((m) => m[1]), [main], `${last} ${hasFile}`);
      assert.match(out, /data-action="add-file"/); assert.match(out, /data-action="add-wish"/);
    }
  });
  test('a person who came back to a finished project gets the way to the file as the main button', () => {
    const out = html(st({ screen: 'project', project: { ...st().project, lookup: { ...READY, installed: true } } }));
    assert.ok(out.includes(cat.cs['add.running.title']));
    assert.equal(out.match(/class="primary[^"]*"/g).length, 1);
    assert.match(out, /class="primary" data-action="add-file"/);
    assert.doesNotMatch(html(st({ screen: 'project' })), /add-file/, 'not set up yet');
  });
  test('the states of the screen show texts, not keys; an expired sign-in is one link', () => {
    for (const l of LANGUAGES) for (const screen of ['file', 'wish']) for (const addView of ['checking', 'signin', 'failed', 'gone', 'ready']) {
      const out = html(st({ screen, addView }), l);
      assert.doesNotMatch(out, />[a-z]+\.[a-zA-Z0-9.-]+</, `${l} ${screen} ${addView}`);
      assert.equal(out.includes('href="/api/login"'), addView === 'signin');
      assert.equal(out.includes('id="add-box"'), addView === 'ready');
    }
  });
  test('the draft leads back to the screen only while it is switched on', () => {
    assert.deepEqual([M.draftScreen('file', true), M.draftScreen('wish', true), M.draftScreen('file', false), M.draftScreen('file'), M.draftScreen('ai', true)], ['file', 'wish', '', '', 'ai']);
    assert.deepEqual([M.canEnter(st(), 'file'), M.canEnter(st({ login: null }), 'file'), M.canEnter(st({ handover: false }), 'file'), M.canEnter({ ...st(), project: { name: '' } }, 'file')], [true, true, false, false]);
  });
});

describe('the sign-in is checked before the person picks a file', () => {
  const settle = () => new Promise((ok) => { setTimeout(ok, 5); });
  /** The controller over a page that is only counted: `answer` = what the lookup does. */
  async function open(script, { state = {}, answer = async () => READY, limitMs } = {}) {
    const seen = { lookups: 0, mounts: [], closed: 0, views: [] };
    const s = st({ screen: 'file', ...state });
    const box = { ownerDocument: { createElement: () => ({ append() {}, setAttribute() {}, addEventListener() {}, remove() {} }) }, append() {} };
    const frame = { mount: (b, o) => { seen.mounts.push(o); return () => { seen.closed += 1; }; } };
    const screens = script.createScreens({ state: s, config: { handover: true, loginUrl: '/api/login' }, api: { lookup: async (name, signal) => { seen.lookups += 1; return answer(signal); } }, tr: (k) => k, langNote: () => '', frame, hours: () => null, ideaHere: () => M.ideaHere(s), ready: () => M.aiReady(s), limitMs, box: () => box, paint: () => { seen.views.push(s.addView); screens.attach(); } });
    await screens.enter();
    await settle();
    return { seen, s, screens };
  }
  test('signed in: the frame gets the sentence of the idea and whether the project is public, and a repaint keeps it', async () => {
    const { seen, screens } = await open(P);
    assert.deepEqual(seen.views, ['checking', 'ready']);
    assert.deepEqual([seen.mounts[0].idea, seen.mounts[0].isPublic, seen.mounts[0].lang], ['Hlídat sklad', false, 'cs']);
    screens.attach(); screens.attach();
    assert.deepEqual([seen.mounts.length, screens.live()], [1, true]);
    screens.leave();
    assert.deepEqual([seen.closed, screens.live()], [1, false]);
  });
  test('a file cannot be picked for a project anybody can read, or one nobody knows about; a wish still can', async () => {
    const check = async (script) => {
      for (const isPrivate of [false, undefined, 'true']) {
        const answer = async () => ({ ...READY, private: isPrivate });
        const { seen, s } = await open(script, { answer });
        assert.deepEqual([s.addView, seen.mounts.length], ['public', 0], `${isPrivate}`);
        assert.equal((await open(script, { answer, state: { screen: 'wish' } })).s.addView, 'ready');
      }
    };
    await check(P);
    await assert.rejects(check(mutant('predat', "look.private !== true ? 'public'", "look.private === null ? 'public'")), assert.AssertionError);
    await assert.rejects(check(mutant('predat', "state.screen === 'file' && look.private", 'look.private')), assert.AssertionError);
    for (const l of LANGUAGES) {
      const out = html(st({ screen: 'file', addView: 'public' }), l);
      for (const k of ['title', 'text', 'step1', 'step2', 'open', 'check']) assert.ok(out.includes(R.esc(cat[l][`add.public.${k}`])), `${l} ${k}`);
      assert.match(out, /href="https:\/\/github\.com\/jana\/sklad\/settings#danger-zone"/);
      assert.doesNotMatch(out, /id="add-box"/);
    }
  });
  test('the sign-in is over (the installation ended it, GitHub refuses it, nobody is signed in): no file can be picked', async () => {
    const refused = async () => { throw Object.assign(new Error('x'), { status: 401 }); };
    const check = async (script) => {
      for (const o of [{ state: { sessionOver: true } }, { state: { login: null } }, { answer: refused }]) {
        const { seen, s } = await open(script, o);
        assert.deepEqual([s.addView, seen.mounts.length], ['signin', 0]);
      }
    };
    await check(P);
    await assert.rejects(check(mutant('predat', '!state.login || state.sessionOver', '!state.login')), assert.AssertionError);
    await assert.rejects(check(mutant('predat', "e.status === 401 ? 'signin' : 'failed'); }", "e.status === 0 ? 'signin' : 'failed'); }")), assert.AssertionError);
  });
  test('trouble with the network and a project without the app are told apart; a late answer of a screen that was left does nothing', async () => {
    assert.equal((await open(P, { answer: async () => { throw new Error('network'); } })).s.addView, 'failed');
    assert.equal((await open(P, { answer: async () => ({ ...READY, appInstalled: false }) })).s.addView, 'gone');
    let answer;
    const late = open(P, { answer: () => new Promise((ok) => { answer = ok; }) });
    await settle();
    answer(READY);
    const { seen, screens } = await late;
    assert.equal(seen.mounts.length, 1);
    const again = screens.enter(); screens.leave(); answer(READY); await again; await settle();
    assert.equal(screens.live(), false);
  });
  test('a silent server: the limit ends the check and the person may try again', async () => {
    const silent = (signal) => new Promise((ok, no) => { signal?.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))); });
    const check = async (script) => {
      const run = open(script, { answer: silent, limitMs: 10 }).then(({ s }) => s.addView);
      assert.equal(await Promise.race([run, new Promise((ok) => { setTimeout(ok, 300, 'still checking'); })]), 'failed');
    };
    await check(P);
    await assert.rejects(check(mutant('predat', 'await limited(o.limitMs || LIMIT_MS, (signal) => o.api.lookup(state.project.name, signal))', 'await o.api.lookup(state.project.name)')), assert.AssertionError);
    let init;
    await wiz('api').createApi({ base: '', fetch: async (url, i) => { init = i; return new Response('{}'); } }).lookup('sklad', AbortSignal.timeout(1000));
    assert.ok(init.signal, 'the signal gets to the call');
  });
});

describe('the words of the person', () => {
  const intake = { redactSecrets: (t) => t };
  const fill = (l) => (k, vars) => cat[l][k].replace(/\{(\w+)\}/g, (m, n) => (vars && n in vars ? vars[n] : m));
  test('an idea with an empty line and an example of success: all of it and the answers stay above the data, checked on the whole text', () => {
    const state = st({ build: { ...st().build, description: 'Hlídat sklad.\n\nA posílat výpis.', firstWin: 'Vidím, co dochází' } });
    const check = (model) => {
      for (const l of wiz('langs').LANGS) {
        const tr = fill(l), said = [tr('file.text.idea', { text: 'Hlídat sklad. A posílat výpis. — Vidím, co dochází' }), tr('file.text.use', { text: 'Počítám kusy' })].join('\n');
        const text = wiz('soubor').composeText({ idea: model.ideaHere(state), use: 'Počítám kusy', description: 'List 1 má 3 sloupce.' }, intake, tr);
        const block = (t) => `\`\`\`text\n${t}\n\`\`\``;
        assert.equal(P.ideaIssue({ text, consent: { at: 'T', items: [{ topic: 'public', version: 1, text: 'Vím.' }] } }, 'id1', tr).body, [
          '<!-- teamwain-handover v1 id1 -->', `**${tr('handover.said')}**`, block(said), `**${tr('handover.data')}**`, tr('handover.data.note'), block('List 1 má 3 sloupce.'), `**${tr('handover.consent')}**`, block('T\npublic v1: Vím.'),
        ].join('\n\n') + '\n', l);
      }
    };
    check(M);
    assert.throws(() => check(mutant('model', '? ideaOf(state) ||', '? state.build.description ||')), assert.AssertionError);
  });
  test('T73i (#887): an empty line in an answer about the file: every word of the person stays above the data, and what is approved is what is sent, checked on the whole text', () => {
    const o = { idea: 'Hlídat sklad', use: 'Počítám kusy.\n\nKaždé ráno.\r\n \r\n- a večer', pain: '\n\nTrvá to.\n\n\nA pletu se.\u2028\u2028Často.\n' };
    const description = 'List 1 má 3 sloupce.\n\nList 2 je prázdný.';
    const check = (page) => {
      for (const l of wiz('langs').LANGS) {
        const tr = fill(l), said = [tr('file.text.idea', { text: 'Hlídat sklad' }), tr('file.text.use', { text: 'Počítám kusy. Každé ráno. - a večer' }), tr('file.text.pain', { text: 'Trvá to. A pletu se. Často.' })].join('\n');
        const text = page.composeText({ ...o, description }, intake, tr);
        assert.equal(text, `${said}\n\n${description}`, l);
        const approved = page.approvedMessage(text, [{ topic: 'public', version: 1, text: 'Vím.' }], new Set(['public']), l, new Date('2026-12-23T01:00:00Z'));
        const block = (t) => `\`\`\`text\n${t}\n\`\`\``;
        assert.equal(P.ideaIssue(approved, 'id1', tr).body, [
          '<!-- teamwain-handover v1 id1 -->', `**${tr('handover.said')}**`, block(said), `**${tr('handover.data')}**`, tr('handover.data.note'), block(description), `**${tr('handover.consent')}**`, block('2026-12-23T01:00:00.000Z\npublic v1: Vím.'),
        ].join('\n\n') + '\n', l);
      }
    };
    check(wiz('soubor'));
    assert.throws(() => check(mutant('soubor', 'oneLine(v).slice(0, max)', "String(v || '').trim().slice(0, max)")), assert.AssertionError);
  });
  test('the idea belongs to the project it was confirmed for', () => {
    const other = { ...st().project, name: 'jiny' };
    const check = (model) => assert.deepEqual([model.ideaHere(st()), model.ideaHere(st({ project: other })), model.ideaHere(st({ ideaFor: '' }))], ['Hlídat sklad', '', '']);
    check(M);
    assert.throws(() => check(mutant('model', 'state.ideaFor && state.ideaFor === state.project.name', 'state.ideaFor')), assert.AssertionError);
  });
  test('the AI counts as connected only when the server or the last progress says so', () => {
    const look = (aiConnected) => ({ project: { ...st().project, lookup: { ...READY, aiConnected } } });
    assert.deepEqual([st(), st(look(false)), st(look('yes')), st({ progress: steps('ai', 'pending') }), st({ progress: steps('secret', 'pending') })].map(M.aiReady), [false, false, false, false, false]);
    assert.deepEqual([st(look(true)), st({ progress: steps('ai') }), st({ progress: steps('secret') })].map(M.aiReady), [true, true, true]);
  });
});

test('the project became public after the file was chosen: the page asks for a private one and says why nothing was sent', async () => {
  const check = async (script) => {
    const asked = [], went = [];
    const api = { handover: async (repo, signal, privateOnly) => { asked.push(privateOnly); if (privateOnly) throw Object.assign(new Error('x'), { status: 409, code: 'project-public' }); return { token: 'lent' }; }, endHandover: async () => null };
    const send = script.createSender({ api, repo: 'jana/sklad', tr: (k) => k, page: null, fetch: async (url) => { went.push(url); return new Response('{}', { status: 201 }); } });
    await assert.rejects(send({ text: 'popis', consent: null }), { code: 'project-public' });
    assert.deepEqual([asked, went], [[true], []]);
    await send({ text: 'přání', consent: null, plain: true });
    assert.deepEqual([asked, went.length], [[true, false], 1], 'a wish in plain words may go also into a public project');
  };
  await check(wiz('predat'));
  await assert.rejects(check(mutant('predat', 'signal, !approved.plain)', 'signal)')), assert.AssertionError);
});

test('a project whose AI is known not to be connected: "Continue" (to Claude) is the main button, the file and the wish stay at hand', () => {
  const main = (aiConnected) => [...html(st({ screen: 'project', project: { ...st().project, lookup: { ...READY, installed: true, aiConnected } } })).matchAll(/class="primary[^"]*"[^>]*?data-action="([\w-]+)"/g)].map((m) => m[1]);
  assert.deepEqual([main(false), main(true), main(undefined)], [['next'], ['add-file'], ['add-file']]);
  assert.match(html(st({ screen: 'project', project: { ...st().project, lookup: { ...READY, installed: true, aiConnected: false } } })), /class="ghost" data-action="add-file"/);
});
