// Parity port of <upstream> scripts/lib/__tests__/tapFailures.test.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// GATE-PARITY-1: výpis selhání `node --test` (log kapitána #21: 1 fail ze 130, jméno testu chybělo) a rozhodnutí o dropu práv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTapFailures, formatTapFailure } from '../lib/tap-failures.mjs';
import { describeFailure, shouldDropPrivileges, isNodeTestCheck } from '../run.mjs';

/** Syntetický TAP: `total` testů, test číslo `bad` selže (s YAML), vše ostatní projde. */
function fixture(total, bad) {
  const L = ['TAP version 13'];
  for (let n = 1; n <= total; n++) {
    if (n === bad) {
      L.push(`    not ok ${n} - install.sh odmítne uživatele ci`,
        '      ---',
        '      duration_ms: 3.2',
        "      location: '/repo/scripts/__tests__/timer-server.test.mjs:200:1'",
        "      failureType: 'testCodeFailure'",
        "      error: 'Expected values to be strictly equal:'",
        "      expected: 2",
        "      actual: 0",
        '      ...');
    } else {
      L.push(`    ok ${n} - test ${n}`, '      ---', '      duration_ms: 0.1', "      type: 'test'", '      ...');
    }
  }
  L.push(`not ok 1 - timer-server.test.mjs`, '  ---', "  failureType: 'subtestsFailed'", "  error: '1 subtest failed'", '  ...',
    `# tests ${total}`, '# pass ' + (total - 1), '# fail 1');
  return L.join('\n');
}

test('1 not ok uprostřed 130 testů → výpis obsahuje název i chybu (ne jen souhrn)', () => {
  const out = fixture(130, 65);
  const text = describeFailure('node', ['--test', 'x'], out);
  assert.match(text, /not ok 65 - install\.sh odmítne uživatele ci/);
  assert.match(text, /expected: 2/);
  assert.match(text, /actual: 0/);
  assert.match(text, /location: .*timer-server\.test\.mjs:200:1/);
  assert.match(text, /# fail 1/); // konec výstupu (souhrn) následuje až po blocích
  assert.ok(text.indexOf('not ok 65') < text.indexOf('# fail 1'));
  assert.doesNotMatch(text, /ok 64 - test 64/); // prošlé testy ve výpisu nejsou
});

test('prázdný řádek uvnitř `error: |-` blok neukončí (zpráva assertu o dvou řádcích)', () => {
  const out = ['not ok 3 - a', '  ---', '  error: |-', '    The input did not match. Input:', '    ', "    'spusť přes sudo'", '  code: ERR', '  ...', 'ok 4 - b'].join('\n');
  const { lines } = extractTapFailures(out);
  assert.ok(lines.some((l) => l.includes("'spusť přes sudo'")));
  assert.ok(lines.some((l) => l.includes('code: ERR')));
  assert.ok(!lines.some((l) => l.includes('ok 4')));
});

test('strop řádků: víc selhání než strop → ořez s hlášením, počet se nezkreslí', () => {
  const out = Array.from({ length: 60 }, (_, i) => `not ok ${i + 1} - t${i + 1}\n  ---\n  error: 'x'\n  a: 1\n  ...`).join('\n');
  const r = extractTapFailures(out, 150);
  assert.equal(r.count, 60);
  assert.equal(r.lines.length, 150);
  assert.ok(r.omitted > 0);
  assert.match(formatTapFailure(out), /vynecháno, strop 150/);
});

test('SKIP/TODO není selhání; bez `not ok` (spadl spouštěč) → null a volající použije konec výstupu', () => {
  assert.equal(extractTapFailures('not ok 1 - a # SKIP nevím\nnot ok 2 - b # TODO později').count, 0);
  assert.equal(formatTapFailure('SyntaxError: Unexpected token'), null);
  const t = describeFailure('node', ['--test', 'x'], 'SyntaxError: Unexpected token');
  assert.match(t, /SyntaxError/);
});

test('jiné typy kontrol (ne node --test) → beze změny, posledních 25 řádků', () => {
  const out = Array.from({ length: 40 }, (_, i) => `řádek ${i + 1}`).join('\n');
  const t = describeFailure('node', ['scripts/x.js'], out);
  assert.match(t, /řádek 40/);
  assert.doesNotMatch(t, /řádek 10\b/);
  assert.equal(isNodeTestCheck('npm', ['--test']), false);
  assert.equal(isNodeTestCheck('node', ['--test', 'a']), true);
});

test('drop práv: jen root, mimo CI, mimo Windows', () => {
  assert.equal(shouldDropPrivileges({ uid: 0, env: {}, platform: 'linux' }), true);
  assert.equal(shouldDropPrivileges({ uid: 1000, env: {}, platform: 'linux' }), false); // ne-root: beze změny
  assert.equal(shouldDropPrivileges({ uid: 0, env: { GITHUB_ACTIONS: 'true' }, platform: 'linux' }), false);
  assert.equal(shouldDropPrivileges({ uid: 0, env: {}, platform: 'win32' }), false);
  assert.equal(shouldDropPrivileges({ uid: null, env: {}, platform: 'linux' }), false);
});
