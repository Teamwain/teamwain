// T28c (#467): the page — catalogs en/cs/de in parity, every text key exists, the starting code is a password field and goes nowhere, the static files obey the CSP, palette without purple.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { wiz, mutant, renderWith, json, source, WIZ, settingsPage } from './helpers.mjs';
import * as stageModule from '../stage.mjs';
import { siteFiles, backendOrigin, stageWizard, generatedFiles } from '../stage.mjs';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';

const M = wiz('model');
const R = wiz('render');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = json('wizard/config.json');
const placeholders = (s) => [...s.matchAll(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g)].map((m) => m[1]).sort().join(',');
const signed = (o = {}) => ({ ...M.initialState('en'), solo: true, hours: true, ai: { choice: 'claude', window: '8-18' }, login: 'jana', project: { name: 'muj-obchod', lookup: { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installUrl: 'https://github.com/apps/x/installations/new' }, waiting: false }, ...o });
/** The project is installed and only Claude is missing: the one moment when the link to Claude is on the page. */
const READY_FOR_CLAUDE = { steps: ['repo', 'issue', 'install'].map((id) => ({ id, state: 'done' })).concat({ id: 'ai', state: 'pending' }), pulpitUrl: '' };
const claudeMessageOf = (out) => decodeURIComponent(/href="(https:\/\/claude\.ai\/new\?q=[^"]+)"/.exec(out)[1].replace(/&amp;/g, '&').slice(`${cfg.claudeUrl}?q=`.length));
const html = (state, lang = 'en') => R.render(state, cat[lang], { ...cfg, loginUrl: '/api/login' });
/** T83a (#812): the paths of ChatGPT and Copilot are kept in the code but not offered; `aiSoon: []` renders them. */
const kept = (state, lang = 'en') => R.render(state, cat[lang], { ...cfg, loginUrl: '/api/login', aiSoon: [] });

const SOURCES = ['look', 'render', 'build', 'ideas', 'app', 'invite', 'pages', 'sky', 'project', 'make', 'finish', 'update', 'claude-steps', 'first-file', 'owner', 'plan', 'steps', 'change', 'office', 'office-file', 'new-app'].map((n) => source(`js/${n}.js`)).join('');

