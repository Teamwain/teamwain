// T281 (#1642): `sync` takes the own triggers of the small tasks away only where the one job after a push really stands. An older project = the same files with their own triggers and a deploy without the job `after`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
const { STEPS, planAfterPush } = await import(new URL('../../../scripts/workflows/after-push-plan.mjs', import.meta.url).href); // a URL: core does not depend on scripts
import { adoptPlan } from '#core/setup/adopt.mjs';
import { AFTER_PUSH_CARRIERS, runsAfterPush } from '../after-push.mjs';
import { runInit } from '../init.mjs';
import { MANIFEST_FILE, entryOf } from '../manifest.mjs';
import { buildPlan } from '../plan.mjs';
import { loadProject } from '../project.mjs';
import { runSync } from '../sync.mjs';
import { tmp } from './helpers.mjs';

const [ALONE, DEPLOY] = AFTER_PUSH_CARRIERS;
const REF = 'v1.2.3';
const path = (file) => `.github/workflows/${file}`;
const get = (dir, p) => { try { return readFileSync(join(dir, p), 'utf8'); } catch { return undefined; } };
const put = (dir, p, text) => writeFileSync(join(dir, p), text);
const editManifest = (dir, change) => { const m = JSON.parse(get(dir, MANIFEST_FILE)); change(m); put(dir, MANIFEST_FILE, `${JSON.stringify(m, null, 2)}\n`); };
const withoutJob = (text) => text.split(/\n(?= {2}# T281 \(#1642\): everything small)/)[0];

/** A project installed before T281; nobody changed anything yet. */
function older(deploy) {
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: REF, deploy }).code, 0);
  const p = loadProject(dir);
  const before = buildPlan(p.config, { vars: p.vars, ref: REF, releaseTrain: p.releaseTrain, workQueue: p.workQueue, dispatch: p.dispatch, afterPush: false });
  editManifest(dir, (m) => {
    for (const f of before.files.filter((x) => x.path.startsWith('.github/workflows/') && x.path !== ALONE)) {
      const text = f.path === DEPLOY ? withoutJob(f.text) : f.text;
      put(dir, f.path, text); m.files[f.path] = entryOf(text, true);
    }
    if (deploy === 'none') { rmSync(join(dir, ALONE)); delete m.files[ALONE]; }
  });
  assert.ok(!runsAfterPush(get(dir, DEPLOY)) && !runsAfterPush(get(dir, ALONE)));
  return dir;
}
/** Who does each small task after a push: its own file, the one job, both (= twice) or nobody. */
function whoDoes(dir) {
  const files = Object.fromEntries(Object.values(STEPS).map(({ file }) => [file, get(dir, path(file))]));
  const job = AFTER_PUSH_CARRIERS.some((p) => runsAfterPush(get(dir, p))) ? planAfterPush({ files, states: new Map(Object.values(STEPS).map(({ file }) => [file, 'active'])) }).steps : [];
  return Object.fromEntries(Object.entries(STEPS).filter(([, { file }]) => files[file]).map(([name, { file, own }]) => [name, [own(files[file]) && 'own', job.includes(name) && 'job'].filter(Boolean).join('+') || 'nobody']));
}
const every = (dir, who) => { const r = whoDoes(dir); assert.ok(Object.keys(r).length >= 4); assert.deepEqual(r, Object.fromEntries(Object.keys(r).map((k) => [k, who]))); };
const sync = (dir, o = {}) => runSync({ dir, ref: REF, lang: 'en', ...o });
const says = (r) => r.lines.filter((l) => l.startsWith('after a push: '));

