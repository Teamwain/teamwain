// T155: in a project the setup wizard makes (`ai.mode: chat-task`) a step really starts after the person agreed. Seen live 28. 12. 2026: the plan was confirmed, the steps were ready and nothing was ever built, because `claim` wanted a review
// of the task that nobody writes there. The project comes from `init`, the tasks have the shape of the role Zadavatel, and the command runs as the role runs it: the settings unpacked into a temporary root, the clone in the current folder.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '#core/init/__tests__/helpers.mjs';
import { runInit } from '#core/init/init.mjs';
import { connectionState, taskText } from '#core/connections/state.mjs';
import { hourlyConfig, isHourly } from '../issue-gate.mjs';

const BIN = fileURLToPath(new URL('../bin/prompt-queue.mjs', import.meta.url)), OWNER = 'acme';
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });

/** A project as `init` writes it, committed, with `origin/main`; `settings` = the folder with the settings alone. */
function project(change = () => {}) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: process.cwd(), ref: 'v1.2.3', language: 'en', aiMode: 'chat-task' }).code, 0);
  const file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.trust = { ...cfg.trust, actors: [OWNER] }; cfg.plan = { first: true };
  change(cfg, dir);
  writeFileSync(file, JSON.stringify(cfg)); mkdirSync(join(dir, 'src'), { recursive: true }); writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x'); git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const settings = tmp(), pack = execFileSync('git', ['archive', 'origin/main', 'teamwain.config.json', 'deploy'], { cwd: dir });
  execFileSync('tar', ['-x', '-C', settings], { input: pack });
  return { dir, settings };
}
const body = ({ plan = CONTEXT, risk = 'B', touches = '+src/core/days.ts, src/app.ts', depends = '', model = 'sonnet', idea = 4 } = {}) => `<!-- prompt-meta v1
label: IDEA-4-1
model: ${model}
priority: 2
risk: ${risk}
touches: ${touches}
${depends ? `depends: ${depends}\n` : ''}budget: 45
-->
MODEL: ${model}
${idea ? `<!-- teamwain-idea-source: #${idea} -->\n` : ''}
## CONTEXT
Names and days off.

${plan}

