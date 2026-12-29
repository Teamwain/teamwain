// T268 (#1611): `teamwain sync` moves the number of the Teamwain version in every workflow of the project, also in the one from the template repository, which no template of `sync` writes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrapWorkflow, BOOTSTRAP_FILE } from '#core/template/bootstrap.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';
import { classifyProject, manifestVersion } from '#core/update/installed.mjs';
import { entryOf, matchesRecorded } from '#core/init/manifest.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const OLD = 'v0.7.2', NEW = 'v0.9.0', DIR = '.github/workflows', MINE = `${DIR}/mine.yml`, CAPTAIN = `${DIR}/teamwain-captain.yml`;
const sync = (dir, ...extra) => cli('sync', '--dir', dir, '--ref', NEW, ...extra);
const put = (dir, path, text) => writeFileSync(join(dir, path), text);
const step = (ref, what = `${UPSTREAM_REPO}/actions/setup`) => `      - uses: ${what}@${ref}\n`;
const flow = (...steps) => `name: mine\non: push\njobs:\n  a:\n    runs-on: ubuntu-24.04\n    steps:\n${steps.join('')}`;
const status = (dir) => classifyProject(readdirSync(join(dir, DIR)).map((name) => ({ name, text: read(dir, `${DIR}/${name}`) })), NEW, manifestVersion(dir));
const manifestOf = (dir) => JSON.parse(read(dir, '.teamwain/manifest.json'));
const record = (dir, path, entry) => { const m = manifestOf(dir); put(dir, '.teamwain/manifest.json', JSON.stringify({ ...m, files: { ...m.files, [path]: entry } })); };
const snapshot = (dir) => Object.fromEntries(tree(dir).map((p) => [p, read(dir, p)]));

/** A project made from the template repository of the version OLD. */
function project() {
  const dir = tmp();
  assert.equal(initIn(dir).code, 0);
  for (const path of tree(dir).filter((p) => p.startsWith(`${DIR}/`))) put(dir, path, read(dir, path).replace(/(teamwain\/teamwain\/\S+@)v\d+\.\d+\.\d+/g, `$1${OLD}`));
  const m = JSON.parse(read(dir, '.teamwain/manifest.json'));
  put(dir, '.teamwain/manifest.json', JSON.stringify({ ...m, ref: OLD }));
  put(dir, BOOTSTRAP_FILE, bootstrapWorkflow({ slug: UPSTREAM_REPO, ref: OLD }));
  return dir;
}

