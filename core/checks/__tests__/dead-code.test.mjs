// T38 (#493): the weekly dead-code scan. Pure functions (the task and the workflow shape: scripts/workflows/__tests__/dead-code-task.test.mjs). No network.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { MARK_TAG } from '#core/checks/wiring-guard.mjs';
import { DEAD_CODE_MARKER, MAX_LISTED, deadCodeIssue, filterFindings, parseKnip, planDeadCode, skipReason } from '../dead-code.mjs';

const row = (file, o = {}) => ({ file, files: [], dependencies: [], devDependencies: [], ...o });
const report = { issues: [row('a.mjs', { files: [{ name: 'a.mjs' }] }), row('package.json', { dependencies: [{ name: 'left-pad' }], devDependencies: [{ name: 'chalk' }] }), row('b.mjs', { files: [{ name: 'b.mjs' }] }), row('c.mjs')] };

describe('parseKnip', () => {
  test('files and dependencies, sorted and distinct; empty rows add nothing', () => {
    assert.deepEqual(parseKnip(report), { files: ['a.mjs', 'b.mjs'], dependencies: ['chalk', 'left-pad'] });
    assert.deepEqual(parseKnip({ issues: [] }), { files: [], dependencies: [] });
  });
  test('a report of another shape is an error, never "all clean"', () => {
    assert.throws(() => parseKnip({}), /issues/);
    assert.throws(() => parseKnip(null), /issues/);
  });
});

describe('filterFindings', () => {
  const texts = { 'a.mjs': `// ${MARK_TAG}(#12): the caller comes in step 2\nexport {};\n`, 'b.mjs': 'export {};\n', 'adapters/x/index.mjs': '' };
  const read = (f) => texts[f] ?? null;
  test('a file with a mark of T36 is not reported; an unreadable file stays reported', () => {
    const r = filterFindings({ files: ['a.mjs', 'b.mjs', 'gone.mjs'], dependencies: ['x'] }, { read });
    assert.deepEqual(r.files, ['b.mjs', 'gone.mjs']);
    assert.equal(r.dropped, 1);
    assert.deepEqual(r.dependencies, ['x']);
  });
  test('an entry point glob of the wiring config explains a file', () => {
    const config = { entryPoints: [{ glob: 'adapters/*/index.mjs', reason: 'loaded by a name from the catalog' }] };
    assert.deepEqual(filterFindings({ files: ['adapters/x/index.mjs', 'b.mjs'], dependencies: [] }, { read, config }).files, ['b.mjs']);
  });
  test('CH61: the files teamwain itself puts into a project are never reported', () => {
    const own = ['.claude/hooks/addon-guard.mjs', '.claude/hooks/connector-guard.mjs', '.semgrep/fixtures/no-eval.js', 'scripts/make-icons.mjs'];
    assert.deepEqual(filterFindings({ files: [...own, 'src/old.js'], dependencies: [] }, { read }).files, ['src/old.js']);
  });
  test('an entry point without a reason is refused (the config rule of T36)', () => {
    assert.throws(() => filterFindings({ files: [], dependencies: [] }, { read, config: { entryPoints: [{ glob: 'x/**' }] } }), /reason/);
  });
});

describe('skip and the issue', () => {
  test('no package.json and the Python profile are skipped; the rest is scanned', () => {
    assert.equal(skipReason({ hasPackageJson: false, profile: 'web-pwa' }), 'skip.noPackage');
    assert.equal(skipReason({ hasPackageJson: true, profile: 'python-data' }), 'skip.python');
    assert.equal(skipReason({ hasPackageJson: true, profile: 'web-pwa' }), null);
    assert.equal(skipReason({ hasPackageJson: true, profile: null }), null);
  });
  test('the title says the number of files, in three languages; only dependencies change the title', () => {
    const two = { files: ['a', 'b'], dependencies: [] };
    assert.equal(deadCodeIssue(two, { lang: 'cs' }).title, 'Nepoužitý kód: 2 souborů');
    assert.equal(deadCodeIssue(two, { lang: 'en' }).title, 'Unused code: 2 files');
    assert.equal(deadCodeIssue(two, { lang: 'de' }).title, 'Ungenutzter Code: 2 Dateien');
    assert.equal(deadCodeIssue({ files: ['a'], dependencies: [] }, { lang: 'cs' }).title, 'Nepoužitý kód: 1 soubor');
    assert.equal(deadCodeIssue({ files: [], dependencies: ['x', 'y'] }, { lang: 'en' }).title, 'Unused code: 2 dependencies');
  });
  test('the body starts with the marker, links the run and cuts a long list', () => {
    const files = Array.from({ length: MAX_LISTED + 5 }, (_, i) => `f${i}.mjs`);
    const { body } = deadCodeIssue({ files, dependencies: [] }, { lang: 'en', runUrl: 'https://github.com/o/r/actions/runs/1' });
    assert.ok(body.startsWith(DEAD_CODE_MARKER));
    assert.match(body, /actions\/runs\/1/);
    assert.match(body, /and 5 more/);
    assert.equal(body.split('\n').filter((l) => l.startsWith('- `')).length, MAX_LISTED);
  });
  test('plan: create, update, none, close', () => {
    const findings = { files: ['a.mjs'], dependencies: [] };
    const made = deadCodeIssue(findings, { lang: 'en' });
    assert.equal(planDeadCode({ issues: [], findings, lang: 'en' }).action, 'create');
    assert.equal(planDeadCode({ issues: [{ number: 5, state: 'open', ...made }], findings, lang: 'en' }).action, 'none');
    assert.deepEqual(planDeadCode({ issues: [{ number: 5, state: 'open', title: 'old', body: 'old' }], findings, lang: 'en' }).number, 5);
    assert.equal(planDeadCode({ issues: [{ number: 5, state: 'open', ...made }], findings: { files: [], dependencies: [] }, lang: 'en' }).action, 'close');
    assert.equal(planDeadCode({ issues: [{ number: 5, state: 'closed', ...made }], findings: { files: [], dependencies: [] }, lang: 'en' }).action, 'none');
  });
});

