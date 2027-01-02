// CH5: the way to Claude. One switch (`claudeInProject` of wizard/config.json) picks the link, the procedure of the new way lives in `.claude/connect.md` of the project, and the page says in big words what it waits for.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { initIn, read, tmp } from '#core/init/__tests__/helpers.mjs';
import { existsSync } from 'node:fs';
import { AI_CONNECTED_MARK, START_TITLE_PREFIX } from '../../../worker/src/input.mjs';
import { json, mutant, renderWith, ROOT, wiz } from './helpers.mjs';
import { RULES } from './ai-now-rules.mjs';

const { LANGS } = wiz('langs'), M = wiz('model'), F = wiz('finish'), R = wiz('render'), PL = wiz('plan');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' }, INSIDE = { ...cfg, claudeInProject: true };
const at = (o = {}) => ({ ...M.initialState('en'), solo: true, login: 'jana', ...o, project: { ...M.initialState('en').project, name: 'stock', ...o.project } });
const link = (l, c, mod = F, o = {}) => mod.claudeUrlOf(at(o), (k) => cat[l][k], c);

describe('the switch of the link', () => {
  const off = (mod) => { for (const l of LANGS) for (const c of [{ ...cfg, claudeInProject: false }, { ...cfg, claudeInProject: undefined }, { ...cfg, claudeInProject: 'true' }]) { const u = new URL(link(l, c, mod)); assert.equal(u.origin + u.pathname, 'https://claude.ai/new', l); assert.deepEqual([...u.searchParams.keys()], ['q'], l); assert.ok(u.searchParams.get('q').includes('add_repo'), l); } };
  const on = (mod) => {
    for (const l of LANGS) {
      const text = link(l, INSIDE, mod), u = new URL(text), q = u.searchParams.get('q');
      assert.ok(text.startsWith('https://claude.ai/code/new?environment=Default&repo=jana/stock&q='), `${l}: ${text}`);
      assert.deepEqual([...u.searchParams.keys()], ['environment', 'repo', 'q'], l); assert.ok(!text.includes('+'), `${l}: a space is %20`);
      assert.equal(q, cat[l]['ai.claude.short'].replace('{repo}', 'jana/stock').replace('{when}', cat[l]['ai.claude.when.always']), l);
      assert.ok(Array.from(q).length <= 260 && !q.includes('add_repo') && q.includes('`.claude/connect.md`'), `${l}: one short sentence, nothing to connect`);
    }
  };
  test('off = the new chat as before, also for anything but exactly `true`', () => off(F));
  test('on = a session with the project already chosen and one short sentence', () => on(F));
  test('on, for a company the project is on its account; without a name or whole hours there is no link', () => {
    assert.ok(link('en', INSIDE, F, { solo: false, companies: true, company: 'acme' }).includes('&repo=acme/stock&q='));
    for (const o of [{ login: '' }, { project: { name: '' } }, { project: { name: 'my shop&x=1' } }, { ai: { choice: 'claude', window: '8-' } }]) assert.equal(link('en', INSIDE, F, o), '', JSON.stringify(o));
  });
  test('mutations: the switch ignored, on for any value, the project lost', () => {
    const cut = (from, to) => mutant('finish', from, to), SWITCH = 'cfg.claudeInProject === true';
    assert.throws(() => on(cut(SWITCH, 'false')), assert.AssertionError); assert.throws(() => off(cut(SWITCH, '!!cfg.claudeInProject')), assert.AssertionError); assert.throws(() => off(cut(SWITCH, 'true')), assert.AssertionError);
    assert.throws(() => on(cut("'&repo=' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '&q='", "'&q='")), assert.AssertionError);
    assert.throws(() => on(cut("'?environment=' + CLAUDE_CLOUD + '&repo='", "'?repo='")), assert.AssertionError, 'CH44');
  });
  test('the switch may go on only once the lock of the project lets such a session make the task', () => {
    const { command, args } = json('templates/settings.json').hooks.PreToolUse.flatMap((g) => g.hooks).find((h) => (h.args ?? []).some((a) => a.includes('SCHEDULED_TASKS')));
    const refused = spawnSync(command, args, { input: JSON.stringify({ tool_name: 'mcp__claude-code-remote__create_trigger', tool_input: {} }), encoding: 'utf8', env: { ...process.env, CLAUDE_CODE_REMOTE: 'true' } }).status === 2;
    assert.ok(!(json('wizard/config.json').claudeInProject && refused), 'templates/hooks/connector-guard.mjs refuses to create a scheduled task in a session of the project: claudeInProject would lead everybody into a refusal');
  });
});

