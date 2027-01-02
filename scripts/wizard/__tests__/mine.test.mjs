// T261 (#1589): "I already have a project" in the page: the list, one project opens by itself, a failure leaves the field of the name. In a real browser: mine-browser.test.mjs; the server: worker-mine.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, wiz, stepsCfg } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), D = wiz('draft'), PR = wiz('project'), { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cs = cat.cs, cfg = { ...stepsCfg(), loginUrl: '/api/login', startUrl: '/api/install' };
const READY = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true, installed: true, aiConnected: true };
const st = (o = {}) => { const s = { ...M.initialState('cs'), screen: 'project', returning: true, picking: true, handover: true, login: 'jana', uid: 1, ...o }; s.project = { ...M.initialState('cs').project, ...o.project }; return s; };
const html = (s, lang = 'cs') => R.render(s, cat[lang], cfg);
const fails = (status) => async () => { throw Object.assign(new Error('x'), { status }); };
const steps = (install, ai, last = 'ai') => async () => ({ steps: [['repo', 'done'], ['issue', install === 'none' ? 'pending' : 'done'], ['install', install], [last, ai]].map(([id, state]) => ({ id, state })) });
function glue(api, o = {}, mod = PR) {
  const seen = { visits: [], looks: 0, screens: [], paints: 0, asked: [] }, state = st(o);
  const picker = mod.createPicker({ state, api: () => ({ lookup: async (r) => { seen.asked.push(r); return READY; }, progress: steps('running', 'pending'), ...api }), paint: () => { seen.paints += 1; }, save() {}, unstart: D.unstart, look: () => { seen.looks += 1; }, go: (s) => { seen.screens.push(s); state.screen = s; }, waits: () => o.waits === true, visit: (v) => seen.visits.push(v) });
  return { state, picker, seen };
}
const gives = (...projects) => async () => ({ projects, installationId: 7, more: false });

