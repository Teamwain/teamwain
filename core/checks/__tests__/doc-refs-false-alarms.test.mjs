// T102 (#1136), review round 1: the rule cannot be switched off, so it must not report what is not a reference. Every example has its opposite case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { commentLines } from '../comment-text.mjs';
import { danglingRefs, isHistory } from '../doc-refs.mjs';
import { hasArchiveNote, runSlopGuard } from '../slop-guard.mjs';
import { parseSlopConfig } from '#core/config/slop.mjs';
import { t } from '#core/i18n/index.mjs';

const refs = (from, files) => danglingRefs({ gone: [{ from, to: null }], files: Object.keys(files), read: (f) => files[f] }).flatMap((d) => d.places);
const NOTE = t('gate.slop.archiveSentence', {}, 'en');

const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
function commit(dir, files, gone = []) {
  for (const [f, s] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); }
  for (const f of gone) rmSync(join(dir, f));
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'change');
}
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'doc-refs-fa-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.invalid');
  git(dir, 'config', 'user.name', 'T');
  commit(dir, files);
  git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}
const codes = (dir, config = {}) => runSlopGuard({ root: dir, config: parseSlopConfig(config), base: 'main' }).problems.map((p) => p.code);

test('a changelog is history: an old entry and a new entry about the deletion pass; the same text elsewhere does not', () => {
  const dir = repo({ 'README.md': '# P\n', 'CHANGELOG.md': '1.0 added docs/migration.md\n', 'docs/migration.md': 'x\n' });
  commit(dir, { 'CHANGELOG.md': '1.1 deleted docs/migration.md\n1.0 added docs/migration.md\n' }, ['docs/migration.md']);
  assert.deepEqual(codes(dir), []);
  commit(dir, { 'README.md': '# P\n1.0 added docs/migration.md\n' });
  assert.deepEqual(codes(dir), ['dangling']);
});

test('a changelog still counts as a reader of a new document', () => {
  const dir = repo({ 'README.md': '[changes](CHANGELOG.md)\n', 'CHANGELOG.md': '1.0\n' });
  commit(dir, { 'docs/new.md': 'x\n' });
  assert.deepEqual(codes(dir), ['noReader']);
  commit(dir, { 'CHANGELOG.md': '1.1 added docs/new.md\n1.0\n' });
  assert.deepEqual(codes(dir), []);
});

test('isHistory: changelogs and release notes, not the code around them nor other documents', () => {
  for (const f of ['CHANGELOG.md', 'CHANGELOG', 'packages/a/changelog.md', 'CHANGELOG-1.x.md', 'release-notes.md', 'docs/RELEASE_NOTES.md', 'release-notes/a.md', 'docs/vydani/v0.5.0.md']) assert.ok(isHistory(f), f);
  for (const f of ['scripts/changelog.mjs', 'docs/guide.md', 'docs/release.md', 'docs/2026-12-11-own-product.md', 'src/v1.0.json']) assert.ok(!isHistory(f), f);
});

test('a name without a path is a reference only in text or in a comment, not in code and data', () => {
  const doc = 'docs/oauth2-setup.md';
  assert.deepEqual(refs(doc, { 'package.json': '{ "scripts": { "oauth2-setup": "node x.mjs" } }', 'src/a.mjs': "run('oauth2-setup');" }), []);
  assert.deepEqual(refs(doc, { 'src/a.mjs': "run('x'); // why: oauth2-setup", 'b.md': 'see oauth2-setup', 'c.yml': 'a: 1 # oauth2-setup' }), ['src/a.mjs:1', 'b.md:1', 'c.yml:1']);
  assert.deepEqual(refs('docs/notes.md', { 'src/a.mjs': "writeFileSync(join(outDir, 'notes.md'), text);" }), []);
  assert.deepEqual(refs('docs/notes.md', { 'src/a.mjs': '/**\n * Why: notes.md\n */\nexport const a = 1;', 'b.md': 'notes.md' }), ['src/a.mjs:2', 'b.md:1']);
  assert.deepEqual(refs('docs/notes.md', { 'src/a.mjs': "read('docs/notes.md');", 'package.json': '"docs/notes.md"' }), ['src/a.mjs:1', 'package.json:1'], 'a path counts in code and data too');
});