describe('T268: the version number in every workflow', () => {
  test('a project from the template is up to date after one `sync`; only the number changes and the second run does nothing', () => {
    const dir = project();
    assert.equal(status(dir).current, OLD);
    const before = snapshot(dir);
    const check = sync(dir, '--check');
    assert.equal(check.code, 1);
    assert.ok(check.lines.some((l) => l.startsWith(`would update: ${BOOTSTRAP_FILE} (only the number`)), check.lines.join('\n'));
    assert.deepEqual(snapshot(dir), before, '--check writes nothing');
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(r.lines.some((l) => l.startsWith(`update: ${BOOTSTRAP_FILE} (only the number`)), r.lines.join('\n'));
    assert.equal(read(dir, BOOTSTRAP_FILE), bootstrapWorkflow({ slug: UPSTREAM_REPO, ref: NEW }));
    assert.equal(status(dir).status, 'current');
    const after = snapshot(dir);
    assert.equal(sync(dir, '--check').code, 0);
    assert.match(sync(dir).lines.at(-1), /0 changed, 0 conflict/);
    assert.deepEqual(snapshot(dir), after);
  });

  test('a SHA, a floating tag, a branch, a newer number and an action of somebody else stay', () => {
    const dir = project();
    const stay = [step('a'.repeat(40)), step(`${'b'.repeat(40)} # ${OLD}`), step('v0'), step('v0.7'), step('main'), step('v0.9.1'), step('v1.0.0'), step(OLD, 'acme/teamwain/actions/setup'), step(OLD, 'actions/checkout'), `      # uses: ${UPSTREAM_REPO}/actions/setup@${OLD}\n`];
    put(dir, MINE, flow(...stay));
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(read(dir, MINE), flow(...stay));
    assert.ok(!r.lines.some((l) => l.includes(MINE)), 'nothing to say about it');
    put(dir, MINE, flow(...stay, step(OLD)));
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, MINE), flow(...stay, step(NEW)), 'only the older number moves');
  });

  test('line ends and the mode of the file stay; a link is not written through', () => {
    const dir = project(), outside = join(tmp(), 'linked.yml');
    const text = flow(step(`${OLD} # keep me`)).replaceAll('\n', '\r\n');
    put(dir, MINE, text);
    chmodSync(join(dir, MINE), 0o755);
    writeFileSync(outside, flow(step(OLD)));
    symlinkSync(outside, join(dir, DIR, 'linked.yml'));
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, MINE), text.replace(OLD, NEW));
    assert.equal(statSync(join(dir, MINE)).mode & 0o777, 0o755);
    assert.equal(read(outside, ''), flow(step(OLD)));
  });

  test('a file of Teamwain a person changed: only the number moves and the conflict is still reported', () => {
    const dir = project();
    const mine = `${read(dir, CAPTAIN)}# my change\n`;
    put(dir, CAPTAIN, mine);
    const r = sync(dir);
    assert.equal(r.code, 1);
    assert.equal(r.conflicts, 1);
    assert.equal(read(dir, CAPTAIN), mine.replaceAll(`@${OLD}`, `@${NEW}`));
    assert.equal(status(dir).status, 'current');
    const again = sync(dir);
    assert.equal(again.conflicts, 1, 'the change of the person is not forgotten');
    assert.match(again.lines.at(-1), /0 changed, 1 conflict/);
  });

  test('across a major version a changed file stays whole (as in "Teamwain update"), an own one moves; the second run is the same', () => {
    const dir = project();
    const mine = `${read(dir, CAPTAIN)}# my change\n`;
    put(dir, CAPTAIN, mine);
    for (const round of [1, 2]) {
      const r = cli('sync', '--dir', dir, '--ref', 'v1.0.0');
      assert.deepEqual(r.pinsStay, [CAPTAIN], `round ${round}`);
      assert.equal(read(dir, CAPTAIN), mine);
      assert.match(read(dir, BOOTSTRAP_FILE), /setup-ci@v1\.0\.0/);
    }
  });

  test('a file kept as the project\'s own (`own`) gets the number and stays own', () => {
    const dir = project();
    const m = JSON.parse(read(dir, '.teamwain/manifest.json'));
    delete m.files[CAPTAIN];
    put(dir, '.teamwain/manifest.json', JSON.stringify({ ...m, own: [CAPTAIN] }));
    const mine = `${read(dir, CAPTAIN)}# my change\n`;
    put(dir, CAPTAIN, mine);
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, CAPTAIN), mine.replaceAll(`@${OLD}`, `@${NEW}`));
    assert.deepEqual(JSON.parse(read(dir, '.teamwain/manifest.json')).own, [CAPTAIN]);
  });

  test('a zero byte in an own file and a backslash in its name do not stop the update; both files stay', () => {
    const dir = project(), bytes = Buffer.concat([Buffer.from(flow(step(OLD))), Buffer.from([0x23, 0x00, 0x0a])]), odd = `${DIR}/a\\b.yml`;
    put(dir, MINE, bytes);
    writeFileSync(join(dir, odd), flow(step(OLD)));
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(readFileSync(join(dir, MINE)).equals(bytes));
    assert.equal(readFileSync(join(dir, odd), 'utf8'), flow(step(OLD)));
    assert.deepEqual(r.pinsStay, [MINE]);
  });
  test('a file that is not UTF-8 stays byte for byte and is named as left', () => {
    const dir = project();
    const bytes = Buffer.concat([Buffer.from(flow(step(OLD))), Buffer.from([0x23, 0xf8, 0x0a])]); // a comment in Latin-2
    put(dir, MINE, bytes);
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(readFileSync(join(dir, MINE)).equals(bytes));
    assert.deepEqual(r.pinsStay, [MINE]);
  });

  test('a major version is judged by the numbers of the file itself: an older own file does not hold a changed one back until the second run', () => {
    const dir = project();
    assert.equal(cli('sync', '--dir', dir, '--ref', 'v1.0.0').code, 0);
    const mine = `${read(dir, CAPTAIN)}# my change\n`;
    put(dir, CAPTAIN, mine);
    put(dir, `${DIR}/old.yml`, flow(step('v0.9.0')));
    const next = () => cli('sync', '--dir', dir, '--ref', 'v1.1.0');
    assert.deepEqual(next().pinsStay, []);
    assert.equal(read(dir, CAPTAIN), mine.replaceAll('@v1.0.0', '@v1.1.0'));
    assert.equal(read(dir, `${DIR}/old.yml`), flow(step('v1.1.0')));
    const after = snapshot(dir);
    assert.match(next().lines.at(-1), /0 changed, 1 conflict/);
    assert.deepEqual(snapshot(dir), after);
  });

  test('a file the template rewrites in this run keeps the new template, not its old text with a new number', () => {
    const dir = project();
    const old = `${read(dir, CAPTAIN)}# from the old template\n`;
    put(dir, CAPTAIN, old);
    record(dir, CAPTAIN, entryOf(old, true)); // nobody changed it: Teamwain wrote it like this
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.doesNotMatch(read(dir, CAPTAIN), /from the old template/);
    assert.equal(r.lines.filter((l) => l.includes(CAPTAIN)).length, 1);
  });

  test('a recorded file nobody changed is still recorded as unchanged after its number moved (also an old record without `fingerprint`)', () => {
    const dir = project();
    const path = `${DIR}/orphan.yml`, text = flow(step(OLD)); // recorded, but no template writes it any more
    put(dir, path, text);
    record(dir, path, { sha256: entryOf(text).sha256, wrote: true });
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, path), flow(step(NEW)));
    const entry = manifestOf(dir).files[path];
    assert.ok(matchesRecorded(entry, read(dir, path)));
    assert.equal(entry.wrote, true);
  });

  test('`--check` ends with 1 when the only thing to change is the number in an own file', () => {
    const dir = project();
    assert.equal(sync(dir).code, 0);
    assert.equal(sync(dir, '--check').code, 0);
    put(dir, MINE, flow(step(OLD)));
    const r = sync(dir, '--check');
    assert.equal(r.code, 1);
    assert.match(r.lines.at(-1), /\b1\b.*0 conflict/);
    assert.equal(read(dir, MINE), flow(step(OLD)));
  });
});
