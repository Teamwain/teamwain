// T96i (#992): a block may carry finished code (`files/`): the format, the index, and the way into a project and out of it (`init`, `sync`, `takeover remove`).
// The deliveries run a copy of this repo with the fixture block added, so the real commands are tested and no invented block is in templates/blocks/.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { basename, dirname, join, sep } from 'node:path';
import { CONFIG_FILE } from '#core/config/index.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { appSection } from '#core/profiles/catalog.mjs';
import { fakeKeys, scanTree } from '#core/security/secret-scan.mjs';
import { BLOCKS_TARGET, blockFiles, foreignBlockPaths, indexText, parseBlock, readBlocks } from '../blocks.mjs';
import { BLOCK_FILES_MAX, BLOCK_FILES_MAX_BYTES, BLOCK_FILE_MAX_LINES, isInstalledBlockFile } from '../files.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TEMPLATES = join(ROOT, 'templates');
const FIXTURE = join(import.meta.dirname, 'fixtures', 'templates');
const ID = 'plate-weight';
const CODE = 'files/plate_weight.py';
const code = readFileSync(join(FIXTURE, 'blocks', ID, CODE), 'utf8');
const recipe = readFileSync(join(FIXTURE, 'blocks', ID, 'BLOCK.md'), 'utf8');
const sha = (text) => createHash('sha256').update(text).digest('hex');
const at = (path) => `${BLOCKS_TARGET}/${ID}/${path}`;
const dirs = [];
const tmp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 't96i-'))); dirs.push(d); return d; };
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A copy of the fixture templates changed by `change(folder of the block)`. */
const changed = (change) => { const d = tmp(); cpSync(FIXTURE, d, { recursive: true }); change(join(d, 'blocks', ID)); return d; };
const withFiles = (list) => recipe.replace(/^files: .*$/m, `files: ${list}`).replace('## Steps\n', `## Steps\n0. ${list}\n`);

describe('format', () => {
  test('the header names the files and the block carries their text and fingerprint', () => {
    assert.deepEqual(readBlocks(FIXTURE)[0].files, [{ path: CODE, text: code, sha256: sha(code) }]);
  });
  const REFUSED = {
    'a file missing in the header': [(d) => writeFileSync(join(d, 'files', 'more.py'), 'x = 1\n'), /"files\/more\.py" is in the folder but not in the header/],
    'a folder with files and no header': [(d) => writeFileSync(join(d, 'BLOCK.md'), recipe.replace(/^files: .*\n/m, '')), /not in the header/],
    'a file missing in the folder': [(d) => rmSync(join(d, CODE)), /in the header but not in the folder/],
    'a subfolder': [(d) => mkdirSync(join(d, 'files', 'sub')), /"files\/sub" is in the folder but not in the header/],
    'a link': [(d) => { rmSync(join(d, CODE)); symlinkSync('/etc/hostname', join(d, CODE)); }, /not a regular file/],
    'a link instead of the folder': [(d) => { cpSync(join(d, 'files'), join(d, 'real'), { recursive: true }); rmSync(join(d, 'files'), { recursive: true }); symlinkSync('real', join(d, 'files')); }, /"files" is not a folder/],
    'the right to run': [(d) => chmodSync(join(d, CODE), 0o755), /right to run/],
    'bytes that are no UTF-8': [(d) => writeFileSync(join(d, CODE), Buffer.from([0x78, 0xff, 0x0a])), /not a text file/],
    'a binary file': [(d) => writeFileSync(join(d, CODE), 'PK\u0003\u0004\0'), /not a plain text file/],
    'line ends of Windows': [(d) => writeFileSync(join(d, CODE), 'x = 1\r\n'), /not a plain text file/],
    'a byte order mark': [(d) => writeFileSync(join(d, CODE), '\ufeffx = 1\n'), /not a plain text file/],
    'too many lines': [(d) => writeFileSync(join(d, CODE), 'x\n'.repeat(BLOCK_FILE_MAX_LINES + 1)), /351 lines, at most 350/],
    'too much text together': [(d) => writeFileSync(join(d, CODE), 'x'.repeat(BLOCK_FILES_MAX_BYTES + 1)), /bytes together, at most/],
  };
  for (const [name, [change, message]] of Object.entries(REFUSED)) test(`refused: ${name}`, () => assert.throws(() => readBlocks(changed(change)), message));
  test('exactly the limit of lines is fine', () => {
    const dir = changed((d) => writeFileSync(join(d, CODE), 'x\n'.repeat(BLOCK_FILE_MAX_LINES)));
    assert.equal(readBlocks(dir)[0].files.length, 1);
  });
  test('refused paths in the header', () => {
    for (const bad of ['plate.py', 'files/../BLOCK.md', '/files/a.py', 'files/sub/a.py', 'files/A.py', 'files/.hidden.py', 'files/noext', 'files\\a.py', 'files/a.py,']) assert.throws(() => parseBlock(withFiles(bad)), /bad path in "files"/, bad);
    for (const bad of ['files/test_plate.py', 'files/plate_test.py', 'files/conftest.py', 'files/plate.test.mjs', 'files/plate.spec.ts']) assert.throws(() => parseBlock(withFiles(bad)), /looks like a test/, bad);
    assert.throws(() => parseBlock(withFiles('files/a.py, files/a.py')), /twice/);
    const many = (n) => Array.from({ length: n }, (_, i) => `files/a${i}.py`).join(', ');
    assert.equal(parseBlock(withFiles(many(BLOCK_FILES_MAX))).files.length, BLOCK_FILES_MAX);
    assert.throws(() => parseBlock(withFiles(many(BLOCK_FILES_MAX + 1))), /11 files, at most 10/);
  });
  test('steps that never name the file are an error: nobody would copy it', () => assert.throws(() => parseBlock(recipe.replace(`\`${CODE}\``, 'the file')), /never name "files\/plate_weight\.py"/));
  test('the secret scan reads the files too, in this repo and in a project', () => {
    for (const path of [`templates/blocks/${ID}/${CODE}`, at(CODE)]) {
      const dir = tmp();
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), `KEY = "${fakeKeys().github}"\n`);
      assert.deepEqual(scanTree(dir).findings.map((f) => f.file), [path]);
    }
  });
});

