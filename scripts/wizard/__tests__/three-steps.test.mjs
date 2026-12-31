// T100b (#1118): the three steps without a browser: the suggested name, what is remembered and for how long, the defaults of the questions nobody is asked, the other AI. In a browser: three-steps-browser.test.mjs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswers, repoName } from '../../../worker/src/input.mjs';
import { json, mutant, wiz } from './helpers.mjs';

const M = wiz('model'), P = wiz('project'), D = wiz('draft'), R = wiz('render'), A = wiz('api');
const { LANGS } = wiz('langs');
const cat = Object.fromEntries(LANGS.map((l) => [l, json(`locales/${l}/wizard.json`)]));
const cfg = { ...json('wizard/config.json'), loginUrl: '/api/login' };
const DAY = 24 * 3600 * 1000, NOW = Date.UTC(2026, 11, 25);
const idea = (description = 'Hlídat sklad') => ({ ...M.initialState('cs').build, description });
const st = (o = {}) => ({ ...M.initialState('cs'), solo: true, login: 'jana', build: idea(), ...o, project: { ...M.initialState('cs').project, name: 'sklad', ...o.project } });
const html = (s, lang = 'cs', c = cfg) => R.render({ ...s, lang }, cat[lang], c);

describe('the name of the project', () => {
  test('made of the first words of the idea; always one that GitHub takes', () => {
    for (const [text, name] of [['Zakázky na jednom místě. Od objednávky až po nabídku.', 'zakazky-jednom-miste'], ['Łódź, straße & smørrebrød', 'lodz-strasse-smorrebrod'], ['休暇の計画', 'my-app'], ['', 'my-app'], ['!? a b', 'my-app']]) assert.equal(P.nameFrom(text), name);
    for (const l of LANGS) for (const id of M.EXAMPLES) { const n = P.nameFrom(cat[l][`build.example.${id}.description`]); assert.ok(M.repoProblem(n) === '' && repoName(n), `${l} ${id}: ${n}`); }
    assert.ok(P.nameFrom('x'.repeat(300)).length <= 40);
  });
  test('a taken one gets a number', async () => {
    const free = async (taken) => { const asked = []; return [await P.freeName('Hlídat sklad', async (n) => { asked.push(n); return { exists: taken.includes(n) }; }), asked.length]; };
    assert.deepEqual([await free([]), await free(['hlidat-sklad']), await free(['hlidat-sklad', 'hlidat-sklad-2'])], [['hlidat-sklad', 1], ['hlidat-sklad-2', 2], ['hlidat-sklad-3', 3]]);
    assert.deepEqual(['hlidat-sklad', 'hlidat-sklad-12', 'hlidat-sklad-b', 'jiny'].map((n) => P.isFrom(n, 'Hlídat sklad')), [true, true, false, false]);
  });
  test('a typed name of something else of the person: said at the field, and no button leads on', () => {
    for (const l of LANGS) {
      const out = html(st({ screen: 'project', project: { suggested: 'hlidat-sklad', lookup: { exists: true, fromTemplate: false, appInstalled: true, scope: 'selected', private: false } } }), l);
      assert.ok(out.includes(R.esc(cat[l]['project.name.taken'])), l);
      assert.match(out, /id="f-repoName"[^>]* aria-invalid="true" aria-describedby="hint-repoName err-repoName"/);
      assert.doesNotMatch(out, /class="btn main/);
    }
  });
});

describe('a person without an account', () => {
  test('the way to a new account is one press away, in its own tab, and says where to return', () => {
    for (const l of LANGS) {
      const closed = html(st({ screen: 'project', login: null }), l), open = html(st({ screen: 'project', login: null, accountOpen: true }), l);
      assert.match(closed, /data-action="no-account" aria-expanded="false"/); assert.doesNotMatch(closed, /github\.com\/signup/);
      assert.match(open, /<a class="btn" href="https:\/\/github\.com\/signup" target="_blank" rel="noopener noreferrer">/, l);
      assert.match(cat[l]['project.account.3'], /start\.teamwain\.app/, l);
      assert.equal(open.match(/class="btn main/g).length, 1);
    }
  });
});

/** Both storages of a browser. A new tab = the same `local`, an empty `session`. */
function browser(local = new Map(), session = new Map()) {
  const area = (m) => ({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) });
  return { local, session, win: { localStorage: area(local), sessionStorage: area(session) } };
}
const load = (b, now = NOW, fresh = false) => { const s = M.initialState('cs'); D.apply(s, D.read(b.win, now, fresh)); return s; };

describe('nothing is lost', () => {
  const work = () => st({ screen: 'project', hasFile: true, project: { suggested: 'sklad', waiting: true } });
  test('the same tab and a new one open where the person was', () => {
    const b = browser(); D.save(b.win, work(), NOW);
    for (const s of [load(b), load(browser(b.local))]) assert.deepEqual([s.screen, s.build.description, s.project.name, s.project.waiting, s.hasFile, s.login], ['project', 'Hlídat sklad', 'sklad', true, true, null]);
  });
  test('the copy of the browser lasts 7 days and is deleted when the project is finished', () => {
    const check = (d) => {
      const read = (now) => { const b = browser(); d.save(b.win, work(), NOW); const other = browser(b.local); return [!!d.read(other.win, now), b.local.size]; };
      assert.deepEqual([read(NOW + 7 * DAY - 1), read(NOW + 7 * DAY), read(NOW - 1)], [[true, 1], [false, 0], [false, 0]]);
      const b = browser(); d.save(b.win, work(), NOW);
      d.save(b.win, st({ screen: 'building', project: { started: 'sklad', finished: 'sklad' }, progress: { steps: [], pulpitUrl: 'https://jana.github.io/sklad/teamwain/' } }), NOW);
      assert.deepEqual([...b.local], [['teamwain.wizard.over', String(NOW)]], 'only when it was, nothing of the person');
    };
    check(D);
    for (const [from, to] of [['now - kept.at < KEEP_MS', 'true'], ["done ? null : JSON.stringify(Object.assign", 'JSON.stringify(Object.assign']]) assert.throws(() => check(mutant('draft', from, to)), assert.AssertionError, from);
  });
  test('T100e: a tab that is older than the end of the project never brings its answers back into the shared storage; a new idea is kept again', () => {
    const check = (d) => {
      const one = browser(), old = browser(one.local), older = work(); older.since = NOW - 10;
      d.save(one.win, work(), NOW - 5); d.save(old.win, older, NOW - 5);
      const end = st({ screen: 'building', project: { started: 'sklad', finished: 'sklad' }, progress: { steps: [] } });
      d.save(one.win, end, NOW); d.save(old.win, older, NOW + 5);
      assert.equal(one.local.has(D.KEY), false);
      const again = st(); d.apply(again, d.read(old.win, NOW + 6)); again.since ||= NOW + 6; d.save(old.win, again, NOW + 6);
      assert.equal(one.local.has(D.KEY), false, 'nor after a reload of that tab');
      const fresh = work(); fresh.since = NOW + 7; d.save(browser(one.local).win, fresh, NOW + 8);
      assert.equal(one.local.has(D.KEY), true, 'a tab opened later keeps its idea');
      d.save(one.win, end, NOW + 9); d.save(browser(one.local).win, fresh, NOW + 10);
      assert.equal(one.local.has(D.KEY), true, 'the finished tab says it only once');
    };
    check(D);
    for (const [from, to] of [['d.since <= Number(', 'd.since < 0 && Number('], ['state.since = d.since;', ';'], ['done && state.over !== d.projectName', 'done']]) assert.throws(() => check(mutant('draft', from, to)), assert.AssertionError, from);
  });
  test('T140: a file alone in this tab is something to go back to after a visit; in another tab it is not, nor in a finished project', () => {
    const check = (d) => {
      const b = browser(), only = st({ build: idea(''), hasFile: true }); d.save(b.win, only, NOW);
      assert.deepEqual([d.begun(b.win, NOW), d.begun(browser(b.local).win, NOW)], [true, false]);
      const none = browser(); d.save(none.win, st({ build: idea('') }), NOW); assert.equal(d.begun(none.win, NOW), false);
      const end = browser(); d.save(end.win, st({ hasFile: true, screen: 'building', project: { started: 'sklad', finished: 'sklad' }, progress: { steps: [] } }), NOW); assert.equal(d.begun(end.win, NOW), false);
      const words = browser(); d.save(words.win, work(), NOW); assert.equal(d.begun(browser(words.local).win, NOW), true, 'an idea comes back in every tab');
    };
    check(D);
    for (const [from, to] of [['n === 0 && d.hasFile === true ||', ''], ['n === 0 && d.hasFile', 'd.hasFile'], ['!!d && !d.done && (', '!!d && (']]) assert.throws(() => check(mutant('draft', from, to)), assert.AssertionError, from);
  });
  test('after the end a reload of the tab shows the last page, without a sign-in', () => {
    const b = browser();
    D.save(b.win, st({ screen: 'building', project: { started: 'sklad', finished: 'sklad', lookup: { private: false } }, progress: { steps: [], pulpitUrl: 'https://jana.github.io/sklad/teamwain/' } }), NOW);
    const s = load(b), out = html(s);
    assert.ok(out.includes(cat.cs['building.done.title']) && out.includes('https://jana.github.io/sklad/teamwain/'));
    assert.equal(s.sessionOver, true);
  });
  test('never a code, an access or a pasted block, in either storage', () => {
    const b = browser(), s = work();
    Object.assign(s, { runnerToken: { token: 'SECRET' }, session: 'SECRET', gateLogin: 'SECRET' });
    s.build.description = '<!-- teamwain-profile v1 --> SECRET'; s.project.lookup = { installUrl: 'SECRET' };
    D.save(b.win, s, NOW);
    assert.equal(b.local.size, 1);
    assert.doesNotMatch([...b.local.values(), ...b.session.values()].join(), /SECRET|jana/);
  });
  test('who comes with a new idea from the web is not given the old one of another tab; a blocked or broken storage breaks nothing', () => {
    const b = browser(); D.save(b.win, work(), NOW);
    assert.equal(load(browser(b.local), NOW, true).build.description, '');
    assert.equal(load(b, NOW, true).build.description, 'Hlídat sklad', 'the work of this tab stays');
    const blocked = {}; for (const k of ['localStorage', 'sessionStorage']) Object.defineProperty(blocked, k, { get() { throw new Error('SecurityError'); } });
    D.save(blocked, work(), NOW); assert.equal(D.read(blocked, NOW), null);
    for (const bad of ['{', '5', '"x"', 'null', '{"build":5,"projectName":{},"at":1}']) assert.equal(load(browser(new Map(), new Map([[D.KEY, bad]]))).screen, 'build', bad);
  });
  test('a draft of the older wizard, whichever step it names', () => {
    const old = (o) => { const s = M.initialState('cs'); D.apply(s, { projectName: 'sklad', build: { v: 2, kind: 'web', description: 'Hlídat sklad', devices: 'both' }, aiChoice: 'claude', aiWindow: '', ...o }); return [s.screen, s.project.name, s.project.waiting, s.ai.window]; };
    assert.deepEqual(old({ screen: 'intro' }), ['build', 'sklad', false, 'always']);
    assert.deepEqual(old({ screen: 'project', build: undefined, waiting: true }), ['build', 'sklad', true, 'always'], 'the idea was asked for later');
    assert.deepEqual(old({ screen: 'build' }), ['build', 'sklad', false, 'always']);
    for (const screen of ['look', 'ai', 'building']) assert.deepEqual(old({ screen, aiWindow: 'day' }), ['project', 'sklad', true, 'day'], 'its project was ready: it goes on by itself');
    assert.deepEqual(old({ screen: 'building', started: 'sklad' }).slice(0, 3), ['building', 'sklad', false], 'the start is known: only watched');
  });
});

describe('the questions nobody is asked', () => {
  test('the server gets the same fields as before: a web app, computer and phone, any time', () => {
    const { answers, error } = checkAnswers(M.buildAnswers(st({ tz: 'Europe/Prague' })));
    assert.equal(error, undefined);
    assert.deepEqual(Object.keys(answers).sort(), ['advisor', 'aiMode', 'aiWindow', 'build', 'chat', 'collaborators', 'deploy', 'design', 'notify', 'projectLanguage', 'run', 'sessions', 'timezone', 'trialIssue']);
    assert.deepEqual([answers.aiWindow, answers.deploy, answers.sessions, answers.aiMode], ['always', 'pages', 'claude-routines', 'chat-task']);
    const block = JSON.parse(/```json\n([^]*?)\n```/.exec(answers.advisor)[1]);
    assert.deepEqual([block.profile, block.params.devices, block.params.unknown], ['web-pwa', ['computer', 'iphone', 'android'], 2], 'who uses it and the shared data were not answered: it says so');
  });
});

describe('another AI', () => {
  const at = (o = {}) => st({ screen: 'ai', ...o, project: { lookup: { exists: true, appInstalled: true, scope: 'selected' }, ...o.project } });
  test('the last step leads there and the whole path is kept', () => {
    const steps = { steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: 'pending' }] };
    for (const l of LANGS) {
      assert.match(html(st({ screen: 'building', progress: steps }), l), /data-action="other-ai"/, l);
      const out = html(at({ ai: { choice: 'copilot', window: 'always' } }), l, { ...cfg, aiSoon: [], backendUrl: 'https://w.example.test' });
      for (const part of ['data-action="finish-provider"', 'data-action="copilot-authorize"', 'id="notoken-copilot"', 'id="for-it"', 'data-field="hasServer"', 'data-field="budgetVis"']) assert.ok(out.includes(part), `${l} ${part}`);
      assert.ok(out.includes(R.esc(cat[l]['ai.billing'])));
    }
  });
  test('a project that already started with Claude cannot be switched: it says so before anything opens, and offers a new one', () => {
    const out = html(at({ ai: { choice: 'copilot', window: 'always' }, project: { started: 'sklad', startedAi: 'claude' } }), 'cs', { ...cfg, aiSoon: [] });
    assert.ok(out.includes(cat.cs['err.otherAi']) && out.includes('data-action="new-project"'));
    assert.doesNotMatch(out, /finish-provider/);
  });
});

