// 0.14.2: what one person chose in Settings is not filled in for another person of the same browser (Muse #171), and a button to a Czech guide says so (Muse #170).
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';

const need = createRequire(import.meta.url), wiz = (name) => need(`../../../wizard/js/${name}.js`);
const DF = wiz('defaults'), M = wiz('model'), S = wiz('settings');
const browser = () => { const kept = new Map(); return { localStorage: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); } } }; };
const state = (login, build = {}) => { const s = M.initialState('en'); s.login = login; Object.assign(s.build, build); return s; };

describe('the choices of one person in a shared browser', () => {
  const win = browser(), jana = state('jana', { kind: 'app', data: 'shared' }); jana.ai.window = 'day'; jana.solo = true; DF.save(win, jana, true);
  test('they hold for the one who made them', () => { const d = DF.read(win, 'jana'); assert.deepEqual([d.kind, d.data, d.window, d.place], ['app', 'shared', 'day', 'me']); });
  test('somebody else gets none of them, and keeps none of them by choosing something', () => {
    const d = DF.read(win, 'petr'); assert.deepEqual([d.kind, d.data, d.window, d.place], ['', '', '', '']);
    const other = browser(); DF.save(other, jana, true); DF.save(other, state('petr', { devices: 'phone' }), false, 'devices'); const mine = DF.read(other, 'petr'); assert.deepEqual([mine.kind, mine.data, mine.devices], ['', '', 'phone']);
  });
  test('CH69 (Muse #188): a change while nobody is signed in neither takes them from their owner nor gives them to the next person', () => {
    const shared = browser(); DF.save(shared, jana, true); DF.save(shared, state(null, { kind: 'tool' }), false, 'kind'); assert.deepEqual([DF.read(shared, 'petr').kind, DF.read(shared, 'petr').window, DF.read(shared, 'jana').kind], ['', '', 'app']);
    const empty = browser(); DF.save(empty, state(null, { kind: 'tool' }), false, 'kind'); assert.equal(DF.read(empty).kind, 'tool', 'nobody owns them yet: kept as before');
  });
  test('filled in before the sign-in, they go again once another person is here; an idea that is being written keeps its answers', () => {
    const before = DF.read(win), fresh = M.initialState('en').build, s = state('petr'); DF.apply(s, before); assert.equal(s.build.kind, 'app'); DF.forget(s, before); assert.deepEqual([s.build.kind, s.build.data, s.ai.window], [fresh.kind, fresh.data, 'always']);
    const same = state('jana'); DF.apply(same, before); DF.forget(same, before); assert.equal(same.build.kind, 'app');
    const busy = state('petr', { kind: 'app', description: 'A list of plants' }); DF.forget(busy, before); assert.equal(busy.build.kind, 'app');
  });
});

test('a guide that is only in Czech says so to everybody else', () => {
  const h = { esc: String, link: (url, cls, label, attrs = '') => `<a href="${url}"${attrs}>${label}</a>` };
  const html = (lang, at) => S.render(Object.assign(M.initialState(lang), { login: 'jana', setAt: at, defaults: {} }), (k) => k, {}, h);
  assert.match(html('nb', 'server'), /servery\.md" hreflang="cs">set\.guide \(CS\)</); assert.match(html('cs', 'server'), /servery\.md">set\.guide</); assert.match(html('nb', 'extras'), /obchody\.md">set\.guide</);
});
