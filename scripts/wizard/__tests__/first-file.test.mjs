// T100c (#1119): what the wizard does with the approved text: where it waits, when it goes and when it must not. The project, GitHub and the browser are made up; in a real browser: first-file-browser.test.mjs.
// Every protection is also run on a MUTANT without it, where the check must fail.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { json, mutant, source, wiz } from './helpers.mjs';

const M = wiz('model'), D = wiz('draft'), FF = wiz('first-file'), HO = wiz('predat'), R = wiz('render');
const cs = json('locales/cs/wizard.json');
const APPROVED = { text: 'Popis: List 1', consent: { at: '2026-12-25T10:00:00.000Z', lang: 'cs', items: [{ topic: 'description', version: 1, text: 'Vím.' }] } };
const REC = { id: 'idea-0001', login: 'jana', idea: 'Hlídat sklad', ...APPROVED };
const LOOK = { exists: true, appInstalled: true, scope: 'selected', private: true, installed: true };
const settle = () => new Promise((ok) => { setTimeout(ok, 5); });
const area = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
const failed = (status, code = '') => Object.assign(new Error('x'), { status, code });

/** One tab. `tabs` share GitHub (`ideas`) and the lock when they are given the same `world`. */
function tab({ script = FF, handOver = HO, memory = new Map(), world = { ideas: [], queue: Promise.resolve() }, look = LOOK, lend = async () => ({ token: 't' }), post = () => 201, topics, o = {} } = {}) {
  const calls = [], state = { ...M.initialState('cs'), handover: true, screen: 'building', login: 'jana', ideaFor: 'sklad', build: { ...M.initialState('cs').build, description: 'Hlídat sklad' }, ...o };
  state.project = { ...state.project, name: 'sklad', started: 'sklad', lookup: LOOK };
  const win = { sessionStorage: area(memory), addEventListener() {}, removeEventListener() {} };
  const api = { demo: false, lookup: async () => { calls.push('lookup'); return typeof look === 'function' ? look() : look; }, handover: async (repo, signal, priv) => { calls.push(`lend ${priv}`); return lend(); }, endHandover: async () => { calls.push('back'); } };
  const github = async (url, init) => { if (init.method === 'GET') return Response.json(world.ideas); await settle(); const status = post(); if (status === 201) world.ideas.push(JSON.parse(init.body)); return new Response('{}', { status }); };
  const real = { ...handOver, createSender: (x) => handOver.createSender({ ...x, fetch: github }) };
  const file = script.create({ state, win, api, handOver: real, frame: { mount: () => () => {} }, box: () => null, alone: (work) => { const mine = world.queue.then(work); world.queue = mine.catch(() => {}); return mine; }, save() {}, paint() {}, topics, tr: (k, v) => (v ? `${k}=${v.text}` : k), issueTr: (k) => k });
  return { state, file, calls, world, memory, kept: () => FF.read(win, false) };
}
/** A tab that comes back from GitHub with an approved text. */
const waiting = (o = {}) => tab({ memory: new Map([[FF.KEY, JSON.stringify(REC)]]), ...o });
const guarded = async (check, ...cuts) => { await check(FF); for (const [from, to] of cuts) await assert.rejects(check(mutant('first-file', from, to)), assert.AssertionError, from); };

describe('the text waits in this tab', () => {
  test('only an approved text in its whole shape is taken from the storage; anything else is deleted', () => {
    for (const bad of ['x', '{}', { ...APPROVED }, { id: 'idea-0001', text: 'Popis' }, { ...REC, consent: { ...APPROVED.consent, items: [] } }, { ...REC, idea: undefined }]) {
      const memory = new Map([[FF.KEY, typeof bad === 'string' ? bad : JSON.stringify(bad)]]), t = tab({ memory });
      assert.equal(FF.pending(t.state), false, JSON.stringify(bad));
    }
    assert.equal(FF.pending(waiting().state), true);
  });
  test('it is put there by the tick, taken away with it, and is never in the draft', () => {
    let on; const state = { ...M.initialState('cs'), handover: true, login: null }, memory = new Map();
    const f = FF.create({ state, win: { sessionStorage: area(memory) }, api: {}, handOver: HO, frame: { mount: (b, o) => { on = o; return () => {}; } }, box: () => ({}), save() {}, paint() {}, tr: String });
    f.attach(); on.onState('picked');
    assert.deepEqual([memory.size, state.hasFile, f.stops(), f.stops()], [0, false, true, false], 'said once');
    on.onIdea(''); on.onApproved(APPROVED);
    assert.deepEqual([...memory.keys(), state.hasFile, f.stops()], [FF.KEY, true, false]);
    const both = [new Map(), new Map()]; D.save({ sessionStorage: area(both[0]), localStorage: area(both[1]) }, state, 5);
    assert.ok(!both.some((m) => JSON.stringify([...m]).includes('Popis')));
    on.onState('picked');
    assert.deepEqual([memory.size, state.hasFile], [0, false]);
  });
  test('another account: the text is deleted; the first sign-in after the tick only signs it', () => guarded(async (script) => {
    const t = waiting({ script }); t.file.signedIn('petr');
    assert.deepEqual([t.memory.size, t.state.hasFile], [0, true]);
    const mine = tab({ script, memory: new Map([[FF.KEY, JSON.stringify({ ...REC, login: '' })]]) }); mine.file.signedIn('jana');
    assert.equal(mine.kept().login, 'jana');
    const as = (login, uid) => { const w = tab({ script, o: { uid }, memory: new Map([[FF.KEY, JSON.stringify({ ...REC, login: 'jana', uid: 5 })]]) }); w.file.signedIn(login); return w.memory.size ? w.kept().login : null; };
    assert.deepEqual([as('jana-nova', 5), as('jana', 6), as('jana', 0)], ['jana-nova', null, 'jana'], 'T101h: a new name of the same account keeps the text, the old name taken by somebody else does not');
  }, ['if (!mine) put(null); else ', '']));
});