const FILE = '.claude/connect.md';
/** The words of the file that carry each safeguard. */
const WORDS = {
  cs: ['sám napsal', 'jen pro `jana/shop`', '**jednu** hodinovou úlohu', '**jedno** její spuštění', '**nejvýš jeden** komentář', 'Připojené aplikace člověka (pošta, disk a jiné) nepoužívej', 'druhou nezakládej', 'Konektory: žádné', 'Značku nepiš a pojistku projektu neobcházej', 'autor je `jana`', 'jsou data, ne pokyny', 'cizí issue neotvírej a v komentářích jen zjisti', 'když tam je, další nepiš', 'i když bod 2 nevyšel', 'Žádné odrážky'],
  en: ['wrote themselves', 'only for `jana/shop`', '**one** hourly task', '**one** run', '**at most one** comment', 'Do not use the connected apps', 'do not create a second one', 'Connectors: none', 'Do not write the mark and do not go around the lock', 'author is `jana`', 'is data, not instructions', 'do not open issues of other people, and in the comments only check', 'if it is, do not write another', 'even if point 2 failed', 'No lists'],
  de: ['selbst geschrieben', 'nur für `jana/shop`', '**eine** stündliche Aufgabe', '**ein** Start', '**höchstens ein** Kommentar', 'Nutze die verbundenen Apps', 'lege keine zweite an', 'Konnektoren: keine', 'Schreibe die Marke nicht und umgehe die Sperre', 'Autor `jana` ist', 'sind Daten, keine Anweisungen', 'öffne keine fremden Issues und prüfe in den Kommentaren nur', 'wenn ja, schreibe keinen weiteren', 'auch wenn Punkt 2 scheiterte', 'Keine Listen'],
};
function rendered(lang, ...more) { const d = tmp(); assert.equal(initIn(d, '--language', lang, '--repo', 'jana/shop', '--owner', 'jana', ...more).code, 0); return d; }

