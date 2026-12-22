// Ported from <upstream> scripts/ops/lib/secret-rotation.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - SEC-ROTATE-1, GENERALISED (T4g #171): the pure data / state part. The plan is tested in adapters/deploy-firebase/__tests__/secret-rotation-plan.test.mjs.
// Upstream tested a fixed catalogue of one product (15 names, provider texts, the window / notebook split over the product's runtime-SA map). The port keeps what is generic:
// the commands (a prompt / a pipe, byte counts, CRLF, never a value), the plan steps and the consumers from the registry; the product's catalogue and window logic are listed as omitted.
// node --test, no network, no disk (pure functions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WARN_DAYS, STATE, evaluateRotation, parseRotationData, rotationStatus, statusLine, today } from '../secret-rotation.mjs';

const NOW = new Date('2026-12-10T12:00:00Z');
const E = (over = {}) => ({ name: 'MAIL_API_KEY', maxAgeDays: 90, lastRotated: '2026-10-01', ...over });
const data = (...secrets) => ({ schemaVersion: 1, secrets });
const REGISTRY = { functions: [
  { name: 'sendMail', class: 'critical', secrets: ['MAIL_API_KEY', 'OTHER_KEY'] },
  { name: 'digest', class: 'normal', secrets: ['MAIL_API_KEY'] },
  { name: 'oldHook', class: 'frozen', secrets: ['MAIL_API_KEY'] },
  { name: 'plain', class: 'normal', secrets: [] },
] };

test('parseRotationData: a valid entry gets the defaults; every bad shape is a line of its own (names, never a value); only the valid entries come back', () => {
  const ok = parseRotationData(data(E(), E({ name: 'NEW_KEY', lastRotated: null, kind: 'provider-only', rotateAt: 'https://provider.example/keys', expectedBytes: 44 })));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.secrets[0].warnDays, DEFAULT_WARN_DAYS);
  assert.equal(ok.secrets[0].kind, 'bound');
  assert.equal(ok.secrets[1].lastRotated, null);
  const defects = [{ name: 'lower_case' }, { maxAgeDays: 0 }, { maxAgeDays: 4000 }, { lastRotated: '2026-13-40' }, { lastRotated: '10.12.2026' }, { warnDays: -1 }, { kind: 'weird' },
    { extra: 'x' }, { notes: 'a\nb' }, { expectedBytes: 0 }];
  const bad = parseRotationData(data(...defects.map((d, i) => E({ name: `KEY_${i}`, ...d })), 'not an object', E({ name: 'DUP' }), E({ name: 'DUP' })));
  assert.equal(bad.errors.length, 12, bad.errors.join('\n'));
  assert.equal(bad.secrets.length, 1, 'only the first DUP is valid');
  assert.deepEqual(parseRotationData(null).secrets, []);
  assert.match(parseRotationData({ schemaVersion: 2, secrets: [] }).errors[0], /schemaVersion/);
  assert.match(parseRotationData({ schemaVersion: 1 }).errors.at(-1), /secrets must be an array/);
});

test('NEVER A VALUE: a text field that looks like a secret is an error and the value is not printed', () => {
  const leaked = 'sk-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0';
  const r = parseRotationData(data(E({ notes: `current value ${leaked}` })));
  assert.equal(r.secrets.length, 0);
  assert.match(r.errors[0], /looks like a secret VALUE/);
  assert.ok(!r.errors.join('\n').includes(leaked));
  const github = 'ghp_' + 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3fG5';
  assert.match(parseRotationData(data(E({ provider: github }))).errors[0], /secret VALUE/);
});

test('rotationStatus: ok / due-soon / overdue / no-date / future-date from the date and the limit; the day arithmetic is UTC and exact', () => {
  const st = (over) => rotationStatus(parseRotationData(data(E(over))).secrets[0], NOW);
  assert.equal(st({ lastRotated: '2026-10-01' }).state, STATE.ok);          // 70 of 90
  assert.equal(st({ lastRotated: '2026-10-01' }).dueInDays, 20);
  assert.equal(st({ lastRotated: '2026-09-20' }).state, STATE.dueSoon);      // 81 of 90: 9 days left, warn window 14
  assert.equal(st({ lastRotated: '2026-09-11' }).dueInDays, 0);              // exactly 90 days: still due-soon, not overdue
  assert.equal(st({ lastRotated: '2026-09-11' }).state, STATE.dueSoon);
  assert.equal(st({ lastRotated: '2026-09-10' }).state, STATE.overdue);
  assert.equal(st({ lastRotated: '2026-09-10' }).dueInDays, -1);
  assert.equal(st({ lastRotated: null }).state, STATE.noDate);
  assert.equal(st({ lastRotated: '2026-12-11' }).state, STATE.futureDate);
  assert.equal(st({ lastRotated: '2026-12-10' }).ageDays, 0);
  assert.equal(st({ lastRotated: '2026-09-20', warnDays: 5 }).state, STATE.ok);
  assert.equal(today(new Date('2026-12-10T23:59:59Z')), today(new Date('2026-12-10T00:00:00Z')));
});

test('evaluateRotation: counts per state and the lines of statusLine carry names and numbers only', () => {
  const r = evaluateRotation(data(E(), E({ name: 'OLD_KEY', lastRotated: '2026-01-01' }), E({ name: 'NO_DATE', lastRotated: null }), E({ name: 'SOON_KEY', lastRotated: '2026-09-20' })), NOW);
  assert.deepEqual(r.counts, { ok: 1, 'due-soon': 1, overdue: 1, 'no-date': 1, 'future-date': 0 });
  const lines = r.statuses.map(statusLine);
  assert.match(lines[1], /^OLD_KEY: OVERDUE by \d+ days \(last rotated 2026-01-01, limit 90 days\)$/);
  assert.match(lines[2], /no date of the last rotation recorded/);
  assert.match(lines[3], /due in 9 days/);
});

// parity: příkazy pro novou verzi: jen bash přes stdin, kontrola bajtů a CRLF, žádné echo hodnoty

test('T24d (#568): `access: write` caps maxAgeDays at 90, `read` keeps the general limit; trackedSince is a date; a no-date secret reports how long it has been tracked', () => {
  assert.deepEqual(parseRotationData(data(E({ access: 'write', maxAgeDays: 90 }), E({ name: 'READ_KEY', access: 'read', maxAgeDays: 365, trackedSince: '2026-11-01' }))).errors, []);
  const bad = parseRotationData(data(E({ name: 'W_KEY', access: 'write', maxAgeDays: 91 }), E({ name: 'A_KEY', access: 'admin' }), E({ name: 'T_KEY', trackedSince: '2026-02-30' })));
  assert.equal(bad.errors.length, 3, bad.errors.join('\n'));
  assert.match(bad.errors.join('\n'), /write secret may have maxAgeDays at most 90/);
  const s = rotationStatus(parseRotationData(data(E({ lastRotated: null, trackedSince: '2026-11-01', rotateAt: 'https://x.example/k' }))).secrets[0], NOW);
  assert.equal(s.state, STATE.noDate);
  assert.equal(s.noDateDays, 39);
  assert.equal(rotationStatus(parseRotationData(data(E({ lastRotated: null }))).secrets[0], NOW).noDateDays, null);
});