describe('the list', () => {
  test('one project opens by itself, more wait for a press, and so does one when there may be others', async () => {
    const one = glue({ mine: gives('stock') }); await one.picker.load(); assert.deepEqual(one.seen.visits, ['jana/stock']); assert.equal(one.state.returning, false, 'a way back from the visit leads to the first step, not round and round');
    const two = glue({ mine: gives('stock', 'rooms') }); await two.picker.load(); assert.deepEqual([two.seen.visits, two.seen.asked], [[], []]); await two.picker.open('rooms'); assert.deepEqual(two.seen.visits, ['jana/rooms']);
    const more = glue({ mine: async () => ({ projects: ['stock'], installationId: 7, more: true }) }); await more.picker.load(); assert.deepEqual(more.seen.visits, []);
    const back = glue({ mine: gives('stock') }, { mine: { projects: ['stock'] } }); await back.picker.load(true); assert.deepEqual(back.seen.visits, [], 'nothing opens under the hands of somebody who has just come back to the page');
  });
  test('a project that is not in the list is never opened', async () => { const g = glue({ mine: gives('stock', 'rooms') }); await g.picker.load(); await g.picker.open('other'); assert.deepEqual(g.seen.asked, []); });
  test('none: why, and one main way to a new one; the text is there in every language', () => {
    for (const l of LANGS) { const out = html(st({ lang: l, mine: { projects: [], installationId: 7 } }), l); for (const k of ['title', 'lead', 'none', 'why', 'name']) assert.ok(out.includes(R.esc(cat[l][`project.mine.${k}`])), `${l} ${k}`); assert.equal(out.match(/btn main/g).length, 1); assert.match(out, /btn main" data-action="mine-new"/); assert.ok(!out.includes('id="f-repoName"')); }
  });
  test('the search is there from the eleventh project on and narrows the list; a name is escaped', () => {
    const names = Array.from({ length: PR.SEARCH_OVER + 1 }, (_, i) => `app-${i}`), count = (s) => (html(s).match(/data-action="open-mine"/g) ?? []).length;
    assert.doesNotMatch(html(st({ mine: { projects: names.slice(1) } })), /id="f-mine"/);
    assert.match(html(st({ mine: { projects: names } })), /id="f-mine"/); assert.equal(count(st({ mine: { projects: names } })), names.length);
    assert.equal(count(st({ mine: { projects: names, q: ' APP-10' } })), 1); const none = html(st({ mine: { projects: names, q: 'zzz' } })); assert.ok(none.includes(cs['project.mine.nothing']) && none.includes('id="f-mine"'));
    assert.doesNotMatch(html(st({ mine: { projects: ['<img>', 'b'] } })), /<img>/);
  });
  test('a project of a company only where the page knows companies', () => { for (const [companies, n] of [[false, 1], [true, 2]]) assert.equal(PR.listed(st({ companies, mine: { projects: ['stock', 'acme/orders'] } })).length, n); });
  test('CH54: a finished app of a company opens on its last page, one without a connected AI on the project step; with companies off it is not in the list', async () => {
    const go = async (look, o) => { const g = glue({ lookup: async () => ({ ...READY, ...look }) }, { companies: true, mine: { projects: ['stock', 'acme/orders'] }, ...o }); await g.picker.open('acme/orders', true); return g; };
    const open = await go({}); assert.deepEqual(open.seen.visits, ['acme/orders']); assert.equal(open.state.cameBack, 'orders');
    for (const look of [{ aiConnected: false }, { installed: false }]) { const g = await go(look); assert.deepEqual([g.seen.visits, g.state.company, g.state.project.name], [[], 'acme', 'orders']); }
    assert.deepEqual((await go({}, { companies: false })).seen.visits, []);
  });
  test('CH63: a card of the gallery shows one line until the app opens, never the list; a press in the list keeps it', async () => {
    const during = async (gallery) => { let seen = ''; const g = glue({ lookup: async () => { seen = html(g.state); return { ...READY, aiConnected: true }; } }, { mine: { projects: ['stock', 'rooms'] } }); await g.picker.open('stock', gallery); return seen; };
    assert.doesNotMatch(await during(true), /id="mine"/); assert.match(await during(true), /class="checking"/); assert.match(await during(false), /id="mine"/);
  });
  test('it is never in the draft, and an older draft keeps the field of the name', () => {
    assert.doesNotMatch(JSON.stringify((() => { const kept = {}, area = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem() {} }; D.save({ sessionStorage: area, localStorage: area }, st({ mine: { projects: ['secret-name'] } }), 1000, false); return kept; })()), /secret-name/);
    const s = M.initialState('cs'); D.apply(s, { screen: 'project', projectName: 'sklad', returning: true }); assert.equal(PR.picks(s), false); assert.match(html({ ...s, login: 'jana' }), /id="f-repoName"/);
  });
});

describe('where a press leads', () => {
  const open = async (api, o, mod) => { const g = glue({ mine: gives('stock', 'rooms'), ...api }, o, mod); await g.picker.load(); await g.picker.open('stock'); return g; };
  test('the software is still being set up, or Claude is not connected: the page with the steps', async () => {
    for (const install of ['running', 'done', 'failed']) { const g = await open({ lookup: async () => ({ ...READY, installed: install === 'done', aiConnected: false }), progress: steps(install, 'pending') }); assert.deepEqual([g.seen.screens, g.seen.visits, g.state.project.started, g.state.project.name], [['building'], [], 'stock', 'stock'], install); assert.ok(M.canEnter(g.state, 'building')); }
  });
  test('nothing was started in it, another AI, or an approved file waits: the project step with the name filled in', async () => {
    const look = async () => ({ ...READY, installed: false, aiConnected: false });
    for (const [api, o] of [[{ lookup: look, progress: steps('none', 'pending') }], [{ lookup: look, progress: steps('running', 'pending', 'secret') }], [{ lookup: look, progress: fails(502) }], [{ lookup: fails(502) }], [{ lookup: async () => ({ ...READY, scope: null, appInstalled: false }) }], [{}, { waits: true }], [{}, { handover: false }]]) {
      const g = await open(api, o); assert.deepEqual([g.seen.visits, g.seen.screens, g.state.picking, g.state.returning, g.state.project.name, g.seen.looks], [[], [], false, true, 'stock', 1]);
    }
  });
  test('the server could not prove Claude, but every step is done: the plan, not the steps', async () => {
    const check = async (mod) => { const g = await open({ lookup: async () => ({ ...READY, aiConnected: false }), progress: steps('done', 'done') }, {}, mod); assert.deepEqual([g.seen.visits, g.seen.screens], [['jana/stock'], []]); };
    await check(PR); await assert.rejects(check(mutant('project', "if (r.steps.every(function (s) { return s.state === 'done'; })) { visit(name, r.filesUrl); return; }", '')), assert.AssertionError);
  });
  test('set up, but with another AI or with nothing started from here: the page where an AI is connected, nothing starts by itself', async () => {
    for (const progress of [steps('running', 'pending', 'secret'), steps('none', 'pending')]) { const g = await open({ lookup: async () => ({ ...READY, aiConnected: false }), progress }); assert.deepEqual([g.seen.visits, g.seen.screens, g.state.project.name, g.state.project.started, g.state.returning], [[], [M.OTHER_AI], 'stock', '', true]); assert.ok(M.canEnter(g.state, M.OTHER_AI)); }
  });
  test('what was started in another project does not hold for the opened one, by the list and by its steps', async () => {
    const started = { project: { name: 'rooms', started: 'rooms', startedAi: 'claude', startedBy: 'jana', startedUid: 1 }, fileSent: 'rooms', claudeOpened: 'rooms' };
    const byName = async (mod) => { const g = await open({ lookup: fails(502) }, structuredClone(started), mod); assert.deepEqual([g.state.project.name, g.state.project.started, g.state.fileSent, g.state.claudeOpened], ['stock', '', '', '']); };
    const bySteps = async (mod) => { const g = await open({ lookup: async () => ({ ...READY, aiConnected: false }) }, structuredClone(started), mod); assert.deepEqual([g.state.project.started, g.state.fileSent, g.state.claudeOpened], ['stock', '', '']); };
    await byName(PR); await bySteps(PR);
    await assert.rejects(byName(mutant('project', 'if (name && M.isStarted(state) && p.name !== name) o.unstart(state);', '')), assert.AssertionError);
    await assert.rejects(bySteps(mutant('project', "if (M.isStarted(state) && state.project.name !== name) o.unstart(state);\n          Object", 'Object')), assert.AssertionError);
  });
  test('a project that is not ours leaves the list and the page says so', async () => {
    const g = await open({ lookup: async () => ({ ...READY, fromTemplate: false }) }); assert.deepEqual(g.state.mine.projects, ['rooms']); assert.ok(html(g.state).includes(cs['project.mine.other'].replace('{repo}', 'stock')));
  });
  test('an answer that comes after the person went on opens nothing', async () => {
    let done; const g = glue({ mine: gives('stock', 'rooms'), lookup: () => new Promise((ok) => { done = ok; }) }); await g.picker.load(); const press = g.picker.open('stock'); g.picker.actions['mine-by-name'](); done(READY); await press; assert.deepEqual([g.seen.visits, g.state.project.name], [[], '']);
  });
});

describe('the name typed by whoever came back', () => {
  const typed = (o = {}, look = {}) => st({ picking: false, ...o, project: { name: 'stock', lookup: { ...READY, ...look }, ...o.project } }), offers = (s, mod = R) => [...mod.render(s, cat[s.lang], cfg).matchAll(/data-action="(open-named|add-wish|next)"/g)].map((m) => m[1]);
  const asks = (api, o = {}, mod) => glue(api, { picking: false, ...o, project: { name: 'stock', lookup: { ...READY, aiConnected: false } } }, mod);
  test('a finished project with Claude: one main button that opens it as the list does, and no new wish, only a file beside it, in every language', async () => {
    for (const lang of LANGS) { const s = typed({ lang }), out = html(s, lang); assert.deepEqual(offers(s), ['open-named']); for (const k of ['open', 'open.text']) assert.ok(out.includes(R.esc(cat[lang][`project.mine.${k}`])), `${lang} ${k}`); assert.equal(out.match(/btn main/g).length, 1); assert.match(out, /class="btn" data-action="add-file"/); }
    const g = glue({}, { picking: false, project: { name: 'stock', lookup: READY } }); await g.picker.actions['open-named'](); assert.deepEqual([g.seen.asked, g.seen.visits, g.state.returning], [['stock'], ['jana/stock'], false]);
  });
  test('Claude "not connected" may only mean "not proven": the same button, and the progress decides as from the list', async () => {
    assert.deepEqual(offers(typed({}, { aiConnected: false })), ['open-named']);
    const look = async () => ({ ...READY, aiConnected: false });
    const done = asks({ lookup: look, progress: steps('done', 'done') }); await done.picker.actions['open-named'](); assert.deepEqual([done.seen.visits, done.seen.screens], [['jana/stock'], []]);
    const claude = asks({ lookup: look, progress: steps('done', 'pending') }); await claude.picker.actions['open-named'](); assert.deepEqual([claude.seen.visits, claude.seen.screens, claude.state.project.started, claude.state.cameBack], [[], ['building'], 'stock', 'stock']);
    const other = asks({ lookup: look, progress: steps('done', 'pending', 'secret') }); await other.picker.actions['open-named'](); assert.deepEqual([other.seen.visits, other.seen.screens], [[], [M.OTHER_AI]]);
  });
  test('while it opens the button waits; a failure says why and gives it back; another name typed meanwhile opens nothing', async () => {
    let no; const g = asks({ progress: () => new Promise((_, bad) => { no = bad; }), lookup: async () => ({ ...READY, aiConnected: false }) }), press = g.picker.actions['open-named'](); assert.match(html(g.state), /data-action="open-named" disabled/); await new Promise(setImmediate);
    no(Object.assign(new Error('x'), { status: 502 })); await press; g.state.project.lookup = READY; assert.ok(html(g.state).includes(cs['err.network'])); assert.doesNotMatch(html(g.state), /open-named" disabled/); assert.deepEqual([g.seen.visits, g.seen.screens], [[], []]);
    let ok; const h = asks({ lookup: () => new Promise((yes) => { ok = yes; }) }), late = h.picker.actions['open-named'](); h.state.project.name = 'stocks'; ok(READY); await late; assert.deepEqual([h.seen.visits, h.state.mine.opening], [[], '']);
  });
  test('an approved file that waits goes first and no wish is offered; somebody who did not come back: as before', async () => {
    for (const aiConnected of [true, false]) { const file = typed({ hasFile: true, first: { text: 'x' } }, { aiConnected }); assert.deepEqual(offers(file), aiConnected ? [] : ['next'], 'beside it only the way that sends the approved text (first-file-browser.test.mjs)'); assert.match(html(file), /btn main" data-action="add-file"/); assert.equal(html(file).match(/btn main/g).length, 1); }
    const fresh = offers(typed({ returning: false })); assert.ok(!fresh.includes('open-named') && fresh.includes('add-wish'));
    const g = glue({}, { picking: false, waits: true, project: { name: 'stock', lookup: READY } }); await g.picker.actions['open-named'](); assert.deepEqual(g.seen.visits, []);
  });
});

describe('"Another project"', () => {
  const area = () => { const kept = {}; return { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, removeItem: (k) => { delete kept[k]; } }; }, FN = wiz('finish');
  const win = () => ({ sessionStorage: area(), localStorage: area(), location: { hash: '', pathname: '/', search: '' }, history: { replaceState() {} } });
  const h = { esc: R.esc, link: () => '', nav: () => '', problem: () => '', addButtons: () => '' }, link = (s, lang = 'cs') => FN.render(s, R.makeTr(cat[lang]), cfg, h).includes(`data-action="other-project">${R.esc(cat[lang]['project.mine.another'])}<`);
  const read = (w) => { const s = { ...M.initialState('cs'), handover: true }; D.apply(s, D.read(w, 2000, false, false)); return s; };
  test('it is on the page of a project opened on the way back, in every language, and not on a visit through a link', () => {
    const w = win(), g = glue({ mine: gives('stock', 'rooms') }); g.state.cameBack = 'stock'; D.save(w, g.state, 1000, false); w.location.hash = '#project=jana/stock';
    const s = read(w); assert.equal(s.visit, true); for (const l of LANGS) assert.ok(link({ ...s, lang: l }, l), l);
    w.location.hash = '#project=jana/rooms'; assert.equal(link(read(w)), false);
    assert.ok(link(st({ screen: 'building', cameBack: 'stock', project: { name: 'stock', started: 'stock' } })), 'also while Claude is being connected');
  });
  test('it leads to the list, where even the only project waits for a press; the idea stays and the project that was left does not come back by itself', async () => {
    const w = win(), s = st({ screen: 'building', picking: false, cameBack: 'stock', project: { name: 'stock', started: 'stock', startedAi: 'claude', startedBy: 'jana' } }); s.build.description = 'Sklad.'; D.save(w, s, 1000, false); D.toList(w, false);
    const back = read(w); assert.deepEqual([back.screen, back.visit, PR.picks(back), back.choosing, back.project.name, back.project.started, back.build.description], ['project', false, true, true, '', '', 'Sklad.']);
    const check = async (mod) => { const g = glue({ mine: gives('stock') }, { choosing: true }, mod); await g.picker.load(); assert.deepEqual([g.seen.visits, g.state.mine.projects], [[], ['stock']]); };
    await check(PR); await assert.rejects(check(mutant('project', '!quiet && !state.choosing &&', '!quiet &&')), assert.AssertionError);
  });
});

describe('GitHub fails', () => {
  const check = async (mod) => {
    for (const status of [undefined, 404, 429, 502]) { const g = glue({ mine: fails(status) }, {}, mod); await g.picker.load(); const out = html(g.state); assert.match(out, /id="f-repoName"/, String(status)); assert.ok(out.includes(cs['project.mine.failed'])); assert.match(out, /data-action="mine-again"/); assert.ok(out.includes(cs['project.mine.title'])); }
  };
  test('the field of the name is there, with the reason and "Try again"', () => check(PR));
  test('mutation: the list goes on waiting', () => assert.rejects(check(mutant('project', 'state.mine = { failed: true }; byName();', 'state.mine = {};')), assert.AssertionError));
  test('a quiet reload that fails keeps the list that is there', async () => {
    const quiet = async (mod) => { const g = glue({ mine: fails(502) }, { mine: { projects: ['a', 'b'], installationId: 7 } }, mod); await g.picker.load(true); assert.deepEqual([g.state.mine.projects, PR.picks(g.state)], [['a', 'b'], true]); };
    await quiet(PR); await assert.rejects(quiet(mutant('project', 'if (quiet && (state.mine || {}).projects) return; // the list', '// the list')), assert.AssertionError);
  });
  test('a quiet load with no list yet does not wait for ever: the field of the name', async () => { const g = glue({ mine: fails(502) }); await g.picker.load(true); assert.match(html(g.state), /id="f-repoName"/); });
  test('an expired sign-in asks for a new one', async () => { const g = glue({ mine: fails(401) }); await g.picker.load(); assert.match(html(g.state), /data-action="login"/); assert.equal(PR.picks(g.state), true, 'after it the list is read again'); });
  test('"Not in the list?": the field, why a project is missing and where to let us in; a name made of the idea is not there', () => {
    const g = glue({}, { mine: { projects: ['a', 'b'], installationId: 7 }, project: { name: 'plan', suggested: 'plan' } }); g.picker.actions['mine-by-name'](); const out = html(g.state);
    assert.match(out, /id="f-repoName"[^>]*value=""/); assert.ok(out.includes(cs['project.mine.why'])); assert.match(out, /href="https:\/\/github\.com\/settings\/installations\/7"/); assert.equal(g.seen.looks, 0);
  });
});
