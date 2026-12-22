// T2l1a: ledger location (config) and file safety (O_NOFOLLOW, atomic write). New in the port: upstream hard-wires the path.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_LEDGER_FILE, ledgerFile } from '../ledger-path.mjs';
import { appendLedgerEntry, readLedger, redact, sanitizeEntry, writeLedger } from '../dispatch-ledger.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'ledger-'));
const NOW = new Date('2026-12-08T10:00:00Z');
const entry = (over = {}) => ({ ts: NOW.toISOString(), mode: 'live', druh: 'implementator', routine: 'implementator', target: 7, key: 'implementator:7:abc', http: 200, vysledek: 'ceka', ...over });

describe('ledgerFile', () => {
  test('default and configured path are resolved under the project root', () => {
    const root = tmp();
    assert.ok(ledgerFile({}, root).endsWith(`/${DEFAULT_LEDGER_FILE}`));
    assert.ok(ledgerFile({ files: { dispatchLedger: 'state/l.jsonl' } }, root).endsWith('/state/l.jsonl'));
    rmSync(root, { recursive: true, force: true });
  });
  test('a path outside the root, absolute, empty or a symlinked dir is refused', () => {
    const root = tmp(); const other = tmp();
    for (const p of ['../x.jsonl', 'a/../../x', '/etc/ledger', '', '.', 5]) assert.throws(() => ledgerFile({ files: { dispatchLedger: p } }, root), /outside the project root/, String(p));
    symlinkSync(other, join(root, 'link'));
    assert.throws(() => ledgerFile({ files: { dispatchLedger: 'link/l.jsonl' } }, root), /symlink/);
    assert.throws(() => ledgerFile({}, ''), /root is required/);
    rmSync(root, { recursive: true, force: true }); rmSync(other, { recursive: true, force: true });
  });
});

describe('ledger file safety', () => {
  test('write → read round trip, mode 640, no tmp file left behind', () => {
    const d = tmp(); const f = join(d, 's', 'l.jsonl');
    writeLedger(f, [entry(), entry({ target: 8, key: 'k8' })], { now: NOW });
    assert.deepEqual(readLedger(f).map((e) => e.target), [7, 8]);
    assert.equal(statSync(f).mode & 0o777, 0o640);
    assert.equal(existsSync(`${f}.tmp`), false);
    appendLedgerEntry(f, entry({ target: 9, key: 'k9' }));
    assert.equal(readLedger(f).length, 3);
    rmSync(d, { recursive: true, force: true });
  });
  test('a symlink at the ledger path / the tmp path is refused, never followed', () => {
    const d = tmp(); const victim = join(d, 'victim.txt'); writeFileSync(victim, 'keep');
    const f = join(d, 'l.jsonl');
    symlinkSync(victim, f);
    assert.throws(() => readLedger(f), /ELOOP|EMLINK|ENOTDIR|symbolic/i);
    assert.throws(() => appendLedgerEntry(f, entry()), /ELOOP|EMLINK|symbolic/i);
    rmSync(f);
    symlinkSync(victim, `${f}.tmp`);
    assert.throws(() => writeLedger(f, [entry()], { now: NOW }), /ELOOP|EMLINK|symbolic/i);
    assert.equal(readFileSync(victim, 'utf8'), 'keep', 'the symlink target is untouched');
    rmSync(d, { recursive: true, force: true });
  });
  test('missing file = empty ledger; broken lines are skipped; old rows are rotated out on write', () => {
    const d = tmp(); const f = join(d, 'l.jsonl');
    assert.deepEqual(readLedger(f), []);
    writeFileSync(f, `${JSON.stringify(entry())}\nnot json\n`);
    assert.equal(readLedger(f).length, 1);
    writeLedger(f, [entry(), entry({ ts: '2026-01-01T00:00:00Z', key: 'old' })], { now: NOW, retentionDays: 60 });
    assert.deepEqual(readLedger(f).map((e) => e.key), ['implementator:7:abc']);
    rmSync(d, { recursive: true, force: true });
  });
  test('no token, header or unknown field ever reaches the file (synthetic leak self-test)', () => {
    const d = tmp(); const f = join(d, 'l.jsonl');
    const T = `sk-ant-${'SYNTHETIC'}tok0123`;
    writeLedger(f, [entry({ error: `x ${T} Bearer abcdefghijklmnopqrstuvwxyz`, headers: { Authorization: T }, token: T })], { now: NOW });
    appendLedgerEntry(f, entry({ key: 'k2', error: `y ${T}`, secret: T }));
    const raw = readFileSync(f, 'utf8');
    for (const s of ['sk-ant-', 'SYNTHETIC', 'Authorization', 'Bearer abc', '"token"', '"secret"']) assert.equal(raw.includes(s), false, s);
    assert.equal(redact(`Bearer ${T}`).includes('SYNTHETIC'), false);
    assert.deepEqual(Object.keys(sanitizeEntry({ ts: 'x', evil: 1 })), ['ts']);
    rmSync(d, { recursive: true, force: true });
  });
});