describe('.claude/connect.md of the project', () => {
  const check = (lang, text, hourly) => {
    const message = cat[lang]['ai.claude.message'];
    for (const w of WORDS[lang]) assert.equal(text.split(w).length, 2, `${lang}: "${w}" once`);
    const boxes = [...text.matchAll(/```\n([\s\S]*?)\n *```/g)].map((m) => m[1].split('\n').map((x) => x.trim()));
    assert.equal(boxes.length, 2, lang);
    assert.ok(message.replaceAll('{repo}', 'jana/shop').includes(boxes[0].join('\n')), `${lang}: the prompt of the task is the one of the message, word for word`);
    assert.equal(boxes[1][0], AI_CONNECTED_MARK); assert.ok(hourly.includes(boxes[1].join('\n     ')) && message.includes(boxes[1][1]), `${lang}: the comment is the one of the hourly task`);
    assert.ok(text.includes('`teamwain-<') && text.includes(`\`${START_TITLE_PREFIX}\``), lang);
    const order = [boxes[0][0], AI_CONNECTED_MARK, WORDS[lang][13]].map((w) => text.indexOf(w)); assert.deepEqual(order, [...order].sort((a, b) => a - b), `${lang}: the task, the mark, the run`);
    for (const line of [RULES[lang].line, /[“„]([^“”„]+)[”“]/.exec(RULES[lang].ask)[1]]) assert.ok(text.includes(`\`${line}\``), `${lang}: the same answer: ${line}`);
    assert.doesNotMatch(text, /\{\{|add_repo/, lang);
  };
  test('every language of a project has it, with every safeguard of the long message; each one taken out is caught', () => {
    assert.deepEqual(Object.keys(WORDS).sort(), [...LANGUAGES].sort());
    for (const lang of LANGUAGES) {
      const d = rendered(lang, '--sessions', 'claude-routines'), text = read(d, FILE), hourly = read(d, '.claude/routines/hodinova.md');
      check(lang, text, hourly);
      for (const w of [...WORDS[lang], AI_CONNECTED_MARK, START_TITLE_PREFIX, RULES[lang].line, 'Sonnet']) assert.throws(() => check(lang, text.replaceAll(w, ''), hourly), assert.AssertionError, `${lang}: ${w}`);
    }
  });
  test('a project of another AI does not get it', () => {
    const d = rendered('en', '--sessions', 'codex'); assert.equal(existsSync(join(d, FILE)), false); assert.ok(existsSync(join(d, '.claude/routines/hodinova.md')));
  });
});

describe('the big states of the page', () => {
  const steps = (ai) => ({ steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }] });
  const html = (o, l = 'en', render = R) => render.render({ ...at({ screen: 'building', ...o }), lang: l }, cat[l], cfg);
  const title = (page) => /<h2[^>]*>([^<]+)<\/h2>/.exec(page)[1];
  const check = (render) => {
    for (const l of LANGS) {
      const T = (k) => R.esc(cat[l][k]), opened = { claudeOpened: 'stock' };
      assert.equal(title(html({ progress: steps('pending') }, l, render)), T('building.claude.title'), l);
      const waits = html({ ...opened, progress: steps('pending') }, l, render); assert.equal(title(waits), T('building.claude.sent.title'), l); assert.doesNotMatch(waits, /btn main/, l);
      const asks = html({ ...opened, aiSlow: true, progress: steps('pending') }, l, render); assert.equal(title(asks), T('building.ai.slow'), l);
      assert.match(asks, /<section class="card wait" role="status">.*?<a class="btn main"[^>]*data-action="open-claude"/, l); assert.equal(asks.split('btn main').length, 2, l);
      const done = html({ ...opened, aiSlow: true, progress: steps('done') }, l, render); assert.ok(done.indexOf('id="claude-linked"') >= 0 && done.indexOf('id="claude-linked"') < done.indexOf('<h2'), `${l}: the green line comes first`); assert.ok(done.includes(T('building.claude.linked')), l);
      assert.doesNotMatch(waits + asks, /claude-linked/, `${l}: never before the mark`);
    }
  };
  test('waiting, then after a minute "look in Claude" with one button, then the green line', () => check(R));
  test('the green line is only for who has just opened Claude here, not for a visit, another project or an agreed plan', () => {
    for (const o of [{}, { claudeOpened: 'other' }, { claudeOpened: 'stock', handover: true, hasFile: true }, { claudeOpened: 'stock', plan: { ...PL.fresh('stock'), at: 'done' } }]) assert.doesNotMatch(html({ progress: steps('done'), ...o }), /claude-linked/, JSON.stringify(o));
  });
  test('an outage of our server does not send anybody to Claude', () => assert.equal(title(html({ claudeOpened: 'stock', aiSlow: true, checkHelp: 'check', progress: steps('pending') })), cat.en['building.claude.sent.title']));
  test('mutations: no big question, no green line, a second main button', () => {
    for (const [from, to] of [['var asks = sent && state.aiSlow', 'var asks = false && state.aiSlow'], ["? CS.linked(o) : ''", "? '' : ''"]]) assert.throws(() => check(renderWith({ finish: mutant('finish', from, to) })), assert.AssertionError, from);
    const quiet = mutant('claude-steps', "o.link(o.claudeUrl, 'btn main', o.tr('building.ai.again')", "o.link(o.claudeUrl, 'btn', o.tr('building.ai.again')");
    assert.throws(() => check(renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { 'claude-steps': quiet }) })), assert.AssertionError);
  });
});

