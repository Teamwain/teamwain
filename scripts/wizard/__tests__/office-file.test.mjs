// CH22, CH23: the company desk starts from the wizard without the AI, and a project from an older version, which misses the file, is told the shortest way instead of an endless wait (wizard/js/office-file.js). Every check is also run against a broken copy.
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { buildPlan } from '#core/init/plan.mjs';
import { ADMIN } from '#core/office/__tests__/fake-cloudflare.mjs';
import { OFFICE_MARK, officeFileUrl } from '#core/setup/office-idea.mjs';
import { ready } from './office-harness.mjs';
import { json, mutant, renderWith, wiz } from './helpers.mjs';

const M = wiz('model'), R = wiz('render'), PL = wiz('plan'), OF = wiz('office'), FI = wiz('office-file'), LANGS = wiz('langs').LANGS, cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)])), cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const running = [];
afterEach(() => { for (const g of running.splice(0)) g.stop(); });
function tab(h, { from = OF, store = { value: null } } = {}) {
  globalThis.document = { getElementById: () => ({ focus() {} }) };
  const state = { ...M.initialState('en'), screen: 'building', login: 'owner', solo: true, handover: true, officeSetup: true, ideaFor: 'stock', ai: { choice: 'claude', window: 'always' } }, now = { clock: Date.parse('2026-12-27T20:00:30Z') };
  Object.assign(state.project, { name: 'stock', finished: 'stock', lookup: { exists: true, private: true } }); state.build = { ...state.build, kind: 'tool', data: 'shared', description: 'What is where' }; state.progress = { steps: ['install', 'ai'].map((id) => ({ id, state: 'done' })), pulpitUrl: '' }; state.plan = PL.fresh('stock');
  const render = from === OF ? R : renderWith({ finish: mutant('finish', "'use strict';", "'use strict';", { office: from }) }), api = { handover: async () => ({ token: 'lent' }), endHandover: async () => null };
  const desk = from.createDesk({ api: () => api, repo: () => 'owner/stock', login: () => 'owner', words: () => OF.WORDS.en, alone: (work) => work(), fetch: h.fetch, page: { addEventListener() {}, removeEventListener() {} } });
  const g = from.create({ state, desk, store: (v) => { if (v !== undefined) store.value = v; return store.value; }, ref: () => 'stock', paint: () => {}, signedIn: () => true, signedOut() {}, login() {}, visible: () => true, ideaSent() {}, copy: async () => {}, now: () => now.clock, everyMs: 1e6 });
  running.push(g); const html = (l = 'en') => render.render({ ...state, lang: l }, cat[l], cfg);
  return { g, state, now, store, html, press: (name) => g.actions[`office-${name}`](), says: (key) => html().includes(R.esc(cat.en[key])), late: async () => { now.clock += OF.LATE_MS + 60000; await g.look(); } };
}
const old = () => Object.assign(ready(), { says: false, on: false });
async function toPlan(t) { t.press('next'); for (let i = 0; i < 3; i += 1) t.press('saved'); t.state.office.email = ADMIN; await t.press('on'); }
const caught = async (check, name, broken, wrap = (x) => x) => { await check(); for (const [a, b] of broken) { const bad = wrap(mutant(name, a, b)); await assert.rejects(async () => check(bad), assert.AssertionError, a); } };
const inOffice = (file) => mutant('office', "'use strict';", "'use strict';", { 'office-file': file });

test('the file on the page of GitHub is the one a project of the wizard has, and the mark is the one the installation writes', () => {
  const config = parseProjectConfig(starterConfig({ repo: 'a/b', repoRef: 'github.repository', isPrivate: true })), file = buildPlan(config, { ref: `v${json('package.json').version}` }).files.find((f) => f.path === FI.PATH);
  assert.equal(FI.TEXT, file.text); assert.equal(FI.MARK, OFFICE_MARK); assert.equal(FI.fileUrl('a/b'), officeFileUrl({ repo: 'a/b', text: file.text })); assert.ok(FI.fileUrl('a'.repeat(39) + '/' + 'b'.repeat(100)).length < 6000);
});

describe('a project of today', () => {
  test('one press and the plan is there: no idea, no other question, no word about a file', async () => {
    const h = ready(), t = tab(h); await t.press('open'); assert.equal(t.state.office.ready, true); assert.ok(!t.says('office.file')); await toPlan(t); assert.equal(t.state.office.task.status, 'plan');
    assert.deepEqual(h.calls.map(([m, p]) => [m, p]), [['POST', '/issues']]); assert.deepEqual(h.calls[0][2].labels, [OF.LABEL]); assert.deepEqual(h.s.cf.changed(), []);
  });
  test('CH31: a second key that is wrong leads back to its step before anything is made, and a good one goes on', async () => {
    const h = ready(), t = tab(h), good = h.s.keys[OF.KEYS[1]]; h.s.keys = { ...h.s.keys, [OF.KEYS[1]]: h.s.keys[OF.KEYS[0]] }; await t.press('open'); await toPlan(t); assert.equal(t.state.office.task.status, 'key2'); assert.ok(t.html().includes(`value="${OF.KEYS[1]}"`) && t.says('office.key.missing')); assert.deepEqual(h.s.cf.changed(), []);
    h.s.keys[OF.KEYS[1]] = good; await t.press('saved'); assert.equal(t.state.office.task.status, 'plan'); assert.equal([...h.s.issues.values()].length, 1);
  });
  test('the project is silent although it has the file: "it takes longer", never the file', async () => { const h = ready(), t = tab(h); h.on = false; await t.press('open'); await toPlan(t); await t.late(); assert.ok(t.says('office.late') && !t.says('office.file')); });
});

