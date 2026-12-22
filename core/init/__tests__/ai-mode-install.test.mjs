// T50e (#533): "Finish with Claude" writes `ai.mode: chat-task` into the config at the installation (wizard -> issue form `### AI mode` -> `stagedInit` -> `init`),
// and the idea issue does not state neutral defaults as facts. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInit, starterConfig } from '../init.mjs';
import { stagedInit } from '#core/setup/ci.mjs';
import { parseIssueForm, AI_MODE_KEY } from '#core/setup/issue-form.mjs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { paramFields, firstWinIssue } from '#core/template/advisor.mjs';
import { tmp } from '#core/doctor/__tests__/helpers.mjs';
import { t } from '#core/i18n/index.mjs';

const base = { repo: 'acme/demo', owner: 'acme', deploy: 'pages', sessions: 'claude-routines' };
const configOf = (dir) => JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8'));

test('starterConfig: aiMode chat-task writes `ai.mode`; nothing / routines-api keeps the short file as it was (backward compatible)', () => {
  assert.deepEqual(starterConfig({ ...base, aiMode: 'chat-task' }).ai, { mode: 'chat-task' });
  assert.equal(starterConfig({ ...base }).ai, undefined);
  assert.equal(starterConfig({ ...base, aiMode: 'routines-api' }).ai, undefined);
  parseProjectConfig(starterConfig({ ...base, aiMode: 'chat-task' })); // the schema knows the section (T50d)
});

test('runInit: aiMode reaches teamwain.config.json; an unknown value is refused before anything is written', () => {
  const dir = tmp();
  const r = runInit({ ...base, dir, teamwainDir: process.cwd(), aiMode: 'chat-task' });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(configOf(dir).ai, { mode: 'chat-task' });
  const bad = tmp();
  const b = runInit({ ...base, dir: bad, teamwainDir: process.cwd(), aiMode: 'chat' });
  assert.equal(b.code, 2);
  assert.match(b.lines.join('\n'), /aiMode must be/);
  assert.equal(existsSync(join(bad, 'teamwain.config.json')), false, 'nothing written');
  const plain = tmp();
  assert.equal(runInit({ ...base, dir: plain, teamwainDir: process.cwd() }).code, 0);
  assert.equal(configOf(plain).ai, undefined, 'without the option the config has no `ai`');
});

test('stagedInit (the installation of the template repository): the mode from the issue form lands in the config; without it there is no `ai`', () => {
  const run = (extra) => { const dir = tmp(); const r = stagedInit({ ...base, ref: 'v1.2.3', packageJson: 'create', dir, lockfile: () => '{}', ...extra }); assert.equal(r.code, 0, r.lines.join('\n')); return configOf(dir); };
  assert.deepEqual(run({ aiMode: 'chat-task' }).ai, { mode: 'chat-task' });
  assert.equal(run({}).ai, undefined);
});

test('the issue form: `### AI mode` is read as aiMode (any case), a wrong value is an error, a form without it has none; the field is not in the form of the template', () => {
  const form = (v) => `### Deployment\n\npages\n\n### AI mode\n\n${v}\n`;
  assert.equal(parseIssueForm(form('chat-task')).aiMode, 'chat-task');
  assert.equal(parseIssueForm(form('Chat-Task')).aiMode, 'chat-task');
  assert.equal(parseIssueForm(form('routines-api')).aiMode, 'routines-api');
  assert.equal(parseIssueForm(form('_No response_')).aiMode, undefined);
  const wrong = parseIssueForm(form('chat'));
  assert.equal(wrong.aiMode, undefined);
  assert.ok(wrong.errors.some((e) => /AI mode/.test(e)));
  assert.equal(parseIssueForm('### Deployment\n\npages\n').aiMode, undefined);
  assert.equal(AI_MODE_KEY, 'aiMode');
  for (const lang of ['en', 'cs', 'de']) assert.ok(parseIssueForm(`### ${t('setup.form.label.aiMode', {}, lang)}\n\nchat-task\n`).aiMode === 'chat-task', lang);
});

test('the idea issue: an answer left as "I do not know" is "not decided yet", never me · computer · none as a fact; real answers and phones of an app stay', () => {
  const U = 'not decided yet';
  const p = (o) => ({ audience: 'me', devices: ['computer'], distribution: 'link', data: 'none', offline: 'no', kind: 'web', unknown: 0, ...o });
  assert.deepEqual(paramFields(p({}), U), ['audience: me', 'devices: computer', 'distribution: link', 'data: none', 'offline: no'], 'nothing unknown: the facts');
  assert.deepEqual(paramFields(p({ unknown: 3 }), U), [`audience: ${U}`, `devices: ${U}`, 'distribution: link', `data: ${U}`, 'offline: no']);
  assert.deepEqual(paramFields(p({ unknown: 1, audience: 'family', data: 'shared', devices: ['iphone', 'android'] }), U), ['audience: family', 'devices: iphone, android', 'distribution: link', 'data: shared', 'offline: no'], 'other values are answers');
  assert.equal(paramFields(p({ unknown: 2, kind: 'app', devices: ['computer'] }), U)[1], 'devices: computer', 'a mobile app: devices is not an answer of the person');
  assert.equal(paramFields({ ...p({}), unknown: undefined }, U)[0], 'audience: me', 'an old block without `unknown`');
});

test('firstWinIssue puts the sentence in the language of the issue (en / cs / de)', () => {
  const outcome = (unknown) => ({ result: { appName: 'Demo', firstWin: 'x', params: { audience: 'me', devices: ['computer'], distribution: 'link', data: 'none', offline: 'no', kind: 'web', unknown } }, decision: { profile: 'web-pwa' } });
  for (const [lang, word] of [['en', 'not decided yet'], ['cs', 'zatím neurčeno'], ['de', 'noch nicht festgelegt']]) {
    const body = firstWinIssue(outcome(3), lang).body;
    assert.ok(body.includes(`audience: ${word}`) && body.includes(`data: ${word}`), lang);
    assert.doesNotMatch(body, /audience: me/, lang);
    assert.match(firstWinIssue(outcome(0), lang).body, /audience: me · devices: computer/, `${lang}: no unknown, the facts`);
  }
});
