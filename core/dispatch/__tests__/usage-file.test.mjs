// New in the port (T2l1b): the token watch reads the usage percentage from a file (path from `tokenWatch.usageFile`). Upstream does this inline in dispatcher.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readUsageFile } from '../usage-file.mjs';
import { assess } from '../token-watch.mjs';
import { loadDispatch } from './dispatch-helpers.mjs';

const dir = mkdtempSync(join(tmpdir(), 'usage-file-'));
const put = (name, text, mtime) => { const f = join(dir, name); writeFileSync(f, text); if (mtime) utimesSync(f, mtime, mtime); return f; };

test('readUsageFile: number + file mtime; missing, relative, empty or non-numeric = null', () => {
  const t = new Date('2026-11-04T10:00:00Z');
  assert.deepEqual(readUsageFile(put('ok', '87\n', t)), { ts: t.toISOString(), pct: 87 });
  assert.equal(readUsageFile(join(dir, 'missing')), null);
  assert.equal(readUsageFile('relative/pct'), null);
  assert.equal(readUsageFile(undefined), null);
  assert.equal(readUsageFile(put('empty', '')), null);
  assert.equal(readUsageFile(put('word', 'many')), null);
});

test('the measurement feeds the token watch; an out-of-range value is dropped there (never 🟢 on garbage)', () => {
  const tw = loadDispatch().tokenWatch;
  const now = new Date('2026-11-04T12:00:00Z'); // Wednesday after the Monday 22:00 reset of Europe/Prague
  const good = assess({ now, entries: [], control: { measurements: [] }, filePct: readUsageFile(put('g', '96', new Date('2026-11-04T11:00:00Z'))), tw: { ...tw, mode: undefined } });
  assert.equal(good.measured, true);
  assert.equal(good.stage, '⛔');
  const bad = assess({ now, entries: [], control: { measurements: [] }, filePct: readUsageFile(put('b', '250', new Date('2026-11-04T11:00:00Z'))), tw: { ...tw, mode: undefined } });
  assert.equal(bad.measured, false);
  assert.notEqual(bad.stage, '🟢');
});

// Parity port of upstream scripts/ops/__tests__/usage-probe.test.mjs › "watchOf: soubor spotřeby" @ f10df66 (AKCE-SHA-1 #2221): the file goes through readUsageFile + assess (upstream watchOf).
// parity: empty / blank / garbage file is ignored: control 93 % stays 🔴
// parity: 33 → 33 and 🟢; real 0 → 0
test('usage file in the watch: blank / garbage / exponent / hex / negative is ignored (control 93 % stays 🔴), 33 → 🟢, real 0 → 0', () => {
  const NOW = new Date('2026-11-11T12:00:00Z'); // after the Monday reset 22:00 Prague
  const tw = loadDispatch().tokenWatch;
  const check = (content) => {
    const control = { measurements: [{ ts: '2026-11-11T09:00:00Z', pct: 93 }] };
    const filePct = readUsageFile(put(`w-${Buffer.from(content).toString('hex')}`, content, new Date('2026-11-11T11:00:00Z')));
    return assess({ now: NOW, entries: [], control, filePct, tw });
  };
  for (const c of ['', '\n', 'abc', '1e2', '0x10', '-5']) { const w = check(c); assert.equal(w.used, 93, JSON.stringify(c)); assert.equal(w.stage, '🔴'); }
  const a = check('33\n'); assert.equal(a.used, 33); assert.equal(a.stage, '🟢');
  assert.equal(check('0\n').used, 0);
});