describe('the text holds for the idea it was approved with', () => {
  const type = (t, text) => { t.state.build.description = text; t.file.tell(); };
  test('another idea after the way back: the text is not sent, the page says so, "Continue" stops once and then deletes it; the old idea gives it back', () => guarded(async (script) => {
    const t = waiting({ script, o: { screen: 'build' } });
    type(t, 'Mzdy a rodná čísla');
    assert.deepEqual([FF.pending(t.state), t.file.moved(), t.file.moved()], [false, true, false]);
    assert.equal(await t.file.deliver(), false); assert.deepEqual([t.calls, t.world.ideas.length], [[], 0]);
    assert.ok(R.render(t.state, cs, json('wizard/config.json')).includes(cs['build.file.changed']));
    type(t, 'Hlídat sklad'); assert.deepEqual([FF.pending(t.state), t.file.stops()], [true, false]);
    type(t, 'Mzdy'); assert.deepEqual([t.file.stops(), t.memory.size, t.file.stops(), t.memory.size, t.state.hasFile], [true, 1, false, 0, false]);
  }, ['kept.idea === now, wait', 'true, wait']));
  test('with the file still on the page the frame decides; until it answers the text waits, and so does "Continue"', () => {
    let on; const t = { state: { ...M.initialState('cs'), handover: true } }, memory = new Map();
    t.file = FF.create({ state: t.state, win: { sessionStorage: area(memory) }, api: {}, handOver: HO, frame: { mount: (b, o) => { on = o; return Object.assign(() => {}, { tell() {} }); } }, box: () => ({}), save() {}, paint() {}, tr: String });
    t.file.attach(); on.onIdea(''); on.onApproved(APPROVED);
    type(t, 'Sklad'); assert.deepEqual([FF.pending(t.state), t.file.stops(), t.file.stops()], [false, true, true]);
    on.onIdea('Sklad'); assert.deepEqual([FF.pending(t.state), t.file.stops(), JSON.parse(memory.get(FF.KEY)).idea], [true, false, 'Sklad']);
    type(t, 'Mzdy'); on.onState('picked'); assert.deepEqual([memory.size, t.file.stops()], [0, true]);
  });
  test('a file that is being read holds "Continue" until it is read', () => {
    let on; const state = { ...M.initialState('cs'), handover: true };
    const f = FF.create({ state, win: { sessionStorage: area(new Map()) }, api: {}, handOver: HO, frame: { mount: (b, o) => { on = o; return () => {}; } }, box: () => ({}), save() {}, paint() {}, tr: String });
    f.attach(); on.onState('reading');
    assert.deepEqual([f.stops(), f.stops(), f.picking()], [true, true, true]);
    assert.ok(R.render(state, cs, json('wizard/config.json')).includes(cs['build.file.reading']));
    on.onState('none'); assert.equal(f.stops(), false);
  });
  test('T100e: files handed over on their own screen: only the very same text is not sent once more, another one still waits and goes by itself', () => guarded(async (script) => {
    for (const same of [APPROVED.text, `Nápad: Hlídat sklad\n\n${APPROVED.text}`]) {
      const t = waiting({ script }); t.file.replaced({ text: same });
      assert.deepEqual([t.memory.size, FF.pending(t.state), t.state.fileSent], [0, false, 'sklad']);
    }
    for (const other of ['Popis: jiná tabulka', `${APPROVED.text} a další`, `x${APPROVED.text}`]) {
      const t = waiting({ script }); t.file.replaced({ text: other });
      assert.deepEqual([t.memory.size, FF.pending(t.state)], [1, true], other);
      assert.equal(await t.file.deliver(), true); assert.equal(t.world.ideas.length, 1);
    }
  }, ['!isSameText(sent.text, kept.text)', 'false']));
  test('T100e: a slip of the pen corrected in the idea does not cost the files: only other sentences to agree to do', () => guarded(async (script) => {
    const topics = async () => (idea) => [/mzd/i.test(idea) && 'payroll', /zdrav/i.test(idea) && 'health'].filter(Boolean);
    const payroll = { ...REC, idea: 'Počítat mzdy', consent: { ...APPROVED.consent, items: [{ topic: 'payroll', version: 1, text: 'Vím.' }] } };
    const back = (rec, o = {}) => tab({ script, topics, memory: new Map([[FF.KEY, JSON.stringify(rec)]]), o: { screen: 'build', build: { ...M.initialState('cs').build, description: rec.idea } }, ...o });
    for (const [rec, idea, holds] of [[REC, 'Hlídat sklad.', true], [REC, 'Hlídat mzdy', false], [payroll, 'Počítat mzdy lidem', true], [payroll, 'Počítat hodiny', false], [payroll, 'Mzdy a zdraví', false]]) {
      const t = back(rec); type(t, idea);
      assert.deepEqual([FF.pending(t.state), t.file.stops()], [false, true], 'not before the words are there');
      await settle();
      assert.deepEqual([FF.pending(t.state), t.state.first.stale, t.memory.size], [holds, !holds, 1], idea);
      if (holds) assert.equal(t.kept().idea, idea, 'a reload holds it too');
    }
    const lost = back(REC, { topics: async () => { throw new Error('offline'); } }); type(lost, 'Hlídat sklad.'); await settle();
    assert.equal(lost.state.first.stale, true, 'the words did not come: any other idea counts as changed');
  }, ['after.every(function (t) { return agreed.indexOf(t) >= 0; })', 'true'], ['before.every(function (t) { return after.indexOf(t) >= 0; })', 'true']));
});

