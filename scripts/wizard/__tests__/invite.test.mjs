// T92p (#1044): the way into the wizard by an invitation, without a browser: the fragment, who is let in (also against the REAL Worker), the gate, the four steps. In a browser: invite-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, mutant, ROOT, source, wiz } from './helpers.mjs';
import { createApp } from '../../../worker/src/app.mjs';
import { harness, LOGIN, ORIGIN, signIn, USER_ID } from './worker-harness.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { START_DOMAIN } from '../../../deploy/start/headers.mjs';

const IV = wiz('invite'), M = wiz('model'), R = wiz('render'), A = wiz('api'), B = wiz('build');
const LANGS = ['en', 'cs', 'de'], cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const CODE = randomBytes(32).toString('base64url');
const FLAG = { login: 'jana', invited: true };

/** A tab: its address and its memory. `blocked` = the browser allows no storage. */
function tab(hash = '', { blocked = false } = {}) {
  const kept = new Map(), win = { location: { hash, pathname: '/', search: '' }, urls: [] };
  win.history = { replaceState: (s, t, url) => { win.urls.push(url); win.location.hash = ''; } };
  if (blocked) Object.defineProperty(win, 'sessionStorage', { get() { throw new Error('SecurityError'); } });
  else win.sessionStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v), removeItem: (k) => kept.delete(k) };
  Object.defineProperty(win, 'localStorage', { get() { throw new Error('never localStorage'); } });
  return Object.assign(win, { kept });
}
const arrived = (code = CODE, o) => { const w = tab(`#i=${code}`, o); assert.ok(IV.take(w)); return w; };
const fail = (status, code) => async () => { throw Object.assign(new Error('x'), { status, code }); };

describe('what came behind #', () => {
  test('the code and the idea leave the address and stay in the memory of the tab, also where the storage is blocked', () => {
    for (const blocked of [false, true]) {
      const w = tab(`#i=${CODE}&idea=${encodeURIComponent('Plán & dovolených #1')}`, { blocked });
      assert.equal(IV.take(w), true);
      assert.deepEqual(w.urls, ['/']);
      assert.deepEqual(IV.read(w), { i: CODE, idea: 'Plán & dovolených #1' });
    }
  });
  test('the return from GitHub and any other fragment are not touched; an idea alone does not lose the code that is waiting', () => {
    for (const hash of ['', '#code=abc', '#signin=denied', '#copilot=ok', '#app']) { const w = tab(hash); assert.equal(IV.take(w), false); assert.deepEqual(w.urls, []); }
    const w = arrived(); w.location.hash = '#idea=x'; IV.take(w);
    assert.equal(IV.read(w).i, CODE);
  });
  test('it is the first file the page loads', () => {
    assert.equal(/<(?:script|link)[^>]*>/.exec(source('index.html'))[0], '<script src="js/invite.js">');
  });
  test('the idea becomes the description, but never over the words the person already wrote; without anything nothing changes', () => {
    const idea = tab('#idea=Kl%C3%AD%C4%8De'); IV.take(idea);
    const st = M.initialState('cs');
    assert.equal(IV.begin(st, idea, B.setDescription), true);
    assert.deepEqual([st.build.description, st.screen, IV.read(idea).idea], ['Klíče', 'project', undefined]);
    const again = tab('#idea=Jin%C3%BD'); IV.take(again); IV.begin(st, again, B.setDescription);
    assert.equal(st.build.description, 'Klíče');
    const plain = M.initialState('cs');
    assert.equal(IV.begin(plain, tab(), B.setDescription), false);
    assert.deepEqual(plain, M.initialState('cs'));
  });
  test('the website leads to the domain of the wizard', { skip: SKIP_IN_SNAPSHOT }, async () => {
    const { WIZARD_URL } = await import('../../../site/build/config.mjs');
    assert.equal(WIZARD_URL, `https://${START_DOMAIN}/`);
  });
});

