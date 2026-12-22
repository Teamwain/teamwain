// T7g (issue #202): the Chat layer reads `templates/<lang>/chat/` with a fallback to cs; without `lang` the output is today's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderChat } from '../chat.mjs';
import { SAMPLE_CONFIG, SAMPLE_VARS, sampleContext } from '#core/templates/__tests__/sample.mjs';

const ctx = () => sampleContext();
const text = (r) => r.files.find((f) => f.path.endsWith('project-instructions.md')).text;

test('without `lang` and with `cs` the instructions are the same (today\'s output); `en` uses templates/en/chat', () => {
  const base = renderChat(ctx(), { language: 'English' });
  assert.deepEqual(base.errors, []);
  assert.equal(text(renderChat(ctx(), { language: 'English', lang: 'cs' })), text(base));
  const en = text(renderChat(ctx(), { language: 'English', lang: 'en' }));
  assert.ok(en.includes('## REPORT for Chat') && !en.includes('## REPORT pro Chat'));
  assert.ok(text(base).includes('## REPORT pro Chat'));
  assert.ok(text(base).includes('acme/demo'));
});

test('a file in `templates/<lang>/chat/` wins and may use {{tokens.…}} of the language', () => {
  const dir = mkdtempSync(join(tmpdir(), 'chat-lang-'));
  for (const [lang, body] of [['cs', 'cs {{repo}} __CHAT_LANGUAGE__'], ['en', 'en {{repo}} {{tokens.heading.report}} __CHAT_LANGUAGE__']]) {
    mkdirSync(join(dir, lang, 'chat'), { recursive: true });
    writeFileSync(join(dir, lang, 'chat', 'project-instructions.md'), body);
  }
  assert.equal(text(renderChat(ctx(), { language: 'Czech', lang: 'cs', templatesDir: dir })), 'cs acme/demo Czech');
  assert.equal(text(renderChat(ctx(), { language: 'English', lang: 'en', templatesDir: dir })), 'en acme/demo ## REPORT for Chat English');
  assert.equal(SAMPLE_CONFIG.project.repo, 'acme/demo');
  assert.ok(SAMPLE_VARS.teamwainDir);
});

test('init --chat in an en project (default) renders the en instructions, with project.language cs the cs ones', async () => {
  const { initIn, read, tmp } = await import('./helpers.mjs');
  const en = tmp();
  assert.equal(initIn(en, '--chat').code, 0);
  assert.match(read(en, '.teamwain/chat/project-instructions.md'), /## REPORT for Chat/);
  const cs = tmp();
  assert.equal(initIn(cs, '--chat', '--language', 'cs').code, 0);
  assert.match(read(cs, '.teamwain/chat/project-instructions.md'), /## REPORT pro Chat/);
});
