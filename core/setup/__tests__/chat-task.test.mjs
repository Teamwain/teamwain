// T50d (#529): the checklist of the installation - the AI heading names the provider (it printed `{provider}`), and `ai.mode: chat-task` replaces the Routine item by "Finish with Claude".
import { test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { checklistBody, installItems, itemText, profileOfConfig, verifyItems } from '../checklist.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { project } from './fake-gh.mjs';

const profile = (over = {}) => ({ repo: 'acme/demo', sessions: 'claude-routines', deploy: 'none', notify: 'none', run: 'manual', trialIssue: 'ano', ...over });
const rows = (p) => installItems(p).map((item) => ({ item, state: 'todo' }));

test('the checklist issue names the AI provider in the heading, in every language (never the literal placeholder)', () => {
  for (const lang of LANGUAGES) {
    for (const sessions of ['claude-routines', 'codex', 'none']) {
      const body = checklistBody(rows(profile({ sessions })), lang);
      assert.doesNotMatch(body, /\{provider\}/, `${lang}/${sessions}`);
    }
  }
  assert.match(checklistBody(rows(profile()), 'en'), /## 🧠 AI \(Claude \(Routines\)\)/);
  assert.match(checklistBody(rows(profile({ sessions: 'codex' })), 'cs'), /## 🧠 AI \(Codex\)/);
});

test('chat-task: no Routine / id / token item, "Finish with Claude" instead; ticked only after the first run', () => {
  const ids = installItems(profile({ aiMode: 'chat-task' })).map((i) => i.id);
  assert.ok(ids.includes('finish-with-claude'));
  assert.ok(!ids.includes('routines'));
  const body = checklistBody(rows(profile({ aiMode: 'chat-task' })), 'en');
  assert.doesNotMatch(body, /TEAMWAIN_DISPATCH_ENV/);
  assert.match(body, /Finish with Claude/);
  resetMissing();
  for (const lang of LANGUAGES) itemText(installItems(profile({ aiMode: 'chat-task' })).find((i) => i.id === 'finish-with-claude'), lang);
  assert.deepEqual(missingKeys(), []);
});

test('backward compatible: without the flag (or with another mode) the Routine item is exactly as before', () => {
  for (const p of [profile(), profile({ aiMode: undefined }), profile({ aiMode: 'routines-api' })]) {
    const ids = installItems(p).map((i) => i.id);
    assert.ok(ids.includes('routines') && !ids.includes('finish-with-claude'));
  }
  assert.equal(profileOfConfig({ project: { repo: 'a/b' } }).aiMode, undefined);
  assert.equal(profileOfConfig({ project: { repo: 'a/b' }, ai: { mode: 'chat-task' } }).aiMode, 'chat-task');
  assert.equal(profileOfConfig({ project: { repo: 'a/b' }, ai: { mode: 'routines-api' } }).aiMode, undefined);
});

test('the beginner profile stays within its manual-step cap when it takes the chat-task path', () => {
  const manual = installItems(profile({ aiMode: 'chat-task', beginner: true })).filter((i) => i.who === 'user' && !i.optional && !i.ongoing);
  assert.deepEqual(manual.map((i) => i.id), ['finish-with-claude', 'step-ruleset']);
});

test('verify: todo until an issue / PR carries a state label the task sets (the first run), then done; an unreadable answer is unknown', async () => {
  const dir = project();
  writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo' }, files: { workQueue: 'deploy/work-queue.json' } }));
  const item = installItems(profile({ aiMode: 'chat-task' })).find((i) => i.id === 'finish-with-claude');
  const labelsSeen = [];
  const apiWith = (hit) => async (m, path) => { labelsSeen.push(path); return hit && path.includes(encodeURIComponent(hit)) ? [{ number: 1 }] : []; };
  const ctx = (api) => ({ api, repo: 'acme/demo', root: dir, config: {}, releaseTrain: {}, profile: profile({ aiMode: 'chat-task' }) });
  const [none] = await verifyItems([item], ctx(apiWith(null)));
  assert.equal(none.state, 'todo');
  const q = JSON.parse(readFileSync(join(dir, 'deploy', 'work-queue.json'), 'utf8')).labels.state;
  const [ran] = await verifyItems([item], ctx(apiWith(q.review)));
  assert.equal(ran.state, 'done');
  const [broken] = await verifyItems([item], ctx(async () => { throw new Error('403'); }));
  assert.equal(broken.state, 'unknown');
});
