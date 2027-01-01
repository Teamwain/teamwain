// T-RECORD-SAFE: safe options of record - node --test, no network and no build.
// Pure functions + the CLI (main with injected output), which ends before it loads a build or touches the fingerprints.
// Ported from <upstream> scripts/deploy/__tests__/record-args.test.mjs @ 52b4414123cebb8f1615b1d5020ae99dfb4d0db7 (UPSTREAM.md); test names are kept (docs/testy-parita.md).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseRecordArgs, resolveRecordScope, mergeFunctions } from '../lib/record-args.mjs';
import { main } from '../bin/record.mjs';

const run = async (...a) => {
  const out = []; const err = [];
  const code = await main(a, { stdout: (l) => out.push(l), stderr: (l) => err.push(l) });
  return { status: code, stdout: out.join('\n'), stderr: err.join('\n') };
};

// ── parseRecordArgs ───────────────────────────────────────────────────────────

test('stávající volání --codebase=X --only a,b [--dry-run] funguje beze změny (obě podoby --codebase)', () => {
  for (const argv of [['--codebase=mail', '--only', 'a,b'], ['--codebase', 'mail', '--only=a,b']]) {
    const r = parseRecordArgs(argv);
    assert.deepEqual(r.errors, []);
    assert.equal(r.codebase, 'mail');
    assert.deepEqual(r.only, ['a', 'b']);
    assert.equal(r.all, false);
  }
  const d = parseRecordArgs(['--codebase=mail', '--only', ' a , b ,', '--dry-run']);
  assert.deepEqual(d.errors, []);
  assert.deepEqual(d.only, ['a', 'b']);
  assert.equal(d.dryRun, true);
});

test('--only bez --codebase míří na codebase default', () => {
  assert.equal(parseRecordArgs(['--only', 'a']).codebase, 'default');
});

test('--help a -h: bez chyb, i v kombinaci s jiným přepínačem', () => {
  assert.equal(parseRecordArgs(['--help']).help, true);
  assert.equal(parseRecordArgs(['-h']).help, true);
  assert.deepEqual(parseRecordArgs(['--help']).errors, []);
});

test('bez --only i bez --all je chyba (to je ta původní past), i s --dry-run a --codebase', () => {
  for (const argv of [[], ['--codebase=default'], ['--dry-run'], ['--codebase=default', '--dry-run']]) {
    const r = parseRecordArgs(argv);
    assert.equal(r.errors.length, 1, JSON.stringify(argv));
    assert.match(r.errors[0], /--only .*--all --yes/);
  }
});

test('neznámý přepínač nebo přebytečný argument je chyba', () => {
  assert.match(parseRecordArgs(['--only', 'a', '--foo']).errors.join(), /unknown option --foo/);
  assert.match(parseRecordArgs(['--only', 'a', '--onyl=b']).errors.join(), /unknown option --onyl=b/);
  assert.match(parseRecordArgs(['--only', 'a', 'b']).errors.join(), /unexpected argument b/);
  assert.match(parseRecordArgs(['--only', 'a', '--dry-run=1']).errors.join(), /takes no value/);
});

test('--only bez hodnoty (i před dalším přepínačem) je chyba a nepozře přepínač', () => {
  const r = parseRecordArgs(['--only', '--dry-run']);
  assert.match(r.errors.join(), /--only requires a value/);
  assert.equal(r.dryRun, true);
  assert.match(parseRecordArgs(['--only']).errors.join(), /requires a value/);
  assert.match(parseRecordArgs(['--only=']).errors.join(), /requires a value/);
  assert.match(parseRecordArgs(['--only', ',,']).errors.join(), /empty function list/);
  assert.match(parseRecordArgs(['--all', '--yes', '--codebase']).errors.join(), /--codebase requires a value/);
});

test('--only a --all se vylučují; --yes patří jen k --all', () => {
  assert.match(parseRecordArgs(['--only', 'a', '--all']).errors.join(), /mutually exclusive/);
  assert.match(parseRecordArgs(['--only', 'a', '--yes']).errors.join(), /--yes belongs only to --all/);
});

test('--all samotné je povoleno (rozsah rozhodne resolveRecordScope), --all --yes také', () => {
  assert.deepEqual(parseRecordArgs(['--all']).errors, []);
  assert.deepEqual(parseRecordArgs(['--all', '--yes']).errors, []);
});

// ── resolveRecordScope ────────────────────────────────────────────────────────

const NAMES = ['b', 'a', 'c'];

test('--only s funkcí, která v codebase není, je chyba (nic se nezapíše)', () => {
  const s = resolveRecordScope(parseRecordArgs(['--codebase=mail', '--only', 'a,zzz,yyy']), NAMES);
  assert.match(s.errors[0], /unknown functions in codebase 'mail': zzz, yyy/);
  assert.equal(s.write, false);
});

