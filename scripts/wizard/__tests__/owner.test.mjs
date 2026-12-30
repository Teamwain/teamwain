// T101a (#1138): the wizard counts with a company; only a person who says they are here for themselves gets a project on their own account.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, wiz } from './helpers.mjs';

const S = wiz('sky'), M = wiz('model'), R = wiz('render'), D = wiz('draft'), O = wiz('owner');
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const READY = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true, installUrl: 'https://github.com/apps/x' };
const st = (o = {}) => ({ ...M.initialState('cs'), login: 'jana', screen: 'project', build: { ...M.initialState('cs').build, description: 'Hlídat sklad' }, ...o, project: { ...M.initialState('cs').project, name: 'sklad', ...o.project } });
const html = (state, l = 'cs', render = R) => render.render({ ...state, lang: l }, cat[l], cfg);
const actions = (out) => [...out.matchAll(/data-action="([\w-]+)"/g)].map((m) => m[1]);
const primaries = (out) => [...out.matchAll(/class="btn main[^>]*>/g)].length;
const MAKES = /github\.com\/new\?|github\.com\/apps|data-action="(open-create|open-install|login|next)"/;
/** Everything the page may know about the project before it is set up. */
const LOOKS = [null, { exists: false }, { exists: false, installUrl: READY.installUrl }, { ...READY, appInstalled: false }, READY, { ...READY, installed: false }, { ...READY, scope: 'all' }];
/** The installation of this project was started (another tab may have done it). */
const STARTED = { started: 'sklad', startedAi: 'claude', startedBy: 'jana' };

describe('a company is what the wizard counts with', () => {
  test('nobody has said anything: the idea and the files are asked as before, one line offers the other way', () => {
    assert.equal(M.initialState('cs').solo, false);
    for (const l of LANGS) {
      const out = html(st({ screen: 'build', handover: true }), l);
      assert.ok(out.includes('id="f-description"') && out.includes('id="file-box"'), l);
      assert.ok(out.includes(R.esc(cat[l]['owner.solo'])) && !out.includes(R.esc(cat[l]['owner.solo.note'])), l);
      assert.equal(primaries(out), 1, `${l}: the line is quieter than the main button`);
      const asides = out.slice(0, out.indexOf('<details class="help" id="build-help"'));
      assert.ok(asides.includes('data-action="switch-owner"'), `${l}: in plain sight, not in the details`);
    }
  });
  test('the second step of a company: one sentence, the page for companies, the switch; no way to a project', () => {
    for (const l of LANGS) for (const login of ['jana', null]) for (const lookup of LOOKS) for (const waiting of [false, true]) {
      const out = html(st({ login, project: { lookup, waiting } }), l);
      assert.doesNotMatch(out, MAKES, l);
      assert.ok(out.includes(R.esc(cat[l]['owner.stop.text'])) && out.includes('href="https://teamwain.app/for-companies"'), l);
      assert.deepEqual(actions(out), ['switch-owner', 'back'], l); assert.equal(primaries(out), 1);
    }
  });
  test('the sky does not say to a company that the app is stored with one person', () => {
    assert.deepEqual([S.place(st()).say, S.place(st({ solo: true })).say, S.place(st()).step], ['idea', 'project', 2]);
  });
  test('who came back may name a project, but a new one is not made and an unfinished one is not set up; one that is set up goes on', () => {
    for (const lookup of LOOKS) for (const waiting of [false, true]) {
      const out = html(st({ returning: true, project: { lookup, waiting } }));
      assert.doesNotMatch(out, MAKES, JSON.stringify([lookup, waiting])); assert.match(out, /id="f-repoName"/);
      assert.equal(out.includes(R.esc(cat.cs['owner.stop.text'])), lookup !== null, 'nothing is said before the check');
    }
    const over = st({ returning: true, handover: true, project: { lookup: { ...READY, installed: true, aiConnected: true } } });
    assert.deepEqual([actions(html(over)).includes('open-named'), M.canEnter(over, 'building')], [true, true]);
  });
  test('no screen behind the second step can be entered, whatever is ready on GitHub', () => {
    const open = (model, o) => LOOKS.flatMap((lookup) => [false, true].map((waiting) => st({ ...o, project: { lookup, waiting } }))).some((s) => ['building', 'ai'].some((to) => model.canEnter(s, to)));
    assert.equal(open(M, {}), false); assert.equal(open(M, { returning: true }), false); assert.equal(open(M, { solo: 'true' }), false, 'only the click counts');
    assert.equal(open(M, { solo: true }), true);
    assert.equal(open(mutant('model', '!!state.login && mayMake(state) && ', '!!state.login && '), {}), true, 'the test would notice');
  });
});

describe('a company whose project was started in another tab', () => {
  const create = /github\.com\/new\?|data-action="open-create"/;
  test('a new project is never offered, whatever the check says; one that is gone from GitHub leads to the stop', () => {
    const check = (model, render) => {
      for (const returning of [false, true]) for (const lookup of LOOKS) for (const waiting of [false, true]) {
        const s = st({ returning, project: { ...STARTED, lookup, waiting } }), gone = lookup?.exists === false;
        const out = html(s, 'cs', render);
        assert.doesNotMatch(out, create, JSON.stringify([returning, lookup, waiting]));
        assert.equal(out.includes(R.esc(cat.cs['owner.stop.text'])), gone, JSON.stringify([returning, lookup, waiting]));
        assert.equal(model.mayMake(s), !gone); assert.equal(model.canEnter(s, 'building'), !gone);
      }
    };
    check(M, R);
    assert.throws(() => check(mutant('model', ' && look.exists !== false)', ')'), R), assert.AssertionError, 'the test would notice');
  });
  test('it is still asked about on GitHub: it may only be out of sight for a moment', () => {
    const gone = { lookup: { exists: false } };
    assert.deepEqual([O.idle(st({ project: gone })), O.idle(st({ project: { ...STARTED, ...gone } })), O.stops(st({ project: { ...STARTED, ...gone } }))], [true, false, true]);
  });
});

describe('the person who is here for themselves', () => {
  test('wherever a new project is offered after a check, it says whose it will be and offers the way back', () => {
    for (const returning of [false, true]) for (const project of [{}, STARTED]) {
      const s = st({ solo: true, returning, project: { ...project, lookup: { exists: false } } }), out = html(s);
      assert.match(out, /data-action="open-create"/); assert.ok(out.includes(R.esc(cat.cs['owner.solo.note'])) && actions(out).includes('switch-owner'));
      O.toggle(s); const back = html(s); assert.doesNotMatch(back, MAKES); assert.ok(back.includes(R.esc(cat.cs['owner.stop.text'])) && actions(back).includes('switch-owner'));
    }
  });
  test('the second half of a double click does nothing, a later click counts', () => {
    const s = st(); assert.equal(O.again(s, 'switch-owner', 1, 5000), false, 'the first one');
    s.switchedAt = 5000;
    assert.deepEqual([O.again(s, 'switch-owner', 1, 5200), O.again(s, 'open-create', 2, 5200), O.again(s, 'next', 1, 5200), O.again(s, 'switch-owner', 2, 5600)], [true, true, false, false]);
  });
  test('after the click: one sentence what it means and the way back; the second step is the one of before', () => {
    for (const l of LANGS) {
      const out = html(st({ solo: true, screen: 'build' }), l);
      assert.ok(out.includes(R.esc(cat[l]['owner.solo.note'])) && out.includes(R.esc(cat[l]['owner.company'])) && !out.includes(`>${R.esc(cat[l]['owner.solo'])}<`), l);
      assert.match(html(st({ solo: true, project: { lookup: { exists: false } } }), l), /href="https:\/\/github\.com\/new\?[^"]*owner=jana/);
    }
    assert.deepEqual(M.SCREENS, ['build', 'project', 'building'], 'as many steps as before');
  });
  test('the way back is on the second step only until something is made', () => {
    const has = (o) => actions(html(st({ solo: true, ...o }))).includes('switch-owner');
    assert.deepEqual([has({}), has({ login: null }), has({ project: { lookup: READY } }), has({ project: { started: 'sklad' } })], [true, true, false, false]);
    // who came back and typed another free name: the button is there before the check ends, so the sentence is there as well
    for (const lookup of LOOKS) { const out = html(st({ solo: true, returning: true, project: { lookup } })); if (out.includes(R.esc(cat.cs['project.step1.button']))) assert.ok(out.includes(R.esc(cat.cs['owner.solo.note'])) && actions(out).includes('switch-owner'), JSON.stringify(lookup)); }
  });
  test('there and back: the idea and the name stay, nothing waits for GitHub any more', () => {
    const s = st({ project: { waiting: true } });
    O.toggle(s); assert.equal(s.solo, true); s.project.waiting = true;
    O.toggle(s); assert.deepEqual([s.solo, s.project.waiting, s.project.name, s.build.description], [false, false, 'sklad', 'Hlídat sklad']);
  });
  test('it is not the question who will use the app', () => {
    for (const audience of M.AUDIENCES) { const s = st({ build: { ...st().build, audience } }); assert.equal(M.mayMake(s), false, audience); O.toggle(s); assert.equal(s.build.audience, audience); }
  });
});

describe('the draft', () => {
  const area = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
  test('the choice survives the way to GitHub, in this tab and in a new one', () => {
    const check = (draft) => {
      for (const solo of [true, false]) {
        const win = { sessionStorage: area(), localStorage: area() };
        draft.save(win, st({ solo }), 1000);
        for (const w of [win, { sessionStorage: area(), localStorage: win.localStorage }]) { const s = M.initialState('cs'); draft.apply(s, draft.read(w, 2000)); assert.deepEqual([s.solo, s.screen], [solo, 'project']); }
      }
    };
    check(D);
    assert.throws(() => check(mutant('draft', "state.solo = d.solo === true;", '')), assert.AssertionError);
  });
  test('an unfinished draft of before, without the choice: every answer is there, the choice is not made for the person', () => {
    const build = { v: 2, name: '', kind: 'tool', description: 'Hlídat sklad', firstWin: '', audience: 'me', devices: 'phone', data: 'shared' };
    for (const screen of ['build', 'project', 'ai', 'building']) {
      const s = M.initialState('cs'); D.apply(s, { screen, projectName: 'sklad', suggested: 'sklad', made: 'sklad', waiting: true, build, aiChoice: 'claude', aiWindow: 'day', hasFile: true });
      const { v, ...answers } = build;
      assert.deepEqual([s.build, s.project.name, s.ai.window, s.hasFile, s.solo], [answers, 'sklad', 'day', true, false], screen);
      s.login = 'jana'; s.project.lookup = READY;
      assert.equal(M.canEnter(s, 'building'), false); O.toggle(s); assert.equal(M.canEnter(s, 'building'), true, 'one click and it goes on');
    }
  });
  test('an installation that runs already is watched to its end', () => {
    const s = M.initialState('cs'); D.apply(s, { screen: 'building', projectName: 'sklad', started: 'sklad', startedAi: 'claude', startedBy: 'jana', build: { v: 2, kind: 'web', description: 'Hlídat sklad' } });
    s.login = 'jana'; assert.deepEqual([s.screen, M.canEnter(s, 'building')], ['building', true]);
    s.project.name = 'jiny'; assert.equal(M.canEnter(s, 'building'), false, 'another name is a new project');
  });
});
