// T92r (#1052): the wizard in the languages of the website: one list, complete catalogs, the first language, and what a project gets when Teamwain itself has no texts in that language.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { parseAdvisorResult } from '#core/profiles/advisor-result.mjs';
import { siteFiles } from '../stage.mjs';
import { json, mutant, ROOT, source, wiz, stepsCfg, toTab } from './helpers.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';

const L = wiz('langs'), M = wiz('model'), R = wiz('render'), F = wiz('soubor-ram');
const ALL = Object.keys(L.LANG_NAMES);
const cat = Object.fromEntries(L.LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const OWN = L.LANGS.filter((l) => !L.PROJECT_LANGS.includes(l)); // the person's language that a project cannot have
const cfg = { ...stepsCfg(), loginUrl: '/api/login' };
const state = (lang, o = {}) => ({ ...M.initialState(lang), solo: true, login: 'jana', project: { ...M.initialState(lang).project, name: 'plan' }, build: { ...M.initialState(lang).build, description: 'Ferie', firstWin: 'Ja' }, ai: { choice: 'claude', window: 'day' }, ...o });

/** Names of products and plans, and a few words that really are the same. Anything else equal to English was forgotten. */
const SAME = new Set(['ai.claude.title', 'ai.chatgpt.title', 'ai.copilot.title', 'ai.google.title', 'notoken.copilot.return.title', 'budget.plan.free', 'budget.plan.pro', 'budget.plan.team']);
const SAME_WORD = { da: ['set.ai'], nl: ['set.ai'], pl: ['set.ai', 'file.folder.kind'], sv: ['set.ai'], ja: ['set.ai'], ko: ['set.ai'], 'zh-TW': ['set.ai'], fi: ['file.text.idea'], es: ['server.no', 'file.text.idea'], fr: ['budget.public'], it: ['server.no', 'file.text.idea'] };
/** What a person sees on the screen of GitHub or Claude, or what a machine reads: it stays as it is. */
const BUTTONS = ['Create repository', 'Only select repositories', 'Run workflow', 'Accept new permissions', 'New ruleset', 'Import a ruleset', 'Settings → Rules → Rulesets', 'New self-hosted runner', 'Stop usage when budget limit is reached', 'Budgets and alerts → New budget',
  'Change to private', 'Change visibility', 'New → Set up manually', 'HASH_X64', 'HASH_ARM64', '--dry-run', 'CI_RUNS_ON', 'COPILOT_RELAY=on', 'teamwain.config.json', 'issues.labeled', 'add_repo', 'teamwain doctor', 'docs/adaptery.md', 'SHA-256', '.xlsm', '.csv'];
const found = (text, re) => (text.match(re) ?? []).sort();
const shape = (text) => ({ holders: found(text, /\{\w+\}/g), links: found(text, /https?:\/\/[^\s)]+/g), code: found(text, /`[^`]*`/g), tags: found(text, /<[^>]*>/g), names: BUTTONS.filter((b) => text.includes(b)) });
const numbers = (key, text) => found(text, /\d+/g);

function checkCatalog(lang, dict) {
  assert.deepEqual(Object.keys(dict).sort(), Object.keys(cat.en).sort(), `${lang}: the same keys`);
  for (const [key, en] of Object.entries(cat.en)) {
    assert.deepEqual(shape(dict[key]), shape(en), `${lang}: ${key}`);
    if (!OWN.includes(lang)) continue; // cs and de were here before and say a few numbers in words
    assert.deepEqual(numbers(key, dict[key]), numbers(key, en), `${lang}: ${key}: numbers`);
    assert.equal(dict[key] === en, SAME.has(key) || !!SAME_WORD[lang]?.includes(key), `${lang}: ${key}: "${en}" left in English?`);
  }
}

describe('the list of languages', () => {
  test('the languages of the website, by the same codes and names', { skip: SKIP_IN_SNAPSHOT }, () => {
    assert.deepEqual(L.LANG_NAMES, Object.fromEntries(json('site/content/locales.json').locales.map((l) => [l.code, l.name])));
  });
  test('on = has the texts; every one is published', () => {
    assert.deepEqual([...L.LANGS].sort(), readdirSync(join(ROOT, 'locales')).filter((l) => existsSync(join(ROOT, 'locales', l, 'wizard.json'))).sort());
    const files = siteFiles().map(([, to]) => to);
    for (const l of L.LANGS) assert.ok(files.includes(`locales/${l}/wizard.json`), l);
  });
  const cases = [
    [null, ['da-DK', 'en'], 'da'], [null, ['no'], 'nb'], [null, ['nn-NO', 'en'], 'nb'], [null, ['nb-NO'], 'nb'], [null, ['pt-PT', 'en'], 'pt-BR'], [null, ['pt'], 'pt-BR'],
    [null, ['zh-Hant'], 'zh-TW'], [null, ['zh-HK'], 'zh-TW'], [null, ['zh-TW'], 'zh-TW'], [null, ['zh-Hant-HK'], 'zh-TW'], [null, ['zh-CN', 'ko'], 'ko'], [null, ['zh-Hans-HK'], 'en'], [null, ['zh'], 'en'],
    [null, ['fil', 'fi-FI'], 'fi'], [null, ['uk', 'pl-PL', 'de'], 'pl'], [null, ['uk'], 'en'], [null, [], 'en'], [null, undefined, 'en'], [null, [undefined], 'en'],
    ['sv', ['da'], 'sv'], ['xx', ['da'], 'da'], ['constructor', ['da'], 'da'], [null, ['constructor'], 'en'],
  ];
  const check = (mod) => { for (const [saved, wanted, want] of cases) assert.equal(mod.pickLang(saved, wanted, ALL), want, `${saved} ${wanted}`); };
  test('the remembered language, then the languages of the browser in their order, else English', () => check(L));
  test('a language without texts is not offered: the next one of the browser is taken', () => {
    const off = ALL.filter((l) => !L.LANGS.includes(l));
    for (const l of off) assert.equal(L.pickLang(l, [l, 'da']), 'da', l);
    for (const l of L.LANGS) assert.equal(L.pickLang(null, [l]), l);
  });
  test('mutations: the order, the older code of Norwegian, simplified Chinese', () => {
    for (const [from, to] of [['(wanted || [])', '(wanted || []).slice().reverse()'], ["no: 'nb', ", ''], ["t.indexOf('hans') < 0 && ", '']]) assert.throws(() => check(mutant('langs', from, to)), assert.AssertionError, from);
  });
  test('the page asks for all languages of the browser and switches by one list in the header', () => {
    assert.match(source('js/app.js'), /L\.pickLang\(D\.store\(window, 'localStorage', LANG_KEY\), navigator\.languages/);
    assert.match(source('index.html'), /<select class="langs" data-lang-select aria-label="Language"><\/select>/);
    assert.equal(L.options('nb').match(/<option /g).length, L.LANGS.length);
    assert.match(L.options('nb'), /<option value="nb" lang="nb" selected>Norsk</);
  });
});

describe('the catalogs', () => {
  for (const lang of L.LANGS) test(`${lang}: keys, placeholders, links, tags and names on the screen as in English`, () => checkCatalog(lang, cat[lang]));
  test('mutations: a lost key, placeholder, link or number, a translated button and a forgotten sentence are caught', () => {
    const { skip, ...lost } = cat.da;
    const change = (key, from, to) => { assert.ok(cat.da[key].includes(from), key); return { ...cat.da, [key]: cat.da[key].replace(from, to) }; };
    for (const bad of [lost, change('step.of', '{total}', '4'), change('build.advisor.message', '600', '6000'),
      change('project.step1.text', 'Create repository', 'Opret'), { ...cat.da, skip: cat.en.skip }, change('nav.back', 'Tilbage', '<b>Tilbage</b>')]) assert.throws(() => checkCatalog('da', bad), assert.AssertionError);
  });
  test('the message for Claude fits into its link in every language, with the longest names', () => {
    for (const l of L.LANGS) {
      const when = M.claudeWhen(state(l, { hours: true, ai: { choice: 'claude', window: '20-6' }, tz: 'America/Argentina/ComodRivadavia' }), cat[l]['ai.claude.when.day'], cat[l]['ai.claude.when.night'], cat[l]['ai.claude.when.always']);
      assert.ok(M.claudeLink('https://claude.ai/new', M.claudeMessage(cat[l]['ai.claude.message'], 'j'.repeat(39), 'p'.repeat(100), when)), l);
    }
  });
});

describe('the language of the project', () => {
  function checkProject(mod) {
    for (const l of L.LANGS) assert.equal(mod.buildAnswers(state(l)).projectLanguage, LANGUAGES.includes(l) ? l : 'en', l);
  }
  test('only a language Teamwain has texts for gets into the project, else English', () => {
    checkProject(M);
    assert.ok(OWN.length > 0);
  });
  test('mutation: the language of the person sent as it is', () => assert.throws(() => checkProject(mutant('model', 'projectLanguage: projectLang(state.lang)', 'projectLanguage: state.lang')), assert.AssertionError));
  const firstTask = (l, build, mod = M) => { const r = parseAdvisorResult(mod.buildAnswers(state(l, { build: { ...state(l).build, ...build } })).advisor); assert.equal(r.ok, true, l); return r.result.firstWin; };
  test('the idea says which language the app speaks, also the longest one, and the same for the page for a file', () => {
    const long = { description: 'x'.repeat(600), firstWin: 'y'.repeat(600) };
    for (const l of OWN) {
      const note = ` (App language: ${L.LANG_NAMES[l]}, ${l})`;
      assert.equal(firstTask(l, {}), `Ferie — Ja${note}`);
      for (const b of [long, { ...long, firstWin: '' }, { ...long, firstWin: 'y'.repeat(100) }]) { const t = firstTask(l, b); assert.ok(t.endsWith(note) && t.length <= 600, l); }
      assert.equal(M.ideaHere(state(l, { ideaFor: 'plan' })), `Ferie — Ja${note}`);
    }
    for (const l of L.PROJECT_LANGS) { assert.equal(firstTask(l, {}), 'Ferie — Ja'); assert.equal(firstTask(l, long), 'y'.repeat(600)); }
  });
  test('T89g (#1077): in a project the person came back to, the language of the wizard says nothing about its app: no note with a file or a wish', () => {
    const check = (mod) => {
      for (const l of OWN) for (const ideaFor of ['', 'other']) assert.deepEqual([mod.ideaHere(state(l, { ideaFor })), mod.noteHere(state(l, { ideaFor }))], ['', ''], l);
      for (const l of OWN) assert.equal(mod.noteHere(state(l, { ideaFor: 'plan', build: M.initialState(l).build })), ` (App language: ${L.LANG_NAMES[l]}, ${l})`, 'set up in this tab, also without an idea');
    };
    check(M);
    assert.throws(() => check(mutant('model', 'return ideaHere(state) && langNote(state);', 'return langNote(state);')), assert.AssertionError);
    assert.throws(() => check(mutant('model', "|| langNote(state).trim() : '';", '|| langNote(state).trim() : langNote(state).trim();')), assert.AssertionError);
  });
  test('T89g (#1077): the sentence about an idea that cannot be read names the screen the person sees', () => {
    for (const l of OWN) assert.ok(cat[l]['err.idea'].includes(cat[l]['make.title']), l);
  });
  test('the page says it before the project is made, only to a person whose language a project cannot have', () => {
    for (const l of L.LANGS) for (const login of ['jana', null]) assert.equal(R.render(state(l, { screen: 'project', login }), cat[l], cfg).split(R.esc(cat[l]['project.lang'])).length - 1, OWN.includes(l) ? 1 : 0, l);
  });
  test('the page for a file: the wizard takes the consent in every language of its own, and only in those', () => {
    const data = (lang) => ({ type: F.APPROVED, text: 'x', consent: { at: '2026-12-24T20:00:00.000Z', lang, items: [{ topic: 'description', version: 1, text: 'x' }] } });
    for (const l of [...ALL, 'xx', 'toString']) assert.equal(F.readApproved(data(l), false) !== null, L.LANGS.includes(l), l);
  });
});

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* skipped below */ }
describe('in a browser, 390 px', { skip: chromium ? false : 'Playwright is not installed' }, () => {
  let browser, server, base;
  before(async () => {
    const files = new Map(siteFiles().map(([from, to]) => [`/${to}`, from]));
    const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml' };
    server = createServer((q, s) => { const p = new URL(q.url, 'http://x').pathname, f = files.get(p === '/' ? '/index.html' : p); if (!f) { s.writeHead(404).end(); return; } s.writeHead(200, { 'Content-Type': types[f.split('.').pop()] ?? 'application/octet-stream' }).end(readFileSync(f)); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    base = `http://127.0.0.1:${server.address().port}/?demo=1`;
    browser = await chromium.launch();
  });
  after(async () => { await browser?.close(); server?.close(); });

  test('it opens in the language of the browser; another one is picked in Settings and remembered', async () => {
    const ctx = await browser.newContext({ locale: 'nn-NO', viewport: { width: 390, height: 800 } }), page = await ctx.newPage();
    const isIn = (l) => page.waitForFunction(([lang, title]) => document.documentElement.lang === lang && document.title === title && document.querySelector('[data-lang-select]').value === lang, [l, cat[l].title]);
    await page.goto(base);
    await isIn('nb');
    await toTab(page, 'settings'); await page.click('#set-basic'); await page.selectOption('#f-lang', 'pl');
    await isIn('pl');
    await page.reload();
    await isIn('pl');
    await ctx.close();
  });
  test('no screen is wider than the phone, also a narrow one (320 px), in any language', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage();
    await page.goto(base);
    await page.waitForSelector('#screen-build');
    const steps = (ai) => ['repo', 'issue', 'install', 'ai'].map((id) => ({ id, state: id === 'ai' ? ai : 'done' }));
    const ready = { exists: true, appInstalled: true, scope: 'selected', private: true, installed: true, aiConnected: true };
    const screens = [
      { screen: 'build', solo: false }, { screen: 'project', solo: false }, { screen: 'project', login: null, accountOpen: true }, { screen: 'project' }, { screen: 'project', project: { name: 'plan', lookup: ready } }, { screen: 'project', handover: true, project: { name: 'plan', lookup: { ...ready, private: false } } },
      { screen: 'project', project: { name: 'plan', waiting: true, lookup: { exists: true, appInstalled: true, scope: 'all', installationId: 1 } } }, { screen: 'project', project: { name: 'plan', failures: 3, reason: 'network' } }, { screen: 'project', project: { name: 'plan', expired: true } },
      { screen: 'build', helpOpen: true, examplesOpen: true, refineOpen: true, errors: { description: 'empty' } }, { screen: 'ai', itOpen: true, hasServer: 'yes', budgetVis: 'private', budgetPlan: 'pro', problem: 'err.otherAi' }, { screen: 'ai', itOpen: true, ai: { choice: 'copilot', window: '' }, aiSoon: [] },
      { screen: 'building', progress: { steps: steps('waiting') }, hoursOpen: true }, { screen: 'building', progress: { steps: steps('waiting') }, claudeOpened: 'plan', aiSlow: true }, { screen: 'building', progress: { steps: steps('running') }, aiSlow: true, checkHelp: 'stopped' }, { screen: 'building', progress: { steps: steps('done'), pulpitUrl: 'https://jana.github.io/plan/' } },
      { screen: 'building', progress: { steps: steps('failed') }, issueUrl: 'https://github.com/jana/plan/issues/1' }, { screen: 'file', handover: true, addView: 'public' }, { screen: 'wish', handover: true, addView: 'gone' }, { screen: 'project', gate: 'bad' }, { copilotReturn: 'off' },
    ];
    for (const width of [390, 320]) for (const l of L.LANGS) {
      await page.setViewportSize({ width, height: 800 });
      const wide = await page.evaluate(([lang, dict, list, c]) => list.map((o, i) => {
        document.documentElement.lang = lang;
        const s = { ...window.WizardModel.initialState(lang), solo: true, login: 'jana', ...o };
        s.project = { ...window.WizardModel.initialState(lang).project, name: 'plan', ...o.project };
        document.getElementById('app').innerHTML = window.WizardRender.render(s, dict, { ...c, ...(o.aiSoon && { aiSoon: o.aiSoon }) });
        return document.documentElement.scrollWidth > window.innerWidth ? i : -1;
      }).filter((i) => i >= 0), [l, cat[l], screens, cfg]);
      assert.deepEqual(wide, [], `${l}, ${width} px`);
    }
    for (const [l, prop, value] of [['ja', 'wordBreak', 'auto-phrase'], ['ko', 'wordBreak', 'keep-all'], ['zh-TW', 'lineBreak', 'strict']]) {
      const [font, got] = await page.evaluate(([lang, p]) => { document.documentElement.lang = lang; const s = getComputedStyle(document.body); return [s.fontFamily, s[p]]; }, [l, prop]);
      assert.equal(got, value, l);
      assert.match(font, { ja: /Noto Sans JP/, ko: /Noto Sans KR/, 'zh-TW': /Noto Sans TC/ }[l]);
    }
    await ctx.close();
  });
});
