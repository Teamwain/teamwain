// T102 (#1136): a deleted / renamed document must not leave a reference behind, the archive is outside the budget. Temp git repositories, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { danglingRefs, goneFiles } from '../doc-refs.mjs';
import { DEFAULT_ARCHIVE_DIR, hasArchiveNote, runSlopGuard } from '../slop-guard.mjs';
import { parseSlopConfig } from '#core/config/slop.mjs';
import { loadSchema, parseProjectConfig } from '#core/config/index.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { withoutSecurityStarter } from '#core/init/starter.mjs';
import { LANGUAGES, t } from '#core/i18n/index.mjs';

const NOTE = t('gate.slop.archiveSentence', {}, 'en');
const text = (n) => `${Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')}\n`;
const refs = (from, files, o = {}) => danglingRefs({ gone: [{ from, to: o.to ?? null }], files: Object.keys(files), read: (f) => files[f], ignored: o.ignored }).flatMap((d) => d.places);

const git = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
const put = (dir, files) => { for (const [f, s] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), s); } };
function repo(files) {
  const dir = mkdtempSync(join(tmpdir(), 'doc-refs-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.invalid');
  git(dir, 'config', 'user.name', 'T');
  put(dir, files);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'pr');
  return dir;
}
function change(dir, files, gone = []) { put(dir, files); for (const f of gone) rmSync(join(dir, f)); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'change'); }
const guard = (dir, config = {}, o = {}) => runSlopGuard({ root: dir, config: parseSlopConfig(config), base: 'main', ...o }).problems;
const codes = (problems) => problems.map((p) => p.code);

const BASE = { 'README.md': '# P\n\n[guide](docs/guide.md)\n', 'docs/guide.md': text(20), 'src/a.mjs': '// why: docs/guide.md\nexport const a = 1;\n' };

test('deleting a document that is still referred to fails with the list of places; slop-ok does not allow it', () => {
  const dir = repo(BASE);
  change(dir, {}, ['docs/guide.md']);
  const problems = guard(dir, {}, { prBody: 'slop-ok: a long enough reason' });
  assert.deepEqual(problems, [{ code: 'dangling', vars: { file: 'docs/guide.md', count: 2, places: 'README.md:3, src/a.mjs:1' } }]);
  change(dir, { 'README.md': '# P\n', 'src/a.mjs': 'export const a = 1;\n' });
  assert.deepEqual(guard(dir), [], 'fixed references pass');
});

test('a document deleted before the branch never stops a project', () => {
  const dir = repo({ 'README.md': 'docs/old-guide.md\n', 'src/a.mjs': '// docs/old-guide.md\n' });
  change(dir, { 'src/a.mjs': '// docs/old-guide.md\nexport const a = 1;\n' });
  assert.deepEqual(guard(dir), []);
});

test('a move to the archive passes only with fixed references and the note', () => {
  const config = { archiveDir: 'docs/archiv', budgets: { docLinesTotal: { max: 10 } } };
  const dir = repo(BASE);
  change(dir, { 'docs/archiv/guide.md': `# Guide\n${NOTE}\n${text(20)}` }, ['docs/guide.md']);
  assert.deepEqual(codes(guard(dir, config)), ['dangling']);
  change(dir, { 'README.md': '# P\n', 'src/a.mjs': '// why: docs/archiv/guide.md\nexport const a = 1;\n' });
  assert.deepEqual(guard(dir, config), []);
  assert.deepEqual(codes(guard(dir, { budgets: config.budgets })), ['ratchet'], 'mutation: without archiveDir the lines count');
  change(dir, { 'docs/archiv/guide.md': `# Guide\n\n${text(20)}` });
  assert.deepEqual(guard(dir, config), [{ code: 'archiveNote', vars: { file: 'docs/archiv/guide.md' } }]);
});

test('the archive is outside the ratio and needs no reader; without the setting both rules hold', () => {
  const dir = repo({ 'README.md': '# P\n' });
  change(dir, { 'docs/archiv/big.md': `# Big\n${NOTE}\n${text(300)}` });
  assert.deepEqual(guard(dir, { archiveDir: 'docs/archiv' }), []);
  assert.deepEqual(codes(guard(dir)).sort(), ['noReader', 'ratio']);
});

