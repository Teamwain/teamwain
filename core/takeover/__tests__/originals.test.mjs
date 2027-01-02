// T94l (#967): a file of the project replaced by `sync --adopt` in a taken-over project comes back to the last byte, with its rights.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ORIGINALS_FILE, readOriginals } from '#core/init/originals.mjs';
import { runSync } from '#core/init/sync.mjs';
import { applyPlan, writeTakeover } from '../apply.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { removeLines } from '../remove-report.mjs';
import { switchOver } from '../switch-run.mjs';
import { SAID, WEB, fresh, tree } from './apply-helpers.mjs';

const CI = '.github/workflows/pr-tests.yml';
/** Windows line ends, no line end at the end, a byte that is not UTF-8. */
const BYTES = Buffer.concat([Buffer.from('on: pull_request\r\n# '), Buffer.from([0xff, 0xfe, 0x80]), Buffer.from('\r\njobs: {}')]);

function takenOver({ parts = ['checks'], before = () => {} } = {}) {
  const d = fresh({ ...WEB, [CI]: '' });
  writeFileSync(join(d, CI), BYTES);
  chmodSync(join(d, CI), 0o755);
  before(d);
  const was = tree(d);
  writeTakeover(d, applyPlan(d, { answers: SAID }).files);
  const file = join(d, 'teamwain.config.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  config.takeover.parts = parts;
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  runSync({ dir: d, lang: 'en' });
  return { d, was };
}
const adopt = (d) => runSync({ dir: d, lang: 'en', adopt: [CI] });
const dropConfig = (d) => { const f = join(d, 'teamwain.config.json'); const c = JSON.parse(readFileSync(f, 'utf8')); c.takeover.parts = []; writeFileSync(f, `${JSON.stringify(c, null, 2)}\n`); };

test('adopt keeps the original, the removal returns every file of the project byte for byte with its rights', () => {
  const { d, was } = takenOver();
  assert.equal(adopt(d).code, 0);
  assert.match(readFileSync(join(d, CI), 'utf8'), /teamwain/);
  assert.equal(Buffer.from(readOriginals(d)[CI].base64, 'base64').equals(BYTES), true);
  dropConfig(d);
  const plan = removalPlan(d);
  assert.deepEqual(plan.restore, [CI]);
  assert.ok(!plan.keep.some((k) => k.path === CI));
  const r = applyRemoval(d);
  assert.deepEqual(r.restore, [CI]);
  assert.equal(existsSync(join(d, ORIGINALS_FILE)), false);
  const now = tree(d);
  assert.deepEqual(Object.fromEntries(Object.keys(was).map((p) => [p, now[p]])), was);
  assert.equal(statSync(join(d, CI)).mode & 0o777, 0o755);
});

test('a second adoption and a further sync keep the first original', () => {
  const { d } = takenOver();
  adopt(d);
  runSync({ dir: d, lang: 'en' });
  assert.notEqual(adopt(d).code, 1);
  assert.equal(Buffer.from(readOriginals(d)[CI].base64, 'base64').equals(BYTES), true);
});

test('our replacement edited by a person is not overwritten, and the original stays kept', () => {
  const { d } = takenOver();
  adopt(d);
  const mine = `${readFileSync(join(d, CI), 'utf8')}# mine\n`;
  writeFileSync(join(d, CI), mine);
  assert.deepEqual(removalPlan(d).restore, []);
  const r = applyRemoval(d);
  assert.equal(readFileSync(join(d, CI), 'utf8'), mine);
  assert.ok(existsSync(join(d, ORIGINALS_FILE)));
  assert.equal(r.manifest, 'left');
  assert.match(removeLines(r, 'en', { applied: true }).join('\n'), /your original files we did not return/);
});

test('a damaged list of originals stops the removal: nothing is written', () => {
  const { d } = takenOver();
  adopt(d);
  const file = join(d, ORIGINALS_FILE);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.files[CI].base64 = Buffer.from('other').toString('base64');
  writeFileSync(file, JSON.stringify(data));
  const before = tree(d);
  assert.throws(() => removalPlan(d), /damaged/);
  assert.throws(() => applyRemoval(d), /damaged/);
  assert.deepEqual(tree(d), before);
});

test('a project that was not taken over keeps no originals', () => {
  const { d } = takenOver();
  const f = join(d, 'teamwain.config.json');
  const c = JSON.parse(readFileSync(f, 'utf8'));
  delete c.takeover;
  writeFileSync(f, JSON.stringify(c));
  assert.equal(runSync({ dir: d, lang: 'en', endTakeover: true, confirm: SAID.repo, adopt: [CI] }).code !== 2, true);
  assert.equal(existsSync(join(d, ORIGINALS_FILE)), false);
});

test('an original a person has put back already is left alone and the list goes', () => {
  const { d } = takenOver();
  adopt(d);
  writeFileSync(join(d, CI), BYTES);
  dropConfig(d);
  assert.deepEqual(removalPlan(d).restore, []);
  applyRemoval(d);
  assert.equal(existsSync(join(d, ORIGINALS_FILE)), false);
  assert.equal(readFileSync(join(d, CI)).equals(BYTES), true);
});

test('a replaced workflow blocks the switch of its part: it could not return without a change', async () => {
  const { d } = takenOver();
  adopt(d);
  const r = await switchOver({ root: d, part: 'checks', gh: null });
  assert.deepEqual(r.problems, [{ code: 'replaced', items: ['pr-tests.yml'] }]);
});

test('once the original is back, no workflow of ours stays, so our hooks and scripts go too', () => {
  const { d } = takenOver({ parts: ['checks', 'dispatch'] });
  adopt(d);
  dropConfig(d);
  assert.ok(existsSync(join(d, '.claude/hooks/addon-guard.mjs')));
  assert.deepEqual(removalPlan(d).keep.filter((k) => ['needed', 'maybe', 'unsure'].includes(k.why)), []);
  applyRemoval(d);
  assert.equal(existsSync(join(d, '.claude/hooks')), false);
});

test('our own file changed by a person is no original: adopting it again keeps nothing', () => {
  const { d } = takenOver();
  const ours = '.github/workflows/master-health.yml';
  writeFileSync(join(d, ours), 'mine\n');
  assert.notEqual(runSync({ dir: d, lang: 'en', adopt: [ours] }).code, 2);
  assert.match(readFileSync(join(d, ours), 'utf8'), /teamwain/);
  assert.equal(existsSync(join(d, ORIGINALS_FILE)), false);
});

test('a planted list cannot write into the store of git', () => {
  const { d } = takenOver();
  adopt(d);
  const hook = '.git/hooks/pre-commit';
  mkdirSync(join(d, '.git/hooks'), { recursive: true });
  writeFileSync(join(d, hook), 'theirs\n');
  const change = (file, f) => { const data = JSON.parse(readFileSync(join(d, file), 'utf8')); f(data); writeFileSync(join(d, file), JSON.stringify(data)); };
  change(ORIGINALS_FILE, (o) => { o.files[hook] = o.files[CI]; });
  change('.teamwain/manifest.json', (m) => { m.files[hook] = { ...m.files[CI], sha256: createHash('sha256').update('theirs\n').digest('hex') }; });
  try { assert.ok(!removalPlan(d).restore.includes(hook)); applyRemoval(d); } catch (e) { assert.doesNotMatch(String(e), /AssertionError/); }
  assert.equal(readFileSync(join(d, hook), 'utf8'), 'theirs\n');
});

test('what an interrupted restore left behind does not block the next one; a file of somebody else does', () => {
  for (const [left, returned] of [[BYTES.subarray(0, 7), true], [BYTES, true], [Buffer.from('mine'), false]]) {
    const { d } = takenOver();
    adopt(d);
    dropConfig(d);
    writeFileSync(join(d, `${CI}.teamwain-restore`), left);
    applyRemoval(d);
    assert.equal(readFileSync(join(d, CI)).equals(BYTES), returned);
    assert.equal(existsSync(join(d, `${CI}.teamwain-restore`)), !returned);
  }
});