describe('catalogs', () => {
  test('en, cs and de have the same keys and the same {placeholders}; no empty text', () => {
    const keys = Object.keys(cat.en).sort();
    for (const l of LANGUAGES) {
      assert.deepEqual(Object.keys(cat[l]).sort(), keys, l);
      for (const k of keys) { assert.ok(cat[l][k].trim(), `${l}.${k} empty`); assert.equal(placeholders(cat[l][k]), placeholders(cat.en[k]), `${l}.${k}`); }
    }
  });
  test('the English catalog has no Czech letters (the cs one is the only place for them)', () => {
    for (const [k, v] of Object.entries(cat.en)) assert.doesNotMatch(v, /[ěščřžýáíéůúťďňĚŠČŘŽÝÁÍÉŮÚŤĎŇ]/, k);
  });
  test('every key the code asks for exists, and no key is left unused', () => {
    const asked = new Set(R.usedKeys(SOURCES).filter((k) => !k.endsWith('.'))); // `k.` = a prefix completed below
    for (const lit of (SOURCES).matchAll(/'([a-z]+(?:\.[A-Za-z0-9-]+)+)'|dict\.([a-z]+)\b/g)) { const k = lit[1] ?? lit[2]; if (k in cat.en) asked.add(k); } // any quoted catalog key / dict.<key> (other literals are not keys)
    for (const k of M.KINDS) { asked.add(`build.kind.${k}.title`); asked.add(`build.kind.${k}.text`); }
    for (const id of M.EXAMPLES) for (const part of ['title', 'description', 'firstWin']) asked.add(`build.example.${id}.${part}`); // T55 (#553): the keys are built from the id
    for (const a of M.AIS) { asked.add(`ai.${a}.title`); asked.add(`ai.${a}.text`); }
    for (const a of wiz('notoken').SOON_CHOICES) asked.add(`ai.${a}.title`); // T83a (#812): the card of Google has only a title
    for (const a of M.AIS) for (const part of ['title', 'lead', 'button', 'hint', 'failed']) if (a !== 'claude') asked.add(`ai.finish.${a}.${part}`); // T59a (#589): built from the provider
    for (const [q, values] of [['audience', M.AUDIENCES], ['devices', Object.keys(M.DEVICE_ANSWERS)], ['data', M.DATA_ANSWERS]]) for (const v of q !== 'data' ? ['label', ...values] : ['label', 'unsure', ...values]) asked.add(`build.${q}.${v}`);
    for (const p of wiz('notoken').NOTOKEN_PROVIDERS) for (const k of p.steps) asked.add(k); // T71d (#649): the steps come from the provider list
    for (const k of ['notoken.title', 'notoken.verify', 'notoken.advanced', 'notoken.copy', 'notoken.copied', 'notoken.copyFail', 'notoken.text.label', 'notoken.claude.app', 'notoken.claude.text', 'notoken.copilot.authorize', 'notoken.copilot.snippet', 'notoken.copilot.off', 'notoken.copilot.signin', 'notoken.copilot.denied', 'notoken.copilot.failed', 'notoken.copilot.popup', 'notoken.jules.title', 'notoken.jules.note']) asked.add(k);
    for (const k of ['notoken.copilot.allowed', 'notoken.copilot.return.title', ...wiz('notoken').COPILOT_RESULTS.map((r) => `notoken.copilot.return.${r}`)]) asked.add(k); // T71g: shown by notoken.js / built from the result
    for (const k of [...wiz('server').STEPS_YES, ...wiz('server').STEPS_NO, 'server.yes', 'server.no']) asked.add(k); // T69b1 (#670): the steps come from server.js, the choice keys are built from the answer
    for (const k of Object.keys(cat.en).filter((x) => x.startsWith('budget.'))) asked.add(k); // T69i (#716): shown by budget.js (steps chosen by the answer)
    for (const n of [1, 2, 3, 4]) for (const k of [`building.done.${n}`, `building.done.${n}.text`]) asked.add(k); // T100b: built from the number
    for (const n of wiz('finish').ADDRESS_STEPS) asked.add(`building.phone.${n}`); // CH43: built from the number
    for (const [, when] of wiz('finish').PLAN) asked.add(`building.done.${when}`);
    for (const k of [...['hint', 'step', 'move', 'sooner', 'later', 'out', 'add', 'add.button', 'full', 'back', 'send', 'order', 'mine', 'without'].map((x) => `blocks.${x}`), 'look', 'visit.go', 'yes', 'send', 'none', 'unsure', 'unsent', 'long', 'changed', 'failed', 'whoReads', 'copyFirst']) asked.add(`building.plan.${k}`); // T102b: buttons and sentences of plan.js
    for (const w of wiz('change').WHYS) asked.add(`building.change.trial.no.${w}`); // T271 (#1619): built from the reason of the project
    for (const n of [1, 2, 3, 4]) asked.add(`office.step${n}`); for (const n of [1, 2]) for (const k of ['', '.make']) asked.add(`office.key${n}${k}`); // T133: built from the number
    for (const k of Object.keys(cat.en).filter((x) => x.startsWith('help.'))) asked.add(k); // T136: help.js, the answers by their id (help.test.mjs)
    for (const k of Object.keys(cat.en).filter((x) => x.startsWith('links.'))) asked.add(k); // T283: connections.js builds them from the line and its state (connections.test.mjs)
    for (const n of [1, 2, 3]) asked.add(`project.account.${n}`);
    for (const s of ['idea', 'project', 'ai', 'built', 'plan', 'visit', 'steps']) for (const k of ['big', 'under']) asked.add(`sky.${s}.${k}`); // T100a: built from the place
    for (const k of Object.keys(cat.en).filter((x) => /^(?:set|apps|tab)\./.test(x))) asked.add(k); // 0.14.0: built from the part, the line and the state (settings.js, apps.js, side.js; settings.test.mjs)
    for (const c of ['shape', 'long']) asked.add(`err.field.${c}`);
    for (const s of [...wiz('api').STEP_IDS, 'ai']) asked.add(`building.step.${s}`);
    for (const k of ['check', 'stopped', 'slow']) asked.add(`building.trouble.${k}`); // claude-steps.js
    for (const s of ['pending', 'running', 'done', 'failed']) asked.add(`building.state.${s}`);
    for (const k of asked) assert.ok(k in cat.en, `missing key ${k}`);
    const unused = Object.keys(cat.en).filter((k) => !asked.has(k) && !/^(file|handover)\./.test(k)); // `file.*`: soubor.test.mjs, `handover.*`: predat.test.mjs
    assert.deepEqual(unused, [], 'unused keys');
  });
});

