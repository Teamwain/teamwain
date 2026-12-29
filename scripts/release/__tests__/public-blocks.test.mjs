// T99a (#1030): a building block outside the list never gets into a public release, neither as a folder, nor in the index, nor through its tests.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { indexText, readBlocks } from '#core/blocks/blocks.mjs';
import { PUBLIC_BLOCKS_FILE, keepPublicBlocks, namesOfClosed, publicBlockProblems, publicBlocks } from '../public-blocks.mjs';
import { SKIP_IN_SNAPSHOT } from './dev-repo.mjs';
import { EXCLUDE_FILE, excludePatterns, runChecks } from '../publish-public.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const TESTS = 'core/blocks/__tests__';
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** A snapshot with two public blocks and a new one nobody put on the list. */
function snapshot(list = 'consent\ntrash\n') {
  const dir = mkdtempSync(join(tmpdir(), 't99a-'));
  dirs.push(dir);
  for (const id of ['consent', 'trash']) cpSync(join(ROOT, 'templates/blocks', id), join(dir, 'templates/blocks', id), { recursive: true });
  mkdirSync(join(dir, 'templates/blocks/know-how'));
  writeFileSync(join(dir, 'templates/blocks/know-how/BLOCK.md'), readFileSync(join(ROOT, 'templates/blocks/trash/BLOCK.md'), 'utf8').replace('id: trash', 'id: know-how'));
  writeFileSync(join(dir, 'templates/blocks/index.json'), indexText(readBlocks(join(dir, 'templates'))));
  for (const sub of [TESTS, 'scripts/release']) mkdirSync(join(dir, sub), { recursive: true });
  for (const name of ['block-know-how.test.mjs', 'block-know-how-more.test.mjs', 'block-trash.test.mjs', 'blocks.test.mjs']) writeFileSync(join(dir, TESTS, name), '');
  if (list !== null) writeFileSync(join(dir, PUBLIC_BLOCKS_FILE), list);
  return dir;
}
const ids = (dir) => JSON.parse(readFileSync(join(dir, 'templates/blocks/index.json'), 'utf8')).blocks.map((b) => b.id);

test('a block that is not on the list goes out with its tests and its line in the index, the others stay', () => {
  const dir = snapshot();
  assert.match(publicBlockProblems(dir).join(), /not public: know-how/);
  assert.deepEqual(keepPublicBlocks(dir), ['know-how']);
  assert.deepEqual(readdirSync(join(dir, 'templates/blocks')).sort(), ['consent', 'index.json', 'trash']);
  assert.deepEqual(ids(dir), ['consent', 'trash']);
  assert.deepEqual(readdirSync(join(dir, TESTS)).sort(), ['block-trash.test.mjs', 'blocks.test.mjs']);
  assert.deepEqual(publicBlockProblems(dir), []);
});

describe('the check of a finished snapshot does not rely on the step before it', () => {
  test('a folder that is left, and only a line of the index that is left', () => {
    const folder = snapshot();
    writeFileSync(join(folder, 'templates/blocks/index.json'), '{"blocks":[]}');
    assert.match(publicBlockProblems(folder).join(), /know-how/);
    const line = snapshot();
    rmSync(join(line, 'templates/blocks/know-how'), { recursive: true });
    assert.match(publicBlockProblems(line).join(), /know-how/);
  });
  test('no list, an empty one, a damaged one or no index = no release', () => {
    for (const list of [null, '', '# only a note\n', 'consent, trash\n', '../x\n', '*\n']) {
      const dir = snapshot(list);
      assert.equal(publicBlockProblems(dir).length, 1, String(list));
      assert.throws(() => keepPublicBlocks(dir), undefined, String(list));
      assert.ok(existsSync(join(dir, 'templates/blocks/know-how')), 'nothing half done');
    }
    const dir = snapshot();
    rmSync(join(dir, 'templates/blocks/index.json'));
    assert.match(publicBlockProblems(dir).join(), /cannot be read/);
  });
  test('it is one of the checks of the release', () => assert.match(runChecks(snapshot(), { skip: ['secrets', 'coupling'] }).join(), /not public: know-how/));
});

test('nothing else may lie among the public blocks: a loose file, a second recipe in the folder of a public one, a link', () => {
  for (const add of [
    (d) => writeFileSync(join(d, 'templates/blocks/secret.md'), 'x'), (d) => { mkdirSync(join(d, 'templates/blocks/consent/draft')); writeFileSync(join(d, 'templates/blocks/consent/draft/BLOCK.md'), 'x'); },
    (d) => symlinkSync('/etc', join(d, 'templates/blocks/trash/more')), (d) => { const f = join(d, 'templates/blocks/consent/BLOCK.md'); renameSync(f, join(d, 'elsewhere.md')); symlinkSync(join(d, 'elsewhere.md'), f); }, (d) => symlinkSync('/etc', join(d, 'templates/blocks/more')),
  ]) {
    const dir = snapshot();
    keepPublicBlocks(dir);
    add(dir);
    assert.match(publicBlockProblems(dir).join(), /belong to no public building block: templates\/blocks\/(secret\.md|consent\/draft\/BLOCK\.md|consent\/BLOCK\.md|trash\/more|more)$/);
  }
});

