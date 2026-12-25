// T94h1 (#921), round 2: a file Teamwain changed itself after the installation (step `team`), a removal that fails half way, and a file changed while the removal runs.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { MANIFEST_FILE, entryOf, parseManifest } from '#core/init/manifest.mjs';
import { runSync } from '#core/init/sync.mjs';
import { teamStep } from '#core/setup/steps/team.mjs';
import { applyRemoval } from '../remove.mjs';
import { RULE, SAMPLES, SIMPLE, install, manifestOf, patchManifest, project, put, read, tree } from './remove-helpers.mjs';

const QUEUE = 'deploy/work-queue.json';
const why = (p, path) => p.keep.find((k) => k.path === path)?.why;
const installed = (files = SIMPLE) => { const d = project(files); install(d); return d; };
const associations = (d) => JSON.parse(read(d, QUEUE)).nightShift.authorAssociations;
/** The step `team` in a repository of an organization (a fake `gh`). @returns {Promise<string[]>} files for the setup PR */
async function team(d, answers = {}) {
  const ctx = { root: d, repo: 'acme/app', config: JSON.parse(read(d, 'teamwain.config.json')), answers, lang: 'en', files: [], confirm: async () => true, exec: () => ({ status: 0, stdout: JSON.stringify({ owner: { type: 'Organization' } }), stderr: '' }) };
  const r = await teamStep.apply(ctx);
  assert.equal(r.status, 'done', r.lines.join('\n'));
  return ctx.files;
}
/** Replaces one function of node:fs while `run` runs. */
function withFs(name, make, run) {
  const real = fs[name];
  fs[name] = make(real);
  syncBuiltinESMExports();
  try { return run(); } finally { fs[name] = real; syncBuiltinESMExports(); }
}

describe('the rights of a team are our own change', () => {
  for (const [name, files] of Object.entries(SAMPLES)) {
    test(`${name}: organization, installation, \`team\`, removal = the original project`, async () => {
      const d = project(files);
      const before = tree(d);
      install(d);
      assert.deepEqual(await team(d), [QUEUE, MANIFEST_FILE]);
      assert.deepEqual(associations(d), ['OWNER', 'MEMBER']);
      const p = applyRemoval(d);
      assert.deepEqual([p.manifest, p.failed], [null, []]);
      assert.deepEqual(tree(d), before);
    });
  }

  test('also when the step runs again and adds the collaborators', async () => {
    const d = installed();
    await team(d);
    await team(d, { collaborators: 'ano' });
    assert.equal(associations(d).length, 3);
    assert.ok(applyRemoval(d).remove.includes(QUEUE));
  });

  test('`sync` with a newer template does not overwrite the rights and keeps the record', async () => {
    const d = installed();
    put(d, QUEUE, `${JSON.stringify({ ...JSON.parse(read(d, QUEUE)), older: 1 }, null, 2)}\n`); // the template of an older version
    patchManifest(d, (m) => { m.files[QUEUE] = entryOf(read(d, QUEUE), true); });
    await team(d);
    const [queue, entry] = [read(d, QUEUE), manifestOf(d).files[QUEUE]];
    assert.ok(entry.later);
    assert.equal(runSync({ dir: d, ref: 'v9.9.9' }).code, 0);
    assert.equal(read(d, QUEUE), queue);
    assert.deepEqual(manifestOf(d).files[QUEUE], entry);
    assert.ok(applyRemoval(d).remove.includes(QUEUE));
  });

  test('`sync` keeps the record of a file it does not write and drops it when it writes the file', async () => {
    const d = installed();
    const template = read(d, QUEUE);
    await team(d);
    put(d, QUEUE, template); // the person took the rights back
    const manifest = read(d, MANIFEST_FILE);
    assert.equal(runSync({ dir: d }).code, 0);
    assert.equal(read(d, MANIFEST_FILE), manifest);
    put(d, QUEUE, `${template}\n`);
    patchManifest(d, (m) => { m.files[QUEUE] = { ...entryOf(`${template}\n`, true), later: m.files[QUEUE].later }; });
    assert.equal(runSync({ dir: d }).code, 0);
    assert.deepEqual(manifestOf(d).files[QUEUE], entryOf(template, true));
  });

  test('a person edited the file before the step, or after it: it stays', async () => {
    const edit = (d) => put(d, QUEUE, `${JSON.stringify({ ...JSON.parse(read(d, QUEUE)), mine: 1 }, null, 2)}\n`);
    const early = installed();
    edit(early);
    assert.deepEqual(await team(early), [QUEUE]);
    const late = installed();
    await team(late);
    edit(late);
    await team(late, { collaborators: 'ano' });
    for (const d of [early, late]) {
      const p = applyRemoval(d);
      assert.deepEqual([why(p, QUEUE), p.manifest], ['edited', 'left']);
      assert.equal(JSON.parse(read(d, QUEUE)).mine, 1);
    }
  });

  test('a file without the mark gets no record: it is not certain that it is ours', async () => {
    const d = installed();
    patchManifest(d, (m) => { delete m.files[QUEUE].wrote; });
    assert.deepEqual(await team(d), [QUEUE]);
    assert.equal(manifestOf(d).files[QUEUE].later, undefined);
    assert.equal(why(applyRemoval(d), QUEUE), 'unknown');
  });

  test('a manifest that cannot be read does not stop the step; a damaged record is an error', async () => {
    const d = installed();
    put(d, MANIFEST_FILE, '{');
    assert.deepEqual(await team(d), [QUEUE]);
    assert.deepEqual(associations(d), ['OWNER', 'MEMBER']);
    assert.throws(() => parseManifest(JSON.stringify({ schemaVersion: 1, files: { a: { ...entryOf('x', true), later: 'x' } } })), /fingerprint/);
  });
});

