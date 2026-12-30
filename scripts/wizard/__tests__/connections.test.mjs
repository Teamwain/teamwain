// T283 (#1644): the page "Connections" in the markup: when its button is there, only states somebody really told us, the minutes and the three ways, every language. In a browser: connections-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, source, wiz } from './helpers.mjs';

const C = wiz('connections'), M = wiz('model'), R = wiz('render'), BG = wiz('budget'), D = wiz('draft'), { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const steps = (install, ai) => ({ steps: [['repo', 'done'], ['issue', 'done'], ['install', install], ['ai', ai]].map(([id, state]) => ({ id, state })) });
const ready = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installationId: 7, private: true, installed: true, aiConnected: true };
const st = (o = {}, lang = 'en') => { const first = M.initialState(lang); return { ...first, login: 'jana', solo: true, ...o, project: { ...first.project, name: 'plan', started: 'plan', startedAi: 'claude', ...o.project } }; };
const of = (state, mod = C) => Object.fromEntries(mod.rows(state).map((r) => [r.id, r.state]));
const page = (state, lang = 'en') => R.links({ ...state, lang }, cat[lang], cfg);
const bare = (html) => html.replace(/(\d)[\s.,\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');

describe('the button', () => {
  test('there from the moment the project exists, on every screen; not without a sign-in, a project, behind a closed door or for a project of somebody else', () => {
    for (const screen of [...M.SCREENS, M.OTHER_AI, ...M.ADD_SCREENS]) assert.equal(C.visible(st({ screen })), true, screen);
    const none = { started: '', startedAi: '' };
    for (const project of [{ ...none, made: 'plan' }, { ...none, born: 'plan' }, { ...none, finished: 'plan' }, { ...none, lookup: ready }]) assert.equal(C.visible(st({ project })), true, JSON.stringify(project));
    for (const o of [{ login: null }, { gate: 'only' }, { copilotReturn: 'ok' }, { project: none }, { project: { ...none, name: '' } }, { project: { ...none, lookup: { exists: false } } }, { project: { ...none, lookup: { exists: true, fromTemplate: false } } }, { project: { ...none, made: 'other' } }]) assert.equal(C.visible(st(o)), false, JSON.stringify(o));
  });
});

describe('the states', () => {
  test('nobody said anything: we do not know', () => assert.deepEqual(of(st()), { github: 'unknown', ai: 'unknown', server: 'unknown' }));
  test('what our server said: the lookup and the steps', () => {
    assert.deepEqual(of(st({ project: { lookup: ready } })), { github: 'on', ai: 'on', server: 'unknown' });
    assert.deepEqual(of(st({ progress: steps('done', 'done') })), { github: 'on', ai: 'on', server: 'unknown' });
    assert.deepEqual(of(st({ progress: steps('running', 'pending') })), { github: 'unknown', ai: 'off', server: 'unknown' });
    assert.equal(of(st({ project: { lookup: { exists: true, fromTemplate: true, appInstalled: false } } })).github, 'off');
    assert.equal(of(st({ project: { lookup: { exists: true, fromTemplate: false, appInstalled: false } } })).github, 'unknown', 'a project of somebody else');
  });
  test('no proof is not a no: `aiConnected: false` stays "we do not know" (the mutant is caught)', () => {
    const check = (mod) => assert.equal(of(st({ project: { lookup: { ...ready, installed: false, aiConnected: false } }, progress: steps('done', 'pending') }), mod).ai, 'unknown');
    check(C);
    assert.throws(() => check(mutant('connections', "return install && install !== 'done' ? 'off' : 'unknown';", "return 'off';")), assert.AssertionError);
  });
  test('the newest answer wins, but only about this very project', () => {
    const gone = { exists: false, appInstalled: false };
    assert.equal(of(st({ links: { of: 'jana/plan', look: gone }, project: { lookup: ready }, progress: steps('done', 'done') })).github, 'off');
    assert.equal(of(st({ links: { of: 'jana/other', look: gone }, project: { lookup: ready } })).github, 'on');
  });
  test('T283, round 2: a question that failed makes everything said before it old (the mutant is caught); before the first answer the old state stays', () => {
    const o = { project: { lookup: ready }, progress: steps('done', 'done') }, all = { github: 'unknown', ai: 'unknown', server: 'unknown' };
    const check = (mod) => assert.deepEqual(of(st({ ...o, links: { of: 'jana/plan', look: null } }), mod), all);
    check(C);
    assert.throws(() => check(mutant('connections', 'l.look === null && ours', 'false')), assert.AssertionError);
    assert.deepEqual(of(st({ ...o, links: {} })), { ...all, github: 'on', ai: 'on' });
    assert.equal(of(st({ ...o, links: { of: 'jana/other', look: null } })).github, 'on', 'an answer about another project');
    assert.match(page(st({ ...o, links: { of: 'jana/plan', look: null, expired: true } })), /<a class="btn" data-action="login" href="\/api\/login">/);
  });
  test('a finished project after a reload: the draft remembers it, but nobody has said it now (the mutant is caught)', () => {
    const back = M.initialState('en');
    D.apply(back, { screen: 'building', projectName: 'plan', startedAi: 'claude', started: 'plan', done: { login: 'jana', isPrivate: true } });
    assert.equal(C.visible(back), true);
    const check = (mod) => assert.deepEqual(of(back, mod), { github: 'unknown', ai: 'unknown', server: 'unknown' });
    check(C);
    assert.throws(() => check(mutant('connections', 'state.progress && !state.progress.kept ? ', 'state.progress ? ')), assert.AssertionError);
    assert.match(page({ ...back, links: { expired: true } }), /<a class="btn" data-action="login" href="\/api\/login">/, 'and the way to find out is a new sign-in');
  });
  test('Cloudflare only with an app of a company; what the last page has read is said, nothing else', () => {
    assert.ok(!('cloudflare' in of(st({ build: { ...M.initialState('en').build, data: 'shared' } }))), 'the desk is off');
    const firm = { companies: true, solo: false, company: 'acme' }, office = (o) => ({ ...firm, office: { repo: 'acme/plan', ...o } });
    assert.equal(of(st(firm)).cloudflare, 'unknown');
    assert.equal(of(st(office({ looked: true, task: null }))).cloudflare, 'off');
    assert.equal(of(st(office({ looked: true, task: { status: 'plan', fields: { what: 'setup' } } }))).cloudflare, 'unknown');
    assert.equal(of(st(office({ looked: true, task: { status: 'done', fields: { what: 'setup' } } }))).cloudflare, 'on');
    assert.equal(of(st({ ...firm, office: { repo: 'acme/other', looked: true, task: null } })).cloudflare, 'unknown');
  });
});

describe('the glue', () => {
  /** `create` over a made-up page; every question waits in `asked` until the test answers it. */
  const glue = (t, mod = C) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1e6 });
    const el = () => ({ textContent: '', innerHTML: '', on: {}, setAttribute() {}, focus() {}, contains: () => false, querySelector: () => null, addEventListener(k, fn) { this.on[k] = fn; } });
    const els = { links: el(), 'links-open': el(), app: el(), skip: el() }, asked = [], ran = [], state = st({ project: { lookup: ready } });
    const win = { scrollY: 300, scrollTo(x, y) { this.scrollY = y; } };
    const api = { closing: () => false, lookup: () => new Promise((ok, no) => { asked.push({ ok, no: (status) => no(Object.assign(new Error('x'), { status })) }); }) };
    const page = mod.create({ state, win, doc: { getElementById: (id) => els[id], visibilityState: 'visible', activeElement: null }, api: () => api, html: () => JSON.stringify(of(state, mod)), title: () => '', save() {}, paint: () => page.paint(), pause: () => null, resume: (fn) => ran.push(fn) });
    return { page, state, asked, ran, win, github: () => of(state, mod).github, later: (ms) => t.mock.timers.tick(ms), settle: () => new Promise((ok) => { setImmediate(ok); }) };
  };
  const GONE = { exists: false, appInstalled: false };
  /** The mutant has to fail the very same check. */
  const caught = async (t, check, from, to) => { await check(C); t.mock.timers.reset(); await assert.rejects(check(mutant('connections', from, to))); };
  const LATE = 'if (turn !== mine || !on()) return;';

  test('two questions, the older answer comes last: it is not taken', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); g.later(1000); g.page.back();
    g.asked[1].ok(GONE); await g.settle(); g.asked[0].ok(ready); await g.settle();
    assert.equal(g.github(), 'off');
  }, LATE, 'if (!on()) return;'));
  test('an answer after the page was closed: nothing opens again and nothing breaks', async (t) => {
    const g = glue(t), broken = []; const hear = (e) => broken.push(e); process.on('unhandledRejection', hear);
    try { g.page.open(); g.page.close(); g.asked[0].ok(GONE); await g.settle(); await g.settle(); } finally { process.off('unhandledRejection', hear); }
    assert.deepEqual([g.state.links, broken], [null, []]);
  });
  test('one return to the page asks once, the next one after a while asks again', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); g.page.back(); g.later(999); g.page.back(); assert.equal(g.asked.length, 1);
    g.later(1); g.page.back(); g.page.back(); assert.equal(g.asked.length, 2);
  }, ' && Date.now() - askedAt >= AGAIN_MS', ''));
  test('a step that wants to ask waits for the way back; with the page closed it is not held', (t) => caught(t, async (mod) => {
    const g = glue(t, mod), fn = () => {}; assert.equal(g.page.hold(fn), false);
    g.page.open(); assert.equal(g.page.hold(fn), true); g.page.close(); assert.deepEqual(g.ran, [fn]);
  }, 'if (on()) later = fn; return on();', 'return false;'));
  test('a new step wants the top of the page: under the open page only on the way back', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); g.win.scrollY = 120; g.page.up(); assert.equal(g.win.scrollY, 120);
    g.page.close(); assert.equal(g.win.scrollY, 0);
    g.win.scrollY = 300; g.page.open(); g.page.close(); assert.equal(g.win.scrollY, 300, 'otherwise the place is kept');
  }, 'if (on()) top = 0; else ', ''));
  test('closed and opened again after a failed answer: still "we do not know", until an answer comes', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); assert.equal(g.github(), 'on'); g.asked[0].no(500); await g.settle(); assert.equal(g.github(), 'unknown');
    g.page.close(); g.page.open(); assert.equal(g.github(), 'unknown'); g.asked[1].ok(ready); await g.settle(); assert.equal(g.github(), 'on');
  }, 'failed = got.look ? null : { got: got, at: Date.now(), saw: state.project.lookup };', ''));
  test('T285: a failure from a while ago is not shown again at every opening (the mutant is caught)', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); g.asked[0].no(500); await g.settle(); g.page.close();
    g.later(1000); g.page.open(); assert.equal(g.github(), 'unknown', 'still right after it'); g.page.close();
    g.later(1); g.page.open(); assert.equal(g.github(), 'on');
  }, ' || Date.now() - failed.at <= AGAIN_MS', ' || true'));
  test('T285: an answer any step got since ends the failure at once, also under the open page (the mutant is caught)', (t) => caught(t, async (mod) => {
    const g = glue(t, mod); g.page.open(); g.asked[0].no(500); await g.settle(); g.page.close();
    g.state.progress = steps('done', 'done'); g.page.open(); assert.equal(g.github(), 'unknown', 'the steps say nothing about the question that failed'); g.page.close();
    g.state.project.lookup = { ...ready }; g.page.open(); assert.equal(g.github(), 'on');
    g.asked[2].no(500); await g.settle(); assert.equal(g.github(), 'unknown'); g.state.project.lookup = { ...ready }; g.page.paint(); assert.equal(g.github(), 'on');
  }, '!!now && now !== failed.saw', 'false'));
  test('T285: the end of the sign-in stays said, however long ago, until our server answers again', async (t) => {
    const g = glue(t); g.page.open(); g.asked[0].no(401); await g.settle(); g.page.close(); g.later(60_000); g.page.open(); assert.deepEqual([g.state.links.expired, g.github()], [true, 'unknown']);
    g.asked[1].ok(ready); await g.settle(); g.page.close(); g.page.open(); assert.equal(g.github(), 'on'); assert.notEqual(g.state.links.expired, true);
  });
});

