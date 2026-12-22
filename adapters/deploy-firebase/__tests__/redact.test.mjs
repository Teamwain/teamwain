// Redaction of firebase-debug.log errors (lib/redact.mjs) - node --test. Ported from the upstream redact test (library part; the CLI test
// of bin/filter-debug-log.mjs is at the end).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as filterMain } from '../bin/filter-debug-log.mjs';
import { redact, isErrorLine, errorLinesFromLog } from '../lib/redact.mjs';

const LEAKS = /ya29\.|eyJ[A-Za-z0-9_-]{5,}\.|sk_live|1\/\/0g|X-Goog-Signature=abc|AIzaSy|ghs_|BEGIN PRIVATE|hunter2|Bearer [A-Za-z0-9]/;

// T24e (#569): token-looking fixtures are assembled at run time (no real-looking token rests in the repo, so the secret scan needs no exception).
const GH_TOKEN = ['ghs', '_abcdefghijklmnopqrstuvwxyz0123456789'].join('');
const PEM_HEAD = ['-----BEGIN ', 'PRIVATE KEY', '-----'].join('');

const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxMjM0In0.c2lnbmF0dXJlc2lnbmF0dXJl';

test('redact: access/id/refresh token, Bearer, ya29, JWT', () => {
  const cases = [
    'Error: {"access_token":"ya29.a0AfH6SMBabcdefghijklmnop","expires_in":3599}',
    `Error: {"id_token":"${JWT}","refresh_token":"1//0gAbCdEfGhIjKl"}`,
    'Error: Authorization: Bearer abcdef1234567890abcdef',
    'Error: token ya29.c.b0Aaekm1KxyzXYZ-_abc.def was rejected',
    `Error: subject_token=${JWT}&grant_type=x`,
    `Error: ${GH_TOKEN}`,
    'Error: key AIzaSyA1234567890abcdefghijklmnopqrstuvw in request',
  ];
  for (const c of cases) assert.ok(!LEAKS.test(redact(c)), `únik: ${redact(c)}`);
  assert.match(redact(cases[0]), /"access_token":"\[REDACTED\]"/);
});

test('redact: podepsané URL — cesta zůstane, query zmizí', () => {
  const out = redact('Error: PUT https://storage.googleapis.com/gcf-v2-sources-1-eu-west1/fn/function-source.zip?GoogleAccessId=a@b&X-Goog-Signature=abc123def&X-Goog-Credential=zzz failed');
  assert.match(out, /gcf-v2-sources-1-eu-west1\/fn\/function-source\.zip\?\[REDACTED-QUERY\]/);
  assert.ok(!/X-Goog-Signature=abc|zzz/.test(out));
  assert.equal(redact('Error: Signature=abcdef1234'), 'Error: Signature=[REDACTED]');
});

test('redact: hodnoty env s TOKEN/KEY/SECRET/PASSWORD v těle požadavku', () => {
  const out = redact('Error: {"environmentVariables":{"STRIPE_SECRET_KEY":"sk_live_abc","DB_PASSWORD":"hunter2","REGION":"eu-west1"}}');
  assert.ok(!/sk_live|hunter2/.test(out), out);
  assert.match(out, /"REGION":"eu-west1"/); // nesekretní hodnota přežije (diagnostika)
});

test('redact: PEM klíč a dlouhé náhodné řetězce', () => {
  assert.equal(redact(`Error: ${PEM_HEAD}\\nMIIEv...`), 'Error: [REDACTED-PRIVATE-KEY]');
  assert.match(redact('Error: blob 0123456789abcdef0123456789abcdef0123456789abcdef x'), /\[REDACTED-LONG\]/);
});

test('allowlist: ven jdou jen chyby API', () => {
  assert.ok(isErrorLine('HTTP Error: 403, Permission \'cloudfunctions.functions.update\' denied on resource'));
  assert.ok(isErrorLine('{"error":{"code":403,"status":"PERMISSION_DENIED"}}'));
  assert.ok(isErrorLine('[2026-10-02T10:00:00.000Z] [error] boom'));
  assert.ok(!isErrorLine('[debug] > request body: {"name":"projects/p/locations/r/functions/f"}'));
  assert.ok(!isErrorLine('[debug] > Authorization: Bearer ya29.xxxxxxxxxxxxxxxxxxxx'));
});

test('errorLinesFromLog: řádek bez chyby se vypustí, řádek s chybou se zredaguje, limity platí', () => {
  const log = [
    '[debug] > Authorization: Bearer ya29.a0AfH6SMBabcdefghijklmnop',
    '[debug] > request body: {"id_token":"' + JWT + '"}',
    'Error: HTTP Error: 401, Request had invalid credentials ya29.a0AfH6SMBabcdefghijklmnop',
    '[debug] ok',
    'Error: ' + 'x'.repeat(1000),
  ].join('\n');
  const lines = errorLinesFromLog(log, { maxChars: 120 });
  assert.equal(lines.length, 2);
  assert.ok(lines.every((l) => !LEAKS.test(l)));
  assert.ok(lines[1].length <= 121);
  assert.equal(errorLinesFromLog('Error: a\n'.repeat(100), { maxLines: 5 }).length, 5);
});


// CLI part (bin/filter-debug-log.mjs); in the first port only the library was tested, the CLI is ported with T2g4a.
test('CLI filter-debug-log: nikdy nevypíše celý log, exit 0 i bez souboru', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dbg-'));
  const f = join(dir, 'firebase-debug.log');
  writeFileSync(f, ['[debug] > Authorization: Bearer ya29.SECRETSECRETSECRET1234', 'Error: HTTP Error: 403, PERMISSION_DENIED token ya29.SECRETSECRETSECRET1234', 'plain line that must not appear'].join('\n'));
  const run = (file) => { const out = []; return { status: filterMain([file], { stdout: (l) => out.push(l) }), out: out.join('\n') }; };
  const r = run(f);
  assert.equal(r.status, 0);
  assert.match(r.out, /PERMISSION_DENIED/);
  assert.ok(!/SECRETSECRET|plain line/.test(r.out));
  const none = run(join(dir, 'neni.log'));
  assert.equal(none.status, 0);
  assert.match(none.out, /does not exist/);
  // The real process too: exit code 0 and the same redaction on stdout.
  const p = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'filter-debug-log.mjs'), f], { encoding: 'utf8' });
  assert.equal(p.status, 0);
  assert.ok(!/SECRETSECRET/.test(p.stdout));
  rmSync(dir, { recursive: true, force: true });
});
