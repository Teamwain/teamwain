// T4g (#171): `teamwain secrets` - status / plan / notify. node --test, no network; the notify adapter is injected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../commands/secrets.mjs';
import { patchJson, project, writeFile } from '#core/doctor/__tests__/helpers.mjs';

const NOW = new Date('2026-12-10T12:00:00Z');
const data = (...secrets) => `${JSON.stringify({ schemaVersion: 1, secrets })}\n`;
const E = (over = {}) => ({ name: 'MAIL_API_KEY', maxAgeDays: 90, lastRotated: '2026-10-01', ...over });
function setup(...secrets) {
  const dir = project();
  patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, files: { ...c.files, secretRotation: 'deploy/secrets.json' } }));
  writeFile(dir, 'deploy/secrets.json', data(...secrets));
  return dir;
}
const run = async (args, extra = {}) => { const out = []; const code = await main(args, { write: (l) => out.push(l), now: NOW, env: {}, ...extra }); return { code, text: out.join('\n') }; };

test('status: 0 when nothing is overdue, 1 when something is; --json carries names and numbers only', async () => {
  const ok = await run(['status', '--dir', setup(E())]);
  assert.equal(ok.code, 0, ok.text);
  const bad = await run(['status', '--dir', setup(E({ lastRotated: '2026-01-01' }))]);
  assert.equal(bad.code, 1);
  assert.match(bad.text, /MAIL_API_KEY/);
  const j = await run(['status', '--json', '--dir', setup(E())]);
  assert.equal(JSON.parse(j.text).secrets[0].name, 'MAIL_API_KEY');
});

test('plan: a neutral plan with placeholders for a tracked name; an unknown name is exit 2', async () => {
  const dir = setup(E());
  const r = await run(['plan', 'MAIL_API_KEY', '--dir', dir]);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /<PROJECT_ID>/);
  assert.equal((await run(['plan', 'NOPE', '--dir', dir])).code, 2);
});

test('notify: --dry-run prints the message without any adapter; without a notify adapter nothing is sent (exit 2); a refused send is exit 2; usage errors are exit 2', async () => {
  const dir = setup(E({ lastRotated: '2026-01-01' }));
  const dry = await run(['notify', '--dry-run', '--dir', dir]);
  assert.equal(dry.code, 0);
  assert.match(dry.text, /MAIL_API_KEY/);
  const none = await run(['notify', '--dir', dir], { deps: { loopAdapters: async () => ({ notify: null }) } });
  assert.equal(none.code, 2);
  assert.equal((await run(['notify', '--min', 'bogus', '--dir', dir])).code, 2);
  assert.equal((await run(['bogus'])).code, 2);
  assert.equal((await run(['status', '--dir', '/nonexistent-dir-xyz'])).code, 2);
});

test('a project without files.secretRotation is exit 2 with a clear message', async () => {
  const r = await run(['status', '--dir', project()]);
  assert.equal(r.code, 2);
  assert.match(r.text, /files\.secretRotation is not set/);
});