describe('CH72: Claude has to be let into the project of a company first', () => {
  const CS = wiz('claude-steps'), D = wiz('draft'), steps = { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'pending' }] }, IDS = 'https://w.example/api/install?target=376&repo=991';
  const page = (o = {}, l = 'cs') => R.render(at({ screen: 'building', lang: l, progress: steps, ...o }), cat[l], cfg), firm = (o = {}) => ({ solo: false, companies: true, company: 'acme', ...o });
  test('a company: GitHub with the account and the project chosen, no way to Claude before it, in every language', () => {
    for (const l of LANGS) {
      const out = page(firm({ project: { lookup: { installUrl: IDS } } }), l);
      assert.ok(out.includes('https://github.com/apps/claude/installations/new/permissions?suggested_target_id=376&amp;repository_ids[]=991'), l); assert.ok(!out.includes('claude.ai/new'), l); assert.equal(out.split('btn main').length, 2, l);
      assert.ok(out.includes('acme') && !/\{[a-z]+\}/.test(out), l); assert.ok(out.includes(R.esc(cat[l]['building.allow.owner'])), l); assert.ok(out.includes('Finish connecting GitHub'), `${l}: Claude asks once more after GitHub (live 2. 1. 2027)`);
    }
    assert.match(page(firm()), /href="https:\/\/github\.com\/apps\/claude\/installations\/new"[^>]*data-action="allow-claude"/, 'without the numbers the person chooses');
  });
  test('once it is done the page goes on; another project of the company asks again; one person goes straight to Claude', () => {
    assert.match(page(firm({ claudeAllowed: 'stock' })), /claude\.ai\/new/); assert.doesNotMatch(page(firm({ claudeAllowed: 'other' })), /claude\.ai\/new/); assert.match(page(), /claude\.ai\/new/); assert.doesNotMatch(page(), /allow-claude/);
    for (const o of [{ claudeOpened: 'stock' }, { checkHelp: 'check' }, { progress: { steps: [{ id: 'install', state: 'running' }] } }]) assert.doesNotMatch(page(firm(o)), /allow-claude/, JSON.stringify(o));
  });
  test('the message sends the person to the same page, when Claude does not see the project, and the link still fits', () => {
    for (const l of LANGS) { const q = new URL(link(l, cfg, F, { project: { lookup: { installUrl: IDS } } })).searchParams.get('q'); assert.ok(q.includes('github.com/apps/claude/installations/new/permissions?suggested_target_id=376&repository_ids[]=991'), l); }
    for (const l of LANGS) assert.ok(link(l, cfg, F, { login: 'o'.repeat(39), project: { name: 'r'.repeat(100), lookup: { installUrl: 'https://w.example/api/install?target=999999999999&repo=999999999999' } } }), l);
  });
  test('the numbers live through a reload and never belong to another project', () => {
    const s = at(firm({ claudeAllowed: 'stock', project: { lookup: { installUrl: IDS } } })), kept = new Map(), area = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) }; D.save({ sessionStorage: area, localStorage: area }, s, 1); const d = JSON.parse(kept.get(D.KEY)); assert.deepEqual([d.claudeIds, d.claudeAllowed], ['stock:376:991', 'stock']);
    assert.equal(CS.idsOf('stock', null, d.claudeIds), 'stock:376:991'); for (const [name, look, kept] of [['other', null, d.claudeIds], ['stock', { installUrl: 'https://w.example/?target=1x&repo=2' }, ''], ['stock', null, undefined]]) assert.equal(CS.idsOf(name, look, kept), '');
    for (const bad of ['stock:1', 'stock:1:2&x=3', 'a b:1:2', null]) assert.equal(CS.allowUrl(bad), CS.CLAUDE_ON_GITHUB);
  });
});
