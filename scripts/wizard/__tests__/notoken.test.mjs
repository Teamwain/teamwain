// T71d (#649): the "no token" steps of the wizard: provider parity, the generated Claude task text, labels pinned to the dispatcher, Copilot without a button.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { DEFAULT_LABELS, DEFAULT_JULES_LABEL } from '../../../adapters/sessions-github-events/lib/triggers.mjs';
import { validate } from '#core/config/validate.mjs';
import { wiz, mutant, json, source } from './helpers.mjs';

const NT = wiz('notoken');
const M = wiz('model');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const trOf = (l) => R.makeTr(cat[l]);
const SECRET = /ghp_|github_pat_|sk-|TEAMWAIN_DISPATCH_ENV|auth\.json/;
const signed = (choice) => ({ ...M.initialState('en'), screen: 'ai', login: 'jana', project: { name: 'muj-obchod', lookup: {}, waiting: false }, ai: { choice, window: 'day' } });
const html = (state, lang = 'en') => R.render(state, cat[lang], { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', aiSoon: [] }); // T83a: the kept paths of ChatGPT / Copilot

const PARITY_IDS = ['claude', 'codex', 'copilot', 'jules'];
const checkParity = (mod) => assert.deepEqual(mod.NOTOKEN_PROVIDERS.map((p) => p.id).sort(), PARITY_IDS);
const checkInvalidInput = (mod) => {
  const ok = { repo: 'a/b', role: 'implementator', label: 'jules', tr: trOf('en') };
  assert.ok(mod.claudeRoutineText(ok));
  for (const bad of [{ repo: 'a b' }, { repo: 'a/b/c' }, { role: 'x;rm' }, { role: 'unknown' }, { label: 'x"y' }, { label: '`x`' }, { tr: undefined }]) assert.equal(mod.claudeRoutineText({ ...ok, ...bad }), '', JSON.stringify(bad));
  assert.equal(mod.claudeRoutineText(), '');
};

describe('providers', () => {
  test('exactly claude, codex, copilot, jules; every step exists non-empty in en, cs and de', () => {
    assert.deepEqual(NT.NOTOKEN_PROVIDERS.map((p) => p.id).sort(), ['claude', 'codex', 'copilot', 'jules']);
    for (const p of NT.NOTOKEN_PROVIDERS) {
      assert.ok(p.steps.length > 0, p.id);
      for (const l of LANGUAGES) for (const k of p.steps) assert.ok(cat[l][k] && cat[l][k].trim(), `${l}.${k}`);
    }
  });
  test('the mutant without jules is caught by the parity check', () => {
    const m = mutant('notoken', "    { id: 'jules',", "    { id: 'jules-removed-marker',");
    checkParity(NT);
    assert.throws(() => checkParity(m), assert.AssertionError);
  });
  test('the labels equal the dispatcher defaults', () => {
    assert.equal(NT.DEFAULT_LABELS.implementator, DEFAULT_LABELS.implementator);
    assert.equal(NT.DEFAULT_LABELS.opravar, DEFAULT_LABELS.opravar);
    assert.equal(NT.JULES_LABEL, DEFAULT_JULES_LABEL);
  });
  test('notoken keys are the same in all three languages', () => {
    const keys = (l) => Object.keys(cat[l]).filter((k) => k.startsWith('notoken.')).sort();
    for (const l of LANGUAGES) assert.deepEqual(keys(l), keys('en'), l);
  });
});

describe('claudeRoutineText', () => {
  test('a valid input names the repo and the routine file, in every language, with no secret', () => {
    for (const l of LANGUAGES) for (const role of NT.ROLES) {
      const t = NT.claudeRoutineText({ repo: 'jana/muj-obchod', role, label: NT.DEFAULT_LABELS[role], tr: trOf(l) });
      assert.ok(t.includes('jana/muj-obchod') && t.includes(`.claude/routines/${role}.md`), `${l}/${role}`);
      assert.doesNotMatch(t, SECRET);
      assert.doesNotMatch(t, /https?:/);
      assert.ok(!t.includes('{'), 'no unfilled placeholder');
    }
  });
  test('an invalid repo, role or label gives an empty text (no exception)', () => checkInvalidInput(NT));
  test('the mutant without the repo check lets "a b" through, so the test above would fail', () => {
    const m = mutant('notoken', '!REPO_RE.test(str(o.repo)) || ', '');
    assert.throws(() => checkInvalidInput(m), assert.AssertionError);
  });
});

describe('other providers', () => {
  test('the Codex comment is limited to 500 characters; Jules label has a safe default', () => {
    assert.equal(NT.codexCommentText({ role: 'implementator', prompts: { implementator: 'Do it' } }), '@codex Do it');
    assert.equal(NT.codexCommentText({ role: 'implementator', prompts: { implementator: 'x'.repeat(501) } }), '');
    assert.equal(NT.codexCommentText({ role: 'Bad', prompts: { Bad: 'x' } }), '');
    assert.equal(NT.julesLabel({}), 'jules');
    assert.equal(NT.julesLabel({ jules: { label: 'bad"' } }), 'jules');
    assert.equal(NT.julesLabel({ jules: { label: 'ai-jules' } }), 'ai-jules');
  });
  test('app links come only from constants on https/allowed hosts; unknown kind gives empty', () => {
    assert.equal(NT.githubAppUrl('nope'), '');
    assert.equal(NT.githubAppUrl('__proto__'), '');
    for (const k of ['claude', 'jules']) { const u = NT.githubAppUrl(k); assert.ok(u === '' || /^https:\/\/github\.com\//.test(u), k); }
  });
  test('Copilot plan has no copy text and is unverified; Claude has the text, Codex none', () => {
    const tr = trOf('en');
    const st = { repo: 'a/b', tr };
    const cp = NT.noTokenPlan('copilot', st);
    assert.equal(cp.copyText, undefined);
    assert.equal(cp.status, 'unverified');
    assert.equal(cp.note, undefined);
    assert.ok(NT.noTokenPlan('claude', st).copyText.includes('a/b'));
    assert.equal(NT.noTokenPlan('chatgpt', st).copyText, undefined);
    assert.equal(NT.noTokenPlan('nope', st), null);
  });
});

describe('render of the last step', () => {
  test('every notoken value is free of internal task codes (T71e etc.)', () => {
    for (const l of LANGUAGES) for (const [k, v] of Object.entries(cat[l])) if (k.startsWith('notoken.')) assert.doesNotMatch(v, /\bT\d+[a-z]?\b/, `${l}.${k}`);
  });
  test('links in the notoken block are absent or https on an allowed host', () => {
    for (const c of ['claude', 'chatgpt', 'copilot']) for (const l of LANGUAGES) {
      const h = html(signed(c), l);
      const block = h.slice(h.indexOf('class="card notoken"'), h.indexOf('class="advanced"'));
      assert.ok(block.length > 0, `${c}/${l}`);
      for (const m of block.matchAll(/href="([^"]*)"/g)) { const u = new URL(m[1].replace(/&amp;/g, '&')); assert.equal(u.protocol, 'https:'); assert.ok(NT.ALLOWED_HOSTS.includes(u.hostname), m[1]); }
    }
  });
  test('Claude: Copy button, the text, the verify sentence; no secrets, no link outside github.com/claude.ai', () => {
    for (const l of LANGUAGES) {
      const h = html(signed('claude'), l);
      assert.match(h, /data-action="copy-notoken-text"/);
      assert.ok(h.includes(R.esc(cat[l]['notoken.advanced'])), `Advanced heading ${l}`);
      assert.match(h, /\.claude\/routines\/implementator\.md/);
      assert.ok(h.includes(R.esc(cat[l]['notoken.verify'])));
      assert.doesNotMatch(h, SECRET);
    }
  });
  test('Copilot: no Copy button, the Advanced heading; ChatGPT: Advanced heading, no Copy; Jules card always', () => {
    for (const c of ['copilot', 'chatgpt']) {
      const h = html(signed(c));
      assert.doesNotMatch(h, /copy-notoken-text/, c);
      assert.ok(h.includes(R.esc(cat.en['notoken.advanced'])), c);
      assert.ok(h.includes(R.esc(cat.en['notoken.jules.title'])), c);
    }
  });
  test('the answers and the session map are unchanged: AIS, SESSIONS, buildAnswers', () => {
    assert.deepEqual(M.AIS, ['claude', 'chatgpt', 'copilot']);
    assert.equal(M.buildAnswers(signed('chatgpt')).sessions, 'codex');
    assert.equal(M.buildAnswers(signed('copilot')).sessions, 'github-copilot');
    assert.equal(M.buildAnswers(signed('claude')).sessions, 'claude-routines');
  });
});

const ORIGIN = 'https://teamwain-wizard.example.workers.dev';
const SCHEMA = json('schemas/teamwain.config.schema.json');
const copilotPlan = (backendUrl = ORIGIN) => NT.noTokenPlan('copilot', { repo: 'jana/muj-obchod', tr: trOf('en'), backendUrl });
const checkOrigin = (mod) => {
  assert.equal(mod.relayOrigin('http://evil.example.com'), '');
  assert.equal(mod.noTokenPlan('copilot', { backendUrl: 'https://evil.example.com/x' }).authorizeAction, '');
};

describe('T71f: Copilot through the Worker relay', () => {
  test('3 steps, a button (not a link), no note', () => {
    const p = copilotPlan();
    assert.equal(p.steps.length, 3);
    assert.equal(p.authorizeAction, 'copilot-authorize');
    assert.equal(p.authorizeUrl, undefined);
    assert.equal(p.note, undefined);
    assert.equal(p.verifyKey, 'notoken.verify');
  });
  test('the snippet is valid JSON and passes the config schema', () => {
    const cfg = JSON.parse(copilotPlan().snippet);
    assert.equal(cfg.adapterOptions['sessions-github-events'].copilot.relay, ORIGIN);
    const sub = SCHEMA.properties.adapterOptions.properties['sessions-github-events'];
    assert.deepEqual(validate(sub, cfg.adapterOptions['sessions-github-events']), []);
    assert.deepEqual(validate(SCHEMA.properties.adapterOptions, cfg.adapterOptions), []);
  });
  test('only the shape of a https origin matters: own domain passes; http, path, user, javascript: do not', () => {
    for (const ok of ['https://api.teamwain.app', 'https://a.workers.dev/', 'https://localhost:8787']) assert.ok(copilotPlan(ok).snippet, ok);
    for (const bad of ['', null, 'http://api.teamwain.app', 'https://a.workers.dev/x', 'https://a.workers.dev@evil.com', 'https://a.workers.dev?x=1', 'javascript:alert(1)']) {
      const p = copilotPlan(bad);
      assert.equal(p.authorizeAction, '', String(bad)); assert.equal(p.snippet, '', String(bad));
    }
    assert.equal(JSON.parse(copilotPlan('https://api.teamwain.app').snippet).adapterOptions['sessions-github-events'].copilot.relay, 'https://api.teamwain.app');
  });
  test('mutant: a non-https origin passes -> the check notices', () => {
    checkOrigin(NT);
    const m = mutant('notoken', "return ORIGIN_RE.test(o) ? o : '';", "return o;");
    assert.throws(() => checkOrigin(m), assert.AssertionError);
  });
  test('mutant: restoring the `note` is noticed', () => {
    const m = mutant('notoken', "plan.authorizeAction = origin", "plan.note = 'notoken.copilot.note'; plan.authorizeAction = origin");
    assert.equal(NT.noTokenPlan('copilot', {}).note, undefined);
    assert.notEqual(m.noTokenPlan('copilot', {}).note, undefined);
  });
  test('no copilot text (en, cs, de) mentions a personal token', () => {
    for (const l of LANGUAGES) for (const [k, v] of Object.entries(cat[l])) {
      if (k.startsWith('notoken.copilot.') || k === 'ai.finish.copilot.hint') assert.doesNotMatch(v, /personal token|osobní token|persönlich/i, `${l}.${k}`);
    }
    // the operator sentence belongs to step2 only; the texts a hosted-version user sees must not mention it
    for (const l of LANGUAGES) for (const [k, v] of Object.entries(cat[l])) if ((k.startsWith('notoken.copilot.') && k !== 'notoken.copilot.step2') || k === 'ai.finish.copilot.hint') assert.doesNotMatch(v, /COPILOT_RELAY|provozovatel|operator|Betreiber/i, `${l}.${k}`);
    for (const l of LANGUAGES) assert.match(cat[l]['notoken.copilot.step2'], /COPILOT_RELAY=on/, l);
  });
  test('plan: authorizeEndpoint = config origin + relay path; foreign origin gives no endpoint and no button', () => {
    assert.equal(NT.noTokenPlan('copilot', { backendUrl: ORIGIN }).authorizeEndpoint, `${ORIGIN}/api/copilot/authorize`);
    for (const backendUrl of ['http://x.example.com', `${ORIGIN}/path`, 'javascript:alert(1)', 'https://u@x.example.com', '', undefined]) {
      const p = NT.noTokenPlan('copilot', { backendUrl });
      assert.equal(p.authorizeEndpoint, '', String(backendUrl)); assert.equal(p.authorizeAction, '');
      assert.doesNotMatch(R.render(signed('copilot'), cat.en, { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', aiSoon: [], backendUrl }), /copilot-authorize/);
    }
  });
  test('mutant: a foreign origin getting an endpoint is noticed', () => {
    const m = mutant('notoken', "plan.authorizeEndpoint = origin ? origin + RELAY_PATH : '';", "plan.authorizeEndpoint = str(state.backendUrl) + RELAY_PATH;");
    assert.equal(m.noTokenPlan('copilot', { backendUrl: 'http://x.example.com' }).authorizeEndpoint === '', false);
  });
  test('render: the button is disabled while a request runs', () => {
    const st = { ...signed('copilot'), copilotBusy: true };
    assert.match(R.render(st, cat.en, { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', aiSoon: [], backendUrl: ORIGIN }), /data-action="copilot-authorize" disabled>/);
    assert.doesNotMatch(R.render(signed('copilot'), cat.en, { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', aiSoon: [], backendUrl: ORIGIN }), /copilot-authorize" disabled/);
  });
  test('render: button and snippet appear with the config origin; without it only the steps', () => {
    const out = R.render(signed('copilot'), cat.en, { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new', aiSoon: [], backendUrl: ORIGIN });
    assert.match(out, /<button type="button" class="ghost btn" data-action="copilot-authorize">/);
    assert.ok(!out.includes('/api/copilot/authorize'));
    assert.ok(out.includes('id="notoken-copilot"'));
    assert.doesNotMatch(html(signed('copilot')), /notoken-copilot/);
  });
  test('REPO_RE rejects path tricks; a normal repository is unchanged', () => {
    const ok = { role: 'implementator', label: 'x', tr: trOf('en') };
    for (const repo of ['../x', 'o/..', 'o/r;rm', './x', 'o/.']) assert.equal(NT.claudeRoutineText({ ...ok, repo }), '', repo);
    assert.notEqual(NT.claudeRoutineText({ ...ok, repo: 'o/r' }), '');
    const m = mutant('notoken', "var REPO_RE = /^(?!\\.{1,2}\\/)[\\w.-]+\\/(?!\\.{1,2}$)[\\w.-]+$/;", "var REPO_RE = /^[\\w.-]+\\/[\\w.-]+$/;");
    assert.equal(m.claudeRoutineText({ ...ok, repo: '../x' }) === '', false);
  });
});

describe('T71f: click on "Allow Copilot assignment"', () => {
  const tabOf = () => ({ closed: false, location: { href: '' }, close() { this.closed = true; } });
  const run = (answer, o = {}) => {
    const tab = tabOf(); const calls = [];
    const api = { copilotAuthorize: (repo) => { calls.push(repo); return typeof answer === 'function' ? answer() : Promise.resolve(answer); } };
    return NT.authorizeCopilot({ api, repo: 'jana/muj-obchod', backendUrl: ORIGIN, tab, ...o }).then((note) => ({ note, tab, calls }));
  };
  const err = (status) => () => Promise.reject(Object.assign(new Error('x'), { status }));
  test('POST with the right repo, the tab goes to the Worker link', async () => {
    const r = await run({ url: `${ORIGIN}/api/copilot/authorize?ticket=abc` });
    assert.deepEqual(r.calls, ['jana/muj-obchod']);
    assert.equal(r.tab.location.href, `${ORIGIN}/api/copilot/authorize?ticket=abc`);
    assert.equal(r.note, ''); assert.equal(r.tab.closed, false);
  });
  test('a URL on a foreign origin (or another path, scheme) is never opened and the tab closes', async () => {
    for (const url of ['https://evil.example.com/api/copilot/authorize?ticket=a', `${ORIGIN}.evil.com/api/copilot/authorize?ticket=a`, `${ORIGIN}/other?ticket=a`, `${ORIGIN}/api/copilot/authorize`, 'javascript:alert(1)', 5, undefined]) {
      const r = await run({ url });
      assert.equal(r.tab.location.href, '', String(url)); assert.equal(r.tab.closed, true); assert.equal(r.note, 'notoken.copilot.failed');
    }
  });
  test('errors: 404 relay off, 401 sign in, 400/403/409 denied, other failed; the tab closes; texts in en, cs, de', async () => {
    for (const [st, key] of [[404, 'notoken.copilot.off'], [401, 'notoken.copilot.signin'], [403, 'notoken.copilot.denied'], [400, 'notoken.copilot.denied'], [409, 'notoken.copilot.denied'], [500, 'notoken.copilot.failed']]) {
      const r = await run(err(st));
      assert.equal(r.note, key, String(st)); assert.equal(r.tab.closed, true);
      for (const l of LANGUAGES) assert.ok(cat[l][key], `${l}.${key}`);
    }
    for (const l of LANGUAGES) assert.doesNotMatch(cat[l]['notoken.copilot.off'], /COPILOT_RELAY/);
  });
  test('an invalid repo or origin sends no request', async () => {
    for (const o of [{ repo: '../x' }, { repo: '' }, { backendUrl: 'http://x.example.com' }]) {
      const r = await run({ url: `${ORIGIN}/api/copilot/authorize?ticket=a` }, o);
      assert.deepEqual(r.calls, [], JSON.stringify(o)); assert.equal(r.note, 'notoken.copilot.failed');
    }
  });
  test('a blocked pop-up (no tab) sends nothing and says so in en, cs, de', async () => {
    const r = await run({ url: `${ORIGIN}/api/copilot/authorize?ticket=a` }, { tab: null });
    assert.deepEqual(r.calls, []); assert.equal(r.note, 'notoken.copilot.popup');
    for (const l of LANGUAGES) assert.match(cat[l]['notoken.copilot.popup'], /\S/, l);
  });
  test('app.js: changing the provider clears the shared note; a second click while busy does nothing', () => {
    const app = source('js/app.js');
    assert.match(app, /state\.ai\.choice = v; state\.notokenNote = '';/);
    const glue = source('js/notoken.js'); assert.match(app, /'copilot-authorize': copilot\.authorize/);
    assert.match(glue, /if \(state\.copilotBusy\) return;/);
    assert.match(glue, /state\.copilotBusy = false; state\.notokenNote = note;/);
  });
  test('the POST goes to the relay path of the plan', async () => {
    const paths = []; await NT.authorizeCopilot({ api: { copilotAuthorize: (repo, path) => { paths.push(path); return Promise.resolve({}); } }, repo: 'a/b', backendUrl: ORIGIN, tab: tabOf() });
    assert.deepEqual(paths, ['/api/copilot/authorize']);
  });
  test('the demo api answers on the config origin; the real api POSTs the repo with Bearer', async () => {
    const A = wiz('api');
    const demo = A.createDemoApi({ base: ORIGIN });
    const r = await NT.authorizeCopilot({ api: demo, repo: 'jana/muj-obchod', backendUrl: ORIGIN, tab: tabOf() });
    assert.equal(r, '');
    const seen = [];
    const real = A.createApi({ base: ORIGIN, storage: { getItem: () => 'tok', setItem() {}, removeItem() {} }, fetch: (u, init) => { seen.push([u, init]); return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ url: 'x' }) }); } });
    await real.copilotAuthorize('jana/muj-obchod');
    assert.equal(seen[0][0], `${ORIGIN}/api/copilot/authorize`); assert.equal(seen[0][1].method, 'POST');
    assert.equal(seen[0][1].headers.Authorization, 'Bearer tok'); assert.deepEqual(JSON.parse(seen[0][1].body), { repo: 'jana/muj-obchod' });
  });
  test('mutant: opening any url is noticed', async () => {
    const m = mutant('notoken', "if (url.indexOf(origin + RELAY_PATH + '?') !== 0 ||", "if (false ||");
    const tab = tabOf();
    const api = { copilotAuthorize: () => Promise.resolve({ url: 'https://evil.example.com/x' }) };
    await m.authorizeCopilot({ api, repo: 'a/b', backendUrl: ORIGIN, tab });
    assert.equal(tab.location.href, 'https://evil.example.com/x');
  });
});
