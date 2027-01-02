// T94g4 (#959): the workflow of `takeover.compare` that stayed after the comparison was switched off: doctor names it, and once it is deleted nothing reminds of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, translator } from '#core/i18n/index.mjs';
import { runSync } from '#core/init/sync.mjs';
import { checkTakeoverCompare } from '../checks-takeover-compare.mjs';
import { runDoctor } from '../run.mjs';
import { baseFacts, ids, patchJson, project, readJson } from './helpers.mjs';

const FILE = 'takeover-compare.yml';
const PATH = `.github/workflows/${FILE}`;
const OURS = `jobs:\n  compare:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-${FILE}@v1\n`;
const facts = (takeover, over = {}) => baseFacts({ workflows: { [FILE]: OURS }, ...over }, (c) => ({ ...c, ...(takeover ? { takeover } : {}) }));

test('off or without the key: the file is named; on, or not installed: silence', () => {
  for (const off of [null, { compare: 'off' }, { readyPulls: 5 }]) {
    const found = checkTakeoverCompare(facts(off));
    assert.deepEqual(ids(found), ['warn:takeover-compare-stale']);
    assert.ok(found[0].message.includes(PATH));
  }
  assert.deepEqual(checkTakeoverCompare(facts({ compare: 'on' })), []);
  assert.deepEqual(checkTakeoverCompare(facts(null, { workflows: {} })), []);
});

test('a file of the project with the same name is never called safe to delete', () => {
  assert.deepEqual(checkTakeoverCompare(facts(null, { workflows: { [FILE]: `# teamwain/teamwain/.github/workflows/teamwain-lib-${FILE}@v1\non: push\n` } })), []);
  assert.deepEqual(checkTakeoverCompare(facts(null, { manifest: { schemaVersion: 1, ref: 'v1', files: {}, own: [PATH] } })), []);
});

test('says it can be deleted, in every language', () => {
  for (const [lang, words] of [['cs', /Můžete ho smazat/], ['en', /You can delete it/], ['de', /Sie können sie löschen/]]) {
    assert.ok(LANGUAGES.includes(lang));
    assert.match(checkTakeoverCompare(facts(null, { tr: translator(lang) }))[0].message, words);
  }
});

test('a real project: on, off, deleted, on again', async (t) => {
  const dir = project();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const set = (compare) => patchJson(dir, 'teamwain.config.json', (c) => ({ ...c, takeover: { compare } }));
  const stale = async () => (await runDoctor({ dir })).findings.filter((f) => f.id === 'takeover-compare-stale' || f.message.includes(PATH)).map((f) => f.id);
  const recorded = () => PATH in readJson(dir, '.teamwain/manifest.json').files;
  set('on');
  assert.equal(runSync({ dir }).code, 0);
  assert.deepEqual([existsSync(join(dir, PATH)), await stale()], [true, []]);
  set('off');
  runSync({ dir });
  assert.ok(existsSync(join(dir, PATH)) && recorded(), 'sync does not delete it');
  assert.ok((await stale()).includes('takeover-compare-stale'));
  rmSync(join(dir, PATH));
  assert.deepEqual(await stale(), [], 'the person did what doctor said: nothing reminds of the file');
  runSync({ dir });
  assert.ok(!recorded());
  set('on');
  runSync({ dir });
  assert.ok(existsSync(join(dir, PATH)), 'switched on again, it is installed again');
});
