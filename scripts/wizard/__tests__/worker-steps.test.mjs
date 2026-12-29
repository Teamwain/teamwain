// T92q (#1048): where invited people get stuck: what the wizard writes after its answer. The real migrations and the real SQL on SQLite; GitHub and KV are the fakes of the harness.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { ERRORS, STEPS, chosen, projectKey, stepsOf } from '../../../worker/src/steps.mjs';
import { SKIP_IN_SNAPSHOT } from '../../release/__tests__/dev-repo.mjs';
import { SESSIONS } from '../../../core/setup/answers.mjs';
import { captureConsole, signIn } from './worker-harness.mjs';
import { NOW, stepsWorld } from './worker-steps-helpers.mjs';

const M = createRequire(import.meta.url)('../../../wizard/js/model.js');
const block = (over = {}) => `<!-- teamwain-profile v1 -->\n\`\`\`json\n${JSON.stringify({ schema: 'teamwain-profile/1', profile: 'web-pwa', params: { kind: 'app', distribution: 'link' }, appName: 'Tajny nazev', firstWin: 'Tajny napad', ...over }, null, 2)}\n\`\`\`\n`;
const START = { repo: 'tajny-projekt', answers: { projectLanguage: 'cs', sessions: 'claude-routines', aiMode: 'chat-task', advisor: block() } };
const HOUR = 3600_000;

describe('steps: what is written', () => {
  test('from the invitation to the connected AI, each step at its first time', async () => {
    const w = stepsWorld(); const { token } = await w.enter();
    assert.deepEqual(w.steps().map((s) => s.step), ['signin']);
    w.state.now += HOUR;
    assert.equal((await w.req('POST', '/api/projects', { token, body: START })).status, 201);
    await w.settled();
    w.gh.issues = [{ title: '[teamwain:start] x', number: 1, user: { login: 'alice' }, body: '### AI mode\n\nchat-task\n', created_at: '2026-12-24T18:00:00Z' }];
    w.gh.configExists = true;
    w.state.now += HOUR;
    for (let i = 0; i < 3; i += 1) { await w.req('GET', '/api/projects/tajny-projekt/progress', { token }); w.state.now += HOUR; await w.settled(); }
    const at = (h) => new Date(NOW + h * HOUR).toISOString();
    assert.deepEqual(w.steps(), [
      { step: 'idea', reached_at: at(1), error: null, app: null, ai: null }, { step: 'install', reached_at: at(2), error: null, app: null, ai: null },
      { step: 'project', reached_at: at(1), error: null, app: 'web', ai: 'claude' }, { step: 'signin', reached_at: at(0), error: null, app: null, ai: null },
    ]);
    assert.equal(w.kv.store.get(projectKey(w.id)), 'alice/tajny-projekt', 'the regular check knows where to look');
    w.gh.comments = [{ user: { login: 'alice' }, body: '<!-- teamwain-ai-connected v1 -->' }];
    await w.req('GET', '/api/projects/tajny-projekt/progress', { token });
    await w.settled();
    assert.ok(w.steps().some((s) => s.step === 'ai' && s.reached_at));
  });

  test('an error stands at the step it stopped, the last one wins, and goes no further once the step is reached', async () => {
    const w = stepsWorld(); const { token } = await w.enter();
    const start = async () => { await w.req('POST', '/api/projects', { token, body: START }); await w.settled(); return w.steps().find((s) => s.step === 'project'); };
    w.gh.admin = false;
    assert.deepEqual([(await start()).reached_at, (await start()).error], [null, 'not-admin']);
    w.gh.admin = true; w.gh.installed = false;
    assert.equal((await start()).error, 'app-not-installed');
    w.gh.installed = true;
    const done = await start();
    assert.ok(done.reached_at);
    w.gh.admin = false;
    assert.deepEqual(await start(), done);
  });

  test('in the order of the wizard, lookup and then the start: the error stands at the installation, Lidé shows it, and a start that worked ends it', { skip: SKIP_IN_SNAPSHOT }, async () => {
    const { journeys } = await import('../../../admin/src/steps.mjs');
    const w = stepsWorld(); const { token } = await w.enter();
    const install = () => w.steps().find((s) => s.step === 'install');
    const shown = async () => (await journeys(w.env, w.state.now)).get(w.id);
    const start = async () => { const { status } = await w.req('POST', '/api/projects', { token, body: START }); await w.settled(); return status; };
    w.gh.installed = false;
    assert.equal((await w.req('GET', '/api/projects/tajny-projekt/lookup', { token })).status, 200);
    await w.settled();
    assert.ok(w.steps().find((s) => s.step === 'project').reached_at);
    assert.equal(await start(), 409);
    assert.deepEqual([install().reached_at, install().error], [null, 'app-not-installed']);
    const { step, error } = await shown();
    assert.deepEqual([step, error], ['install', 'app-not-installed']);
    w.checkColumns();
    w.gh.installed = true;
    assert.equal(await start(), 201);
    assert.deepEqual([install().error, (await shown()).error], [null, null]);
  });

  test('switched off, or a person without an invitation: nothing is asked and nothing is written', async () => {
    const off = stepsWorld({ INVITES: 'off' }); const { token } = await signIn(off);
    await off.req('POST', '/api/projects', { token, body: START });
    await off.settled();
    assert.deepEqual([off.db.asked, off.state.later.length], [0, 0]);
    const w = stepsWorld(); const stranger = await signIn(w);
    await w.req('POST', '/api/projects', { token: stranger.token, body: START });
    await w.req('GET', '/api/me', { token: stranger.token });
    await w.settled();
    assert.deepEqual(w.steps(), []);
  });

  test('12 months after the invitation nothing more is written', async () => {
    const w = stepsWorld(); const { token } = await w.enter();
    w.sqlite.prepare('UPDATE invitations SET redeemed_at = ?').run(new Date(NOW - 366 * 24 * HOUR).toISOString());
    await w.req('POST', '/api/projects', { token, body: START });
    await w.settled();
    assert.deepEqual(w.steps().map((s) => s.step), ['signin']);
  });
});