## STEP 0
\`git fetch origin main\`

## Acceptance criteria
- [ ] a test

## Production verification
Open the app.

## STOP
A secret.

## DO NOT
Nothing outside touches.

## REPORT
What changed.
`;
const person = { user: { login: OWNER, type: 'User' }, author_association: 'OWNER' };
const viaAi = { performed_via_github_app: { id: 1, slug: 'claude' } };
const step = (number, over = {}, label = 'prompt:ready') => ({ number, title: 'Step', state: 'open', labels: [{ name: 'prompt' }, { name: label }], body: body(), comments: [], ...person, ...viaAi, ...over });
const said = (id, text, over = {}) => ({ id, body: text, created_at: `2026-12-28T08:0${id}:00Z`, updated_at: `2026-12-28T08:0${id}:00Z`, ...person, ...over });
const PLAN = ['<!-- teamwain-idea v1 ask -->', '<!-- teamwain-plan v1 -->'];
/** The idea with its plan, made by the real command of the role. */
function planned(p, answers) {
  const draft = { plan: { does: ['Write down days off.'], who: 'Only you, on your device.', data: 'Names and days.', undo: 'A trash for 30 days.', check: 'Tried with made-up names.', steps: ['A list'], not: [] }, links: [], questions: [] };
  const at = tmp(), file = (n, v) => { const f = join(at, n); writeFileSync(f, JSON.stringify(v)); return f; };
  const idea = { number: 4, state: 'open', labels: [{ name: 'teamwain:idea' }], body: 'Days off', ...person };
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../../connections/bin/connections.mjs', import.meta.url)), 'render', '--issue', file('i', idea), '--comments', file('c', []), '--draft', file('d', draft)], { env: { ...process.env, TEAMWAIN_PROJECT_ROOT: p.settings }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const mark of PLAN) assert.ok(r.stdout.includes(mark), mark);
  return { 4: { issue: idea, comments: [said(1, r.stdout.trimEnd(), viaAi), ...answers] } };
}
/** What the role copies into every step from the confirmed plan (`connections.mjs state`). */
const contextOf = (p) => { const { issue, comments } = planned(p, YES)[4]; return taskText(connectionState(issue, comments, [OWNER], { plan: true }), 'en').context; };
const YES = [said(2, 'Yes, build it'), said(3, '<!-- teamwain-idea v1 done -->\nSteps: #5', viaAi)];
const BY_AI = { event: 'labeled', label: { name: 'prompt:ready' }, actor: { login: OWNER, type: 'User' }, ...viaAi, created_at: '2026-12-28T08:14:00Z' };
function claim(p, issues, { ideas = planned(p, YES), model = 'sonnet', deps = {} } = {}) {
  const file = join(tmp(), 'issues.json');
  writeFileSync(file, JSON.stringify({ issues, dependencies: deps, ideas, history: Object.fromEntries(issues.map((i) => [i.number, { comments: [], events: [BY_AI] }])) }));
  const r = spawnSync(process.execPath, [BIN, 'claim', '--day', ...(model ? [model] : []), '--issues-json', file], { cwd: p.dir, env: { ...process.env, TEAMWAIN_PROJECT_ROOT: p.settings }, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}

const p = project();
const CONTEXT = contextOf(p);

describe('claim of the hourly task (T155)', () => {
  test('the plan is confirmed and the step is ready: it is taken, whatever name of the model the AI gives', () => {
    for (const model of ['sonnet', 'claude-sonnet-5-6', 'opus', 'claude-opus-5-6', 'something new', null]) assert.deepEqual(claim(p, [step(5)], { model }), { code: 0, out: '5' }, String(model));
    assert.deepEqual(claim(p, [step(5, { body: body({ risk: 'A' }) })]), { code: 0, out: '5' });
  });
  test('the next step waits for the one before and starts behind it', () => {
    const two = [step(5), step(6, { body: body({ depends: '5' }) })];
    assert.equal(claim(p, two, { deps: { 5: { state: 'open', state_reason: null, labels: [] } } }).out, '5');
    assert.equal(claim(p, [two[1]], { deps: { 5: { state: 'closed', state_reason: 'completed', labels: [] } } }).out, '6');
  });
  test('nothing without the yes of the person: no answer, an answer of the AI under their name, a step nobody released', () => {
    for (const answers of [[], [said(2, 'Yes, build it', viaAi), YES[1]]]) assert.equal(claim(p, [step(5)], { ideas: planned(p, answers) }).code, 2);
    assert.equal(claim(p, [step(5, {}, 'prompt:draft')]).code, 2);
  });
  test('the text is still checked by the machine: a broken task, a stranger, a control file', () => {
    for (const [bad, why] of [[{ body: body().replace('## REPORT', '## Other') }, /REPORT/], [{ user: { login: 'mallory', type: 'User' }, author_association: 'NONE' }, /mallory/], [{ body: body({ touches: 'teamwain.config.json' }) }, /teamwain\.config\.json/], [{ body: body({ touches: 'src/missing.ts' }) }, /missing\.ts/]]) {
      const r = claim(p, [step(5, bad)]);
      assert.equal(r.code, 2, String(why)); assert.match(r.out, why);
    }
  });
  test('a risk B task an AI wrote outside every plan does not start; the one a person wrote does', () => {
    const lone = body({ idea: null });
    const r = claim(p, [step(5, { body: lone })]);
    assert.equal(r.code, 2); assert.match(r.out, /risk B and no "yes" of a person/);
    assert.equal(claim(p, [step(5, { body: lone, performed_via_github_app: null })]).out, '5');
    assert.equal(claim(p, [step(5, { body: body({ idea: null, risk: 'A' }) })]).out, '5');
  });
  test('a project without the plan: risk A starts, risk B from an idea says what is missing', () => {
    const old = project((cfg) => { delete cfg.plan; }), ideas = { 4: { issue: { number: 4, state: 'open', labels: [], body: 'x', ...person }, comments: [] } };
    assert.equal(claim(old, [step(5, { body: body({ risk: 'A' }) })], { ideas }).out, '5');
    assert.match(claim(old, [step(5)], { ideas }).out, /risk B and no "yes" of a person/);
  });
  test('other ways of running and a project that decided for itself keep the review', () => {
    const classic = project((cfg) => { delete cfg.ai; delete cfg.plan; });
    assert.match(claim(classic, [step(5)], { ideas: planned(p, YES) }).out, /TASK REVIEW|REVIZE ZADÁNÍ/);
    const wq = { labels: { state: { pripraveno: 'r' } }, limits: { day: {} } }, chat = { ai: { mode: 'chat-task' }, trust: { actors: ['a'] } };
    assert.equal(hourlyConfig(wq, chat).limits.day.reviewByValidator.enabled, true);
    const own = { ...wq, limits: { day: { reviewByValidator: { enabled: false } } } };
    assert.equal(hourlyConfig(own, chat), own);
    assert.equal(hourlyConfig(wq, {}), wq); assert.equal(isHourly(null), false);
  });
});