describe('screens', () => {
  test('every screen renders in every language without a missing text (a key shown instead of a text)', () => {
    const states = { project: signed({ screen: 'project' }), build: signed({ screen: 'build' }), ai: signed({ screen: 'ai' }), building: signed({ screen: 'building', progress: { steps: wiz('api').STEP_IDS.map((id) => ({ id, state: 'running' })), pulpitUrl: 'https://x.github.io/a/' } }) };
    for (const l of LANGUAGES) for (const [id, st] of Object.entries(states)) {
      const out = html({ ...st, lang: l }, l);
      assert.match(out, new RegExp(`id="screen-${id}"`));
      assert.doesNotMatch(out, />[a-z]+\.[a-zA-Z0-9.-]+</, `${l}/${id}: a key is shown instead of a text`);
    }
  });
  const primaries = (out) => [...out.matchAll(/<(?:a|button)[^>]*class="btn main[^>]*>/g)].map(([tag]) => (/ disabled/.test(tag) ? 'locked' : /data-action="([\w-]+)"/.exec(tag)?.[1] ?? 'link'));
  test('unsigned: one button that makes the project, and a plain sign-in beside it (T125); signed in: the login, the name field, and the old way with the two questions of GitHub', () => {
    const out = html({ ...signed({ screen: 'project' }), login: null });
    assert.deepEqual(primaries(out), ['make-project']);
    assert.match(out, /href="\/api\/login" data-action="login"/);
    assert.match(R.render({ ...signed({ screen: 'project' }), solo: false, returning: true, login: null }, cat.en, { ...cfg, loginUrl: '/api/login' }), /data-action="login" href="\/api\/login"/, 'who came back only signs in');
    assert.doesNotMatch(out, /data-field="repoName"/);
    const first = html(signed({ screen: 'project', project: { name: 'muj-obchod', lookup: null, waiting: false, byHand: true } }));
    assert.match(first, /jana/); assert.match(first, /github\.com\/new\?template_owner=teamwain&amp;template_name=teamwain-start&amp;owner=jana&amp;name=muj-obchod&amp;visibility=private/);
    assert.deepEqual(primaries(first), ['open-create']);
    for (const l of LANGUAGES) { // the project exists -> no "create" any more
      const done = html({ ...signed({ screen: 'project' }), lang: l }, l);
      assert.doesNotMatch(done, /github\.com\/new\?|data-action="open-create"/);
      assert.equal(done.match(/<li class="done"><span class="mark" aria-hidden="true">✓/g).length, 2, l);
    }
  });
  test('"Continue" on the project screen is there only when the repository exists and the app is installed', () => {
    assert.deepEqual(primaries(html(signed({ screen: 'project', project: { name: 'a', lookup: { exists: true, appInstalled: false, installUrl: 'https://github.com/apps/x' }, waiting: true } }))), ['open-install']);
    assert.deepEqual(primaries(html(signed({ screen: 'project' }))), ['next']);
  });
  const proj = (look, extra = {}) => signed({ screen: 'project', project: { ...M.initialState('en').project, name: 'muj-obchod', lookup: look, waiting: false, ...extra } });
  const INVISIBLE = { exists: false, fromTemplate: false, appInstalled: false, installUrl: 'https://api.example.test/api/install?target=1', scope: null, installationId: null, private: false };
  test('T43: the second question comes right after "Create the project" (waiting) even when the app cannot see it; it names the project to pick, and the first one is not ticked without proof', () => {
    assert.deepEqual(primaries(html(proj(INVISIBLE))), ['open-create'], 'before the click only the first one');
    for (const l of LANGUAGES) {
      const out = html({ ...proj(INVISIBLE, { waiting: true }), lang: l }, l);
      assert.deepEqual(primaries(out), ['open-install']); assert.match(out, /Only select repositories/); assert.match(out, /muj-obchod/);
      assert.doesNotMatch(out, /class="done"|✓/, `${l}: nobody has seen the project yet`);
      assert.match(out, /<a class="link"[^>]*data-action="open-create"/, `${l}: the way back to GitHub when it did not work out`);
      assert.doesNotMatch(out, />[a-z]+\.[a-zA-Z0-9.-]+</, l);
    }
    assert.doesNotMatch(/<a [^>]*data-action="open-install"[^>]*>/.exec(html(proj(INVISIBLE, { waiting: true })))[0], /target="_blank"/, 'same tab, like before');
  });
  test('T43: a visible repository is preselected on GitHub: no "pick" text', () => {
    const out = html(proj({ exists: true, fromTemplate: true, appInstalled: false, installUrl: 'https://api.example.test/api/install?target=1&repo=2', scope: null, installationId: null, private: false }));
    assert.match(out, /data-action="open-install"/); assert.doesNotMatch(out, /Only select repositories/);
  });
  test('T43, T125: an app that sees ALL repositories does not stop a person: the last page says how to narrow it (number only)', () => {
    for (const l of LANGUAGES) {
      const wide = (id) => ({ ...proj({ exists: true, fromTemplate: true, appInstalled: true, scope: 'all', installationId: id, installUrl: null, private: false }), lang: l });
      const out = html(wide(77), l);
      assert.deepEqual(primaries(out), ['next']); assert.doesNotMatch(out, /class="card failure" role="alert"|settings\/installations/);
      const last = (id) => html({ ...wide(id), screen: 'building', claudeOpened: 'muj-obchod', progress: { ...READY_FOR_CLAUDE, steps: READY_FOR_CLAUDE.steps.map((x) => ({ ...x, state: 'done' })) } }, l);
      assert.match(last(77), /href="https:\/\/github\.com\/settings\/installations\/77"/);
      assert.doesNotMatch(last('77; x'), /settings\/installations/, 'no link from a non-number');
    }
    assert.deepEqual(primaries(html(proj({ exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', installationId: 77 }))), ['next']);
  });
  test('T43: three failed checks in a row = a visible message with the reason and "Try again"; fewer = nothing yet; an expired sign-in = a link to sign in again, the name stays', () => {
    const none = html(proj(null, { failures: 2, reason: 'network' }));
    assert.doesNotMatch(none, /retry-lookup/);
    for (const l of LANGUAGES) {
      const out = html({ ...proj(null, { failures: 3, reason: 'HTTP 502' }), lang: l }, l);
      assert.match(out, /data-action="retry-lookup"/); assert.match(out, /HTTP 502/); assert.match(out, /role="alert"/);
      const exp = html({ ...proj(null, { expired: true }), lang: l }, l);
      assert.match(exp, /data-action="login" href="\/api\/login"/); assert.match(exp, /value="muj-obchod"/); assert.doesNotMatch(exp, /retry-lookup/);
    }
    assert.doesNotMatch(html(proj(null, { failures: 3, reason: '<img src=x onerror=1>' })), /<img/);
  });
  test('T43: a private repository gets the (non-blocking) warning about the app preview and the dashboard; a public one does not', () => {
    const priv = html(proj({ exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true }));
    assert.match(priv, /role="note"/); assert.match(priv, /free GitHub/); assert.match(priv, /data-action="next"/);
    const pub = html(proj({ exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: false }));
    assert.doesNotMatch(pub, /free GitHub/); assert.match(pub, /This project is public/);
  });
  test('T43: the glue never swallows a failed check, checks at once on focus / visibility, and the install card survives the return from GitHub', () => {
    const app = source('js/app.js');
    const poll = /function pollLookup\(\) \{[\s\S]*?\n  \}\n/.exec(app)[0];
    assert.doesNotMatch(poll, /retried by the next tick|\/\* [^*]*\*\/ \}\);/, 'no empty handler');
    assert.match(poll, /status === 401/); assert.match(poll, /LOOKUP_FAIL_LIMIT/); assert.match(poll, /checkReason/);
    assert.match(app, /addEventListener\('focus', function \(\) \{ kickLookup\(\);/); assert.match(app, /visibilitychange/); // T71g: the same handler also checks the Copilot status
    assert.match(app, /'retry-lookup'/);
    assert.match(app, /setTimeout\(paint, 0\)/, 'the click on the GitHub link finishes before the markup under it is replaced');
  });
  test('T50h (#896): the hours (two fields / any time) stand in Settings (0.14.0), the last step does not ask, and the link carries them and the browser time zone', () => {
    for (const l of LANGUAGES) {
      const page = (window, screen) => html({ ...signed({ screen, ai: { choice: 'claude', window }, progress: READY_FOR_CLAUDE }), lang: l, tz: 'America/New_York' }, l);
      const hoursAt = (window) => settingsPage({ ...signed({ ai: { choice: 'claude', window } }), lang: l, tz: 'America/New_York' }, cat[l], cfg), set = hoursAt('9-17'), last = page('9-17', 'building');
      assert.match(set, /<details class="help" id="set-hours"><summary[\s\S]*id="f-window-from"/); assert.doesNotMatch(last, /windowFrom|windowAlways|window-title/, l);
      assert.match(set, /<label for="f-window-from">[\s\S]*id="f-window-from" data-field="windowFrom"[^>]*>[\s\S]*value="9" selected/);
      assert.match(set, /<label for="f-window-to">[\s\S]*id="f-window-to" data-field="windowTo"[^>]*>[\s\S]*value="17" selected/);
      const msg = claudeMessageOf(last);
      assert.match(msg, /\b9\b.*\b17\b/, l); assert.ok(msg.includes('America/New_York'), l);
      const all = hoursAt('always');
      assert.match(all, /data-field="windowAlways" checked/); assert.doesNotMatch(all, /value="\d+" selected/);
      assert.ok(!claudeMessageOf(page('always', 'building')).includes('America/New_York'), `${l}: no hours, no zone in the round-the-clock message`);
    }
    const app = source('js/app.js');
    assert.match(app, /Intl\.DateTimeFormat\(\)\.resolvedOptions\(\)\.timeZone/, 'the zone comes from the browser');
    assert.match(app, /windowFrom: function/);
  });
  test('Claude opens by ONE link with the message written, and only once the project is installed', () => {
    for (const l of LANGUAGES) {
      const building = (install) => html({ ...signed({ screen: 'building', progress: { steps: READY_FOR_CLAUDE.steps.map((s) => (s.id === 'install' ? { ...s, state: install } : s)), pulpitUrl: '' } }), lang: l }, l);
      for (const state of ['pending', 'running', 'failed']) assert.doesNotMatch(building(state), /claude\.ai\/new/, `${l} ${state}`);
      assert.match(building('running'), /<button type="button" class="btn main" disabled aria-describedby="claude-wait">/, 'locked, whatever is clicked');
      assert.ok(building('running').includes(R.esc(cat[l]['building.claude.wait'])), `${l}: and says why`);
      assert.doesNotMatch(building('running') + building('done'), /integration-github/, 'Claude asks for GitHub by itself');
      const ready = building('done');
      assert.equal((ready.match(/href="https:\/\/claude\.ai\/new\?q=/g) ?? []).length, 1, l);
      assert.match(/<a [^>]*href="https:\/\/claude\.ai\/new\?q=[^>]*>/.exec(ready)[0], /target="_blank" rel="noopener noreferrer"/);
      for (const k of ['title', 'lead', 'apps']) assert.ok(ready.includes(R.esc(cat[l][`building.claude.${k}`])), `${l} ${k}`);
      const msg = claudeMessageOf(ready);
      assert.ok(msg.length <= 2000, `${l}: ${msg.length} characters`);
      for (const part of ['jana/muj-obchod', 'add_repo', 'push', 'teamwain-muj-obchod', json('core/models/current.json').claude.sonnet.name, 'hodinova.md']) assert.ok(msg.includes(part), `${l}: ${part}`);
      assert.doesNotMatch(msg, /\{[a-z]+\}/, 'every placeholder is filled');
      assert.doesNotMatch(ready, /apps\/claude\/installations|f-routineUrl|f-token|copy-routine|data-action="submit"/);
    }
  });
  test('mutation: Claude offered before the installation is done is caught', () => {
    const early = mutant('claude-steps', "s.id === 'install' && s.state === 'done'", "s.id === 'install'");
    const render = renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { 'claude-steps': early }) });
    const running = signed({ screen: 'building', progress: { steps: READY_FOR_CLAUDE.steps.map((s) => (s.id === 'install' ? { ...s, state: 'running' } : s)), pulpitUrl: '' } });
    assert.doesNotMatch(R.render(running, cat.en, cfg), /claude\.ai\/new/);
    assert.match(render.render(running, cat.en, cfg), /claude\.ai\/new/);
  });
  test('T50b: the message stays under 2 250 characters even for the longest owner and repository, in every language', () => {
    for (const l of LANGUAGES) {
      const msg = M.claudeMessage(cat[l]['ai.claude.message'], 'o'.repeat(39), 'r'.repeat(M.LIMITS.repo));
      assert.ok(msg.length > 0 && msg.length <= 2250, `${l}: ${msg.length}`);
      assert.ok(M.claudeLink(cfg.claudeUrl, msg), `${l}: the link is made`);
    }
  });
  test('T50b: without a valid name there is no link to an empty repository, only the locked button', () => {
    const out = html(signed({ screen: 'building', progress: READY_FOR_CLAUDE, project: { ...signed().project, name: '' } }));
    assert.doesNotMatch(out, /claude\.ai\/new/); assert.match(out, /<button type="button" class="btn main" disabled/);
  });
  test('T50b: the page does not wait for the secret step of an older project', () => {
    assert.match(source('js/app.js'), /M\.visibleSteps\(r\.steps\)/);
    const out = html({ ...signed({ screen: 'building' }), progress: { steps: wiz('api').STEP_IDS.map((id) => ({ id, state: id === 'secret' ? 'pending' : 'done' })), pulpitUrl: 'https://x.github.io/a/' } });
    assert.doesNotMatch(out, /AI connected/); assert.match(out, /Open your dashboard/, 'the dashboard link appears although the secret step never fills');
  });
  test('T80f: while `ai` waits the page says what to do and reopens Claude; after a long wait a calm help with GitHub and the project; connected = your part is done', () => {
    const steps = (ai) => ({ steps: ['repo', 'issue', 'install'].map((id) => ({ id, state: 'done' })).concat({ id: 'ai', state: ai }), pulpitUrl: 'https://x.github.io/a/' });
    const page = (ai, extra = {}) => html({ ...signed({ screen: 'building' }), claudeOpened: 'muj-obchod', progress: steps(ai), ...extra });
    const waiting = page('pending');
    assert.ok(waiting.includes(cat.en['building.claude.sent.title']) && waiting.includes(cat.en['building.ai.waiting']));
    assert.match(waiting, /href="https:\/\/claude\.ai\/new\?q=[^"]+"[^>]*>Open again<\/a>/);
    assert.doesNotMatch(waiting, /Look in Claude|card failure|integration-github|class="btn main/);
    const slow = page('pending', { aiSlow: true });
    assert.match(slow, /<h2>Look in Claude, it is probably waiting for your “yes”<\/h2>/); assert.equal(slow.split('btn main').length, 2, 'one button: Claude again'); assert.match(slow, /class="btn main"[^>]*data-action="open-claude"[^>]*>Open Claude again</); assert.match(slow, /integration-github/); assert.match(slow, /href="https:\/\/github\.com\/apps\/claude\/installations\/new"[^>]*>Allow the project for Claude</); assert.ok(slow.includes('add the project muj-obchod'), 'CH52: Claude sees only the projects picked before'); assert.match(slow, /Open your dashboard/, 'an older project without the mark is not blocked');
    const done = page('done', { aiSlow: true });
    assert.doesNotMatch(done, /href="https:\/\/claude\.ai/);
    assert.ok(done.includes(cat.en['building.done.title'])); assert.match(done, /\/issues\/new\?template=new-idea\.yml"[^>]*>Add another idea<\/a>/); assert.match(done, /Open your dashboard/);
    assert.doesNotMatch(done, /Open again|Look in Claude/);
    const over = page('pending', { aiExpired: true, aiSlow: true, issueUrl: 'https://github.com/jana/muj-obchod/issues/1' });
    assert.match(over, /This page will not update any more\. If you sent the message in Claude/); assert.match(over, />Open Claude again<\/a>/, 'who never sent the message can still do it'); assert.match(over, /href="https:\/\/github\.com\/jana\/muj-obchod\/issues\/1"[^>]*>Look on GitHub<\/a>/);
    assert.doesNotMatch(over, /Look in Claude|role="alert"/);
    for (const [l, only] of [['cs', 'jen ji upravte a druhou nezakládejte'], ['en', 'do not create a second one'], ['de', 'keine zweite anlegen']]) assert.ok(cat[l]['ai.claude.message'].includes(only), `${l}: no second task`);
    assert.equal(M.ideaUrl('bad owner', 'x'), '');
  });
  test('T43: the template READMEs no longer say a private repository is fine', () => {
    for (const l of LANGUAGES) {
      const md = readFileSync(join(WIZ, '..', 'templates/template-repo', `README.${l}.md`), 'utf8');
      assert.doesNotMatch(md, /private is fine|soukromé je v pořádku|privat ist in Ordnung/);
      assert.match(md, /GitHub/);
    }
    assert.match(readFileSync(join(WIZ, '..', 'templates/template-repo/README.en.md'), 'utf8'), /The dashboard and an address on GitHub itself need a paid plan/);
  });
  test('the recommended card is the web; every provider has its own finish button (T59a, #589)', () => {
    const b = settingsPage(signed(), cat.en, cfg);
    assert.match(b, /value="web" checked/);
    assert.match(b, /Recommended/);
    const g = kept(signed({ screen: 'ai', ai: { choice: 'chatgpt' } }));
    assert.doesNotMatch(g, /Coming soon/); assert.doesNotMatch(g, /tree\/chatgpt/); assert.doesNotMatch(g, /data-action="finish-claude"/);
    assert.match(g, /<a [^>]*href="https:\/\/github\.com\/[^"/]+\/[^"/]+\/actions\/workflows\/codex-login\.yml"[^>]*data-action="finish-provider"[^>]*>Finish with ChatGPT<\/a>/);
  });
  test('values from the state are escaped; a link that is not plain https is not rendered as a link', () => {
    const evil = '"><img src=x onerror=alert(1)>';
    const out = settingsPage(signed({ build: { name: evil, kind: 'web', description: evil, firstWin: evil } }));
    assert.doesNotMatch(out, /<img/);
    const link = html(signed({ screen: 'building', progress: { steps: [], pulpitUrl: 'javascript:alert(1)' } }));
    assert.doesNotMatch(link, /javascript:/);
  });
  test('no inline style in any screen (CSP)', () => {
    assert.doesNotMatch(source('js/render.js'), /style="/);
  });
  test('every field has a label and the groups of cards are real radio buttons (keyboard, screen reader)', () => {
    for (const id of ['build', 'project', 'ai']) {
      const out = html(signed({ screen: id }));
      for (const m of out.matchAll(/<(?:input|textarea|select) id="(f-[A-Za-z]+)"/g)) assert.match(out, new RegExp(`<label for="${m[1]}"`), `${id}: ${m[1]}`);
    }
    assert.match(html(signed({ screen: 'ai' })), /type="radio" name="ai"/);
  });
});

describe('T50b: no secret travels through the page any more', () => {
  test('no field for the address of the routine or the starting code, no worker call to store it, nothing of it in the draft', () => {
    for (const choice of ['claude', 'chatgpt']) assert.doesNotMatch(html(signed({ screen: 'ai', ai: { choice } })), /type="password"|f-token|f-routineUrl/);
    const app = source('js/app.js');
    assert.doesNotMatch(app, /console\.(log|info|warn|error|debug)/);
    assert.doesNotMatch(app, /putSecret|routineUrl|data-field="token"/);
    for (const f of ['js/app.js', 'js/api.js', 'js/render.js', 'js/build.js', 'js/model.js', 'js/advisor.js']) assert.doesNotMatch(source(f), /location\.(href|search)\s*=|document\.cookie/, f);
    assert.doesNotMatch(/function toDraft\(state\) \{[\s\S]*?\n  \}/.exec(source('js/draft.js'))[0], /token|advisor|routine/i, 'the draft holds neither a code nor the advisor block');
  });
});

describe('T50b: build screen questions and the loader', () => {
  test('three questions as radio buttons with the picked one checked; the draft remembers valid answers only', () => {
    const out = settingsPage(signed({ build: { ...M.initialState('en').build, audience: 'family', devices: 'phone', data: 'shared' } }), cat.en, cfg);
    for (const v of ['audience-family', 'devices-phone', 'data-shared']) assert.match(out, new RegExp(`id="f-${v}"[^>]* checked>`));
    assert.doesNotMatch(out, /<select(?![^>]*data-field="(?:window|lang))/);
    const d = wiz('build').fromDraft({ audience: 'x', devices: '__proto__', data: 'x', kind: 'x' });
    assert.deepEqual([d.audience, d.devices, d.data, d.kind], ['', 'both', '', 'web']);
  });
  test('the page has a skeleton inside <main> until the first paint (no empty white flash), styled by classes only (CSP), announced to screen readers in all three languages', () => {
    const main = /<main id="app">([\s\S]*?)<\/main>/.exec(source('index.html'))[1];
    assert.match(main, /class="skeleton" role="status" aria-busy="true"/); assert.match(main, /Loading… \/ Načítám… \/ Lädt…/); assert.doesNotMatch(main, /style=|<script/);
    assert.match(source('app.css'), /\.skeleton|\.sk \{/); assert.match(source('app.css'), /prefers-reduced-motion: no-preference/);
    assert.match(source('js/app.js'), /root\.innerHTML = R\.render/, 'the first paint replaces the skeleton');
  });
});

describe('static files', () => {
  const html0 = source('index.html');
  test('CSP: self only, no inline script or style, no third-party address anywhere in the page files', () => {
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html0)[1];
    assert.match(csp, /^default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' https:\/\/api\.github\.com;/);
    assert.doesNotMatch(csp, /unsafe-|\*/);
    assert.doesNotMatch(html0, /<script(?![^>]*\ssrc=)[^>]*>|\son[a-z]+=|style=/i);
    for (const f of ['index.html', 'app.css', ...readdirSync(join(WIZ, 'js')).map((n) => `js/${n}`)]) assert.doesNotMatch(source(f).replace(/https:\/\/(www\.w3\.org)/g, ''), /(?:src|href)=["']https?:\/\/|url\(\s*["']?https?:|@import\s+url\(\s*["']?https?:|\bimport\s*\(\s*["']https?:/i, f);
    assert.match(html0, /<html lang="en" data-theme="light">/); assert.match(html0, /name="viewport"/);
  });
  test('the site: page, catalogs and the three files of the EXISTING parser; the backend origin goes into connect-src; a path or http origin is refused', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wiz-'));
    const names = stageWizard(dir);
    for (const f of ['index.html', 'app.css', 'config.json', 'js/app.js', 'js/model.js', 'js/notoken.js', 'js/server.js', 'js/budget.js', 'js/build.js', 'js/render.js', 'js/api.js', 'js/advisor.js', ...LANGUAGES.map((l) => `locales/${l}/wizard.json`), 'vendor/profiles/advisor-result.mjs', 'vendor/profiles/catalog.mjs', 'vendor/profiles/select.mjs']) assert.ok(names.includes(f) && existsSync(join(dir, f)), f);
    assert.ok(!names.includes('package.json'));
    assert.equal(readFileSync(join(dir, 'vendor/profiles/advisor-result.mjs'), 'utf8'), readFileSync(join(WIZ, '..', 'core/profiles/advisor-result.mjs'), 'utf8'), 'the parser is copied unchanged');
    assert.equal(backendOrigin(''), ''); assert.equal(backendOrigin('https://api.example.com'), 'https://api.example.com');
    for (const bad of ['http://api.example.com', 'https://api.example.com/x', 'https://u:p@api.example.com', 'https://api.example.com?x=1']) assert.throws(() => backendOrigin(bad), bad);
    assert.ok(siteFiles().length >= 17);
    assert.ok(!names.some((n) => n.startsWith('advisor/')), 'the page reads no advisor brief (T85a)');
  });
  test('T50e (#533): the stage makes no `routine/prompt.*.md` any more (nothing reads it); the site is the copied files and the page for a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'wiz-'));
    const names = stageWizard(dir);
    assert.deepEqual(names.filter((n) => n.startsWith('routine/')), []);
    assert.equal(existsSync(join(dir, 'routine')), false);
    const pages = Object.keys(generatedFiles());
    assert.deepEqual(pages.filter((n) => !/^soubor(-[a-zA-Z-]+)?\.html$/.test(n)), ['vendor/topics.mjs'], 'only the page for a file is made (T73e), one for each language (T89g), and the words of sensitive topics (T100e)');
    assert.equal(names.length, siteFiles().length + pages.length, 'every other staged file comes from siteFiles()');
    assert.equal(stageModule.routinePrompt, undefined, 'the function is gone');
  });
  test('the page no longer copies a routine prompt (the Claude message carries the task)', () => {
    assert.doesNotMatch(source('js/app.js'), /routine\/prompt\./);
    assert.doesNotMatch(R.render(signed({ screen: 'ai' }), cat.en, cfg), /copy-routine/);
  });
  test('the install link leaves in the SAME tab (the draft and the session live in this tab; the OAuth return comes back to it), the repository link opens a new one', () => {
    const st = signed({ screen: 'project', project: { name: 'a', lookup: { exists: true, appInstalled: false, installUrl: 'https://api.example.test/api/install?target=1&repo=2' }, waiting: false } });
    const html = R.render(st, cat.en, cfg);
    const install = /<a [^>]*data-action="open-install"[^>]*>/.exec(html)[0];
    assert.doesNotMatch(install, /target="_blank"/);
    assert.match(/<a [^>]*data-action="open-create"[^>]*>/.exec(R.render(signed({ screen: 'project', project: { name: 'a', lookup: null, waiting: false, byHand: true } }), cat.en, cfg))[0], /target="_blank"/);
  });
  test('an unknown state of a step (an older or newer backend) is shown as waiting, never as a missing text', () => {
    const html = R.render({ ...signed({ screen: 'building', ai: { choice: 'copilot', window: 'day' } }), progress: { steps: [{ id: 'repo', state: 'weird' }], pulpitUrl: '' } }, cat.en, cfg);
    assert.match(html, /<li class="pending"><span>Project checked<\/span><b>waiting<\/b>/);
  });
});

describe('T50e (#533): the safety net of "Finish with Claude"', () => {
  test('without a problem there is no retry button; after a failed start (the app is not installed, ...) the page says what to do and offers to try again WITHOUT a second tab', () => {
    assert.doesNotMatch(html(signed({ screen: 'building' })), /retry-finish/);
    for (const lang of LANGUAGES) for (const problem of ['err.noApp', 'err.network', 'err.notReady']) {
      const out = html(signed({ screen: 'building', problem }), lang);
      assert.match(out, /<button type="button" class="btn main" data-action="retry-finish">/, `${lang} ${problem}`);
      assert.ok(out.includes(cat[lang]['ai.finish.failed'].replace(/&/g, '&amp;')), `${lang} ${problem}: the instruction`);
      assert.ok(out.includes(cat[lang][problem]), `${lang} ${problem}: the reason stays above`);
      assert.deepEqual([...out.matchAll(/class="btn main/g)].length, 1, 'one button, not two for the same thing');
      assert.doesNotMatch(out.match(/<button[^>]*retry-finish[^>]*>/)[0], /target=/, 'a button never opens a tab');
    }
  });
  test('the page glue starts the same installation again on the retry button', () => {
    assert.match(source('js/app.js'), /'retry-finish': startInstall/);
  });
  test('ChatGPT and Copilot get the same safety net (T59a, #589): the retry button and their own instruction', () => {
    for (const choice of ['chatgpt', 'copilot']) for (const lang of LANGUAGES) {
      const out = kept(signed({ screen: 'ai', ai: { choice }, problem: 'err.network' }), lang);
      assert.match(out, /<button type="button" class="btn main" data-action="retry-finish">/, `${choice} ${lang}`);
      assert.ok(out.includes(cat[lang][`ai.finish.${choice}.failed`]), `${choice} ${lang}`);
    }
  });
});

describe('T59a (#589): "Finish with ChatGPT / Copilot" next to "Finish with Claude"', () => {
  const buttons = {
    chatgpt: { re: /^https:\/\/github\.com\/jana\/muj-obchod\/actions\/workflows\/codex-login\.yml$/, text: { en: 'Finish with ChatGPT', cs: 'Dokončit s ChatGPT', de: 'Mit ChatGPT abschließen' }, action: 'finish-provider' },
    copilot: { re: /^https:\/\/github\.com\/jana\/muj-obchod\/settings\/copilot\/coding_agent$/, text: { en: 'Finish with Copilot', cs: 'Dokončit s Copilotem', de: 'Mit Copilot abschließen' }, action: 'finish-provider' } };
  test('ChatGPT and Copilot have exactly one finish button, as a real link that opens a new tab, with the text in cs / en / de; Claude is not among them (its link comes after the installation)', () => {
    for (const [choice, b] of Object.entries(buttons)) for (const lang of LANGUAGES) {
      const out = kept(signed({ screen: 'ai', ai: { choice, window: 'day' } }), lang);
      const links = [...out.matchAll(/<a class="btn main finish" href="([^"]+)"([^>]*)>([^<]+)<\/a>/g)];
      assert.equal(links.length, 1, `${choice} ${lang}`);
      assert.match(links[0][1].replace(/&amp;/g, '&'), b.re, `${choice} ${lang}`);
      assert.match(links[0][2], /target="_blank"/); assert.match(links[0][2], new RegExp(`data-action="${b.action}"`));
      assert.equal(links[0][3], b.text[lang]);
    }
  });
  test('with nothing "coming soon" the choice offers all three providers', () => {
    const out = kept(signed({ screen: 'ai' }));
    for (const v of ['claude', 'chatgpt', 'copilot']) assert.match(out, new RegExp(`name="ai" data-field="aiChoice" value="${v}"`));
    for (const lang of LANGUAGES) assert.doesNotMatch(JSON.stringify(cat[lang]), /ai\.chatgpt\.(soon|branch)/);
  });
  test('no token is typed or pasted here, and the Claude-only schedule choice stays on the Claude path', () => {
    for (const choice of ['chatgpt', 'copilot']) {
      const out = kept(signed({ screen: 'ai', ai: { choice } }));
      assert.doesNotMatch(out, /type="password"|type="text"|<textarea(?![^>]*readonly)|windowFrom|windowAlways/);
    }
    assert.match(settingsPage(signed(), cat.en, cfg), /windowFrom[\s\S]*windowAlways/);
  });
  test('without a valid login / repository name there is no link, only a disabled button', () => {
    const out = kept({ ...signed({ screen: 'ai', ai: { choice: 'copilot' } }), login: null });
    assert.doesNotMatch(out, /finish-provider/); assert.match(out, /<button type="button" class="btn main finish" disabled>Finish with Copilot<\/button>/);
  });
  test('the page glue starts the installation at the same click for the new buttons too', () => {
    assert.match(source('js/app.js'), /'finish-provider': startInstall/);
  });
});