test('a recipe moved out of the folder of the blocks is found, whatever its new place; the made-up block of the tests may stay', () => {
  for (const place of ['templates/private-blocks/know-how/BLOCK.md', 'docs/block.md', '.hidden/BLOCK.md']) {
    const dir = snapshot();
    keepPublicBlocks(dir);
    for (const path of [place, `${TESTS}/fixtures/templates/blocks/plate-weight/BLOCK.md`]) { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), 'x'); }
    assert.deepEqual(publicBlockProblems(dir), [`recipes of building blocks outside templates/blocks: ${place}`]);
  }
});

test('a release that does not say which blocks were left out does not pass; a large file is looked at by its name', () => {
  const dir = snapshot();
  const closed = keepPublicBlocks(dir);
  const check = (o) => runChecks(dir, { skip: ['secrets', 'coupling'], ...o }).join();
  assert.match(check({}), /nobody said which building blocks were left out/);
  assert.doesNotMatch(check({ closed }), /nobody said|named in/);
  writeFileSync(join(dir, 'know-how.bin'), Buffer.alloc(3_000_000));
  assert.match(check({ closed }), /named in: know-how\.bin/);
});

test('no file may name a left-out block: a test under another name, a path, quotes; a plain word of a sentence is no name', () => {
  const named = (path, text = '') => namesOfClosed([{ path, text }], ['know-how', 'recipe']).length;
  for (const [path, text] of [['core/blocks/__tests__/recipe-kit.test.mjs'], ['core/blocks/__tests__/x.mjs', "find((b) => b.id === 'recipe')"], ['docs/a.md', 'see templates/blocks/recipe'], ['docs/a.md', 'block-recipe.test.mjs'], ['docs/a.md', 'the block know-how does it'], ['docs/know-how.md'], ['core/know_how.py'], ['docs/a.md', 'Know-How'], ['core/x.mjs', 'knowHow(1)']]) assert.equal(named(path, text), 1, `${path} ${text}`);
  for (const [path, text] of [['docs/a.md', 'a recipe for a cake'], ['core/x.mjs', "tr('recipe')"], ['docs/a.md', 'recipes'], ['docs/a.md', 'your-know-how-to']]) assert.equal(named(path, text), 0, `${path} ${text}`);
  const dir = snapshot();
  const closed = keepPublicBlocks(dir);
  writeFileSync(join(dir, TESTS, 'know-how-kit.test.mjs'), '');
  assert.match(runChecks(dir, { skip: ['secrets', 'coupling'], closed }).join(), /are named in: core\/blocks\/__tests__\/know-how-kit\.test\.mjs: know-how/);
});

describe('this repo', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).trim().split('\n');
  const text = readFileSync(join(ROOT, EXCLUDE_FILE), 'utf8');
  test('what only the left-out blocks need stays out as well', { skip: SKIP_IN_SNAPSHOT }, () => {
    const out = (f) => excludePatterns(text).some((re) => re.test(f));
    // in a public snapshot these files are gone already
    const left = files.filter((f) => f.startsWith(`${TESTS}/`) && /fake-|fixtures\/cad\/|blocks-recipes|(?:\/|block-)cad[-_.]/.test(f) && !out(f));
    assert.deepEqual(left, []);
    assert.ok(files.filter((f) => f.startsWith(`${TESTS}/`) && out(f)).length > 5);
  });
  test('every line about the blocks in the list of left-out files still leaves something out', { skip: SKIP_IN_SNAPSHOT }, () => {
    const lines = text.split('\n').filter((l) => l.startsWith('core/blocks/') || l.includes('blocks-profile'));
    assert.ok(lines.length >= 7);
    for (const line of lines) assert.ok(files.some((f) => excludePatterns(line).some((re) => re.test(f))), line);
  });
  test('no test file is empty: it would pass without testing anything', () => {
    const empty = files.filter((f) => /\.test\.mjs$/.test(f) && existsSync(join(ROOT, f)) && !/\bimport\b/.test(readFileSync(join(ROOT, f), 'utf8')));
    assert.deepEqual(empty, []);
  });
});

test('the list of this repo: every block on it exists', () => {
  const known = readBlocks(join(ROOT, 'templates')).map((b) => b.id);
  assert.deepEqual(publicBlocks(ROOT).filter((id) => !known.includes(id)), []);
});
