// Parity port (part 1: pure guard) of upstream scripts/release/__tests__/records-merge.test.mjs @ 8e2a265 (AUTO-1 guard of a PR with fingerprints).
// Same cases and names; the layout (`fingerprintsDir`, `buildMigrated`, `defaultBranch`) is passed in (project data), the content checks live in records-guard.mjs (unified), messages of the guard are English.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowRecordsAutoMerge, isRecordsFile, buildSaAddProblems, inspectRecordsPr, mergeRecordsPr, anchorsIntoRecords, layoutOf,
} from '../lib/records-merge.mjs';
import { fingerprintProblems as fpProblems, buildSaProblems as saProblems, MERGEABLE_WAIT_MS } from '../lib/records-guard.mjs';
import { FINGERPRINT_FORMAT } from '../lib/fingerprint.mjs';

// Generalised: the layout (directories, default branch) is project data; this is the layout of the upstream product.
const LAYOUT = { fingerprintsDir: 'deploy/fingerprints', buildMigrated: 'deploy/build-sa-migrated.json', defaultBranch: 'master' };
const BUILD_SA_FILE = LAYOUT.buildMigrated;
const EXPECTED_FINGERPRINT_FORMAT = FINGERPRINT_FORMAT;
const fingerprintProblems = (path, text) => fpProblems(path, text, LAYOUT.fingerprintsDir);
const buildSaProblems = saProblems;
const SHA = 'a'.repeat(40);
const fp = (over = {}) => JSON.stringify({ commit: SHA, recordedAt: '2026-10-11T08:00:00.000Z', codebase: 'mail', format: 3, functions: { mail_move: 'd31aebad0ea041f5' }, ...over });
const fpFile = (over = {}, name = 'mail') => ({ filename: `deploy/fingerprints/${name}.json`, status: 'modified', content: fp(over) });
const saFile = (over = {}) => ({ filename: BUILD_SA_FILE, status: 'modified', content: JSON.stringify({ schemaVersion: 1, buildAccount: 'fn-build', functions: ['a', 'b'], ...over }) });
const ok = (files) => allowRecordsAutoMerge(files, { mergeable: true, layout: LAYOUT });

test('formát otisku v pojistce je tentýž jako ve fingerprint.mjs', () => {
  assert.equal(EXPECTED_FINGERPRINT_FORMAT, FINGERPRINT_FORMAT);
});

test('povolené: jeden / více otisků, otisky + build-sa-migrated', () => {
  assert.deepEqual(ok([fpFile()]), { ok: true, reasons: [] });
  assert.equal(ok([fpFile(), fpFile({ codebase: 'tech' }, 'tech'), saFile()]).ok, true);
  assert.equal(ok([{ ...fpFile(), status: 'added' }]).ok, true);
});

test('podstrčený JINÝ soubor = false s důvodem (kód, workflow, docs, skript, jiný JSON, sousední cesta)', () => {
  const evil = [
    'svc/src/index.ts', '.github/workflows/deploy-functions-runner-x.yml', 'scripts/deploy/record.mjs', 'docs/platform/release-train.md',
    'deploy/release-train.json', 'deploy/runtime.json', 'deploy/fingerprints/sub/x.json', 'deploy/fingerprints/x.txt',
    'deploy/fingerprints/../runtime.json', 'deploy/fingerprints/.json', 'deploy/fingerprints/.hidden.json', 'deploy/build-sa-migrated.json.bak',
    'xdeploy/fingerprints/mail.json', 'deploy/fingerprints/mail.json/evil', '', 'package.json',
  ];
  for (const filename of evil) {
    const r = ok([fpFile(), { filename, status: 'modified', content: fp() }]);
    assert.equal(r.ok, false, filename);
    assert.ok(r.reasons.some((x) => /mimo povolený seznam/.test(x)), filename);
    assert.equal(isRecordsFile(filename, LAYOUT), false, filename);
  }
  // i samotný cizí soubor
  assert.equal(ok([{ filename: 'svc/src/index.ts', status: 'modified', content: '{}' }]).ok, false);
});

test('smazání, přejmenování a kopie otisku se nesloučí', () => {
  for (const status of ['removed', 'renamed', 'copied', 'changed', undefined]) {
    const r = ok([{ ...fpFile(), status }]);
    assert.equal(r.ok, false, String(status));
    assert.match(r.reasons[0], /stav .* není povolen/);
  }
});

test('prázdný seznam / ne-pole = false', () => {
  for (const v of [[], undefined, null, 'x']) assert.equal(allowRecordsAutoMerge(v, { mergeable: true, layout: LAYOUT }).ok, false);
});

test('konflikt a neznámý stav sloučitelnosti = false', () => {
  assert.match(allowRecordsAutoMerge([fpFile()], { mergeable: false, layout: LAYOUT }).reasons.join(), /conflicts/);
  for (const m of [null, undefined]) assert.match(allowRecordsAutoMerge([fpFile()], { mergeable: m, layout: LAYOUT }).reasons.join(), /not decided/);
  assert.equal(allowRecordsAutoMerge([fpFile()], { layout: LAYOUT }).ok, false, 'bez mergeable se nesmí slučovat');
});

test('neplatný JSON otisku: rozbitý, špatný format, chybí commit / recordedAt, cizí codebase, špatné hodnoty', () => {
  const cases = [
    [{ content: '{not json' }, /not valid JSON/],
    [{ content: '[]' }, /root must be an object/],
    [{ content: '' }, /obsah nejde přečíst/],
    [{ content: fp({ format: 1 }) }, /format must be 3/],
    [{ content: fp({ format: '3' }) }, /format must be 3/],
    [{ content: fp({ commit: 'abc' }) }, /commit/],
    [{ content: fp({ commit: undefined }) }, /commit/],
    [{ content: fp({ recordedAt: 'včera' }) }, /recordedAt/],
    [{ content: fp({ recordedAt: undefined }) }, /recordedAt/],
    [{ content: fp({ recordedAt: '2026-13-45T99:99:99Z' }) }, /recordedAt/],
    [{ content: fp({ codebase: 'tech' }) }, /does not match the file name/],
    [{ content: fp({ functions: [] }) }, /functions must be an object/],
    [{ content: fp({ functions: { f: 'nehex!' } }) }, /hex/],
    [{ content: fp({ functions: { f: 5 } }) }, /hex/],
  ];
  for (const [patch, re] of cases) {
    const r = ok([{ ...fpFile(), ...patch }]);
    assert.equal(r.ok, false, JSON.stringify(patch).slice(0, 60));
    assert.match(r.reasons.join(), re);
  }
  assert.deepEqual(fingerprintProblems('deploy/fingerprints/mail.json', fp()), []);
});

test('build-sa-migrated: špatná verze, chybí účet, funkce nejsou jména, duplicity', () => {
  for (const [over, re] of [[{ schemaVersion: 2 }, /schemaVersion/], [{ buildAccount: '' }, /buildAccount/], [{ functions: 'a' }, /functions must be an array/],
    [{ functions: ['a; rm -rf'] }, /functions must be an array/], [{ functions: ['a', 'a'] }, /duplicates/]]) {
    const r = ok([saFile(over)]);
    assert.equal(r.ok, false);
    assert.match(r.reasons.join(), re);
  }
  assert.deepEqual(buildSaProblems(BUILD_SA_FILE, '{'), [`${BUILD_SA_FILE}: not valid JSON`]);
});

// ── mergeRecordsPr / inspectRecordsPr s falešným GitHubem ────────────────────────────────────────────────────────

