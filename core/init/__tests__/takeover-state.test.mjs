// T94j (#965): the takeover is written down in the settings and in the manifest. A lost section must stop everything, never switch everything on.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runDoctor } from '#core/doctor/run.mjs';
import { runSetup } from '#core/setup/run.mjs';
import { runInit, starterConfig } from '../init.mjs';
import { TAKEOVER_PARTS } from '#core/config/takeover.mjs';
import { TAKEOVER_STAMP } from '../takeover-parts.mjs';
import { manifestText, parseManifest } from '../manifest.mjs';
import { recordExtra } from '../record.mjs';
import { runSync } from '../sync.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const { run: update } = await import(pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'scripts', 'workflows', 'update.mjs')).href);
const CONFIG = 'teamwain.config.json';
const MANIFEST = '.teamwain/manifest.json';
const snapshot = (dir) => Object.fromEntries(tree(dir).map((p) => [p, read(dir, p)]));
const never = () => assert.fail('nothing may be asked or written');
const settings = (takeover) => JSON.stringify({ ...starterConfig({ repo: 'acme/shop', language: 'en', deploy: 'none' }), ...(takeover ? { takeover } : {}) });

/** A taken-over project after a `sync` that wrote the mark. */
function takenOver(takeover = { compare: 'on' }) {
  const dir = tmp();
  writeFileSync(join(dir, CONFIG), settings(takeover));
  writeFileSync(join(dir, 'teamwain.templates.json'), JSON.stringify({ schemaVersion: 1, vars: { teamwainDir: '/srv/pin' } }));
  assert.equal(runSync({ dir }).code, 0);
  return dir;
}
const lose = (dir) => writeFileSync(join(dir, CONFIG), settings());

/** Every way that would install or advise something. */
const WAYS = {
  sync: (dir) => runSync({ dir }), 'sync --check': (dir) => runSync({ dir, check: true }),
  setup: (dir) => runSetup({ raw: { repo: 'acme/shop' }, dir, env: {}, checkRepo: never, doctor: never }),
  init: (dir) => runInit({ dir, repo: 'acme/shop' }), 'init --dry-run': (dir) => runInit({ dir, repo: 'acme/shop', dryRun: true }),
  doctor: (dir) => runDoctor({ dir, env: {} }),
  update: async (dir) => { const lines = []; return { code: await update({ env: { GITHUB_WORKSPACE: dir }, client: { call: never, paginate: never }, fetchImpl: never, out: (l) => lines.push(l) }), lines }; },
};

describe('the section is lost', () => {
  const cases = {
    'the manifest still knows': lose,
    'the manifest is gone too, the first line of a workflow still tells': (dir) => { lose(dir); rmSync(join(dir, MANIFEST)); },
  };
  for (const [what, change] of Object.entries(cases)) {
    test(`${what}: every way says so, ends with 2 and writes nothing`, async () => {
      for (const [name, way] of Object.entries(WAYS)) {
        const dir = takenOver();
        change(dir);
        const before = snapshot(dir);
        const r = await way(dir);
        assert.equal(r.code, 2, name);
        assert.match(r.lines.join('\n'), /was taken over, but the section `takeover` is missing.*Put it back.*only a person may decide/, name);
        assert.deepEqual(snapshot(dir), before, name);
      }
    });
  }
  test('every part leaves the mark on the first line of each of its workflows', () => {
    for (const part of TAKEOVER_PARTS) {
      const dir = takenOver({ parts: [part] });
      const workflows = tree(dir).filter((p) => p.startsWith('.github/workflows/'));
      assert.ok(workflows.length, part);
      for (const p of workflows) assert.ok(read(dir, p).startsWith(`${TAKEOVER_STAMP}\nname: `), p);
      lose(dir);
      rmSync(join(dir, MANIFEST));
      assert.equal(runSync({ dir }).code, 2, part);
    }
  });
  test('without the manifest and the mark, but with our workflows: `sync`, `setup` and `init` stop and ask', async () => {
    for (const name of ['sync', 'setup', 'init']) {
      const dir = tmp();
      initIn(dir);
      rmSync(join(dir, MANIFEST));
      rmSync(join(dir, '.github/workflows/teamwain-captain.yml'));
      const before = snapshot(dir);
      const r = await WAYS[name](dir);
      assert.equal(r.code, 2, name);
      assert.match(r.lines.join('\n'), /cannot tell whether this project was taken over/, name);
      assert.deepEqual(snapshot(dir), before, name);
    }
  });
  test('the settings are gone whole: a new installation is refused', () => {
    const dir = takenOver();
    rmSync(join(dir, CONFIG));
    const before = snapshot(dir);
    assert.deepEqual([runInit({ dir, repo: 'acme/shop' }).code, snapshot(dir)], [2, before]);
  });
  test('settings with the marks of a conflict in them cannot be read, so nothing is written either', () => {
    const dir = takenOver();
    writeFileSync(join(dir, CONFIG), `<<<<<<< HEAD\n${settings()}`);
    const before = snapshot(dir);
    assert.deepEqual([runSync({ dir }).code, snapshot(dir)], [2, before]);
  });
});

