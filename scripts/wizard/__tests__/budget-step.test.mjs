// T69i (#716): the "public or private, minutes and budget" part of the wizard: plan data, rendering, escaping, catalogs, mutants.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, mutant, json, renderWith, source, ROOT } from './helpers.mjs';

const BG = wiz('budget');
const M = wiz('model');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const L = wiz('langs'), all = Object.fromEntries(L.LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
/** "2 880", "2.880" and "2,880" as 2880. */
const plainNumbers = (s) => s.replace(/(\d)[\s.,\u00a0\u202f](?=\d{3}(?!\d))/g, '$1');
const st = (extra = {}, lang = 'en') => ({ ...M.initialState(lang), screen: 'ai', login: 'jana', project: { name: 'muj-obchod', lookup: {}, waiting: false }, ...extra });
const html = (extra, lang = 'en') => R.render(st(extra, lang), cat[lang], { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new' });
const SET = 'budget.private.setBudget';

const checkPublic = (mod) => { const p = mod.budgetPlan({ visibility: 'public' }); assert.ok(!p.steps.includes(SET)); assert.equal(p.required, false); };
const checkPro = (mod) => { assert.equal(mod.budgetPlan({ visibility: 'private', plan: 'pro' }).included.usd, 18); assert.notEqual(mod.budgetPlan({ visibility: 'private', plan: 'pro' }).included.usd, mod.budgetPlan({ visibility: 'private', plan: 'free' }).included.usd); };
const checkEscape = (mod) => { const out = mod.renderBudget({ budgetVis: 'private', budgetPlan: '<script>x</script>' }, (k) => '<b>' + k); assert.doesNotMatch(out, /<script>|<b>/); };

describe('budgetPlan', () => {
  test('public: free runners, no required budget step (mutant that requires it is caught)', () => {
    checkPublic(BG);
    assert.deepEqual(BG.budgetPlan({ visibility: 'public' }).steps, ['budget.public.free', 'budget.public.optional']);
    assert.throws(() => checkPublic(mutant('budget', "out.steps = ['budget.public.free', 'budget.public.optional'];", "out.steps = ['budget.public.free', 'budget.private.setBudget']; out.required = true;")), assert.AssertionError);
  });
  test('private: the included amount follows the plan (mutant giving Pro the Free amount is caught)', () => {
    const f = BG.budgetPlan({ visibility: 'private', plan: 'free' });
    assert.deepEqual(f.included, { usd: 12, approxLinuxMinutes: 2000 }); assert.equal(f.includedMinutes, 2000);
    assert.ok(f.steps.includes(SET) && f.steps.includes('budget.private.included')); assert.equal(f.required, true);
    for (const plan of ['pro', 'team']) assert.deepEqual(BG.budgetPlan({ visibility: 'private', plan }).included, { usd: 18, approxLinuxMinutes: 3000 }, plan);
    checkPro(BG);
    assert.throws(() => checkPro(mutant('budget', 'var usd = plan ? PLAN_INCLUDED_USD[plan] : 0;', "var usd = plan ? PLAN_INCLUDED_USD.free : 0;")), assert.AssertionError);
  });
  test('private without a plan: estimate and budget step, no included amount', () => {
    const p = BG.budgetPlan({ visibility: 'private', ticks: true });
    assert.equal(p.included, null); assert.ok(!p.steps.includes('budget.private.included')); assert.ok(p.steps.includes(SET));
    assert.ok(p.estimate.low > 0 && p.estimate.high > p.estimate.low);
  });
  test('estimate comes from constants mirroring ACTIONS_DEFAULTS.cron; over-step for free and pro; a server changes neither (T283: it takes over only the tests of the person)', () => {
    const src = readFileSync(`${ROOT}/core/dispatch/actions-config.mjs`, 'utf8');
    assert.match(src, new RegExp(`cron: '\\*/${BG.TICK_EVERY_MIN} \\* \\* \\* \\*'`));
    assert.deepEqual(BG.ESTIMATE, { low: 2880, high: 5760 });
    const MEST = 'budget.private.estimate', OVER = 'budget.private.over';
    for (const plan of ['free', 'pro']) { const p = BG.budgetPlan({ visibility: 'private', plan, ticks: true }); assert.ok(p.steps.includes(OVER), plan); assert.ok(p.steps.includes(MEST), plan); }
    const sv = BG.budgetPlan({ visibility: 'private', plan: 'pro', hasServer: true, ticks: true });
    assert.ok(sv.steps.includes(MEST) && sv.steps.includes(OVER) && sv.steps.includes('budget.server.ci'));
    assert.ok(!BG.budgetPlan({ visibility: 'private', ticks: true }).steps.includes(OVER));
    assert.ok(!JSON.stringify(cat.en).includes('budget.private.worker'));
    // mutants: (a) hardcoded estimate, (b) no over-step
    const parity = (m) => assert.deepEqual(m.ESTIMATE, { low: 2880, high: 5760 });
    assert.throws(() => parity(mutant('budget', 'var ESTIMATE = { low: TICKS_PER_MONTH * TICK_RUN_MIN.low, high: TICKS_PER_MONTH * TICK_RUN_MIN.high };', 'var ESTIMATE = { low: 200, high: 1000 };')), assert.AssertionError);
    assert.throws(() => assert.ok(mutant('budget', "out.steps.push('budget.private.over')", 'void 0').budgetPlan({ visibility: 'private', plan: 'free', ticks: true }).steps.includes(OVER)), assert.AssertionError);
  });
  test('T283: a project set up with Claude (chat-task) sees what was measured, never the range of the Dispatcher; the other AIs, whose Dispatcher runs by the clock, see the range', () => {
    const check = (mod) => {
      const render = renderWith({ budget: mod });
      for (const l of L.LANGS) for (const hasServer of [undefined, 'yes', 'no']) for (const budgetPlan of [undefined, 'free', 'pro', 'team']) {
        const out = plainNumbers(render.render(st({ budgetVis: 'private', budgetPlan, hasServer }, l), all[l], { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new' }));
        assert.doesNotMatch(out, /2880|5760/, l);
        for (const { minutes } of BG.MEASURED.rows) assert.match(out, new RegExp(`(?<!\\d)${minutes}(?!\\d)`), `${l}: ${minutes}`);
      }
    };
    check(BG);
    assert.throws(() => check(mutant('budget', "return choice === 'chatgpt' || choice === 'copilot';", 'return true;')), assert.AssertionError);
    for (const choice of ['chatgpt', 'copilot']) assert.match(plainNumbers(R.render(st({ budgetVis: 'private', ai: { choice, window: 'day' } }), cat.en, { aiSoon: [] })), /2880.*5760/);
    // the mode that decides: only Claude is sent `chat-task`
    for (const choice of M.AIS) assert.equal(BG.ticks(choice), M.buildAnswers({ ...st(), ai: { choice, window: 'always' } }).aiMode !== 'chat-task', choice);
  });
  test('T283: the measured numbers stand in one place and are those of the document they come from', () => {
    const text = readFileSync(`${ROOT}/${BG.MEASURED.source}`, 'utf8'), [, day, month, year] = /a (\d+)\. (\d+)\. (\d{4})\*\*/.exec(text);
    assert.equal(BG.MEASURED.date, `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
    assert.equal(Number(/jedna část appky ≈ (\d+) účtovaných minut/.exec(text)[1]), BG.MEASURED.part);
    const line = plainNumbers(/Měsíčně: [^.]+\./.exec(text)[0]);
    assert.deepEqual(line.match(/\d+/g).map(Number), BG.MEASURED.rows.map((r) => r.minutes));
    for (const f of readdirSync(`${ROOT}/wizard/js`).filter((n) => n !== 'budget.js')) assert.doesNotMatch(source(`js/${f}`), /\b(?:1700|2800|2880|5760)\b/, f);
  });
  test('hasServer true adds the server sentence; nothing answered gives no steps; junk is ignored', () => {
    assert.ok(BG.budgetPlan({ visibility: 'private', hasServer: true }).steps.includes('budget.server.ci'));
    assert.ok(!BG.budgetPlan({ visibility: 'private', hasServer: false }).steps.includes('budget.server.ci'));
    assert.deepEqual(BG.budgetPlan({}).steps, []); assert.deepEqual(BG.budgetPlan().steps, []);
    assert.deepEqual(BG.budgetPlan({ visibility: '<x>', plan: 'gold', hasServer: true }).steps, []);
    assert.equal(BG.budgetPlan({ visibility: 'private', plan: 'gold' }).included, null);
  });
  test('budgetsUrl is an https github.com link; rates and amounts match the verified docs (2026-12-19)', () => {
    const u = new URL(BG.budgetPlan({ visibility: 'private' }).budgetsUrl);
    assert.equal(u.protocol, 'https:'); assert.equal(u.hostname, 'github.com'); assert.equal(u.pathname, '/settings/billing');
    assert.deepEqual(BG.PLAN_INCLUDED_USD, { free: 12, pro: 18, team: 18 });
    assert.deepEqual(BG.RATE_USD_PER_MIN, { linux: 0.006, windows: 0.010, macos: 0.062 });
  });
});

describe('rendering', () => {
  test('nothing chosen: two cards, no plan select, no link', () => {
    const out = html({});
    assert.equal((out.match(/name="budgetVis"/g) || []).length, 2);
    assert.doesNotMatch(out, /budget-plan|settings\/billing/);
  });
  test('private: the plan select and the billing link appear; public: link but no select', () => {
    for (const l of LANGUAGES) {
      const priv = html({ budgetVis: 'private' }, l);
      assert.match(priv, /id="budget-plan"/); assert.match(priv, /href="https:\/\/github\.com\/settings\/billing" target="_blank" rel="noopener noreferrer"/);
      const pro = html({ budgetVis: 'private', budgetPlan: 'pro' }, l);
      assert.match(pro, /<option value="pro" selected>/); assert.match(pro, /18/);
      assert.doesNotMatch(pro, />[a-z]+\.[a-zA-Z0-9.-]+</, `${l}: a key is shown instead of a text`);
      assert.doesNotMatch(html({ budgetVis: 'public' }, l), /budget-plan/);
    }
  });
  test('hostile visibility / plan values reach no markup (the unescaped mutant is caught)', () => {
    const out = html({ budgetVis: '<script>alert(1)</script>', budgetPlan: '"><script>x</script>' });
    assert.doesNotMatch(out, /<script>alert|<script>x/);
    checkEscape(BG);
    assert.throws(() => checkEscape(mutant('budget', '/[&<>"\']/g', '/[]/g')), assert.AssertionError);
  });
});

describe('catalogs and sources', () => {
  const keys = (l) => Object.keys(cat[l]).filter((k) => k.startsWith('budget.')).sort();
  const ph = (s) => [...s.matchAll(/\{([A-Za-z_]\w*)\}/g)].map((m) => m[1]).sort().join(',');
  test('every budget.* key exists in en, cs, de with the same {placeholders}; every step key is present', () => {
    for (const l of LANGUAGES) {
      assert.deepEqual(keys(l), keys('en'), l);
      for (const k of keys('en')) { assert.ok(cat[l][k].trim(), `${l}.${k}`); assert.equal(ph(cat[l][k]), ph(cat.en[k]), `${l}.${k}`); }
    }
    const all = new Set(); for (const o of [{ visibility: 'public' }, { visibility: 'private', plan: 'pro', hasServer: true }]) BG.budgetPlan(o).steps.forEach((k) => all.add(k));
    for (const k of all) assert.ok(k in cat.en, k);
  });
  test('placeholders used by the steps exist in vars', () => {
    const vars = BG.budgetPlan({ visibility: 'private', plan: 'pro' }).vars;
    for (const k of keys('en')) for (const m of cat.en[k].matchAll(/\{(\w+)\}/g)) assert.ok(m[1] in vars, `${k} {${m[1]}}`);
  });
  test('files stay within 350 lines; budget.js does no network or storage; index.html loads it before render.js', () => {
    for (const f of ['wizard/js/render.js', 'wizard/js/budget.js', 'wizard/js/app.js']) assert.ok(readFileSync(`${ROOT}/${f}`, 'utf8').split('\n').length <= 350, f);
    assert.doesNotMatch(source('js/budget.js'), /fetch\(|localStorage|sessionStorage|XMLHttpRequest/);
    const idx = source('index.html'); assert.ok(idx.indexOf('js/budget.js') > 0 && idx.indexOf('js/budget.js') < idx.indexOf('js/render.js'));
  });
});