test('a path that leads to an existing file from the place that refers is not a reference', () => {
  const text = { 'sdk/README.md': '[guide](docs/guide.md)', 'sdk/src/a.mjs': '// docs/guide.md' };
  assert.deepEqual(refs('docs/guide.md', { ...text, 'sdk/docs/guide.md': 'x' }), []);
  assert.deepEqual(refs('docs/guide.md', text), ['sdk/README.md:1', 'sdk/src/a.mjs:1'], 'mutation: the nearer file does not exist');
  assert.deepEqual(refs('docs/guide.md', { 'sdk/README.md': '[guide](../docs/guide.md)', 'sdk/b.md': '/docs/guide.md', 'sdk/docs/guide.md': 'x', 'a.md': 'docs/guide.md' }), ['sdk/README.md:1', 'sdk/b.md:1', 'a.md:1']);
  // The other way round: `notes/x.md` in docs/ may mean the existing one in the root; a link is always relative.
  assert.deepEqual(refs('docs/notes/x.md', { 'docs/a.md': 'see notes/x.md', 'docs/b.md': '[x](notes/x.md)', 'notes/x.md': 'x' }), ['docs/b.md:1']);
  assert.deepEqual(refs('docs/notes/x.md', { 'docs/a.md': 'see notes/x.md' }), ['docs/a.md:1']);
});

test('_index.md is a generic name; its path is still a reference', () => {
  assert.deepEqual(refs('docs/_index.md', { 'a.md': 'every folder has _index.md' }), []);
  assert.deepEqual(refs('docs/_index.md', { 'a.md': 'docs/_index.md' }), ['a.md:1']);
});

test('a reference in Markdown emphasis is found; a longer name and a glob are not', () => {
  for (const s of ['viz **docs/guide.md** níže', '*docs/guide.md*', '_docs/guide.md_', '__docs/guide.md__.', '**see docs/guide.md**.', '**guide.md**', '_guide.md_']) assert.deepEqual(refs('docs/guide.md', { 'a.md': s }), ['a.md:1'], s);
  assert.deepEqual(refs('docs/T2c3a-okno.md', { 'a.md': '_T2c3a-okno_ **T2c3a-okno**' }), ['a.md:1']);
  for (const s of ['_guide.md', '_docs/guide.md', 'docs/guide.md_old', 'my_guide.md_', 'docs/guide.md**/x']) assert.deepEqual(refs('docs/guide.md', { 'a.md': s }), [], s);
  assert.deepEqual(refs('docs/T2c3a-okno.md', { 'a.md': 'T2c3a-okno*.txt T2c3a-okno_2' }), []);
});

test('commentLines: comments of the languages, not strings, addresses and globs', () => {
  const js = ["a('// x'); // one", "fetch('https://e.x/y') + 'a/*'", 'b(); /* two', 'three */ c();', 'https://e.x', "const s = `// no`;"];
  assert.deepEqual(commentLines('a.mjs', js).map((s) => s.trim()), ['one', '', 'two', 'three', '', '']);
  assert.deepEqual(commentLines('a.yml', ['# one', 'a: "# no" # two', 'b: x#no', '// no']).map((s) => s.trim()), ['one', 'two', '', '']);
  assert.deepEqual(commentLines('a.html', ['<p>no</p> <!-- one', 'two -->', 'no']).map((s) => s.trim()), ['one', 'two', '']);
  assert.deepEqual(commentLines('a.json', ['"// no"', '// no']), ['', '']);
  assert.deepEqual(commentLines('Dockerfile', ['# one', 'RUN x']).map((s) => s.trim()), ['one', '']);
});

test('an existing document may move to the archive under a forbidden name, a new one may not', () => {
  const config = { archiveDir: 'docs/archiv' };
  const long = Array.from({ length: 30 }, (_, i) => `line ${i}\n`).join('');
  for (const [size, body] of [['long', long], ['short', 'one line\n']]) {
    const dir = repo({ 'README.md': '# P\n', 'docs/q3-report.md': body });
    commit(dir, { 'docs/archiv/q3-report.md': `${NOTE}\n${body}` }, ['docs/q3-report.md']);
    assert.ok(hasArchiveNote(NOTE));
    assert.deepEqual(codes(dir, config), [], size);
    assert.deepEqual(codes(dir), ['forbiddenPath', 'noReader'], `${size}: without the archive it is a forbidden path`);
    commit(dir, { 'docs/archiv/q4-report.md': `${NOTE}\nsomething else entirely\n` });
    assert.deepEqual(codes(dir, config), ['forbiddenPath'], `${size}: a new document`);
  }
  const dir = repo({ 'README.md': '# P\n', 'docs/q3-report.md': long });
  commit(dir, { 'docs/other/q3-report.md': long, 'README.md': '# P\ndocs/other/q3-report.md\n' }, ['docs/q3-report.md']);
  assert.deepEqual(codes(dir, config), ['forbiddenPath'], 'a move outside the archive');
});
