// T74d (#688): caller templates are frozen inside one major part (pin moves are not changes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callerPrints, checkCallers, diffCallers, formatBaseline, main } from '../callers.mjs';
import { majorPart } from '../compat.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const baseline = JSON.parse(readFileSync(join(ROOT, 'scripts', 'release', 'callers-baseline.json'), 'utf8'));
const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const YML = (pin, withLine = 'a: 1') => `jobs:\n  j:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-x.yml@${pin}\n    with:\n      ${withLine}\n`;
const tree = (files) => {
  const root = mkdtempSync(join(tmpdir(), 'callers-'));
  mkdirSync(join(root, 'templates', 'workflows'), { recursive: true });
  for (const [f, t] of Object.entries(files)) writeFileSync(join(root, 'templates', 'workflows', f), t);
  return root;
};
const prints = (files) => { const r = tree(files); try { return callerPrints(r); } finally { rmSync(r, { recursive: true }); } };
const base = (v, files) => ({ version: v, callers: prints(files) });

test('real templates match the baseline', () => {
  const r = checkCallers(baseline, callerPrints(ROOT), version);
  assert.deepEqual(r.violations, []);
  assert.ok(r.ok);
  // A release bump to a new major part must re-freeze the baseline (`callers.mjs --write`), otherwise the guard is off.
  assert.equal(majorPart(baseline.version), majorPart(version), 'baseline major part differs from package.json: run `node scripts/release/callers.mjs --write`');
  assert.ok(Object.keys(baseline.callers).length > 0);
  assert.ok(!Object.keys(baseline.callers).some((f) => /README|minutes-audit/.test(f)));
});

test('baseline file is in the stable format; --write twice gives the same bytes', () => {
  assert.equal(readFileSync(join(ROOT, 'scripts', 'release', 'callers-baseline.json'), 'utf8'), formatBaseline(baseline));
  const a = formatBaseline({ version: '1.0.0', callers: prints({ 'b.yml': YML('v1'), 'a.yml': YML('v1') }) });
  const b = formatBaseline({ version: '1.0.0', callers: prints({ 'a.yml': YML('v1'), 'b.yml': YML('v1') }) });
  assert.equal(a, b);
});

test('pin move @v0.4.0 -> @v0.4.1 is no change', () => {
  const b = base('0.4.0', { 'a.yml': YML('v0.4.0') });
  const r = checkCallers(b, prints({ 'a.yml': YML('v0.4.1') }), '0.4.1');
  assert.ok(r.ok); assert.deepEqual(r.changed, []);
});

test('(b) changed with: inside the major part (0.4.1 vs baseline 0.4.0) is red, no --write advice', () => {
  const r = checkCallers(base('0.4.0', { 'a.yml': YML('v0.4.0') }), prints({ 'a.yml': YML('v0.4.0', 'a: 2') }), '0.4.1');
  assert.ok(!r.ok); assert.deepEqual(r.changed, ['templates/workflows/a.yml']);
  assert.match(r.violations[0], /callers are frozen inside 0\.4: templates\/workflows\/a\.yml changed — users on Dependabot pins never get it; move it to the next major part \(0\.x: minor\) or keep the library side compatible \(#636\)/);
  assert.doesNotMatch(r.violations[0], /--write/);
});

test('(a) same version: red with the --write advice', () => {
  const r = checkCallers(base('0.4.0', { 'a.yml': YML('v0.4.0') }), prints({ 'a.yml': YML('v0.4.0', 'a: 2') }), '0.4.0');
  assert.ok(!r.ok);
  assert.match(r.violations[0], /callers\.mjs --write" \(only before the release of 0\.4\.0\)/);
});

test('(c) other major part (0.5.0 vs 0.4.0): green with a warning', () => {
  const r = checkCallers(base('0.4.0', { 'a.yml': YML('v0.4.0') }), prints({ 'a.yml': YML('v0.5.0', 'a: 2') }), '0.5.0');
  assert.ok(r.ok); assert.deepEqual(r.violations, []); assert.match(r.warning, /--write/);
});

test('a new template is a violation, a removed one too', () => {
  const b = base('0.4.0', { 'a.yml': YML('v0.4.0') });
  const added = checkCallers(b, prints({ 'a.yml': YML('v0.4.0'), 'n.yml': YML('v0.4.0') }), '0.4.1');
  assert.ok(!added.ok); assert.deepEqual(added.added, ['templates/workflows/n.yml']);
  const removed = checkCallers(b, {}, '0.4.1');
  assert.ok(!removed.ok); assert.deepEqual(removed.removed, ['templates/workflows/a.yml']);
});

test('README.md and minutes-audit.json are not callers', () => {
  assert.deepEqual(Object.keys(prints({ 'a.yml': YML('v1'), 'README.md': 'x', 'minutes-audit.json': '{}' })), ['templates/workflows/a.yml']);
});

test('diffCallers is empty for equal maps', () => {
  assert.deepEqual(diffCallers({ a: '1' }, { a: '1' }), { changed: [], added: [], removed: [] });
});

test('CLI: --write twice in a temp root gives the same bytes; a changed template then fails the check', () => {
  const root = tree({ 'a.yml': YML('v0.4.0') });
  try {
    mkdirSync(join(root, 'scripts', 'release'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '0.4.0' }));
    const file = join(root, 'scripts', 'release', 'callers-baseline.json');
    const log = console.log; console.log = () => {};
    try {
      assert.equal(main(['--write'], root), 0);
      const first = readFileSync(file, 'utf8');
      assert.equal(main(['--write'], root), 0);
      assert.equal(readFileSync(file, 'utf8'), first);
      assert.equal(main([], root), 0);
      writeFileSync(join(root, 'templates', 'workflows', 'a.yml'), YML('v0.4.0', 'a: 2'));
      assert.equal(main([], root), 1);
    } finally { console.log = log; }
  } finally { rmSync(root, { recursive: true }); }
});