describe('the text goes to the project', () => {
  test('before the question that may end the sign-in, once, with the words of the person apart from the data; then it is deleted', () => guarded(async (script) => {
    const t = waiting({ script });
    assert.equal(await t.file.first(), true);
    assert.equal(await t.file.first(), true, 'nothing waits any more');
    assert.deepEqual(t.calls, ['lookup', 'lend true', 'back']);
    assert.equal(t.world.ideas.length, 1);
    const { body } = t.world.ideas[0];
    assert.ok(body.startsWith('<!-- teamwain-handover v1 idea-0001 -->') && body.indexOf('file.text.idea=Hlídat sklad') < body.indexOf('**handover.data**') && body.indexOf('Popis: List 1') > body.indexOf('**handover.data**'));
    assert.deepEqual([t.memory.size, t.state.fileSent, M.withFile(t.state)], [0, 'sklad', false]);
  }, ['look.installed !== true ? true : deliver()', 'true'], ["state.fileSent = name; put(null);", 'state.fileSent = name;']));
  test('a project that is not installed yet, no sign-in, nothing approved: nobody is asked for the access', async () => {
    for (const o of [{ look: { ...LOOK, installed: false } }, { o: { login: null } }, { o: { sessionOver: true } }]) { const t = waiting(o); await t.file.first(); assert.deepEqual([t.calls.filter((c) => c !== 'lookup'), t.world.ideas.length, t.memory.size], [[], 0, 1]); }
    const t = tab(); assert.equal(await t.file.first(), true); assert.deepEqual(t.calls, []);
  });
  test('refused: a public project, GitHub, the sign-in; the text stays, the page says it and the next try makes one idea', async () => {
    for (const [e, now, key] of [[failed(409, 'project-public'), 'public', 'add.public.text'], [failed(502), 'failed', 'handover.error'], [failed(409, 'app-not-installed'), 'failed', 'handover.error.app'], [failed(401), '', 'add.signin']]) {
      let bad = true; const t = waiting({ lend: async () => { if (bad) throw e; return { token: 't' }; } });
      assert.equal(await t.file.first(), false);
      assert.deepEqual([t.state.first.now, t.memory.size, t.world.ideas.length, t.file.stuck()], [now, 1, 0, true], key);
      const html = R.render({ ...t.state, progress: { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'pending' }] } }, cs, json('wizard/config.json'));
      assert.ok(html.includes(cs[key]), key); assert.doesNotMatch(html, /claude\.ai\/new/, 'Claude stays closed');
      bad = false; t.state.aiExpired = false; assert.equal(await t.file.first(), true); assert.equal(t.world.ideas.length, 1);
    }
  });
  test('two taps, a tab that was copied, an answer that got lost: always one idea', async () => {
    const check = async (handOver) => {
      const world = { ideas: [], queue: Promise.resolve() }, a = waiting({ world, handOver }), b = waiting({ world, handOver });
      await Promise.all([a.file.deliver(), a.file.deliver(), b.file.deliver()]);
      assert.equal(world.ideas.length, 1);
      await waiting({ world, handOver }).file.deliver(); // the page was loaded again before it knew
      assert.equal(world.ideas.length, 1);
    };
    await check(HO);
    await assert.rejects(check(mutant('predat', '(mine.tried || approved.id) &&', 'mine.tried &&')), assert.AssertionError);
  });
  test('sent by an earlier page a moment ago: looked for until GitHub shows it, not made twice; refused by GitHub = the next try goes at once', async () => {
    const world = { ideas: [], queue: Promise.resolve() }, sent = (sentAt) => new Map([[FF.KEY, JSON.stringify({ ...REC, sentAt })]]);
    const check = async (handOver) => {
      world.ideas = [];
      const t = tab({ world, handOver, memory: sent(Date.now()) }), run = t.file.deliver();
      const late = settle().then(() => new Promise((ok) => { setTimeout(ok, 300); })).then(() => world.ideas.push({ body: '<!-- teamwain-handover v1 idea-0001 -->' }));
      assert.equal(await run, true); await late; assert.equal(world.ideas.length, 1);
    };
    await check(HO);
    await assert.rejects(check(mutant('predat', 'while (approved.sentAt &&', 'while (false &&')), assert.AssertionError);
    const at = []; let status = 500;
    const t = waiting({ post: () => { at.push(t.kept().sentAt); return status; } });
    assert.equal(await t.file.deliver(), false); assert.ok(at[0] > 0, 'noted before the call'); assert.equal(t.kept().sentAt, 0);
    status = 201; const from = Date.now(); assert.equal(await t.file.deliver(), true); assert.ok(Date.now() - from < 900, 'nothing to wait for');
  });
  test('on without it: the text is deleted, Claude opens and the last page asks for the file', () => {
    const t = waiting(); t.file.without();
    assert.deepEqual([t.memory.size, FF.pending(t.state), M.withFile(t.state)], [0, false, true]);
  });
});

