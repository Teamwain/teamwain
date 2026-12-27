// Ported from <upstream> scripts/ops/__tests__/unveto-wire.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md); adaptation (T2l4): `pollStep` with a fake notify channel replaces `pollOnce` with a fake HTTP. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pollStep } from '../dispatch-poll.mjs';
import { appendVetoLog, botUnveto, readVetoLog, vetoedPrs } from '../dispatch-veto-log.mjs';

const NOW = new Date('2026-11-13T10:00:00Z');
const setup = (text) => {
  const dir = mkdtempSync(join(tmpdir(), 'uvw-'));
  const sent = [];
  const notify = { ok: true, send: async (t) => { sent.push(t); return { sent: true }; }, poll: async () => ({ ok: true, items: [{ id: 1, text }], ignored: 0, nextOffset: 2 }), redact: (x) => x };
  return { dir, sent, notify, controlFile: join(dir, 'control.json'), vetoLog: join(dir, 'veto.jsonl') };
};
const poll = (s, extra = {}) => pollStep({ notify: s.notify, controlFile: s.controlFile, now: NOW, stav: () => 'S', ...extra });

test('onUnveto: veto → /unveto_5 → PR 5 už není vetované, odpověď ↩️', async () => {
  const s = setup('/unveto_5');
  appendVetoLog(s.vetoLog, { ts: NOW.toISOString(), pr: 5 });
  assert.equal(vetoedPrs(readVetoLog(s.vetoLog)).has(5), true);
  await poll(s, { onUnveto: (n) => botUnveto({ n, now: NOW, vetoLog: s.vetoLog }) });
  assert.equal(vetoedPrs(readVetoLog(s.vetoLog)).has(5), false);
  assert.match(s.sent[0], /^↩️ Veto #5 zrušeno/);
});
test('bez onUnveto: odpověď NEZRUŠENO a veto zůstává', async () => {
  const s = setup('/unveto_5');
  appendVetoLog(s.vetoLog, { ts: NOW.toISOString(), pr: 5 });
  await poll(s);
  assert.match(s.sent[0], /NEZRUŠENO/);
  assert.equal(vetoedPrs(readVetoLog(s.vetoLog)).has(5), true);
});
