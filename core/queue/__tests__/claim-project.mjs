// T155 / T214: a project from `init`, a task of the role Zadavatel, an idea with its plan and the command `claim` run as the role runs it. Shared by hourly-claim.test.mjs and start-modes-claim.test.mjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmp } from '#core/init/__tests__/helpers.mjs';
import { runInit } from '#core/init/init.mjs';
import { connectionState, taskText } from '#core/connections/state.mjs';

const BIN = fileURLToPath(new URL('../bin/prompt-queue.mjs', import.meta.url)), OWNER = 'acme';
const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...a], { cwd, stdio: 'pipe' });

/** A project as `init` writes it, committed, with `origin/main`; `settings` = the folder with the settings alone. */
export function project(change = () => {}, options = { aiMode: 'chat-task' }) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: process.cwd(), ref: 'v1.2.3', language: 'en', ...options }).code, 0);
  const file = join(dir, 'teamwain.config.json'), cfg = JSON.parse(readFileSync(file, 'utf8'));
  cfg.trust = { ...cfg.trust, actors: [OWNER] }; cfg.plan = { first: true };
  change(cfg, dir);
  writeFileSync(file, JSON.stringify(cfg)); mkdirSync(join(dir, 'src'), { recursive: true }); writeFileSync(join(dir, 'src', 'app.ts'), 'export const a = 1;\n');
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', 'x'); git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const settings = tmp(), pack = execFileSync('git', ['archive', 'origin/main', 'teamwain.config.json', 'deploy'], { cwd: dir });
  execFileSync('tar', ['-x', '-C', settings], { input: pack });
  return { dir, settings };
}
export const body = ({ plan = context, risk = 'B', touches = '+src/core/days.ts, src/app.ts', depends = '', model = 'sonnet', idea = 4 } = {}) => `<!-- prompt-meta v1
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
export const person = { user: { login: OWNER, type: 'User' }, author_association: 'OWNER' };
export const viaAi = { performed_via_github_app: { id: 1, slug: 'claude' } };
/** When the ready label was put on; GitHub gives the task the same time of its last change. */
export const LABELED_AT = '2026-12-28T08:14:00Z';
export const step = (number, over = {}, label = 'prompt:ready') => ({ number, title: 'Step', state: 'open', labels: [{ name: 'prompt' }, { name: label }], body: body(), comments: [], updated_at: LABELED_AT, ...person, ...viaAi, ...over });
export const said = (id, text, over = {}) => ({ id, body: text, created_at: `2026-12-28T08:0${id}:00Z`, updated_at: `2026-12-28T08:0${id}:00Z`, ...person, ...over });
const PLAN = ['<!-- teamwain-idea v1 ask -->', '<!-- teamwain-plan v1 -->'];
/** The idea with its plan, made by the real command of the role. */
export function planned(p, answers) {
  const draft = { plan: { does: ['Write down days off.'], who: 'Only you, on your device.', data: 'Names and days.', undo: 'A trash for 30 days.', check: 'Tried with made-up names.', flows: 'Reads nothing from elsewhere and sends nothing.', steps: ['A list'], not: [] }, links: [], questions: [] };
  const at = tmp(), file = (n, v) => { const f = join(at, n); writeFileSync(f, JSON.stringify(v)); return f; };
  const idea = { number: 4, state: 'open', labels: [{ name: 'teamwain:idea' }], body: 'Days off', ...person };
  const r = spawnSync(process.execPath, [fileURLToPath(new URL('../../connections/bin/connections.mjs', import.meta.url)), 'render', '--issue', file('i', idea), '--comments', file('c', []), '--draft', file('d', draft)], { env: { ...process.env, TEAMWAIN_PROJECT_ROOT: p.settings }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  for (const mark of PLAN) assert.ok(r.stdout.includes(mark), mark);
  return { 4: { issue: idea, comments: [said(1, r.stdout.trimEnd(), viaAi), ...answers] } };
}
/** What the role copies into every step from the confirmed plan (`connections.mjs state`). */
let context = '';
export const useContextOf = (p) => { const { issue, comments } = planned(p, YES)[4]; context = taskText(connectionState(issue, comments, [OWNER], { plan: true }), 'en').context; };
export const YES = [said(2, 'Yes, build it'), said(3, '<!-- teamwain-idea v1 done -->\nSteps: #5', viaAi)];
export const BY_AI = { event: 'labeled', label: { name: 'prompt:ready' }, actor: { login: OWNER, type: 'User' }, ...viaAi, created_at: LABELED_AT };
export function claim(p, issues, { ideas = planned(p, YES), model = 'sonnet', deps = {}, comments = [], events = [BY_AI], n = [], bin = BIN } = {}) {
  const file = join(tmp(), 'issues.json');
  writeFileSync(file, JSON.stringify({ issues, dependencies: deps, ideas, history: Object.fromEntries(issues.map((i) => [i.number, { comments, events }])) }));
  return claimFile(p, file, { model, n, bin });
}
/** The command over a prepared file. */
export function claimFile(p, file, { model = 'sonnet', n = [], bin = BIN } = {}) {
  const r = spawnSync(process.execPath, [bin, 'claim', '--day', ...(model === null ? [] : [model]), ...n, '--issues-json', file], { cwd: p.dir, env: { ...process.env, TEAMWAIN_PROJECT_ROOT: p.settings }, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}