describe('the page', () => {
  const STATES = [st(), st({ project: { lookup: ready } }), st({ links: { expired: true } }), st({ progress: steps('running', 'pending'), project: { lookup: { exists: true, fromTemplate: true, appInstalled: false, installUrl: 'https://github.com/apps/x' } } }), st({ companies: true, solo: false, company: 'acme' }), st({ project: { startedAi: 'chatgpt', lookup: ready } }), st({ project: { lookup: { ...ready, private: false } } })];
  test('every language: a heading, one word and exactly one thing to press in every line, no orange button, no key instead of a text', () => {
    for (const l of LANGS) for (const [i, state] of STATES.entries()) {
      const html = page(state, l), lines = /<ul class="links">(.*?)<\/ul>/s.exec(html)[1].match(/<li>.*?<\/li>/gs);
      assert.equal(lines.length, C.rows(state).length, `${l} ${i}`);
      for (const line of lines) { assert.equal(line.match(/class="btn[^"]*"/g).length, 1, `${l} ${i}: ${line}`); assert.equal(line.match(/class="link-state /g).length, 1); }
      assert.doesNotMatch(html, /btn main|>[a-z]+\.[a-zA-Z0-9.-]+<|\{\w+\}/, `${l} ${i}`);
    }
  });
  test('T283: "we do not know" is written in words, in every language', () => {
    for (const l of LANGS) assert.equal(page(st(), l).split(`<span class="link-state unknown">${R.esc(cat[l]['links.unknown'])}</span>`).length - 1, 3, l);
  });
  test('a private project with Claude: what we measured, and never the range of the Dispatcher', () => {
    for (const l of LANGS) for (const state of STATES.filter((s) => s.project.startedAi === 'claude')) {
      const html = bare(page(state, l));
      assert.doesNotMatch(html, /2880|5760/, l);
      if (state.project.lookup?.private !== false) for (const { minutes } of BG.MEASURED.rows) assert.match(html, new RegExp(`<td>${minutes}</td>`), l);
    }
    assert.match(bare(page(st({ project: { startedAi: 'chatgpt', lookup: ready } }))), /2880.*5760/);
  });
  test('the ways in their order: wait, pay only what is extra, paid GitHub, own server; no price but the free amount, the settings of the right account', () => {
    for (const l of LANGS) {
      const html = page(st({ project: { lookup: ready } }), l), at = ['wait', 'extra', 'paid', 'server'].map((k) => html.indexOf(`<b>${R.esc(cat[l][`links.out.${k}`])}</b>`));
      assert.ok(at[0] > 0 && at.every((x, i) => !i || at[i - 1] < x), l);
      assert.deepEqual(html.match(/[^\s>]*\s?(?:[$€£¥]|USD|EUR|Kč)/g).map((x) => Number(/\d+/.exec(x))), [BG.PLAN_INCLUDED_USD.free], l);
    }
    assert.match(page(st()), /href="https:\/\/github\.com\/pricing"/); assert.match(page(st()), /href="https:\/\/github\.com\/settings\/billing"/);
    assert.match(page(st({ companies: true, solo: false, company: 'acme' })), /href="https:\/\/github\.com\/organizations\/acme\/settings\/billing"/);
  });
  test('a public project: only that the minutes cost nothing', () => {
    const html = page(st({ project: { lookup: { ...ready, private: false } } }));
    assert.ok(html.includes(cat.en['links.minutes.public'])); assert.doesNotMatch(html, /<table|github\.com\/pricing|settings\/billing/);
  });
  test('a project our server does not see is never called public: its answer says `private: false` as well', () => {
    const html = page(st({ links: { of: 'jana/plan', look: { exists: false, appInstalled: false, private: false } }, project: { lookup: ready } }));
    assert.ok(!html.includes(cat.en['links.minutes.public'])); assert.ok(html.includes(cat.en['links.minutes.maybe']));
  });
  test('the server: the guide for a technician, nothing is promised', () => {
    for (const l of LANGS) { const html = page(st(), l); assert.ok(!html.includes(R.esc(cat[l]['ai.soon.badge'])), l); assert.ok(html.includes(`href="${C.GUIDE_URL}"`), l); }
  });
  test('the card and the cap are one step: the path and the switch as GitHub calls them, in every language', () => {
    for (const l of LANGS) { const text = cat[l]['links.out.extra.text']; assert.ok(text.includes('Budgets and alerts → New budget'), l); assert.ok(text.includes('Stop usage when budget limit is reached'), l); }
  });
  test('every service says what it is for and what happens when it goes down; GitHub takes an app published there with it, one at Cloudflare not', () => {
    const desk = { companies: true, solo: false, company: 'acme', office: { repo: 'acme/plan', looked: true, task: { status: 'done', fields: { what: 'setup' } } } };
    for (const l of LANGS) {
      const has = (o, k) => page(st(o), l).includes(R.esc(cat[l][`links.${k}`]));
      for (const k of ['github.what', 'github.pages', 'ai.what.claude', 'server.what']) assert.ok(has({}, k), `${l} ${k}`);
      assert.ok(has({ project: { startedAi: 'chatgpt' } }, 'ai.what.other') && !has({ project: { startedAi: 'chatgpt' } }, 'ai.what.claude'), l);
      assert.ok(has(desk, 'cloudflare.what') && has(desk, 'github.what') && !has(desk, 'github.pages'), l);
    }
  });
  test('the minutes: first whose they are, one sentence with the free amount in parts, the table folded and every number with its origin', () => {
    assert.equal(BG.wordsOf('en').parts, '80');
    for (const l of LANGS) {
      const html = page(st({ project: { lookup: ready } }), l), v = BG.wordsOf(l), text = (k) => R.esc(R.makeTr(cat[l])(k, v));
      assert.ok(html.includes(`<h2 class="part">${text('links.minutes.title')}</h2><p>${text('links.minutes.shared')}</p>`), l); assert.match(cat[l]['links.minutes.shared'], /90.*100/, l);
      assert.ok(html.includes(`<p>${text('links.minutes.parts')}</p><details class="help" id="links-use"><summary class="link">${text('links.minutes.fold')}</summary><table`), l);
      assert.deepEqual([...html.matchAll(/<th scope="row">[^<]*<span class="hint">([^<]*)<\/span>/g)].map((m) => m[1]), ['computed', 'estimate', 'estimate', 'estimate'].map((k) => text(`links.minutes.${k}`)), l);
    }
  });
  /** #1645, review: the words of a programmer, as each language writes them. */
  const JARGON = /runner|work-?flow|(?<!\p{L})rep(?:o|os|a|u|em|y)(?!\p{L})|repozit|reposit|(?<!\p{L})token|deploy|self-?hosted|ランナー|ワークフロー|リポジトリ|トークン|デプロイ|セルフホスト|러너|워크플로|저장소|리포지토리|토큰|배포|셀프 ?호스|執行器|工作流程|儲存庫|權杖|部署|自架|自我裝載/iu;
  test('no runner, workflow, repo, token, deploy or self-hosted on the page, in any language and state (the mutant is caught)', () => {
    const words = (html) => html.replace(/<[^>]*>/g, ' '), check = (l, dict) => { for (const s of [...STATES, st({ project: { lookup: { exists: false } } })]) assert.doesNotMatch(words(R.links({ ...s, lang: l }, dict, cfg)), JARGON, l); };
    for (const l of LANGS) { check(l, cat[l]); for (const [k, v] of Object.entries(cat[l])) if (k.startsWith('links.')) assert.doesNotMatch(v, JARGON, `${l} ${k}`); }
    for (const w of ['runner', 'workflow', 'repo', 'token', 'deploy', 'self-hosted']) assert.throws(() => check('en', { ...cat.en, 'links.lead': `A ${w}.` }), assert.AssertionError, w);
  });
  test('hostile values reach no markup; the page stores nothing and asks only the question our server knows', () => {
    const html = page(st({ project: { name: '<img src=x>', started: '<img src=x>', lookup: { ...ready, installUrl: 'javascript:alert(1)' } }, login: '"><script>' }));
    assert.doesNotMatch(html, /<img|<script|javascript:/);
    const code = source('js/connections.js');
    assert.doesNotMatch(code, /fetch\(|localStorage|sessionStorage|XMLHttpRequest/);
    assert.deepEqual([...new Set(code.match(/\bapi\.\w+(?=\()/g))].sort(), ['api.closing', 'api.lookup']);
  });
});