describe('sync of an older project', () => {
  for (const [deploy, carrier] of [['pages', DEPLOY], ['none', ALONE]]) {
    test(`${deploy}: nobody changed the files -> the one job does everything, nothing is said, the second sync finds nothing`, () => {
      const dir = older(deploy);
      every(dir, 'own');
      const r = sync(dir);
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.deepEqual(says(r), []);
      assert.ok(runsAfterPush(get(dir, carrier)));
      every(dir, 'job');
      assert.equal(sync(dir, { check: true }).code, 0);
    });
  }
  const cases = {
    'an edited deploy-pages.yml': ['pages', DEPLOY, (dir) => put(dir, DEPLOY, get(dir, DEPLOY).replace('timeout-minutes: 15', 'timeout-minutes: 20')), 1],
    'a deploy-pages.yml the manifest keeps as own': ['pages', DEPLOY, (dir) => editManifest(dir, (m) => { delete m.files[DEPLOY]; m.own = [DEPLOY]; }), 0],
    'a deleted deploy-pages.yml': ['pages', DEPLOY, (dir) => rmSync(join(dir, DEPLOY)), 0],
    'an after-push.yml of the project': ['none', ALONE, (dir) => put(dir, ALONE, 'name: mine\non:\n  push:\njobs: {}\n'), 1],
  };
  for (const [name, [deploy, carrier, change, code]] of Object.entries(cases)) {
    test(`${name}: every small task keeps its own trigger and sync says so; after --adopt the one job does them, never both`, () => {
      const dir = older(deploy);
      change(dir);
      const kept = get(dir, carrier);
      const check = sync(dir, { check: true });
      assert.equal(says(check).length, 1);
      const r = sync(dir);
      assert.equal(r.code, code, r.lines.join('\n'));
      assert.match(says(r)[0], new RegExp(`--adopt ${carrier.replaceAll('.', '\\.')}`));
      assert.equal(get(dir, carrier), kept, 'the file of the person is not touched');
      every(dir, 'own');
      const taken = sync(dir, { adopt: [carrier] });
      assert.equal(taken.code, 0, taken.lines.join('\n'));
      assert.deepEqual(says(taken), []);
      every(dir, 'job');
    });
  }
  test('an edited file that already has the one job counts as standing', () => {
    const dir = tmp();
    assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: REF, deploy: 'pages' }).code, 0);
    put(dir, DEPLOY, get(dir, DEPLOY).replace('timeout-minutes: 15', 'timeout-minutes: 20'));
    assert.deepEqual(says(sync(dir)), []);
    every(dir, 'job');
  });
  test('the job in a comment, or in a file a push does not start, is not standing', () => {
    const uses = '    uses: teamwain/teamwain/.github/workflows/teamwain-lib-after-push.yml@v1\n';
    assert.equal(runsAfterPush(`on:\n  push:\njobs:\n  after:\n${uses}`), true);
    assert.equal(runsAfterPush(`on:\n  push:\njobs:\n  after:\n    #${uses}`), false);
    assert.equal(runsAfterPush(`on:\n  workflow_dispatch:\njobs:\n  after:\n${uses}`), false);
    assert.equal(runsAfterPush(undefined), false);
  });
  test('setup in a project with its own deploy-pages.yml creates the small workflows with their own triggers', () => {
    const plan = (own) => {
      const dir = tmp();
      if (own) { assert.equal(runInit({ dir, repo: 'acme/demo', teamwainDir: '/srv/pin', ref: REF, deploy: 'pages' }).code, 0); editManifest(dir, (m) => { m.files = {}; }); for (const { file } of Object.values(STEPS)) rmSync(join(dir, path(file))); put(dir, DEPLOY, 'name: mine\non:\n  push:\njobs: {}\n'); }
      const p = adoptPlan({ root: dir, a: { repo: 'acme/demo', deploy: 'pages', language: 'en' }, ref: REF });
      assert.equal(p.error, undefined);
      return Object.keys(parse(p.create.find((f) => f.path === path('repomap.yml')).text).on);
    };
    assert.deepEqual(plan(true), ['push', 'workflow_dispatch']);
    assert.deepEqual(plan(false), ['workflow_dispatch']);
  });
});