describe('a block without files does not change', () => {
  test('its entry in the index has the same keys as before and it installs one file', () => {
    const plain = readBlocks(TEMPLATES).filter((b) => !b.files.length);
    assert.ok(plain.length >= 5);
    for (const b of JSON.parse(indexText(plain)).blocks) assert.deepEqual(Object.keys(b), ['id', 'version', 'profiles', 'when', 'asks', 'file'], b.id);
    for (const b of plain) assert.deepEqual(blockFiles(TEMPLATES, 'en').filter((f) => f.path.startsWith(`${BLOCKS_TARGET}/${b.id}/`)).map((f) => basename(f.path)), ['BLOCK.md'], b.id);
  });
  test('a block with files next to them leaves their text and entries byte for byte', () => {
    const both = tmp();
    cpSync(join(TEMPLATES, 'blocks'), join(both, 'blocks'), { recursive: true });
    cpSync(join(FIXTURE, 'blocks'), join(both, 'blocks'), { recursive: true });
    const [old, now] = [TEMPLATES, both].map((d) => blockFiles(d, 'cs'));
    const index = (files) => JSON.parse(files.at(-1).text).blocks.filter((b) => b.id !== ID);
    assert.equal(JSON.stringify(index(now)), JSON.stringify(index(old)));
    assert.deepEqual(now.slice(0, -1).filter((f) => !f.path.startsWith(at(''))), old.slice(0, -1));
  });
});

test('paths of installed files are recognised, others are not', () => {
  assert.ok(isInstalledBlockFile(at(CODE)));
  for (const p of [at('BLOCK.md'), `${BLOCKS_TARGET}/index.json`, `src/${CODE}`, `x/${at(CODE)}`, at('files/sub/a.py')]) assert.equal(isInstalledBlockFile(p), false, p);
  assert.deepEqual(foreignBlockPaths(FIXTURE, 'web-pwa'), [at(CODE), at('BLOCK.md')]);
  assert.deepEqual(foreignBlockPaths(FIXTURE, 'python-data'), []);
});