describe('who is let in', () => {
  const admit = (me, invite, win = arrived()) => IV.admit({ me: typeof me === 'function' ? me : async () => me, invite: invite ?? (() => assert.fail('nobody asked for it')) }, win).then((r) => [r, IV.read(win).i]);
  test('an older server or invitations switched off: as today, and the code is forgotten', async () => {
    assert.deepEqual(await admit({ login: 'jana' }), [{ login: 'jana', guided: false }, undefined]);
  });
  test('invited: in, no request; not signed in: the code waits for the return from GitHub', async () => {
    assert.deepEqual(await admit(FLAG), [{ login: 'jana', guided: true }, undefined]);
    assert.deepEqual(await admit(null), [null, CODE]);
  });
  test('not invited: a good code lets in, none is the gate, a refused one says so and is forgotten', async () => {
    const me = { login: 'jana', invited: false };
    assert.deepEqual(await admit(me, async (c) => ({ invited: c === CODE })), [{ login: 'jana', guided: true }, undefined]);
    assert.deepEqual(await admit(me, undefined, tab('', { blocked: false })), [{ login: 'jana', gate: 'only' }, undefined]);
    assert.deepEqual(await admit(me, fail(403, 'invite-invalid')), [{ login: 'jana', gate: 'bad' }, undefined]);
  });
  test('anything unclear stays closed and keeps the code for another try', async () => {
    const me = { login: 'jana', invited: false };
    for (const invite of [fail(503, 'invites-unavailable'), fail(429, 'rate-limited'), fail(500, ''), fail(undefined, undefined), async () => ({}), async () => null]) assert.deepEqual(await admit(me, invite), [{ login: 'jana', gate: 'down' }, CODE]);
    assert.deepEqual(await admit(fail(503, 'invites-unavailable')), [{ login: '', gate: 'down' }, CODE]);
    assert.deepEqual((await admit({ login: 'jana', invited: 'yes' }, fail(403, 'invite-invalid')))[0].gate, 'bad', 'only true is a yes');
    assert.deepEqual(await admit(me, fail(401, 'unauthorized')), [null, CODE], 'signed out meanwhile: sign in again');
    await assert.rejects(admit(fail(502, '')), { status: 502 }, 'other failures of the server are said as before');
  });
  test('against the real Worker: the shapes fit, the code goes only to /api/invite, a withdrawn invitation is noticed', async () => {
    const { DatabaseSync } = await import('node:sqlite');
    const sql = new DatabaseSync(':memory:');
    sql.exec(readFileSync(join(ROOT, 'worker/migrations/0001_invitations.sql'), 'utf8'));
    const far = new Date(Date.now() + 1e9).toISOString();
    sql.prepare('INSERT INTO invitations (id, email, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run('a', 'ida@example.com', createHash('sha256').update(CODE).digest('base64url'), far, far);
    const INVITES_DB = { prepare: (q) => ({ bind: (...v) => ({ first: async () => sql.prepare(q).get(...v) ?? null, run: async () => ({ meta: { changes: Number(sql.prepare(q).run(...v).changes) } }) }) }) };
    const h = harness({ env: { INVITES: 'on', INVITES_DB } }), calls = [];
    const yes = async () => true, github = async (url, init) => (new URL(url).pathname === '/user' ? Response.json({ login: LOGIN, id: USER_ID }) : h.github.fetch(url, init));
    h.app = createApp({ fetch: github, kv: h.kv, sink: { log() {}, error() {}, warn() {} }, sleep: async () => {}, limits: { general: yes, desk: yes, invite: yes } });
    let told = 0;
    const fetch = (url, init) => { calls.push(`${url} ${init.body ?? ''}`); return h.app(new Request(url, { ...init, headers: { ...init.headers, Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.9' } }), h.env); };
    const { token } = await signIn(h);
    const api = A.createApi({ base: 'https://api.example.test', fetch, storage: { getItem: () => token, setItem() {}, removeItem() {} }, onNotInvited: () => { told += 1; } });
    assert.equal((await IV.admit(api, tab())).gate, 'only');
    assert.equal((await IV.admit(api, arrived('x'.repeat(43)))).gate, 'bad');
    assert.equal((await IV.admit(api, arrived())).guided, true);
    assert.equal((await IV.admit(api, tab())).guided, true, 'next time without the link');
    assert.deepEqual(calls.filter((c) => c.includes(CODE)), [`https://api.example.test/api/invite ${JSON.stringify({ code: CODE })}`]);
    assert.equal(told, 0);
    sql.exec("UPDATE invitations SET revoked_at = '2026'");
    await assert.rejects(api.lookup('shop'), { status: 403 });
    assert.equal(told, 1);
  });
});

const show = (state, lang = 'cs') => R.render(state, cat[lang], cfg);
const text = (html) => html.replace(/<[^>]+>/g, ' ');
const look = { exists: true, fromTemplate: true, appInstalled: true, scope: 'selected', private: true };
const at = (screen, o = {}) => ({ ...M.initialState('cs'), login: 'jana', guided: true, handover: true, screen, project: { ...M.initialState('cs').project, name: 'plan', lookup: look }, build: { ...M.initialState('cs').build, description: 'Plán' }, ai: { choice: 'claude', window: 'day' }, ...o });
const progress = (...states) => ({ steps: ['repo', 'issue', 'install', 'ai'].map((id, i) => ({ id, state: states[i] })), pulpitUrl: '' });
const WAIT = progress('done', 'done', 'running', 'pending'), READY = progress('done', 'done', 'done', 'pending'), ALL = progress('done', 'done', 'done', 'done');
const primaries = (html) => [...html.matchAll(/class="primary[^>]*>/g)].filter(([tag]) => !tag.includes(' disabled')).length; // a disabled one is grey

describe('the screens', () => {
  test('the gate: its own words in every language, a link to the waiting list or a mail, and nothing of the wizard behind it', () => {
    for (const lang of LANGS) {
      const only = show(at('building', { gate: 'only', gateLogin: '<b>jana', lang, progress: ALL }), lang);
      assert.ok(only.includes(cat[lang]['gate.title']) && only.includes('&lt;b&gt;jana'));
      assert.ok(only.includes(`href="https://teamwain.app/${lang === 'en' ? '' : `${lang}/`}#waitlist"`));
      const bad = show(at('project', { gate: 'bad', lang }), lang);
      assert.ok(bad.includes(cat[lang]['gate.badTitle']) && bad.includes('href="mailto:hello@teamwain.app"'));
      const down = show(at('project', { gate: 'down', lang }), lang);
      assert.match(down, /role="alert"[\s\S]*data-action="retry-gate"/);
      for (const html of [only, bad, down]) { assert.doesNotMatch(html, /claude\.ai|github\.com|data-action="(?!retry-gate)|class="steps"/); assert.ok(primaries(html) <= 1); }
    }
  });
  test('without an invitation in play the page is, letter for letter, the older one', () => {
    const old = at('project', { guided: false });
    for (const screen of [...M.SCREENS, 'file']) for (const p of [WAIT, READY, ALL]) {
      const html = show({ ...old, screen, progress: p });
      assert.doesNotMatch(html, /class="(steps|turn|card later)"/);
      const fresh = Object.entries(cat.cs).filter(([k, v]) => /^(new|gate)\./.test(k) && !Object.entries(cat.cs).some(([o, w]) => !/^(new|gate)\./.test(o) && w.includes(v)) && v.length > 12);
      for (const [k, v] of fresh) assert.ok(!text(html).includes(v), `${screen}: ${k}`);
    }
  });
  test('the four steps: the page after the installation is still "Connect the AI" until the AI is connected', () => {
    const current = (st) => /aria-current="step"><i>(\d)</.exec(show(st))[1];
    assert.deepEqual([at('project'), at('build'), at('ai'), at('building', { progress: WAIT }), at('building', { progress: READY }), at('building', { progress: ALL })].map(current), ['1', '2', '3', '3', '3', '4']);
  });
  test('#1029 holds: Claude opens only after a proven installation', () => {
    const check = (render) => {
      for (const st of [at('ai'), at('building', { progress: null }), at('building', { progress: WAIT })]) assert.doesNotMatch(render(st, cat.cs, cfg), /href="https:\/\/claude\.ai\/new/);
      assert.match(render(at('building', { progress: READY }), cat.cs, cfg), /href="https:\/\/claude\.ai\/new/);
      assert.ok(!text(render(at('building', { progress: WAIT }), cat.cs, cfg)).includes(cat.cs['new.ai.lead']), 'the page does not say "ready" before it is');
    };
    check(R.render);
    const deps = Object.fromEntries(['model', 'notoken', 'server', 'budget', 'build', 'claude-steps', 'invite'].map((n) => [n, wiz(n)]));
    assert.throws(() => check(mutant('render', 'if (!ready) return help + CS.wait(parts);', '', deps).render), assert.AssertionError);
  });
  test('"Your turn" is on exactly one card, the second step waits for the first, one orange button', () => {
    const none = { ...at('project').project, lookup: { exists: false, installUrl: 'https://api.example.test/api/install?target=1' } };
    const states = [at('project', { project: none }), at('project', { project: { ...none, waiting: true } }), at('building', { progress: READY })];
    for (const st of states) { const html = show(st); assert.equal(html.match(/class="turn"/g)?.length, 1); assert.equal(primaries(html), 1); }
    assert.match(show(states[0]), /class="card later"/);
    assert.doesNotMatch(show(states[1]), /class="card later"/);
    for (const st of [at('project'), at('build'), at('ai'), at('building', { progress: ALL })]) assert.ok(primaries(show(st)) <= 1, st.screen);
  });
  test('the last step says what is happening; with a file the AI waits for it and the page does not claim to build; a failure stays a failure', () => {
    const built = text(show(at('building', { progress: ALL })));
    assert.ok(built.includes('Staví se: plan') && built.includes(cat.cs['new.build.list.3']) && built.includes(cat.cs['new.build.more']));
    const file = text(show(at('building', { progress: ALL, hasFile: true })));
    assert.ok(file.includes(cat.cs['add.connected']) && !file.includes('Staví se'));
    const failed = text(show(at('building', { progress: progress('done', 'done', 'failed', 'pending') })));
    assert.ok(failed.includes(cat.cs['building.failed.title']) && !failed.includes('Staví se'));
  });
  test('every replaced text exists in every language and asks for the same values', () => {
    const names = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).join();
    for (const lang of LANGS) for (const [from, to] of Object.entries(IV.TEXTS)) assert.equal(names(cat[lang][to]), names(cat[lang][from]), `${lang}: ${from}`);
  });
});
