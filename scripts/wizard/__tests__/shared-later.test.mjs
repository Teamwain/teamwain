// T147 (#1329): shared data come at the end. What the wizard sends with the company desk switched on, what the project makes of it, and that without the switch nothing changes, byte for byte.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { advisorOutcome, advisorSummaryLines, firstWinIssue } from '#core/template/advisor.mjs';
import { extractBlock } from '#core/profiles/advisor-result.mjs';
import { formLabel, parseIssueForm } from '#core/setup/issue-form.mjs';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { checkAnswers, issueBody } from '../../../worker/src/input.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model'), P = wiz('predat'), FF = wiz('first-file'), L = wiz('langs');
/** The keys the checks of 0.5.0 to 0.7.2 know; they refuse any other one and the installation stops. Written out, because this repository is newer. */
const RELEASED = ['audience', 'devices', 'distribution', 'data', 'offline', 'visibility', 'has', 'budget', 'native', 'unknown', 'kind', 'experience', 'sameUi'];
const at = (more = {}, build = {}) => { const s = { ...M.initialState('cs'), handover: true, officeSetup: true, login: 'jana', ideaFor: 'sklad', ...more }; s.project = { ...s.project, name: 'sklad', lookup: { exists: true, private: true } }; s.build = { ...s.build, kind: 'web', description: 'Hlídat sklad', data: 'shared', ...build }; return s; };
const block = (s, from = M) => from.buildAnswers(s).advisor, paramsOf = (text) => JSON.parse(extractBlock(text).json).params;
const pasted = (profile, params) => ({ advisorResult: { profile, params: { ...M.paramsOfKind('web', { data: 'shared' }), ...params }, why: '' } });

describe('what goes into the project', () => {
  test('switched on and shared data: one line beside the block; the answer of the person and the keys of the block stay as an older project knows them', () => {
    for (const kind of ['web', 'app']) { const text = block(at({}, { kind })); assert.ok(text.endsWith(`\`\`\`\n${M.SHARED_LATER}\n`)); assert.equal(paramsOf(text).data, 'shared'); for (const k of Object.keys(paramsOf(text))) assert.ok(RELEASED.includes(k), k); assert.ok(!extractBlock(text).json.includes('later')); }
    for (const s of [at({}, { data: 'none' }), at({}, { data: '' }), at({}, { kind: 'tool' })]) assert.ok(!block(s).includes('shared-later'));
  });
  test('without the switch the data are the same byte for byte, and so is the chosen base', () => {
    const before = mutant('model', "(sharedLater(state) ? SHARED_LATER + '\\n' : '')", "''"), old = (s) => { const x = structuredClone(s); x.officeSetup = false; return before.buildAnswers(x); };
    const check = (from) => { for (const off of [{ officeSetup: false }, { officeSetup: undefined }, { officeSetup: 'true' }, { handover: false }]) for (const kind of M.KINDS) for (const data of ['', ...M.DATA_ANSWERS]) for (const advice of [{}, pasted('web-auth'), pasted('web-auth', { data: 'company' })]) { const s = at({ ...off, ...advice }, { kind, data }); assert.equal(JSON.stringify(from.buildAnswers(s)), JSON.stringify(old(s))); } };
    check(M); for (const cut of ['state.officeSetup === true && ', 'state.handover === true && wantsShared']) assert.throws(() => check(mutant('model', cut, cut.endsWith('Shared') ? 'wantsShared' : '')), assert.AssertionError, cut);
    const s = at({ officeSetup: false, ...pasted('web-auth') }); assert.equal(advisorOutcome(block(s), 'cs').decision.profile, 'web-auth', 'as before');
  });
  test('"now only the browser" is said only when it is true: not for an advice whose app starts with a sign-in and shared data', () => {
    assert.equal(M.sharedSoon(at({ officeSetup: false })), true); assert.equal(M.sharedSoon(at({ officeSetup: false, ...pasted('web-auth') })), false); assert.equal(M.sharedSoon(at({ officeSetup: false, ...pasted('web-pwa') })), true);
    assert.equal(M.sharedSoon(at()), false, 'then the other sentence is there'); assert.equal(M.sharedSoon(at({ officeSetup: false }, { data: 'none' })), false);
  });
  test('a pasted advice with a sign-in: the app starts without one, in an older project too, because the simpler of the two wins there', () => {
    for (const data of ['shared', 'company']) { const s = at(pasted('web-auth', { data })), text = block(s), older = text.replace(M.SHARED_LATER, ''); assert.equal(paramsOf(text).data, data); for (const t of [text, older]) assert.deepEqual(advisorOutcome(t, 'cs').decision.app, { profile: 'web-pwa' }); assert.equal(M.deployOf(s), 'pages'); }
  });
  test('the whole way through our server and the task on GitHub: the project reads it, says it to the person and to the AI', () => {
    for (const lang of LANGUAGES) {
      const s = at({ lang }), checked = checkAnswers(M.buildAnswers(s)); assert.equal(checked.error, undefined); const form = parseIssueForm(issueBody(checked.answers)); assert.deepEqual(form.errors, []); assert.ok(formLabel('advisor', lang));
      const out = advisorOutcome(form.advisor, lang), texts = json(`locales/${lang}/profiles.json`), said = advisorSummaryLines(out, lang).join('\n'), task = firstWinIssue(out, lang).body; assert.equal(out.ok, true); assert.equal(out.decision.agreed, true, 'no word about a disagreement');
      assert.ok(said.includes(texts['note.sharedLater'])); assert.ok(said.includes(L.LANG_NAMES[lang] ? json(`locales/${lang}/wizard.json`)['office.title'] : ''), 'the name of the card is the one on the page'); assert.ok(task.includes(`\n${texts['task.sharedLater']}\n`)); const none = advisorOutcome(block(at({ lang, officeSetup: false })), lang); assert.ok(!firstWinIssue(none, lang).body.includes(texts['task.sharedLater']));
    }
  });
});

