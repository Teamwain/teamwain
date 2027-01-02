// T101c (#1141): the wizard makes a project in the account of the company itself. Off until `companies` of config.json is true (the server has its own switch, ORG_PROJECTS). SHOTS=<folder> saves the pictures.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { catalogOf } from '../file-page.mjs';
import { json, mutant, wiz, stepsCfg } from './helpers.mjs';
import { IDEA, NAME, NO, SKIP, rig } from './three-steps-harness.mjs';
import { harness, ORIGIN, signIn } from './worker-harness.mjs';

const M = wiz('model'), R = wiz('render'), D = wiz('draft'), O = wiz('owner'), P = wiz('project'), F = wiz('finish'), PG = wiz('pages'), A = wiz('api'), S = wiz('sky'), MK = wiz('make');
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...stepsCfg(), loginUrl: '/api/login' };
const FIRM = 'pekarna-novak';
const st = (o = {}) => ({ ...M.initialState('cs'), companies: true, company: FIRM, login: 'jana', screen: 'project', build: { ...M.initialState('cs').build, description: IDEA }, ...o, project: { ...M.initialState('cs').project, name: 'sklad', ...o.project } });
const html = (state, l = 'cs', render = R) => render.render({ ...state, lang: l }, cat[l], cfg);
const primaries = (out) => [...out.matchAll(/class="btn main[^>]*>/g)].length;
const has = (out, key, l = 'cs') => out.includes(R.esc(cat[l][key]));
const INSTALL = 'https://github.com/apps/x', READY = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true, company: true, installationId: 7, installUrl: INSTALL };

describe('the switch', () => {
  test('git keeps it off, and off means the stop of T101a, whatever a draft says', () => {
    assert.equal(json('wizard/config.json').companies, false);
    for (const companies of [false, undefined]) {
      const s = st({ companies });
      assert.deepEqual([M.companyOf(s), M.ownerOf(s), M.refOf(s, 'x'), M.mayMake(s), O.stops(s)], ['', 'jana', 'x', false, true]);
      assert.ok(has(html(s), 'owner.stop.text')); assert.doesNotMatch(html(s), /f-company|github\.com\/new/);
    }
  });
});

describe('the stop, for who said the app is only for them', () => {
  test('the way for one person leads; for everybody else the page for companies does; always one main button', () => {
    const at = (audience) => { const s = st({ companies: false }); s.build.audience = audience; return html(s); };
    const first = (out) => out.match(/class="btn main[^>]*>/)[0];
    assert.match(first(at('me')), /data-action="switch-owner"/);
    for (const other of ['', 'family', 'team', 'public']) assert.match(first(at(other)), /for-companies|noopener|href=/, other);
    for (const v of ['me', '', 'team', 'public']) { assert.equal(primaries(at(v)), 1, v); assert.equal(at(v).split('id="owner-switch"').length, 2, v); }
  });
});

describe('whose the project is', () => {
  test('the account of the company, else the one of the person; the name of the person is no company', () => {
    assert.deepEqual([M.companyOf(st()), M.ownerOf(st()), M.refOf(st(), 'x')], [FIRM, FIRM, `${FIRM}/x`]);
    for (const o of [{ solo: true }, { company: '' }, { company: 'a b' }, { company: '-x' }, { company: 'jana' }, { company: 'JANA' }]) assert.deepEqual([M.companyOf(st(o)), M.ownerOf(st(o)), M.refOf(st(o), 'x')], ['', 'jana', 'x'], JSON.stringify(o));
  });
  test('a pasted address is its account', () => {
    for (const v of ['acme', ' acme ', '@acme', 'github.com/acme', 'https://github.com/acme/', 'https://www.github.com/acme/web?x=1']) assert.equal(O.accountOf(v), 'acme', v);
    assert.equal(O.accountOf('https://example.com/acme'), 'https://example.com/acme', 'another address is a wrong name');
  });
  test('every address of the project leads into the company: GitHub, the message for Claude, the lock, the settings, the issues', () => {
    const s = st({ screen: 'building', project: { started: 'sklad', startedAi: 'claude', startedBy: 'jana', lookup: { ...READY, private: false } }, progress: { steps: ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: 'https://pekarna-novak.github.io/sklad/teamwain/' } });
    const claude = decodeURIComponent(F.claudeUrlOf(s, (k) => cat.cs[k], cfg)); assert.ok(claude.includes(`${FIRM}/sklad`) && !claude.includes('jana'));
    assert.deepEqual([PG.settingsUrl(s), PG.siteUrl(s)], [`https://github.com/${FIRM}/sklad/settings/pages`, `https://${FIRM}.github.io/sklad/`]);
    const pages = [html(s), html({ ...s, progress: { steps: [{ id: 'install', state: 'failed' }] } }), html({ ...s, screen: 'file', addView: 'public' }), html(st({ project: { lookup: { exists: false, company: true, installUrl: INSTALL } } })), R.render({ ...s, screen: 'ai', ai: { ...s.ai, choice: 'chatgpt' }, project: { ...s.project, started: '' } }, cat.cs, { ...cfg, aiSoon: [] })];
    for (const [i, out] of pages.entries()) { const all = [...out.matchAll(/github\.com\/([\w-]+)\/sklad|[?&;]owner=([\w-]+)/g)].map((m) => m[1] ?? m[2]); assert.ok(all.length, String(i)); assert.deepEqual([...new Set(all)], [FIRM], String(i)); }
    assert.ok(pages[0].includes(`https://github.com/${FIRM}/sklad/settings/access`) && has(pages[0], 'owner.second.title'));
    assert.ok(!has(html({ ...s, solo: true }), 'owner.second.title'), 'a person alone has nobody to add');
  });
  test('another account is another project: nothing of the last one holds, a name we made is made again, a typed one stays', () => {
    const s = st({ project: { suggested: 'sklad', lookup: READY, waiting: true, refused: 'not-admin', failures: 2 } }); O.setCompany(s, 'jina-firma', D.unstart);
    assert.deepEqual([s.company, s.project.name, s.project.lookup, s.project.waiting, s.project.refused, s.project.failures], ['jina-firma', '', null, false, '', 0]);
    const typed = st({ project: { suggested: 'zakazky', started: 'sklad', startedBy: 'jana', startedAi: 'claude' } }); O.setCompany(typed, 'jina-firma', D.unstart);
    assert.deepEqual([typed.project.name, typed.project.started], ['sklad', '']);
    const same = st({ project: { lookup: READY } }); O.setCompany(same, ` ${FIRM} `, D.unstart); assert.equal(same.project.lookup, READY);
    const back = st({ project: { lookup: READY, waiting: true } }); O.toggle(back, D.unstart); assert.deepEqual([back.solo, back.project.lookup, back.project.waiting], [true, null, false]);
    const run = st({ project: { suggested: 'sklad', checking: true, started: 'sklad', startedBy: 'jana', startedAi: 'claude' } }); O.toggle(run, D.unstart);
    assert.deepEqual([run.project.started, run.project.unstarted, run.project.name, run.project.checking], ['', 'sklad', '', false], 'the installation of the company is not the one of the person, and the name is looked for again');
    const alone = st({ solo: true, company: '', project: { suggested: 'sklad', started: 'sklad', startedBy: 'jana', startedAi: 'claude' } }); O.toggle(alone, () => assert.fail('no company is named: it is still the project of the person'));
    assert.deepEqual([alone.project.started, alone.project.name], ['sklad', 'sklad']);
  });
  test('the draft keeps the account; the same name with the person and with the company are two projects', () => {
    const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) }; };
    const win = { sessionStorage: store(), localStorage: store() }, now = Date.now();
    const s = st({ project: { started: 'sklad', startedAi: 'claude', startedBy: 'jana' } }); D.save(win, s, now);
    const again = { ...M.initialState('cs'), companies: true }; D.apply(again, D.read(win, now)); assert.equal(again.company, FIRM);
    const other = (o) => D.startedElsewhere(win, st(o), 'claude', now);
    const tab = (o) => { const w = { sessionStorage: store(), localStorage: win.localStorage }; D.save(win, s, now); D.save(w, st(o), now); return JSON.parse(win.localStorage.getItem(D.KEY)).started; };
    assert.deepEqual([tab({ solo: true }), tab({ company: 'jina-firma' }), tab({})], ['', '', 'sklad'], 'another tab with the same name but another account does not take the installation over');
    D.save(win, s, now);
    assert.deepEqual([other({}), other({ solo: true }), other({ company: 'jina-firma' })], [true, false, false]);
  });
});