test('what is a reference: root path, relative path, unique file name, record name', () => {
  const doc = 'docs/notes/T2c3a-okno.md';
  assert.deepEqual(refs(doc, { 'src/a.mjs': 'see docs/notes/T2c3a-okno.md.', 'docs/b.md': '[x](notes/T2c3a-okno.md#why)', 'docs/notes/c.md': '[x](./T2c3a-okno.md)', 'docs/d.md': 'x\n`T2c3a-okno`', 'src/e.mjs': "new URL('../docs/notes/T2c3a-okno.md', u)" }), ['src/a.mjs:1', 'docs/b.md:1', 'docs/notes/c.md:1', 'docs/d.md:2', 'src/e.mjs:1']);
  assert.deepEqual(refs('docs/můj plán.md', { 'a.md': '[x](docs/můj%20plán.md)', 'b.md': 'docs/můj plán.md', 'c.md': `[x](${encodeURI('docs/můj plán.md')})` }), ['a.md:1', 'b.md:1', 'c.md:1']);
});

test('what is not a reference: other paths, longer names, generic names, a name another file still has, a plain word', () => {
  assert.deepEqual(refs('docs/guide.md', { 'a.md': 'other/docs/guide.md docs/guide.mdx docs/guide.md/x my-guide.md the guide\nhttps://example.com/x/docs/guide.md' }), []);
  assert.deepEqual(refs('docs/guide.md', { 'a.md': 'guide.md', 'app/guide.md': 'x' }), [], 'the bare name still has a file');
  assert.deepEqual(refs('docs/guide.md', { 'a.md': 'guide.md' }), ['a.md:1'], 'mutation: it has none');
  assert.deepEqual(refs('app/README.md', { 'a.md': 'README.md', 'app/b.md': 'README.md' }), []);
  assert.deepEqual(refs('app/README.md', { 'a.md': 'app/README.md', 'app/b.md': '[x](README.md)' }), ['a.md:1', 'app/b.md:1']);
  assert.deepEqual(refs('docs/a.md', { 'docs/b.md': 'formerly docs/a.md' }, { to: 'docs/b.md' }), [], 'the renamed document itself');
  assert.deepEqual(refs('docs/a.md', { 'list.json': '"docs/a.md"' }, { ignored: (f) => f === 'list.json' }), []);
});

test('goneFiles: deleted and renamed files, also with a non-ASCII name', () => {
  assert.deepEqual(goneFiles('D\0docs/č.md\0R090\0a.md\0b.md\0M\0c.md\0D\0d.md\0'), [{ from: 'docs/č.md', to: null }, { from: 'a.md', to: 'b.md' }, { from: 'd.md', to: null }]);
  assert.deepEqual(goneFiles(''), []);
});

test('messages in every language of the gate: the order is shorten, archive, raise; the note is recognised', () => {
  for (const l of LANGUAGES) {
    const msg = t('gate.slop.ratchet', { lines: 2, max: 1, archive: DEFAULT_ARCHIVE_DIR }, l);
    const at = ['1. ', '2. ', 'slop.archiveDir', '3. ', 'budgets.docLinesTotal.reason'].map((s) => msg.indexOf(s));
    assert.ok(at.every((n, i) => n > (at[i - 1] ?? -1)), `${l}: ${msg}`);
    assert.doesNotMatch(msg, /smaž|smazat|delete|lösch/i, l);
    const sentence = t('gate.slop.archiveSentence', {}, l);
    assert.ok(t('gate.slop.archiveNote', { file: 'x' }, l).includes(sentence), `${l}: the message shows the exact sentence`);
    assert.ok(hasArchiveNote(`# T\n\n> ${sentence}\n`));
    assert.ok(!hasArchiveNote(`# T\n${text(20)}${sentence}\n`), 'only at the top');
  }
});

test('config: archiveDir has no default and must stay a folder inside the project; the ceiling may carry a reason', () => {
  assert.equal(parseSlopConfig({}).archiveDir, undefined);
  assert.equal(loadSchema().properties.slop.properties.archiveDir.default, undefined);
  for (const bad of ['../x', '/x', 'docs/', '', 'docs/**']) assert.throws(() => parseSlopConfig({ archiveDir: bad }), undefined, bad);
  assert.equal(parseSlopConfig({ budgets: { docLinesTotal: { max: 5, reason: 'new product line' } } }).budgets.docLinesTotal.reason, 'new product line');
});

test('new projects get the ceiling and the archive, an existing project only the archive', () => {
  const args = { repo: 'o/r', language: 'en', deploy: 'none' };
  const fresh = parseProjectConfig(starterConfig(args)).slop;
  assert.equal(fresh.archiveDir, DEFAULT_ARCHIVE_DIR);
  assert.ok(fresh.budgets.docLinesTotal.max > 0);
  const existing = parseProjectConfig(withoutSecurityStarter(starterConfig(args))).slop;
  assert.equal(existing.archiveDir, DEFAULT_ARCHIVE_DIR);
  assert.equal(existing.budgets, undefined);
});