describe('the report tells what is really on the disk', () => {
  test('a file that is gone counts as deleted even when its empty folder cannot be deleted; so does the manifest', () => {
    const d = installed();
    const p = withFs('rmdirSync', () => () => { throw new Error('EACCES'); }, () => applyRemoval(d));
    assert.deepEqual(p.failed, []);
    assert.equal(p.manifest, null);
    assert.ok(p.remove.includes(RULE) && p.remove.includes(MANIFEST_FILE));
    assert.deepEqual(tree(d), tree(project(SIMPLE)));
    assert.ok(existsSync(join(d, '.claude/rules')));
  });

  test('a file that is still there counts as not deleted and the manifest stays', () => {
    const d = installed();
    const p = withFs('unlinkSync', (real) => (path) => { if (path.endsWith(RULE)) throw new Error('EACCES'); real(path); }, () => applyRemoval(d));
    assert.deepEqual([p.failed, p.manifest], [[RULE], 'left']);
    assert.ok(existsSync(join(d, RULE)) && existsSync(join(d, MANIFEST_FILE)));
  });

  test('a file edited while the removal runs is judged again and stays', () => {
    const d = installed();
    let first = true;
    const p = withFs('unlinkSync', (real) => (path) => {
      if (first) { first = false; assert.ok(!path.endsWith(RULE)); put(d, RULE, 'mine'); }
      real(path);
    }, () => applyRemoval(d));
    assert.deepEqual([why(p, RULE), p.manifest], ['edited', 'left']);
    assert.equal(read(d, RULE), 'mine');
  });

  test('`Package.json` is the package.json of the project on a Mac and on Windows: never deleted', () => {
    const d = installed({});
    for (const path of ['Package.json', 'PACKAGE-LOCK.json']) put(d, path, '{}');
    patchManifest(d, (m) => { m.extras['Package.json'] = entryOf('{}', true); m.files['PACKAGE-LOCK.json'] = entryOf('{}', true); });
    const p = applyRemoval(d);
    for (const path of ['Package.json', 'PACKAGE-LOCK.json']) { assert.equal(why(p, path), 'project'); assert.ok(existsSync(join(d, path))); }
  });
});