describe('steps: an outage changes nothing for the person', () => {
  test('the database refuses or never answers when a step is written: the same answer, right away', async () => {
    const answers = [];
    const breaks = { none() {}, refuses: (w) => { w.db.breakSteps = 'throw'; }, silent: (w) => { w.db.breakSteps = 'hang'; } };
    for (const [name, broken] of Object.entries(breaks)) {
      const w = stepsWorld(); const { token } = await w.enter();
      w.sqlite.exec('DELETE FROM steps');
      broken(w);
      const { result, lines } = await captureConsole(async () => {
        const out = [];
        for (const [method, path, body] of [['GET', '/api/me'], ['GET', '/api/projects/proj/lookup'], ['POST', '/api/projects', START], ['GET', '/api/projects/proj/progress']]) {
          const res = await w.req(method, path, { token, body });
          out.push([res.status, [...res.headers], await res.text()]);
        }
        if (name !== 'silent') await w.settled();
        return out;
      });
      answers.push(result);
      assert.equal(w.steps().length > 0, name === 'none', name);
      assert.doesNotMatch(lines.join('\n'), /secret detail|tajny|alice/, name);
      if (name === 'refuses') assert.ok(lines.some((l) => JSON.parse(l).evt === 'steps-failed'));
    }
    assert.deepEqual(answers[1], answers[0]);
    assert.deepEqual(answers[2], answers[0]);
    assert.deepEqual(answers[0].map(([status]) => status), [200, 200, 201, 200]);
  });

  test('the entry of the Worker hands the writing to waitUntil', () => {
    assert.match(readFileSync(new URL('../../../worker/src/index.mjs', import.meta.url), 'utf8'), /async fetch\(request, env, ctx\)[\s\S]*waitUntil: \(work\) => ctx\?\.waitUntil\(work\)/);
  });
});

describe('steps: only our own words', () => {
  test('whatever is sent, no column holds a text of a person, a name of a project, an e-mail or an IP address', async () => {
    const w = stepsWorld(); const { token } = await w.enter();
    const EVIL = 'Tajny text';
    for (const answers of [
      { ...START.answers, sessions: EVIL }, { [EVIL]: 'x' }, { ...START.answers, advisor: EVIL }, { advisor: block({ profile: EVIL, params: { kind: EVIL, distribution: EVIL } }) }, { advisor: block({ params: null }) }, START.answers,
    ]) await w.req('POST', '/api/projects', { token, body: { repo: 'tajny-projekt', answers } });
    await w.req('POST', '/api/projects', { token, body: { repo: EVIL, answers: {} } });
    await w.settled();
    w.checkColumns();
    assert.ok(w.steps().length >= 3);
    for (const [route, error] of [['projects', EVIL], ['projects', `answers.${EVIL}`], ['handover', 'ida@example.com']]) assert.ok(ERRORS.includes(stepsOf(route, 400, { error })[0].error), error);
  });

  test('the table refuses any other word by itself', () => {
    const w = stepsWorld();
    w.invite({ id: 'x' });
    const add = (row) => w.sqlite.prepare(`INSERT INTO steps (invitation_id, ${Object.keys(row).join(', ')}) VALUES ('x', ${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
    for (const row of [{ step: 'other' }, { step: 'ai', app: 'my shop' }, { step: 'ai', ai: 'gpt' }, { step: 'ai', error: 'a b' }, { step: 'ai', error: '10.0.0.1' }, { step: 'ai', error: 'ida@example.com' }, { step: 'ai', error: 'a'.repeat(41) }]) assert.throws(() => add(row), /CHECK/, JSON.stringify(row));
    for (const step of STEPS) add({ step });
    for (const error of ERRORS) w.sqlite.prepare("UPDATE steps SET error = ? WHERE step = 'ai'").run(error);
  });

  test('deleting an invitation deletes its steps and weeks', async () => {
    const w = stepsWorld(); await w.enter();
    w.sqlite.prepare("INSERT INTO weekly_changes VALUES (?, '2026-12-21', 1, 1)").run(w.id);
    w.sqlite.prepare('DELETE FROM invitations WHERE id = ?').run(w.id);
    assert.deepEqual([w.steps(), w.sqlite.prepare('SELECT * FROM weekly_changes').all()], [[], []]);
  });

  test('every choice of the wizard is known: the kinds of the app and the AIs', () => {
    const said = (kind, ai) => { const s = M.initialState('en'); s.project.name = 'proj'; s.build.kind = kind; s.ai.choice = ai; return chosen(M.buildAnswers(s)); };
    for (const kind of M.KINDS) assert.equal(said(kind, 'claude').app, kind);
    assert.deepEqual(['claude', 'chatgpt', 'copilot'].map((ai) => said('web', ai).ai), ['claude', 'codex', 'copilot']);
    for (const sessions of SESSIONS.filter((s) => s !== 'agent-cli')) assert.ok(chosen({ sessions }).ai, sessions);
    assert.deepEqual([chosen({ advisor: block({ firstWin: ' ' }) }).idea, chosen({ advisor: block() }).idea, chosen(undefined)], [false, true, { app: null, ai: null, idea: false }]);
  });
});