test('only the option ends it, and only when the section is deleted; then the project is an ordinary one', () => {
  const dir = takenOver();
  const before = snapshot(dir);
  assert.equal(cli('sync', '--dir', dir, '--end-takeover', '--confirm', 'acme/shop').code, 2);
  assert.deepEqual(snapshot(dir), before);
  lose(dir);
  const lost = snapshot(dir);
  for (const more of [[], ['--confirm', 'acme/other']]) {
    const r = cli('sync', '--dir', dir, '--end-takeover', ...more);
    const text = r.lines.join('\n');
    assert.deepEqual([r.code, snapshot(dir)], [2, lost]);
    assert.match(text, /would create: \.github\/workflows\/teamwain-captain\.yml[^]*only a person may decide[^]*RELEASE_TRAIN_ENABLED[^]*starts merging[^]*--confirm acme\/shop/);
  }
  assert.equal(cli('sync', '--dir', dir, '--end-takeover', '--confirm', 'acme/shop').code, 0);
  const m = JSON.parse(read(dir, MANIFEST));
  assert.deepEqual([m.schemaVersion, 'takenOver' in m], [1, false]);
  assert.equal(runSync({ dir }).code, 0);
  assert.ok(tree(dir).includes('.github/workflows/teamwain-captain.yml'));
});

describe('the mark', () => {
  test('`sync` writes it once and says so; `--check` only reports it; a lost manifest gets it again', () => {
    const dir = takenOver();
    const path = join(dir, MANIFEST);
    rmSync(path);
    assert.equal(runSync({ dir, check: true }).code, 1);
    assert.match(runSync({ dir, lang: 'en' }).lines.join('\n'), /^written down in the manifest/m);
    assert.ok(parseManifest(read(dir, MANIFEST)).takenOver);
    assert.doesNotMatch(runSync({ dir, lang: 'en' }).lines.join('\n'), /written down/);
  });
  test('a Teamwain that does not know it refuses the manifest instead of losing the mark', () => {
    const text = manifestText('v1', {}, [], {}, true);
    assert.notEqual(JSON.parse(text).schemaVersion, 1, 'older versions accept only 1');
    for (const bad of [{ schemaVersion: 2, ref: 'v1', files: {} }, { schemaVersion: 1, takenOver: true, ref: 'v1', files: {} }, { schemaVersion: 3, takenOver: true, ref: 'v1', files: {} }]) assert.throws(() => parseManifest(JSON.stringify(bad)), /unexpected shape/);
    assert.equal(manifestText('v1', {}), manifestText('v1', {}, [], {}, false));
  });
  test('a later record of a file keeps it', () => {
    const dir = takenOver();
    assert.equal(recordExtra(dir, 'docs/x.md', null, 'x'), true);
    assert.ok(parseManifest(read(dir, MANIFEST)).takenOver);
  });
  test('an ordinary project never has it, also without a manifest', () => {
    const dir = tmp();
    initIn(dir);
    runSync({ dir });
    assert.equal(JSON.parse(read(dir, MANIFEST)).schemaVersion, 1);
    for (const p of tree(dir).filter((x) => x.startsWith('.github/workflows/'))) rmSync(join(dir, p));
    rmSync(join(dir, MANIFEST));
    mkdirSync(join(dir, '.github/workflows/folder.yml'), { recursive: true });
    assert.notEqual(runSync({ dir }).code, 2);
  });
});