test('--only: zapisuje jmenované, --dry-run nezapisuje', () => {
  assert.deepEqual(resolveRecordScope(parseRecordArgs(['--only', 'a,b']), NAMES), { errors: [], names: ['a', 'b'], write: true, note: '' });
  assert.equal(resolveRecordScope(parseRecordArgs(['--only', 'a', '--dry-run']), NAMES).write, false);
});

test('--all bez --yes: vypíše počet a nezapíše nic (dry-run)', () => {
  const s = resolveRecordScope(parseRecordArgs(['--all']), NAMES);
  assert.equal(s.write, false);
  assert.deepEqual(s.names, ['a', 'b', 'c']);
  assert.match(s.note, /3 functions.*without --yes nothing is written/);
});

test('--all --yes zapisuje všechno; s --dry-run zase nic', () => {
  const s = resolveRecordScope(parseRecordArgs(['--all', '--yes']), NAMES);
  assert.equal(s.write, true);
  assert.match(s.note, /3 functions/);
  assert.equal(resolveRecordScope(parseRecordArgs(['--all', '--yes', '--dry-run']), NAMES).write, false);
});

// ── mergeFunctions ────────────────────────────────────────────────────────────

test('--only přepíše jen jmenované, ostatním nechá starý otisk a smaže zmizelé funkce', () => {
  const merged = mergeFunctions({
    prev: { a: 'old-a', b: 'old-b', gone: 'old-gone' },
    current: { a: 'new-a', b: 'new-b', c: 'new-c' },
    only: ['a', 'c'],
  });
  assert.deepEqual(merged, { a: 'new-a', b: 'old-b', c: 'new-c' });
  assert.deepEqual(Object.keys(merged), ['a', 'b', 'c']);
});

test('--all (only=null) nahradí všechno aktuálním stavem, seřazeně', () => {
  assert.deepEqual(mergeFunctions({ prev: { a: 'x' }, current: { b: '2', a: '1' }, only: null }), { a: '1', b: '2' });
});

test('zápis na tmp kopii fingerprints: --only nesáhne na nejmenované funkce', () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-safe-'));
  try {
    mkdirSync(join(dir, 'fingerprints'), { recursive: true });
    const file = join(dir, 'fingerprints', 'mail.json');
    const before = { codebase: 'mail', format: 3, functions: { mail_a: 'h-a', mail_b: 'h-b', mail_c: 'h-c' } };
    writeFileSync(file, JSON.stringify(before, null, 2));
    const names = Object.keys(before.functions);
    const current = Object.fromEntries(names.map((n) => [n, `NEW-${n}`]));
    const functions = mergeFunctions({ prev: before.functions, current, only: [names[0]] });
    writeFileSync(file, JSON.stringify({ ...before, functions }, null, 2));
    const after = JSON.parse(readFileSync(file, 'utf8')).functions;
    assert.equal(after[names[0]], `NEW-${names[0]}`);
    for (const n of names.slice(1)) assert.equal(after[n], before.functions[n], `${n} keeps the old fingerprint`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ── skript jako proces (končí dřív než build, skutečné otisky se nemění) ───────

test('CLI --help / -h: exit 0, vypíše použití', async () => {
  for (const flag of ['--help', '-h']) {
    const r = await run(flag);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /Usage: node adapters\/deploy-firebase\/bin\/record\.mjs/);
  }
});

test('CLI chyby (bez --only/--all, neznámý přepínač, --only bez hodnoty): exit 1 a deploy/fingerprints beze změny', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'record-cli-'));
  try {
    mkdirSync(join(dir, 'fingerprints'));
    writeFileSync(join(dir, 'fingerprints', 'mail.json'), '{"functions":{}}');
    const snap = () => Object.fromEntries(readdirSync(join(dir, 'fingerprints')).map((f) => [f, readFileSync(join(dir, 'fingerprints', f), 'utf8')]));
    const before = snap();
    for (const argv of [[], ['--codebase=mail'], ['--dry-run'], ['--bogus'], ['--codebase=mail', '--only'], ['--all', '--only', 'x']]) {
      const r = await run('--config', join(dir, 'teamwain.config.json'), ...argv);
      assert.equal(r.status, 1, `${JSON.stringify(argv)}: ${r.stderr}`);
      assert.match(r.stderr, /Usage: node adapters\/deploy-firebase\/bin\/record\.mjs/);
    }
    assert.deepEqual(snap(), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('--no-next-step (APPCOPY-DEPLOY-1): nebere hodnotu a nastaví noNextStep', () => {
  assert.equal(parseRecordArgs(['--only', 'a', '--no-next-step']).noNextStep, true);
  assert.equal(parseRecordArgs(['--only', 'a']).noNextStep, false);
  assert.match(parseRecordArgs(['--only', 'a', '--no-next-step=1']).errors.join(), /takes no value/);
});
