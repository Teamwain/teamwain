// T9g (#246): `teamwain overview` (bin/commands/overview.mjs) — OFFLINE, a fake gh. Lives in bin/ so core/ keeps no path leading outside it (coupling gate).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runSetup } from '#core/setup/run.mjs';
import { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } from '#core/setup/__tests__/fake-gh.mjs';
import { main as overviewCommand } from '../commands/overview.mjs';

const install = (dir, fake) => runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec: fake.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE } });

test('`teamwain overview` prints the overview, `--status` marks ✅ / ⬜ / ⚠️ (read only)', async () => {
  const dir = project();
  const f = fakeGithub();
  await install(dir, f);
  const out = [];
  assert.equal(await overviewCommand(['--dir', dir, '--language', 'en'], { write: (s) => out.push(s) }), 0);
  assert.ok(out.join('\n').includes('Installation overview'));
  const st = [];
  const before = f.writes().length;
  assert.equal(await overviewCommand(['--dir', dir, '--status', '--language', 'en'], { deps: { exec: f.exec }, write: (s) => st.push(s) }), 0);
  assert.ok(st[0].startsWith('done ') && st.some((l) => l.startsWith('✅')) && st.some((l) => l.startsWith('⚠️')));
  assert.equal(f.writes().length, before, 'no write');
  assert.equal(await overviewCommand(['--dir', '/nonexistent-dir-x'], { write: () => {} }), 2);
});