describe('delivery by the real commands', () => {
  let repo;
  before(() => {
    repo = tmp();
    for (const p of ['bin', 'core', 'adapters', 'templates', 'locales', 'schemas', 'docs', 'package.json']) {
      cpSync(join(ROOT, p), join(repo, p), { recursive: true, filter: (from) => !from.includes(`${sep}__tests__`) && !from.includes(`${sep}node_modules`) });
    }
  });
  const teamwain = (...args) => { const r = spawnSync(process.execPath, [join(repo, 'bin', 'teamwain.mjs'), ...args], { encoding: 'utf8' }); return { code: r.status, out: r.stdout + r.stderr }; };
  const sync = (dir, ...more) => teamwain('sync', '--dir', dir, ...more);
  const ok = (r) => assert.equal(r.code, 0, r.out);
  const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
  const recorded = (dir) => JSON.parse(read(dir, MANIFEST_FILE)).files;
  const setProfile = (dir, id) => writeFileSync(join(dir, CONFIG_FILE), `${JSON.stringify({ ...JSON.parse(read(dir, CONFIG_FILE)), app: appSection(id) }, null, 2)}\n`);
  /** Puts version `change` of the fixture block into the copy of Teamwain. */
  const release = (change = () => {}) => {
    const target = join(repo, 'templates', 'blocks', ID);
    rmSync(target, { recursive: true, force: true });
    cpSync(join(FIXTURE, 'blocks', ID), target, { recursive: true });
    change(target);
  };
  const project = () => {
    release();
    const dir = tmp();
    ok(teamwain('init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--language', 'en', '--dir', dir));
    setProfile(dir, 'python-data');
    ok(sync(dir));
    return dir;
  };

  test('init installs the code without the right to run, records it and the index has its fingerprint', () => {
    const dir = project();
    assert.equal(read(dir, at(CODE)), code);
    assert.equal(statSync(join(dir, at(CODE))).mode & 0o777, 0o644);
    assert.equal(recorded(dir)[at(CODE)].sha256, sha(code));
    const { blocks } = JSON.parse(read(dir, `${BLOCKS_TARGET}/index.json`));
    assert.deepEqual(blocks.find((b) => b.id === ID).files, [{ path: `${ID}/${CODE}`, sha256: sha(code) }]);
    ok(sync(dir, '--check'));
  });
  test('sync updates an unchanged file and never overwrites an edited one', () => {
    const [plain, edited] = [project(), project()];
    writeFileSync(join(edited, at(CODE)), 'mine = 1\n');
    release((d) => writeFileSync(join(d, CODE), `${code}\nVERSION = 2\n`));
    ok(sync(plain));
    assert.match(read(plain, at(CODE)), /VERSION = 2/);
    const r = sync(edited);
    assert.equal(r.code, 1);
    assert.ok(r.out.includes(at(CODE)));
    assert.equal(read(edited, at(CODE)), 'mine = 1\n');
  });
  test('another kind of project does not get it, and a project that changes its kind loses it with the folders', () => {
    const dir = project();
    setProfile(dir, 'web-pwa');
    assert.equal(sync(dir, '--check').code, 1);
    assert.ok(existsSync(join(dir, at(CODE))), '--check writes nothing');
    ok(sync(dir));
    assert.equal(existsSync(join(dir, BLOCKS_TARGET, ID)), false);
    assert.deepEqual(Object.keys(recorded(dir)).filter((p) => p.startsWith(at(''))), []);
    ok(sync(dir, '--check'));
  });
  test('a file its block no longer has is removed when unchanged; an edited one stays and is reported', () => {
    const [plain, edited] = [project(), project()];
    writeFileSync(join(edited, at(CODE)), 'mine = 1\n');
    release((d) => { rmSync(join(d, 'files'), { recursive: true }); writeFileSync(join(d, 'BLOCK.md'), recipe.replace(/^files: .*\n/m, '')); });
    ok(sync(plain));
    assert.deepEqual(readdirSync(join(plain, BLOCKS_TARGET, ID)), ['BLOCK.md']);
    ok(sync(plain, '--check'));
    const r = sync(edited);
    assert.equal(read(edited, at(CODE)), 'mine = 1\n');
    assert.ok(r.out.includes(at(CODE)), r.out);
  });
  test('a whole block Teamwain no longer has goes with its steps; when a part of it is edited, all of it stays and is reported', () => {
    const [plain, codeEdited, stepsEdited] = [project(), project(), project()];
    writeFileSync(join(codeEdited, at(CODE)), 'mine = 1\n');
    writeFileSync(join(stepsEdited, at('BLOCK.md')), 'my steps\n');
    rmSync(join(repo, 'templates', 'blocks', ID), { recursive: true });
    assert.equal(sync(plain, '--check').code, 1);
    assert.ok(existsSync(join(plain, at(CODE))), '--check writes nothing');
    ok(sync(plain));
    assert.equal(existsSync(join(plain, BLOCKS_TARGET, ID)), false);
    assert.deepEqual(Object.keys(recorded(plain)).filter((p) => p.startsWith(at(''))), []);
    ok(sync(plain, '--check'));
    for (const dir of [codeEdited, stepsEdited]) for (let run = 0; run < 2; run++) {
      const r = sync(dir);
      for (const p of [CODE, 'BLOCK.md']) {
        assert.ok(existsSync(join(dir, at(p))), p);
        assert.ok(r.out.includes(at(p)), r.out);
      }
    }
  });
  test('the same for a project that changes its kind with edited steps', () => {
    const dir = project();
    writeFileSync(join(dir, at('BLOCK.md')), 'my steps\n');
    setProfile(dir, 'web-pwa');
    sync(dir);
    assert.equal(read(dir, at(CODE)), code);
  });
  test('takeover remove takes the code away; an edited one and the copy in the app stay', () => {
    const [plain, edited] = [project(), project()];
    writeFileSync(join(edited, at(CODE)), 'mine = 1\n');
    for (const dir of [plain, edited]) {
      writeFileSync(join(dir, 'plate_weight.py'), code);
      ok(teamwain('takeover', 'remove', '--apply', '--dir', dir));
      assert.equal(read(dir, 'plate_weight.py'), code);
    }
    assert.equal(existsSync(join(plain, BLOCKS_TARGET)), false);
    assert.equal(read(edited, at(CODE)), 'mine = 1\n');
  });
});
