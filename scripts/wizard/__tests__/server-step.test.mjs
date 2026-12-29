// T69b1 (#670): the "Do you have a server?" step of the wizard: the generated command, placeholders only, labels pinned to the installer, catalogs, rendering.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { DEFAULTS, validateOptions } from '#core/server/simple-runner.mjs';
import { main } from '../../../bin/commands/server.mjs';
import { wiz, mutant, json, source } from './helpers.mjs';

const SV = wiz('server');
const M = wiz('model');
const R = wiz('render');
const BG = wiz('budget');
const cat = Object.fromEntries(LANGUAGES.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const signed = (hasServer) => ({ ...M.initialState('en'), screen: 'ai', login: 'jana', hasServer, project: { name: 'muj-obchod', lookup: {}, waiting: false } });
const html = (st, lang = 'en') => R.render({ ...st, lang }, cat[lang], { loginUrl: '/api/login', claudeUrl: 'https://claude.ai/new' });
const HEX64 = 'a'.repeat(64);
const checkRepoGuard = (mod) => { for (const bad of ['o/r;rm', '../x', 'a b', 'a/b/c', '', undefined]) assert.equal(mod.serverPlan({ repo: bad, hasServer: true }).command, '', String(bad)); };
const checkVersion = (mod) => assert.equal(mod.RUNNER_VERSION, DEFAULTS.runnerVersion);
const checkBothHashes = (mod) => { const c = mod.serverPlan({ repo: 'o/r', hasServer: true }).command; assert.match(c, /--runner-sha256-x64 HASH_X64/); assert.match(c, /--runner-sha256-arm64 HASH_ARM64/); };

describe('serverPlan', () => {
  test('yes: the command names the repo, both hash placeholders and the output file; no real hash or token', () => {
    const p = SV.serverPlan({ repo: 'o/r', hasServer: true, lang: 'cs' });
    assert.match(p.command, /^npx github:teamwain\/teamwain server script --repo o\/r /);
    assert.match(p.command, /--runner-sha256-x64 HASH_X64 --runner-sha256-arm64 HASH_ARM64 --out runner\.sh$/);
    assert.doesNotMatch(p.command, /[0-9a-f]{40}|ghp_|token/i);
    assert.deepEqual(p.steps, SV.STEPS_YES);
    assert.deepEqual(JSON.parse(p.ciRunsOn), ['self-hosted', DEFAULTS.label]);
    const ci = source('../.github/workflows/ci.yml').split('\n').find((l) => l.trim().startsWith('runs-on:'));
    assert.equal(p.runsOnLine, ci.trim(), 'runsOnLine is exactly the runs-on line of this repo ci.yml');
  });
  test('no: one step, no command; not answered: nothing', () => {
    const p = SV.serverPlan({ repo: 'o/r', hasServer: false });
    assert.deepEqual(p.steps, SV.STEPS_NO); assert.equal(p.command, ''); assert.equal(p.releaseUrl, '');
    assert.deepEqual(SV.serverPlan({ repo: 'o/r' }).steps, []);
    assert.deepEqual(SV.serverPlan().steps, []);
  });
  test('an invalid repo gives no command (the mutant without the check is caught)', () => {
    checkRepoGuard(SV);
    const m = mutant('server', 'REPO_RE.test(o.repo)', 'true');
    assert.throws(() => checkRepoGuard(m), assert.AssertionError);
  });
  test('the label and the runner version equal the installer; the release link carries the version', () => {
    assert.equal(SV.LABEL, DEFAULTS.label);
    checkVersion(SV);
    assert.ok(SV.serverPlan({ hasServer: true }).releaseUrl.includes(`/tag/v${DEFAULTS.runnerVersion}`));
    assert.throws(() => checkVersion(mutant('server', "RUNNER_VERSION = '2.339.0'", "RUNNER_VERSION = '1.0.0'")), assert.AssertionError);
  });
  test('after the placeholders are replaced by 64 hex characters the command is accepted by `teamwain server script` (exit 0)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'srv-'));
    const cmd = SV.serverPlan({ repo: 'o/r', hasServer: true }).command.replace('HASH_X64', HEX64).replace('HASH_ARM64', 'b'.repeat(64)).replace('runner.sh', join(dir, 'runner.sh'));
    const argv = cmd.split(' ').slice(3); // drop `npx github:teamwain/teamwain server`
    const out = [];
    assert.equal(await main(argv, { write: (s) => out.push(s) }), 0, out.join('\n'));
    assert.deepEqual(validateOptions({ repo: 'o/r', sha256: { x64: HEX64, arm64: HEX64 } }).errors, []);
  });
  test('the command carries both architectures (the mutant without arm64 is caught)', () => {
    checkBothHashes(SV);
    const m = mutant('server', " + ' --runner-sha256-arm64 ' + HASH_ARM64", '');
    assert.throws(() => checkBothHashes(m), assert.AssertionError);
  });
  test('the page code stores and fetches nothing', () => {
    assert.doesNotMatch(source('js/server.js'), /fetch\(|localStorage|sessionStorage|XMLHttpRequest/);
  });
});

describe('texts and rendering', () => {
  test('every server.* key exists, non-empty, in en, cs and de, with the same set', () => {
    const keys = (l) => Object.keys(cat[l]).filter((k) => k.startsWith('server.')).sort();
    for (const l of LANGUAGES) { assert.deepEqual(keys(l), keys('en'), l); for (const k of [...SV.STEPS_YES, ...SV.STEPS_NO]) assert.ok(cat[l][k]?.trim(), `${l}.${k}`); }
  });
  test('yes: a readonly textarea with the command and a Copy button; no: neither; not answered: neither', () => {
    for (const l of LANGUAGES) {
      const yes = html(signed('yes'), l);
      assert.match(yes, /<textarea id="server-command" [^>]*readonly[^>]*>npx github:teamwain\/teamwain server script --repo jana\/muj-obchod /);
      assert.match(yes, /data-action="copy-server-command"/);
      assert.match(yes, /https:\/\/github\.com\/actions\/runner\/releases\/tag\/v/);
      for (const st of [signed('no'), signed(undefined)]) { const out = html(st, l); assert.doesNotMatch(out, /server-command|copy-server-command/); }
      assert.doesNotMatch(yes, />[a-z]+\.[a-zA-Z0-9.-]+</, `${l}: a key is shown instead of a text`);
    }
  });
  test('an invalid repository name shows the steps but no textarea', () => {
    const st = { ...signed('yes'), project: { name: 'x;rm', lookup: {}, waiting: false } };
    const out = html(st);
    assert.doesNotMatch(out, /server-command/);
    assert.match(out, /CI_RUNS_ON/);
  });
  test('no language tells to change runners.* or run sync (the mutant that brings runners.gate back is caught)', () => {
    const check = (c) => { for (const l of LANGUAGES) for (const k of Object.keys(c[l]).filter((x) => x.startsWith('server.'))) assert.doesNotMatch(c[l][k], /runners\.[a-z*]| sync\b/, `${l}.${k}`); };
    check(cat);
    const bad = structuredClone(cat); bad.en['server.yes.step5'] += ' runners.gate';
    assert.throws(() => check(bad), assert.AssertionError);
  });
});

// T69b2b: the "Get registration token" button of the server step.
describe('runner registration token', () => {
  const err = (status) => Object.assign(new Error('x'), { status });
  const FAKE = 'AFAKE-REG-TOKEN-0123';
  const withToken = (st) => ({ ...st, runnerToken: { kind: 'token', token: FAKE, expiresAt: '2026-12-19T15:30:00Z' } });
  const checkMap = (mod) => {
    assert.deepEqual(mod.runnerTokenView({ token: FAKE, expiresAt: '2026-12-19T15:30:00Z' }), { kind: 'token', token: FAKE, expiresAt: '2026-12-19T15:30:00Z' });
    for (const [status, reason] of [[404, 'off'], [409, 'app-permission'], [403, 'forbidden'], [500, 'error']]) assert.deepEqual(mod.runnerTokenView(err(status)), { kind: 'manual', reason }, String(status));
    assert.deepEqual(mod.runnerTokenView(new Error('network')), { kind: 'manual', reason: 'error' });
    assert.deepEqual(mod.runnerTokenView(null), { kind: 'manual', reason: 'error' });
    assert.deepEqual(mod.runnerTokenView({}), { kind: 'manual', reason: 'error' }, 'a 200 without a token is not a token');
  };
  test('runnerTokenView maps the answers (the mutant mapping 409 to a token is caught)', () => {
    checkMap(SV);
    assert.throws(() => checkMap(mutant('server', "409: 'app-permission'", "409: 'token'")), assert.AssertionError);
    assert.match(SV.expiryTime('2026-12-19T15:30:00Z'), /^\d\d:\d\d$/);
    assert.equal(SV.expiryTime('nonsense'), ''); assert.equal(SV.expiryTime(''), '');
  });
  test('the button is shown with a known repository and not without it (the mutant showing it always is caught)', () => {
    const check = (render) => {
      assert.match(render(signed('yes')), /data-action="get-runner-token"/);
      assert.doesNotMatch(render({ ...signed('yes'), project: { name: '', lookup: {}, waiting: false } }), /get-runner-token/);
      assert.doesNotMatch(render(signed('no')), /get-runner-token/);
      assert.doesNotMatch(render(signed(undefined)), /get-runner-token/);
    };
    check((st) => html(st));
    const m = mutant('render', "    if (!repo) return '';\n    var v = state.runnerToken;", '    var v = state.runnerToken;', { './model': M, './notoken': wiz('notoken'), './server': SV, model: M, notoken: wiz('notoken'), server: SV, budget: BG, build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') });
    assert.throws(() => check((st) => m.render({ ...st, lang: 'en' }, cat.en, {})), assert.AssertionError);
  });
  test('a token is shown readonly with Copy and the expiry; a manual result shows the reason and keeps the manual step', () => {
    for (const l of LANGUAGES) {
      const ok = html(withToken(signed('yes')), l);
      assert.match(ok, /<input id="runner-token" [^>]*readonly[^>]*value="AFAKE-REG-TOKEN-0123"/);
      assert.match(ok, /data-action="copy-runner-token"/);
      assert.doesNotMatch(ok, /\{time\}/);
      for (const reason of ['off', 'app-permission', 'forbidden', 'error']) {
        const out = html({ ...signed('yes'), runnerToken: { kind: 'manual', reason } }, l);
        assert.ok(out.includes(cat[l][`server.token.manual.${reason}`].replace(/'/g, '&#39;')) || out.includes(cat[l][`server.token.manual.${reason}`]), `${l} ${reason}`);
        assert.doesNotMatch(out, /id="runner-token"|copy-runner-token/);
        assert.ok(out.includes(cat[l]['server.yes.step3'].slice(0, 20)), 'the manual step stays');
      }
      assert.doesNotMatch(ok, />[a-z]+\.[a-zA-Z0-9.-]+</, `${l}: a key is shown instead of a text`);
    }
  });
  test('server.token.* keys exist in all three catalogs with the same placeholders', () => {
    const keys = Object.keys(cat.en).filter((k) => k.startsWith('server.token.')).sort();
    assert.ok(keys.length >= 9);
    for (const l of LANGUAGES) assert.deepEqual(Object.keys(cat[l]).filter((k) => k.startsWith('server.token.')).sort(), keys, l);
  });
  // Runs the REAL requestRunnerToken with a fake api and spies on every place a token must never reach.
  const flow = async (mod, after) => {
    const calls = [];
    const spy = (n) => ({ getItem: (...a) => calls.push([n, 'get', ...a]), setItem: (...a) => calls.push([n, 'set', ...a]), removeItem: (...a) => calls.push([n, 'rm', ...a]) });
    const saved = { sessionStorage: globalThis.sessionStorage, localStorage: globalThis.localStorage, location: globalThis.location, history: globalThis.history };
    const logged = []; const con = {};
    for (const k of ['log', 'info', 'warn', 'error', 'debug']) { con[k] = console[k]; console[k] = (...a) => logged.push(a); }
    Object.assign(globalThis, { sessionStorage: spy('session'), localStorage: spy('local'), location: { href: 'https://x/#', hash: '' }, history: { replaceState: (...a) => calls.push(['history', ...a]) } });
    try {
      let release; const api = { runnerToken: () => new Promise((res) => { release = () => res({ token: FAKE, expiresAt: '2026-12-19T15:30:00Z' }); }) };
      const state = { ...M.initialState('en'), login: 'jana', project: { name: 'muj-obchod' } };
      mod.requestRunnerToken(state, api, 'jana/muj-obchod', () => {});
      await after(state, release, mod);
      return { state, calls, logged, href: globalThis.location.href };
    } finally { Object.assign(globalThis, saved); Object.assign(console, con); }
  };
  const checkNoLeak = async (mod) => {
    const r = await flow(mod, async (state, release) => { release(); await new Promise((res) => setImmediate(res)); });
    assert.equal(r.state.runnerToken.token, FAKE, 'the token is held in memory');
    assert.deepEqual(r.calls, [], 'no storage / history call');
    assert.deepEqual(r.logged, [], 'nothing logged');
    assert.doesNotMatch(r.href, /AFAKE/);
    // the saved draft is built by toDraft in draft.js from named fields only; it must not name the token
    assert.doesNotMatch(/function toDraft\(state\) \{[\s\S]*?\n  \}/.exec(source('js/draft.js'))[0], /runner/i);
  };
  test('the token never reaches the URL, a storage, the console or the saved draft (the mutant writing it to sessionStorage is caught)', async () => {
    await checkNoLeak(SV);
    const bad = mutant('server', 'state.runnerBusy = false; state.runnerToken = runnerTokenView(r);', "state.runnerBusy = false; state.runnerToken = runnerTokenView(r); sessionStorage.setItem('t', r.token);");
    await assert.rejects(() => checkNoLeak(bad), assert.AssertionError);
    assert.match(source('js/app.js'), /SV\.dropRunnerToken\(state\); \/\/ T69b2b/, 'dropped when the step is left');
  });
  test('a late answer after the step was left (go) or "have a server" switched is dropped (the mutant without the request number is caught)', async () => {
    const check = async (mod) => {
      for (const leave of [(st) => mod.dropRunnerToken(st), (st) => { st.hasServer = 'no'; mod.dropRunnerToken(st); }]) {
        const r = await flow(mod, async (state, release) => { leave(state); release(); await new Promise((res) => setImmediate(res)); });
        assert.equal(r.state.runnerToken, null, 'the old answer is discarded');
        assert.equal(r.state.runnerBusy, false);
      }
    };
    await check(SV);
    await assert.rejects(() => check(mutant('server', 'if (state.runnerReq !== id) return;', '')), assert.AssertionError);
    const app = source('js/app.js');
    assert.match(app, /function go\(screen\) \{[\s\S]*?SV\.dropRunnerToken\(state\)/);
    assert.match(app, /hasServer: function[^\n]*SV\.dropRunnerToken\(state\)/);
  });
  test('the button is shown only for a valid repository name (the mutant ignoring the check is caught)', () => {
    const check = (render) => {
      assert.match(render(signed('yes')), /get-runner-token/);
      for (const name of ['bad name!', '../x', 'a/b']) assert.doesNotMatch(render({ ...signed('yes'), project: { name, lookup: {}, waiting: false } }), /get-runner-token/, name);
    };
    check((st) => html(st));
    const m = mutant('render', "runnerToken(state, tr, plan.command ? repo : '')", 'runnerToken(state, tr, repo)', { './model': M, './notoken': wiz('notoken'), './server': SV, model: M, notoken: wiz('notoken'), server: SV, budget: BG, build: wiz('build'), 'claude-steps': wiz('claude-steps'), invite: wiz('invite') });
    assert.throws(() => check((st) => m.render({ ...st, lang: 'en' }, cat.en, {})), assert.AssertionError);
  });
});
