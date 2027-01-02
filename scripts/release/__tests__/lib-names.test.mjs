// T63e (#622): the library (reusable) workflows of this repo are `teamwain-lib-<x>.yml`; none may share a file name with a caller that `teamwain init` installs
// into a project (otherwise Teamwain cannot be installed into its own repo: `init --dry-run` reports a conflict). Also pins the list used by `teamwain migrate`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { TRAIN_FILE_NAMES } from '#core/init/workflows.mjs';
import { DEFAULT_TRAIN_NAMES } from '#core/train/names.mjs';
import { LIB_WORKFLOWS, renameLibUses } from '#core/rename/lib-names.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const WF_DIR = join(ROOT, '.github', 'workflows');
const TPL_DIR = join(ROOT, 'templates', 'workflows');
const LIB_PREFIX = 'teamwain-lib-';

const templates = () => readdirSync(TPL_DIR).filter((f) => f.endsWith('.yml')).sort();
/** File names `init` writes into `.github/workflows/` of a project (default train names: the config of a project may rename the train ones). */
export const installedNames = (tpls = templates()) => tpls.map((f) => (TRAIN_FILE_NAMES[f] ? DEFAULT_TRAIN_NAMES[TRAIN_FILE_NAMES[f]] : f));
/** Files of the library dir that collide with an installed name. */
export const collisions = (libFiles, installed = installedNames()) => libFiles.filter((f) => installed.includes(f));
/** `<x>` of every `uses: …/.github/workflows/<file>@` in the caller templates. */
export const calledLibFiles = () => [...new Set(templates().flatMap((f) => [...readFileSync(join(TPL_DIR, f), 'utf8').matchAll(/uses:\s*[\w.-]+\/[\w.-]+\/\.github\/workflows\/([\w.-]+\.yml)@/g)].map((m) => m[1])))].sort();
const wfFiles = () => readdirSync(WF_DIR).filter((f) => f.endsWith('.yml')).sort();

test('no file of .github/workflows/ has the name of a workflow that init installs (default and rendered train names)', () => {
  assert.deepEqual(collisions(wfFiles()), []);
});

test('every library workflow a caller template calls is teamwain-lib-<x>.yml and exists', () => {
  const called = calledLibFiles();
  assert.ok(called.length >= 40, `found ${called.length} called library workflows`);
  for (const f of called) {
    assert.ok(f.startsWith(LIB_PREFIX), `${f}: a called library workflow must be named ${LIB_PREFIX}<x>.yml`);
    assert.ok(wfFiles().includes(f), `${f}: referenced by a template but missing in .github/workflows/`);
  }
});

test('LIB_WORKFLOWS (core/rename/lib-names.mjs, used by migrate) equals the called library workflows', () => {
  assert.deepEqual([...LIB_WORKFLOWS].sort(), calledLibFiles().map((f) => f.slice(LIB_PREFIX.length, -'.yml'.length)).sort());
});

test('mutation: one library workflow renamed back to the installed name turns the collision test red', () => {
  const files = wfFiles();
  const mutated = files.map((f) => (f === 'teamwain-lib-captain.yml' ? 'teamwain-captain.yml' : f));
  assert.deepEqual(collisions(mutated), ['teamwain-captain.yml']);
  const again = files.map((f) => (f === 'teamwain-lib-b-tap.yml' ? 'teamwain-b-tap.yml' : f));
  assert.deepEqual(collisions(again), ['teamwain-b-tap.yml']);
  assert.deepEqual(collisions(files), []);
});

test('renameLibUses repoints only library references of remote uses:, once', () => {
  const t = 'a:\n  uses: teamwain/teamwain/.github/workflows/teamwain-captain.yml@v0.4.0\nb:\n  uses: ./.github/workflows/teamwain-captain.yml\nc:\n  uses: o/r/.github/workflows/teamwain-batch.yml@v0\n';
  const r = renameLibUses(t);
  assert.match(r, /teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-captain\.yml@v0\.4\.0/);
  assert.match(r, /uses: \.\/\.github\/workflows\/teamwain-captain\.yml\n/, 'a local reference is not ours to change');
  assert.match(r, /teamwain-batch\.yml@v0/, 'an internal reusable workflow keeps its name');
  assert.equal(renameLibUses(r), r, 'idempotent');
});