test('on the last step an approved text keeps Claude closed, in every language, and no key is shown instead of a text', () => {
  for (const l of wiz('langs').LANGS) for (const now of ['', 'sending', 'failed', 'public']) for (const ai of ['pending', 'done']) {
    const state = { ...waiting().state, lang: l, progress: { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }] } };
    state.first = { ...state.first, now, problem: 'handover.error' };
    const html = R.render(state, json(`locales/${l}/wizard.json`), json('wizard/config.json'));
    assert.doesNotMatch(html, /claude\.ai\/new|>[a-z]+\.[a-zA-Z0-9.-]+</, `${l} ${now} ${ai}`);
  }
});

describe('a start that an earlier page may have sent', () => {
  const at = (o) => ({ project: { name: 'x', startSent: 'x', startSentAt: Date.now(), ...o } }), issue = (state) => ({ steps: [{ id: 'issue', state }] });
  test('the progress is asked until the installation is there; an old mark is asked once; a failed question never means "start"', async () => {
    let n = 0; const api = { progress: async () => { n += 1; return issue(n > 1 ? 'done' : 'pending'); } };
    assert.ok(await D.sentBefore(at(), api.progress, 'x')); assert.equal(n, 2);
    n = -9; assert.equal(await D.sentBefore(at({ startSentAt: 0 }), api.progress, 'x'), null); assert.equal(n, -8);
    assert.equal(await D.sentBefore(at({ startSent: '' }), api.progress, 'x'), null); assert.equal(n, -8, 'nobody sent anything');
    await assert.rejects(D.sentBefore(at(), async () => { throw failed(502); }, 'x'));
  });
  test('the hours of the installation that is there hold, not those picked since', async () => {
    const s = { ...at(), ai: { window: '8-16' } }; D.sending(s, 'x', Date.now()); s.ai.window = '20-6';
    await D.sentBefore(s, async () => issue('done'), 'x'); assert.equal(s.ai.window, '8-16');
  });
  test('a finished project is asked about only after the text: the held answer ends the search', async () => { assert.equal((await D.sentBefore(at(), async () => ({ held: true, steps: [] }), 'x')).held, true); });
  test('only a clear no of the server forgets the mark', () => {
    for (const [e, left] of [[failed(503, 'template-not-ready'), ''], [failed(401), ''], [failed(502), 'x'], [new Error('network'), 'x']]) { const s = at(); D.refused(s, e); assert.equal(s.project.startSent, left); }
  });
  test('it is noted before the call', () => { const app = source('js/app.js'); assert.ok(app.indexOf('D.sending(state, name') < app.indexOf('api.createProject(M.refOf(state, name)')); });
});