describe('the second step of a company', () => {
  const screens = { empty: { company: '' }, typed: {}, bad: { company: 'a b' }, self: { company: 'jana' }, out: { login: null }, open: { project: { waiting: true, lookup: { exists: false, company: true, installUrl: INSTALL } } }, made: { project: { lookup: { ...READY, appInstalled: false } } }, ready: { project: { lookup: READY } }, all: { project: { lookup: { ...READY, scope: 'all' } } },
    unknown: { project: { lookup: { exists: false, company: false } } }, person: { project: { refused: 'not-a-company' } }, admin: { project: { refused: 'not-admin' } }, moved: { project: { refused: 'repo-moved' } } };
  test('in every language one main button; the project of a company is never said to be the one of the person', () => {
    for (const l of LANGS) for (const [name, o] of Object.entries(screens)) {
      const out = html(st(o), l); assert.equal(primaries(out), 1, `${l} ${name}`);
      assert.ok(has(out, 'owner.lead', l) && !has(out, 'project.lead', l) && !has(out, 'project.step1.text', l) && !has(out, 'owner.stop.text', l), `${l} ${name}`);
      assert.equal(out.includes('id="f-company"'), name !== 'out', `${l} ${name}`);
    }
  });
  test('first the account, then the name; no way to GitHub before both are right', () => {
    const at = (name) => html(st(screens[name]));
    for (const name of ['empty', 'bad', 'self', 'unknown', 'person', 'admin', 'moved']) { assert.doesNotMatch(at(name), /github\.com\/new|data-action="(open-create|open-install|next)"/, name); assert.match(at(name), /class="btn main" disabled/, name); }
    assert.equal(at('empty').includes('id="f-repoName"'), false); assert.match(html(st({ project: { lookup: { exists: false, company: true, installUrl: INSTALL } } })), /github\.com\/new\?[^"]*owner=pekarna-novak&amp;name=sklad/);
    for (const [name, key, id] of [['bad', 'owner.account.rule', 'company'], ['self', 'owner.account.self', 'company'], ['unknown', 'owner.account.unknown', 'company'], ['person', 'owner.account.unknown', 'company'], ['admin', 'owner.err.admin', 'repoName'], ['moved', 'owner.err.moved', 'repoName']])
      assert.ok(at(name).includes(`id="err-${id}" role="alert">${R.esc(cat.cs[key])}`), name);
  });
  test('T101h: our server makes it in the company too, when it says it can; before that the page says whom to write to, and the old way stays', () => {
    const NONE = { exists: false, company: true, installUrl: INSTALL }, at = (look, p = {}, o = {}) => st({ ...o, project: { lookup: look, ...p } }), owners = `https://github.com/orgs/${FIRM}/people?query=role%3Aowner`;
    const views = (s) => MK.view(s); assert.deepEqual([at({ ...NONE, make: 'now' }), at({ ...NONE, make: 'install' }), at({ ...NONE, make: 'allow', installationId: 7 }), at(NONE), at(null, { refused: 'not-admin' }), at({ ...NONE, company: false, make: 'now' }), at({ ...NONE, make: 'now' }, { byHand: true }), at(null, {}, { login: null }), at({ ...NONE, make: 'now' }, {}, { companies: false })].map(views), ['now', 'first', 'allow', '', '', '', '', '', '']);
    for (const l of LANGS) for (const make of ['install', 'allow']) { const out = html(at({ ...NONE, make, installationId: 7 }), l); assert.equal(primaries(out), 1); assert.ok(out.includes(owners) && has(out, 'owner.request', l) && has(out, 'owner.request.who', l) && has(out, 'project.make.self', l), `${l} ${make}`); }
    assert.ok(html(at({ ...NONE, make: 'allow', installationId: 7 })).includes(`https://github.com/organizations/${FIRM}/settings/installations/7`), 'the right is agreed to in the settings of the company');
    const now = html(at({ ...NONE, make: 'now' })); assert.ok(/data-action="make-project"/.test(now) && !now.includes(owners) && !has(now, 'project.make.self'));
  });
  test('T101h: a click, and a no of GitHub, belong to the company they were about; what comes late for the last one is dropped', async () => {
    const now = { exists: false, company: true, make: 'now' }, s = st({ project: { lookup: now } }); MK.ask(s); assert.equal(MK.due(s), true);
    Object.assign(s.project, { byHand: true, born: 'sklad' }); O.setCompany(s, 'jina-firma', D.unstart); s.project.lookup = now; assert.deepEqual([s.project.ask, s.project.askBy, s.project.byHand, s.project.born, MK.due(s)], [0, '', false, '', false]);
    let done; const t = st({ project: { lookup: now } }), sent = [], o = { api: { makeProject: (r) => { sent.push(r); return new Promise((ok) => { done = ok; }); } }, save() {}, paint() {}, look() {}, unstart: D.unstart };
    MK.ask(t); const work = MK.make(t, o); assert.match(html(t), /id="f-company"[^>]* disabled/); O.setCompany(t, 'jina-firma', D.unstart); done({ repo: 'sklad' }); await work; assert.deepEqual([sent, t.project.born, t.project.making], [[`${FIRM}/sklad`], '', false]);
  });
  test('waiting for the owner of the account is said before it can happen; the app on all projects is limited in the settings of the company', () => {
    assert.ok(has(html(st(screens.open)), 'owner.request') && !has(html(st(screens.typed)), 'owner.request') && !has(html(st({ ...screens.open, solo: true })), 'owner.request'));
    const all = html(st(screens.all)); assert.ok(all.includes(`https://github.com/organizations/${FIRM}/settings/installations/7`) && has(all, 'owner.scope'));
  });
  test('a clear no of the server is said at once, anything else is asked again; without a company nothing changes', () => {
    for (const code of ['not-admin', 'repo-moved', 'not-a-company']) { const s = st({ project: { lookup: READY, waiting: true } }); assert.equal(O.refused(s, { status: 403, code }), true); assert.deepEqual([s.project.refused, s.project.lookup, s.project.waiting, P.mainAction(s)], [code, null, false, 'refused']); }
    for (const [s, e] of [[st(), { status: 502, code: 'installation' }], [st(), new Error('x')], [st(), { code: 'toString' }], [st({ solo: true }), { code: 'not-admin' }], [st({ companies: false }), { code: 'not-admin' }]]) assert.equal(O.refused(s, e), false);
    const codes = ['repo-moved', 'not-a-company', 'not-admin'];
    assert.deepEqual(codes.map((code) => P.problemOf({ status: 409, code }, FIRM)), ['owner.err.moved', 'owner.account.unknown', 'err.repo']);
    assert.deepEqual(codes.map((code) => P.problemOf({ status: 409, code }, '')), ['err.repo', 'err.network', 'err.repo'], 'a project of a person: no word about a company; one given away is not a lost connection (T101h)');
    assert.deepEqual(codes.map((code) => P.isGone({ status: 409, code }, FIRM)), [true, true, true]);
    assert.deepEqual(codes.map((code) => P.isGone({ status: 409, code }, '')), [false, false, false], 'a project of a person is asked about on, the installation is not forgotten');
    for (const firm of ['', FIRM]) assert.deepEqual([P.isGone({ status: 404 }, firm), P.isGone({ status: 409, code: 'app-not-installed' }, firm), P.isGone({ status: 502 }, firm), P.isGone(null, firm)], [true, true, false, false]);
  });
  test('an own computer and Copilot are not offered: our server knows them only in a project of a person', () => {
    const at = (o) => html(st({ screen: 'ai', project: { lookup: READY }, ai: { ...M.initialState('cs').ai, choice: 'claude' }, ...o }));
    const open = R.render({ ...st({ screen: 'ai', project: { lookup: READY } }), lang: 'cs' }, cat.cs, { ...cfg, aiSoon: [] }), alone = R.render({ ...st({ screen: 'ai', solo: true, project: { lookup: READY } }), lang: 'cs' }, cat.cs, { ...cfg, aiSoon: [] });
    assert.ok(!has(at({}), 'server.title') && has(at({ solo: true }), 'server.title'));
    assert.deepEqual([open, alone].map((x) => /value="copilot" disabled/.test(x)), [true, false]);
  });
  test('the picture beside the steps and the words for a screen reader', () => {
    assert.deepEqual([S.place(st()).say, O.said(st({ company: '' })), O.said(st({ company: '', companies: false }))], ['project', '', 'owner.stop.text']);
  });
});

describe('against the real server (worker/src), with a made-up GitHub', () => {
  const open = async (gh = {}, env = { ORG_PROJECTS: 'on' }) => {
    const h = harness({ gh: { company: () => ({}), accounts: { [FIRM]: { login: FIRM, id: 900, type: 'Organization' }, bob: { login: 'bob', id: 7, type: 'User' } }, permissions: {}, ...gh }, env }), { token } = await signIn(h);
    const api = A.createApi({ base: 'https://api.example.test', fetch: (url, init) => { const headers = new Headers(init.headers); headers.set('Origin', ORIGIN); headers.set('CF-Connecting-IP', '203.0.113.9'); return h.app(new Request(url, { ...init, headers }), h.env); }, storage: { getItem: () => token, setItem() {}, removeItem() {} } });
    const s = st({ login: 'alice', project: { name: 'shop' } });
    return { h, s, api, look: async () => { try { s.project.lookup = await api.lookup(M.refOf(s, 'shop')); return null; } catch (e) { return O.refused(s, e) ? s.project.refused : e.status; } } };
  };
  test('the project of the company is found and started; its answers are the ones the page reads', async () => {
    const o = await open(); assert.equal(await o.look(), null); assert.equal(o.s.project.lookup.company, true); assert.equal(P.mainAction(o.s), 'next');
    await o.api.createProject(M.refOf(o.s, 'shop'), M.buildAnswers(o.s));
    assert.ok(o.h.github.calls.some((c) => c.method === 'POST' && c.url.endsWith(`/repos/${FIRM}/shop/issues`)) && !o.h.github.calls.some((c) => c.method !== 'GET' && c.url.includes('/repos/alice/')));
  });
  test('a project the person does not administer, a person instead of a company, an account that is not there: each its own sentence', async () => {
    const no = await open({ admin: false }); assert.equal(await no.look(), 'not-admin'); assert.ok(has(html(no.s), 'owner.err.admin'));
    const none = await open({ repoStatus: 404, exists: false }); none.s.company = 'nikdo'; none.h.github.calls.length = 0; await none.look(); assert.ok(none.s.project.lookup === null || none.s.project.lookup.company === false || none.s.project.refused);
  });
  test('the switch of the server is off: nothing is made, and the page says it cannot go on', async () => { const o = await open({}, {}); assert.equal(await o.look(), 400); assert.equal(P.mainAction(o.s), 'create'); });
});

describe('a company in a browser', { skip: SKIP }, () => {
  const { open, press, opens, says, back, pick } = rig(), cs = catalogOf('cs');
  const shot = async (page, name) => { for (const width of [1280, 390]) { await page.setViewportSize({ width, height: 900 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `t101c-${name}-${width}.png`), fullPage: true }); } };
  /** CH72: the company lets Claude into the project first; until then there is no way to Claude on the page. By the link to GitHub, or by the button "It is allowed already". */
  const allow = async (ctx, page, by = 'a') => {
    await page.waitForSelector('a.btn.main[data-action="allow-claude"]'); assert.deepEqual([await page.locator('[data-action="open-claude"]').count(), await page.textContent('h2')], [0, cs['building.allow.title']]); await shot(page, 'pustit-claude');
    if (by === 'a') await opens(ctx, page, 'allow-claude'); else await page.click('button[data-action="allow-claude"]'); await page.waitForSelector('a[data-action="open-claude"]'); assert.equal(await page.locator('#claude-allow').count(), 1, 'the way back to it');
  };
  const begin = async (o = {}) => { const w = await open({ companies: true, install: 'done', ...o }); await w.page.fill('#f-description', IDEA); await press(w.page, 'next'); await press(w.page, 'login'); await w.page.waitForSelector('#f-company'); return w; };

  test('the whole way: the account, the name we made, GitHub, Claude; everything belongs to the company', async () => {
    const { ctx, page, left, errors } = await begin();
    assert.deepEqual([await page.locator('#f-repoName').count(), back().lookups, await page.textContent('h2')], [0, [], cs['project.title']], 'nothing is asked before the account is there'); await shot(page, 'ucet');
    await page.fill('#f-company', 'https://github.com/pekarna-novak/web'); await page.waitForSelector('[data-action="open-create"].btn.main');
    assert.deepEqual([await page.inputValue('#f-company'), await page.inputValue('#f-repoName'), await page.evaluate(() => document.activeElement.id)], ['pekarna-novak', NAME, 'f-company']); await shot(page, 'nazev');
    back().install = 'running'; await opens(ctx, page, 'open-create'); assert.deepEqual([back().owner, back().project], ['pekarna-novak', NAME]);
    await says(page, 'owner.request'); await shot(page, 'souhlas');
    await page.reload(); await says(page, 'owner.request'); assert.equal(await page.inputValue('#f-company'), 'pekarna-novak', 'the page may be closed and opened again');
    back().install = 'done'; await press(page, 'open-install'); await allow(ctx, page); await page.reload(); await page.waitForSelector('a[data-action="open-claude"]');
    assert.equal(JSON.parse(back().sent).repo, `pekarna-novak/${NAME}`); assert.ok(decodeURIComponent(await page.getAttribute('a[data-action="open-claude"]', 'href')).includes(`pekarna-novak/${NAME}`));
    await opens(ctx, page, 'open-claude'); back().ai = 'done'; await says(page, 'owner.second.title'); await shot(page, 'hotovo');
    assert.ok(back().lookups.every((r) => r.startsWith('pekarna-novak/')) && !left.some((u) => /github\.com\/jana/.test(u))); assert.deepEqual([back().starts, errors], [1, []]); await ctx.close();
  });
  test('T101h: one click makes it in the company; a no of GitHub leads to the two pages of GitHub', async () => {
    const { ctx, page, left, errors } = await begin({ firmMake: 'now' }); await page.fill('#f-company', 'pekarna-novak'); await page.waitForSelector('[data-action="make-project"].btn.main:not([disabled])'); await shot(page, 'zalozit');
    await press(page, 'make-project'); await allow(ctx, page, 'button');
    assert.deepEqual([back().makes, back().owner, JSON.parse(back().sent).repo, back().starts, left, errors], [[`pekarna-novak/${NAME}`], 'pekarna-novak', `pekarna-novak/${NAME}`, 1, [], []]); await ctx.close();
    const no = await begin({ firmMake: 'now', refuseMake: NO }); await no.page.fill('#f-company', 'pekarna-novak'); await press(no.page, 'make-project'); await says(no.page, 'project.make.refused'); await no.page.waitForSelector('[data-action="open-create"].btn.main'); await no.ctx.close();
    const ask = await begin({ firmMake: 'install' }); await ask.page.fill('#f-company', 'pekarna-novak'); await says(ask.page, 'owner.request.who'); await shot(ask.page, 'majitel'); await press(ask.page, 'make-by-hand'); await ask.page.waitForSelector('[data-action="open-create"].btn.main'); await ask.ctx.close();
  });
  test('a name nobody has, and a clear no: said at the field and not asked again; the next account starts from the beginning', async () => {
    const { ctx, page } = await begin({ taken: [NAME] });
    await page.fill('#f-company', 'nikdo-takovy'); await says(page, 'owner.account.unknown'); await shot(page, 'neznamy');
    back().refused = [403, { error: 'not-admin' }]; await page.fill('#f-company', 'pekarna-novak'); await says(page, 'owner.err.admin'); await page.waitForTimeout(150);
    const asked = back().lookups.length; await page.waitForTimeout(300); assert.equal(back().lookups.length, asked, 'the checks have ended');
    back().refused = null; await page.fill('#f-repoName', 'objednavky'); await page.waitForSelector('[data-action="open-create"].btn.main');
    await press(page, 'switch-owner'); await says(page, 'owner.solo.note'); assert.equal(await page.locator('#f-company').count(), 0); await ctx.close();
  });
  test('typing alone opens the next field and says what is wrong, and keeps the cursor', async () => {
    const { ctx, page } = await begin(), field = page.locator('#f-company'), at = () => page.evaluate(() => document.activeElement.id);
    await field.pressSequentially('a_b'); await says(page, 'owner.account.rule'); assert.equal(await at(), 'f-company');
    await page.fill('#f-company', ''); await field.pressSequentially('pekarna-novak'); await page.waitForSelector('#f-repoName'); assert.equal(await at(), 'f-company'); await ctx.close();
  });
  for (const [skip, what] of [[0, 'about the name we made'], [1, 'about the project']]) test(`a late answer ${what} in the last account changes nothing on the next one`, async () => {
    const { ctx, page } = await begin({ slow: { firm: 'pekarna-novak', skip, ms: 1500 } });
    await page.fill('#f-company', 'pekarna-novak'); for (let i = 0; i < 60 && back().lookups.length <= skip; i += 1) await page.waitForTimeout(50);
    assert.deepEqual([...new Set(back().lookups)], [`pekarna-novak/${NAME}`]);
    await page.fill('#f-company', 'nikdo-takovy'); await says(page, 'owner.account.unknown'); const name = await page.inputValue('#f-repoName');
    await page.evaluate(() => { window.gone = false; new MutationObserver(() => { if (!document.getElementById('err-company')) window.gone = true; }).observe(document.body, { childList: true, subtree: true }); });
    await page.waitForTimeout(1800); assert.deepEqual([await page.evaluate(() => window.gone), await page.inputValue('#f-repoName')], [false, name], 'the late answer is about another project'); await ctx.close();
  });
  test('a colleague gives the rights meanwhile: the sentence goes and the button comes back', async () => {
    const { ctx, page } = await begin(); back().refused = [403, { error: 'not-admin' }];
    await page.fill('#f-company', 'pekarna-novak'); await says(page, 'owner.err.admin');
    back().refused = null; await page.waitForTimeout(1100); await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForSelector('[data-action="open-create"].btn.main:not([disabled])'); assert.equal(await page.locator('#err-repoName').count(), 0); await ctx.close();
  });
  test('"for myself" while a free name is being looked for in the company: the name is found again and the button works', async () => {
    const { ctx, page } = await begin({ slow: { firm: 'pekarna-novak', skip: 0, ms: 1200 } }); await page.fill('#f-company', 'pekarna-novak');
    for (let i = 0; i < 60 && !back().lookups.length; i += 1) await page.waitForTimeout(50);
    await press(page, 'switch-owner'); await page.waitForSelector('[data-action="make-project"].btn.main:not([disabled])');
    assert.equal(back().lookups.at(-1), NAME); await page.waitForTimeout(1400); await page.waitForSelector('[data-action="make-project"].btn.main:not([disabled])'); await ctx.close();
  });
  test('the file approved in the first step gets into the project of the company, by the way of the company', async () => {
    const all = await open({ companies: true, install: 'running' }), { ctx, page } = all; await page.fill('#f-description', IDEA);
    const frame = await pick(all.page, { name: 'sklad.csv', mimeType: 'text/csv', buffer: Buffer.from('kod;kusy\nA1;3\n') }); await frame.check('#consent'); await page.waitForFunction(() => sessionStorage.getItem('teamwain.wizard.file'));
    await press(page, 'next'); await press(page, 'login'); await page.waitForSelector('#f-company'); await page.fill('#f-company', 'pekarna-novak'); await opens(ctx, page, 'open-create'); await press(page, 'open-install'); await page.waitForSelector('#screen-building');
    back().install = 'done'; await allow(ctx, page);
    assert.deepEqual([back().ideas.length, back().ideas.map((i) => i.url.replace('https://api.github.com/repos/', '')), [...new Set(back().lookups.map((r) => r.split('/')[0]))]], [1, [`pekarna-novak/${NAME}/issues`], ['pekarna-novak']]); await ctx.close();
  });
  test('the rights are taken away in the middle of the installation: back to the project, which says why; nothing is started again', async () => {
    const { ctx, page } = await begin({ install: 'running' }); await page.fill('#f-company', 'pekarna-novak'); await opens(ctx, page, 'open-create'); await press(page, 'open-install'); await page.waitForSelector('#screen-building');
    await page.waitForFunction((k) => JSON.parse(sessionStorage.getItem(k)).started !== '', 'teamwain.wizard.draft'); back().refused = [403, { error: 'not-admin' }];
    await page.waitForSelector('#screen-project'); await says(page, 'owner.err.admin'); await page.waitForTimeout(200); assert.equal(back().starts, 1); await ctx.close();
  });
});
