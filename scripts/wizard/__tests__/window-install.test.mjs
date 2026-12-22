// T50g (#543): the answers of the wizard (`aiWindow`, `timezone`) travel the WHOLE way: buildAnswers -> worker checkAnswers -> issue body -> `setup --ci` -> `ai.window` / `project.timezone` of the config.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_WINDOW_DAY } from '#core/dispatch/ai-mode.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { parseIssueForm } from '#core/setup/issue-form.mjs';
import { checkAnswers, issueBody } from '../../../worker/src/input.mjs';
import { DATE, fakeGithub, noDoctor, project } from '../../../core/setup/__tests__/fake-gh.mjs';
import { wiz } from './helpers.mjs';

const M = wiz('model');
const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const ENV = { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' };
const state = (o = {}) => ({ ...M.initialState('cs'), tz: 'Europe/Prague', ...o });
const claude = (window) => state({ ai: { choice: 'claude', window } });

/** wizard state -> the answers the backend accepts -> the body of the issue */
const bodyOf = (st) => { const r = checkAnswers(M.buildAnswers(st)); assert.equal(r.error, undefined); return issueBody(r.answers); };
async function install(body) {
  const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: '[teamwain:start] Install teamwain', author_association: 'OWNER', body, labels: [] }], forbidden: [/\/rulesets$/] });
  const dir = project();
  const r = await runSetupCi({ issue: 1, dir, env: ENV, exec: f.exec, doctor: noDoctor, date: DATE });
  return { r, config: JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')) };
}

test('buildAnswers: the Claude path sends aiWindow + timezone, another path sends neither', () => {
  assert.deepEqual([M.buildAnswers(claude('day')).aiWindow, M.buildAnswers(claude('day')).timezone], ['day', 'Europe/Prague']);
  assert.equal(M.buildAnswers(claude('always')).aiWindow, 'always');
  assert.equal(M.buildAnswers(claude('rubbish')).aiWindow, 'day', 'an unknown choice = the default');
  assert.equal(M.buildAnswers(state({ tz: 'x y', ai: { choice: 'claude', window: 'day' } })).timezone, 'UTC');
  const other = M.buildAnswers(state({ ai: { choice: 'api', window: 'day' } }));
  assert.equal(other.aiWindow, undefined);
  assert.equal(other.timezone, undefined);
});

test('worker checkAnswers: aiWindow is day | always, a timezone of a bad shape becomes UTC (no error), other keys stay refused', () => {
  assert.equal(checkAnswers({ aiWindow: 'night' }).error, 'answers.aiWindow');
  assert.equal(checkAnswers({ timezone: 'Europe/Prague' }).answers.timezone, 'Europe/Prague');
  for (const bad of ['x y', '../etc', 'A'.repeat(65), '1abc', '### Time zone']) assert.equal(checkAnswers({ timezone: bad }).answers.timezone, 'UTC', bad);
  assert.equal(checkAnswers({ timezoneX: 'UTC' }).error, 'answers.timezoneX');
});

test('end to end: "daytime" -> ai.window {7, 22} and project.timezone', async () => {
  const body = bodyOf(claude('day'));
  assert.deepEqual([parseIssueForm(body).aiWindow, parseIssueForm(body).timezone], ['day', 'Europe/Prague']);
  const { r, config } = await install(body);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(config.ai, { mode: 'chat-task', window: { ...AI_WINDOW_DAY } });
  assert.equal(config.project.timezone, 'Europe/Prague');
});

test('end to end: "round the clock" -> ai.window "always"; the API path writes neither window nor a time zone', async () => {
  const always = await install(bodyOf(claude('always')));
  assert.equal(always.r.code, 0, always.r.lines.join('\n'));
  assert.deepEqual(always.config.ai, { mode: 'chat-task', window: 'always' });
  const api = await install(bodyOf(state({ ai: { choice: 'api', window: 'day' } })));
  assert.equal(api.r.code, 0, api.r.lines.join('\n'));
  assert.equal(api.config.ai, undefined);
  assert.equal(api.config.project.timezone, 'UTC');
});

test('an older form (no window, no time zone) still installs: chat-task without `window` = always; an unknown time zone name only warns', async () => {
  const old = await install(bodyOf(claude('day')).replace(/### AI window\n\n.*\n\n?/, '').replace(/### Time zone\n\n.*\n?/, ''));
  assert.equal(old.r.code, 0, old.r.lines.join('\n'));
  assert.deepEqual(old.config.ai, { mode: 'chat-task' });
  const odd = await install(bodyOf(claude('day')).replace('Europe/Prague', 'Mars/Olympus'));
  assert.equal(odd.r.code, 0, odd.r.lines.join('\n'));
  assert.equal(odd.config.project.timezone, 'UTC');
});

test('a section a NEWER wizard adds is ignored by the template parser (the installation does not stop)', async () => {
  const { r, config } = await install(`${bodyOf(claude('day'))}\n### Something new\n\nvalue\n`);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(config.ai.mode, 'chat-task');
});

test('init refuses a window without the chat task and a time zone the runtime does not know (nothing is written)', async () => {
  const { runInit } = await import('#core/init/init.mjs');
  const dir = project();
  const base = { dir, repo: 'acme/demo', owner: 'acme', deploy: 'pages' };
  assert.equal(runInit({ ...base, aiWindow: 'day' }).code, 2);
  assert.equal(runInit({ ...base, aiMode: 'chat-task', aiWindow: 'night' }).code, 2);
  assert.equal(runInit({ ...base, timezone: 'Mars/Olympus' }).code, 2);
});

test('adoptTickWithoutCron: only the tick that differs from the rendered one by exactly the schedule block is adopted; a hand-edited tick stays a conflict', async () => {
  const { adoptTickWithoutCron } = await import('#core/setup/ci.mjs');
  const { stripTickCron } = await import('#core/init/workflows.mjs');
  const { mkdirSync, writeFileSync, mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { sha256 } = await import('#core/init/manifest.mjs');
  const rel = '.github/workflows/dispatch-tick.yml';
  const rendered = 'name: t\n# TICK-CRON-BEGIN x\non:\n  schedule:\n    - cron: \'* * * * *\'\n# TICK-CRON-END\n  workflow_dispatch:\n';
  const setup = (disk) => {
    const root = mkdtempSync(join(tmpdir(), 'teamwain-adopt-')); const stage = mkdtempSync(join(tmpdir(), 'teamwain-adopt-s-'));
    for (const [d, text] of [[root, disk], [stage, rendered]]) { mkdirSync(join(d, '.github', 'workflows'), { recursive: true }); writeFileSync(join(d, rel), text); }
    mkdirSync(join(stage, '.teamwain'), { recursive: true });
    writeFileSync(join(stage, '.teamwain', 'manifest.json'), JSON.stringify({ schemaVersion: 1, ref: 'v', files: { [rel]: { sha256: sha256(rendered) } } }));
    return { root, stage };
  };
  const fingerprint = (stage) => JSON.parse(readFileSync(join(stage, '.teamwain', 'manifest.json'), 'utf8')).files[rel].sha256;
  const plain = stripTickCron(rendered);
  const a = setup(plain);
  assert.equal(adoptTickWithoutCron({ ...a, files: [rel] }), true);
  assert.equal(fingerprint(a.stage), sha256(plain));
  const edited = setup(`${plain}# my change\n`);
  assert.equal(adoptTickWithoutCron({ ...edited, files: [rel] }), false);
  assert.equal(fingerprint(edited.stage), sha256(rendered), 'a hand-edited tick keeps the recorded fingerprint (= a conflict later, never overwritten)');
});