describe('the walk without a network (`?demo=1`)', () => {
  test('nothing happens before the person presses; every link stays on the page; a reload finds the same place', async () => {
    const api = A.createDemoApi({ byHand: true }), seen = async () => { const r = await api.lookup('sklad'); return [r.exists, r.appInstalled]; };
    for (let i = 0; i < 5; i += 1) assert.deepEqual(await seen(), [false, false]);
    assert.equal(api.byHand('open-create'), true); assert.deepEqual(await seen(), [true, false]);
    api.byHand('open-install'); assert.deepEqual(await seen(), [true, true]);
    await api.createProject('sklad', { aiMode: 'chat-task' });
    const ai = async () => (await api.progress('sklad')).steps.at(-1).state;
    for (let i = 0; i < 12; i += 1) assert.equal(await ai(), 'pending');
    api.byHand('open-claude');
    let polls = 0; while (await ai() !== 'done') { polls += 1; assert.ok(polls < 20); }
    assert.ok(polls > 2, 'the person sees the page that waits');
    assert.equal(api.byHand('next'), false);
    const again = A.createDemoApi({ byHand: true });
    again.resume(st({ claudeOpened: 'sklad', project: { started: 'sklad', startedAi: 'claude' } }));
    assert.equal((await again.lookup('sklad')).appInstalled, true);
    for (let i = 0; i < 10; i += 1) await again.progress('sklad');
    assert.equal((await again.progress('sklad')).steps.at(-1).state, 'done');
  });
});

test('the sentence about connected applications stands on every page of the last step, also after the end', () => {
  const steps = (ai) => ({ steps: [{ id: 'install', state: 'done' }, { id: 'ai', state: ai }] });
  for (const l of LANGS) for (const [ai, claudeOpened] of [['pending', ''], ['pending', 'sklad'], ['done', 'sklad']]) assert.ok(html(st({ screen: 'building', claudeOpened, progress: steps(ai) }), l).includes(R.esc(cat[l]['building.claude.apps'])), `${l} ${ai}`);
});