describe('a project without the file', () => {
  test('said before the keys, in every language, with one main button; only a press goes on, also after a reload', () => caught(async (from = OF) => {
    const h = old(), t = tab(h, { from }); await t.press('open'); assert.deepEqual(h.calls, []);
    for (const l of LANGS) for (const did of [0, 1]) { t.state.office.did = did; const out = t.html(l), card = out.slice(out.indexOf('id="office"')); assert.ok(card.includes(R.esc(cat[l]['office.file.why'])), l); assert.ok(card.includes(`href="${R.esc(FI.fileUrl('owner/stock'))}"`), l); assert.doesNotMatch(card, /\{\w+\}|office\.file/); const main = card.match(/class="btn main"[^>]*>/g); assert.equal(main.length, 1, l); assert.ok(main[0].includes(did ? 'office-file-saved' : 'id="office-file"'), l); }
    assert.ok(!t.says('office.account')); await t.press('file-saved'); assert.ok(t.says('office.account') && !t.says('office.file')); assert.deepEqual(h.calls, []);
    const b = tab(h, { from, store: t.store }); await b.g.resume(); assert.ok(b.says('office.account') && !b.says('office.file')); h.on = true; await toPlan(b); assert.equal(b.state.office.task.status, 'plan');
  }, 'office', [["if (s.ready === false && !s.added && (!t || t.status === 'quiet')) return file(true);", ''], [', added: s.added }', ' }'], ['set({ added: true, did: 0 }, true)', 'set({ did: 0 }, true)']]));
  test('the task waits already (CH23): the way at once, the press starts the same task again; still nothing = the way again, not a wait', () => caught(async (from = OF) => {
    const h = old(); h.says = true; const before = tab(h); await before.press('open'); await toPlan(before); h.says = false; const t = tab(h, { from }); await t.press('open'); assert.equal(t.state.office.task.status, 'quiet'); assert.ok(t.says('office.file'));
    await t.press('file-saved'); assert.ok(t.says('office.wait')); await t.late(); assert.ok(t.says('office.file.maybe') && !t.says('office.late') && !t.says('office.file.why'), 'it was not saved after all, or something else is wrong'); h.on = true; await t.press('file-saved'); await t.g.look(); assert.equal(t.state.office.task.status, 'plan'); assert.equal([...h.s.issues.values()].length, 1, 'one task');
  }, 'office', [["if (t.status === 'quiet' && s.late && !s.ready) return file();", ''], ['return state.office.task ? again() : null;', 'return null;']]));
  test('the file was added by hand and the project has answered: nothing is asked about it', () => caught(async (from = OF) => { const h = old(); h.on = true; h.says = true; const a = tab(h); await a.press('open'); await toPlan(a); h.says = false; const t = tab(h, { from }); await t.press('open'); assert.equal(t.state.office.ready, true); assert.equal(t.state.office.task.status, 'plan'); }, 'office', [['if (now && now.last) desk.ready = true; else ', '']]));
  test('only the robot of the project says it, on a line of its own, under the installation of somebody from the project', () => caught(async (file = FI) => {
    const bot = { login: 'github-actions[bot]', type: 'Bot' }, start = { number: 1, title: '[teamwain:start] x', user: { login: 'owner' }, author_association: 'OWNER' }, ask = (issue, comment) => file.able(async () => [issue], '/i', 'owner', async (path) => { assert.equal(path, '/i/1'); return [comment]; });
    assert.equal(await ask(start, { user: bot, body: `Done\n\n${OFFICE_MARK}` }), true);
    for (const [issue, comment] of [[start, { user: { login: 'owner', type: 'User' }, body: OFFICE_MARK }], [start, { user: bot, body: `> ${OFFICE_MARK}` }], [start, { user: { login: 'evil[bot]', type: 'Bot' }, body: OFFICE_MARK }], [start, { user: bot, body: 'Done' }], [{ ...start, title: 'Hello' }, { user: bot, body: OFFICE_MARK }], [{ ...start, user: { login: 'evil' }, author_association: 'NONE' }, { user: bot, body: OFFICE_MARK }]]) assert.equal(await ask(issue, comment), false, JSON.stringify([issue, comment]));
  }, 'office-file', [['c.user.login === CH.BOT && ', ''], ['split(/\\r?\\n/).includes(MARK)', 'includes(MARK)'], ['CH.isStart(x) && ', ''], [' && PT.isTheirs(x, me)', '']]));
  test('GitHub does not say whether it is there: the steps go on, and the file is offered only when nothing comes', () => caught(async (file = FI) => {
    const h = old(), real = h.ask; h.ask = async (m, u, b) => (u.searchParams.get('direction') === 'asc' ? [502, {}] : real(m, u, b)); const t = tab(h, { from: inOffice(file) }); await t.press('open'); assert.equal(t.state.office.ready, undefined); assert.ok(t.says('office.account')); await toPlan(t); assert.ok(t.says('office.wait')); await t.late();
    for (const l of LANGS) { const out = t.html(l); assert.ok(out.includes(R.esc(cat[l]['office.file.maybe'])) && !out.includes(R.esc(cat[l]['office.file.why'])) && !out.includes(R.esc(cat[l]['office.file'])), `${l}: nobody knows, so nothing is claimed`); assert.ok(out.includes('id="office-file"'), l); }
  }, 'office-file', [["const first = await gh(", "const first = [] || await gh("], ["o.known ? 'office.file.why' : 'office.file.maybe'", "'office.file.why'"]]));
});