describe('the first task that comes with a file', () => {
  const tr = (lang) => (k, v) => json(`locales/${lang}/wizard.json`)[k].replace(/\{(\w+)\}/g, (m, n) => v?.[n] ?? m), sent = { text: 'Popis', consent: null, files: 1, said: 'Nápad' };
  test('it says the same to the AI, as our own words outside of the data of the file', () => {
    for (const lang of LANGUAGES) { const { body } = P.ideaIssue({ ...sent, later: true }, 'id', tr(lang)), words = tr(lang)('handover.later'); assert.equal(words, json(`locales/${lang}/profiles.json`)['task.sharedLater'], 'one sentence, two ways'); assert.ok(body.indexOf(words) > 0 && body.indexOf(words) < body.indexOf(tr(lang)('handover.data')) && body.includes(`\n\n${words}\n\n`)); assert.equal(P.ideaIssue(sent, 'id', tr(lang)).body, body.replace(`${words}\n\n`, '')); }
  });
  test('from the first step: with the switch it is sent, without it not', async () => {
    const check = async (script) => { for (const officeSetup of [true, false]) {
      const got = [], s = at({ officeSetup }), area = new Map([[FF.KEY, JSON.stringify({ id: 'idea-0001', login: 'jana', idea: 'Hlídat sklad', text: 'Popis', consent: { at: '2026-12-25T10:00:00.000Z', lang: 'cs', items: [{ topic: 'description', version: 1, text: 'Vím.' }] } })]]);
      const f = script.create({ state: s, win: { sessionStorage: { getItem: (k) => area.get(k) ?? null, setItem: (k, v) => area.set(k, v), removeItem: (k) => area.delete(k) } }, api: {}, handOver: { ...P, createSender: () => async (a) => { got.push(a.later); } }, alone: (work) => Promise.resolve(work()), save() {}, paint() {}, tr: String, issueTr: String });
      assert.equal(await f.deliver(), true); assert.deepEqual(got, [officeSetup]); } };
    await check(FF); await assert.rejects(check(mutant('first-file', 'later: !!M.sharedLater && M.sharedLater(state),', 'later: false,')), assert.AssertionError);
  });
  test('from the page for a file: only the first task, never a wish', async () => {
    for (const [screen, later, want] of [['file', true, true], ['file', false, undefined], ['wish', true, undefined]]) {
      const posts = [], mounts = [], nodes = [], el = () => { const n = { on: {}, value: 'víc', append() {}, remove() {}, setAttribute() {}, addEventListener(t, f) { n.on[t] = f; } }; nodes.push(n); return n; }, real = globalThis.fetch; globalThis.fetch = async (u, i) => { posts.push(JSON.parse(i.body)); return Response.json({}); };
      try {
        const s = at({ screen }), g = P.createScreens({ state: s, config: { handover: true }, api: { lookup: async () => ({ exists: true, appInstalled: true, private: true }), handover: async () => ({ token: 't' }), endHandover: async () => {} }, tr: String, issueTr: String, langNote: () => '', later: () => later, frame: { mount: (b, o) => { mounts.push(o); return () => {}; } }, hours: () => null, ideaHere: () => '', ready: () => true, box: () => ({ ownerDocument: { createElement: el }, append() {} }), paint() {} });
        await g.enter(); g.attach(); if (screen === 'file') mounts[0].onApproved({ text: 'x', consent: { at: '', items: [] } }); else nodes.find((n) => n.textContent === 'handover.wish.send').on.click(); for (let i = 0; i < 50 && !posts.length; i += 1) await new Promise((ok) => { setTimeout(ok, 2); });
      } finally { globalThis.fetch = real; }
      assert.equal(posts.length, 1); assert.equal(posts[0].body.includes('handover.later'), want === true, `${screen} ${later}`);
    }
  });
});
