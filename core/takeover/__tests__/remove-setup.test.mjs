// T94h1 (#921), round 3: what only real use shows: an older installation a newer `sync` touched, advice that would break an installation that stays, the files of the wizard, a repeated `setup`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { existsSync, unlinkSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing, t } from '#core/i18n/index.mjs';
import { MANIFEST_FILE, entryOf, wroteIt } from '#core/init/manifest.mjs';
import { runInit } from '#core/init/init.mjs';
import { recordExtra } from '#core/init/record.mjs';
import { runSync } from '#core/init/sync.mjs';
import { GUIDE_FILE } from '#core/setup/guide.mjs';
import { SETUP_FILE, runRoutines } from '#core/setup/routines-run.mjs';
import { runSetup } from '#core/setup/run.mjs';
import { run } from '#bin/teamwain.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { removeLines } from '../remove-report.mjs';
import { RULE, SAMPLES, SIMPLE, WORKFLOW, install, manifestOf, patchManifest, project, put, read, tree } from './remove-helpers.mjs';

const CONFIG = 'teamwain.config.json';
const why = (p, path) => p.keep.find((k) => k.path === path)?.why;
const noMarks = (m) => { for (const e of Object.values(m.files)) delete e.wrote; delete m.extras; };
const installed = (files = SIMPLE, more) => { const d = project(files); install(d, more); return d; };
const setup = async (d, raw = {}, extra = {}) => { const r = await runSetup({ raw: { repo: 'acme/app', projectLanguage: 'en', ...raw }, dir: d, checkRepo: () => null, env: {}, ...extra }); assert.equal(r.code, 0, r.lines.join('\n')); return r; };

/** An installation from before the marks; a newer `sync` then adds one file, the only marked one. */
function oldWithOneNewFile() {
  const d = installed();
  patchManifest(d, (m) => { noMarks(m); delete m.files[RULE]; });
  unlinkSync(join(d, RULE));
  assert.equal(runSync({ dir: d }).code, 0);
  assert.deepEqual(Object.entries(manifestOf(d).files).filter(([, e]) => wroteIt(e)).map(([f]) => f), [RULE]);
  return d;
}

describe('an older installation keeps its list of files', () => {
  test('a newer `sync` added one file: only that one goes, the manifest stays and says why', () => {
    const d = oldWithOneNewFile();
    const manifest = read(d, MANIFEST_FILE);
    const p = applyRemoval(d);
    assert.deepEqual([p.remove, p.manifest], [[RULE], 'unknown']);
    assert.equal(read(d, MANIFEST_FILE), manifest);
  });

  test('`sync` keeps `wrote: false` over an unchanged file, an update and `adopt`; it never becomes true', () => {
    const d = installed({ ...SIMPLE, [RULE]: read(installed(), RULE) });
    const text = read(d, RULE);
    const unchanged = read(d, MANIFEST_FILE);
    assert.equal(runSync({ dir: d }).code, 0);
    assert.equal(read(d, MANIFEST_FILE), unchanged);
    for (const disk of ['older template\n', text]) { // the first is updated, the second already is the new template (`adopt`)
      put(d, RULE, disk);
      patchManifest(d, (m) => { m.files[RULE] = entryOf('older template\n', false); });
      assert.equal(runSync({ dir: d }).code, 0);
      assert.deepEqual(manifestOf(d).files[RULE], entryOf(text, false));
    }
    assert.equal(why(applyRemoval(d), RULE), 'project');
    assert.equal(read(d, RULE), text);
  });
});

describe('the advice does not break what stays', () => {
  const text = (p, lang, applied) => removeLines(p, lang, { applied }).join('\n');
  const heading = (key, lang) => t(`takeover.remove.${key}`, {}, lang);

  test('nothing is deleted: nothing to cancel on GitHub, the scheduled workflows run on', () => {
    const d = installed(SIMPLE, { sessions: 'claude-routines', run: 'actions', dispatch: 'actions' });
    patchManifest(d, noMarks);
    for (const applied of [false, true]) {
      const p = applied ? applyRemoval(d) : removalPlan(d);
      assert.equal(p.outside, null);
      assert.deepEqual(p.running.scheduled, []);
      assert.ok(p.running.staying.includes(WORKFLOW));
      for (const lang of LANGUAGES) {
        resetMissing();
        const out = text({ ...p, running: { ...p.running, server: true } }, lang, applied);
        assert.deepEqual(missingKeys(), []);
        assert.ok(!out.includes(heading('outsideHeading', lang)) && !out.includes('TEAMWAIN_DISPATCH_ENV'), out);
        for (const key of ['server', 'pulls']) assert.ok(!out.includes(heading(`running.${key}`, lang)), out);
        assert.ok(out.includes(t('takeover.remove.running.staying', { files: p.running.staying.join(', ') }, lang)), out);
      }
    }
  });

  test('a part stays: deleted and staying workflows are told apart, the list says who still uses it', () => {
    const d = installed();
    const others = removalPlan(d).running.scheduled.filter((f) => f !== WORKFLOW);
    assert.ok(others.length);
    put(d, WORKFLOW, `${read(d, WORKFLOW)}# mine\n`);
    for (const applied of [false, true]) {
      const p = applied ? applyRemoval(d) : removalPlan(d);
      assert.deepEqual([p.running.scheduled, p.running.staying, p.outside.usedBy], [others, [WORKFLOW], [WORKFLOW]]);
      for (const lang of LANGUAGES) {
        resetMissing();
        const out = text(p, lang, applied);
        assert.deepEqual(missingKeys(), []);
        for (const [key, files] of [['outside.usedBy', WORKFLOW], ['running.staying', WORKFLOW], ['running.scheduled', others.join(', ')]]) assert.ok(out.includes(t(`takeover.remove.${key}`, { files }, lang)), `${lang} ${key}\n${out}`);
      }
    }
  });

  test('everything goes: no workflow is said to stay', () => {
    const p = applyRemoval(installed());
    assert.deepEqual([p.running.staying, p.outside.usedBy], [[], []]);
    assert.ok(p.running.scheduled.includes(WORKFLOW));
  });
});

describe('the files of the wizard', () => {
  for (const [name, files] of Object.entries({ ...SAMPLES, EMPTY: {} })) {
    test(`${name}: \`setup\`, the Routines package, removal = the original project`, async () => {
      const d = project(files);
      const before = tree(d);
      await setup(d, { sessions: 'claude-routines', run: 'actions' });
      assert.equal(runRoutines({ dir: d }).code, 0);
      assert.ok(manifestOf(d).extras[GUIDE_FILE].wrote && manifestOf(d).extras[SETUP_FILE].wrote);
      assert.equal(runSync({ dir: d, check: true }).code, 0);
      const p = applyRemoval(d);
      assert.deepEqual([p.manifest, p.failed], [null, []]);
      const rest = tree(d);
      if (name === 'EMPTY') for (const f of ['package.json', 'package-lock.json']) delete rest[f]; // never deleted
      assert.deepEqual(rest, before);
    });
  }

  test('a guide that was here before stays; one a person edited is `edited`', async () => {
    const mine = project({ ...SIMPLE, [GUIDE_FILE]: 'mine' });
    await setup(mine);
    assert.equal(manifestOf(mine).extras[GUIDE_FILE], undefined);
    assert.equal(why(applyRemoval(mine), GUIDE_FILE), 'unknown');
    assert.equal(read(mine, GUIDE_FILE), 'mine');
    const edited = project(SIMPLE);
    await setup(edited);
    put(edited, GUIDE_FILE, 'edited');
    assert.equal(why(applyRemoval(edited), GUIDE_FILE), 'edited');
  });

  test('the Routines package written again: ours gets a new record, an edited or a foreign one does not', () => {
    const start = () => installed(SIMPLE, { sessions: 'claude-routines', run: 'actions', dispatch: 'actions' });
    const d = start();
    assert.equal(runRoutines({ dir: d }).code, 0);
    put(d, SETUP_FILE, 'older package\n');
    patchManifest(d, (m) => { m.extras[SETUP_FILE] = entryOf('older package\n', true); });
    assert.equal(runRoutines({ dir: d }).code, 0);
    assert.deepEqual(manifestOf(d).extras[SETUP_FILE], entryOf(read(d, SETUP_FILE), true));
    const old = entryOf('older package\n', true);
    patchManifest(d, (m) => { m.extras[SETUP_FILE] = old; });
    put(d, SETUP_FILE, 'edited');
    assert.equal(runRoutines({ dir: d }).code, 0);
    assert.deepEqual(manifestOf(d).extras[SETUP_FILE], old);
    assert.equal(why(removalPlan(d), SETUP_FILE), 'edited');
    const foreign = start();
    put(foreign, SETUP_FILE, 'mine');
    assert.equal(runRoutines({ dir: foreign }).code, 0);
    assert.equal(manifestOf(foreign).extras[SETUP_FILE], undefined);
  });

  test('the manifest goes to the PR of the wizard even when the guide is its only change', async () => {
    const d = project(SIMPLE);
    await setup(d);
    unlinkSync(join(d, GUIDE_FILE));
    patchManifest(d, (m) => { delete m.extras[GUIDE_FILE]; });
    let sent;
    const step = { id: 'files', plan: () => [], apply: async (ctx) => { sent = [...ctx.files]; return { status: 'done', lines: [] }; } };
    const exec = () => ({ status: 0, stdout: '{}', stderr: '' });
    await setup(d, { trialIssue: 'ne' }, { doctor: async () => ({ code: 0, lines: [], findings: [] }), github: { exec, yes: true, confirm: async () => true, readSecret: async () => null, steps: [step] } });
    assert.ok(sent.includes(GUIDE_FILE) && sent.includes(MANIFEST_FILE), String(sent));
  });

  test('a manifest that cannot be written does not stop the guide or the package; without a manifest none is made', async () => {
    const d = installed(SIMPLE, { sessions: 'claude-routines', run: 'actions', dispatch: 'actions' });
    const real = fs.writeFileSync;
    const renamed = fs.renameSync;
    const deny = (fn) => (...args) => { if (args.slice(0, 2).some((x) => typeof x === 'string' && x.includes('manifest.json'))) throw new Error('EACCES'); return fn(...args); };
    fs.writeFileSync = deny(real); fs.renameSync = deny(renamed); syncBuiltinESMExports();
    let r; let pack;
    try { r = await setup(d, { sessions: 'claude-routines', run: 'actions' }); pack = runRoutines({ dir: d }); } finally { fs.writeFileSync = real; fs.renameSync = renamed; syncBuiltinESMExports(); }
    assert.ok(existsSync(join(d, GUIDE_FILE)) && existsSync(join(d, SETUP_FILE)));
    assert.equal(pack.code, 0);
    for (const lines of [r.lines, pack.lines]) assert.match(lines.join('\n'), /manifest\.json could not be updated \(EACCES\)/);
    const bare = project(SIMPLE);
    assert.equal(recordExtra(bare, GUIDE_FILE, null, 'x'), false);
    assert.ok(!existsSync(join(bare, MANIFEST_FILE)));
  });
});

describe('a repeated `setup`', () => {
  const withoutAi = (d) => assert.equal(runInit({ dir: d, repo: 'acme/app', language: 'en' }).code, 0);
  const visible = (d) => put(d, CONFIG, read(d, CONFIG).replace(/("project"\s*:\s*\{)(\s*)/, '$1$2"private": true,$2'));

  test('the visibility and then another choice: the settings are still ours', async () => {
    const d = project(SIMPLE);
    const before = tree(d);
    withoutAi(d);
    visible(d);
    assert.equal(JSON.parse(read(d, CONFIG)).project.private, true);
    await setup(d, { sessions: 'codex', run: 'actions' });
    assert.equal(JSON.parse(read(d, CONFIG)).adapters.sessions, 'codex');
    assert.equal(applyRemoval(d).manifest, null);
    assert.deepEqual(tree(d), before);
  });

  test('a real edit of a person stays `edited`', async () => {
    const d = project(SIMPLE);
    withoutAi(d);
    visible(d);
    put(d, CONFIG, read(d, CONFIG).replace('"UTC"', '"Europe/Prague"'));
    await setup(d, { sessions: 'codex', run: 'actions' });
    const p = applyRemoval(d);
    assert.deepEqual([why(p, CONFIG), p.manifest], ['edited', 'left']);
  });
});

test('the command ends with 1 when a file could not be deleted, with 0 when files only stay', async () => {
  const d = installed();
  const real = fs.unlinkSync;
  fs.unlinkSync = (path) => { if (String(path).endsWith(RULE)) throw new Error('EACCES'); real(path); };
  syncBuiltinESMExports();
  let r;
  try { r = await run(['takeover', 'remove', '--dir', d, '--apply', '--language', 'en'], { env: {} }); } finally { fs.unlinkSync = real; syncBuiltinESMExports(); }
  assert.equal(r.code, 1);
  assert.match(r.lines.join('\n'), /Could not be deleted/);
  put(d, RULE, 'edited');
  assert.equal((await run(['takeover', 'remove', '--dir', d, '--apply'], { env: {} })).code, 0);
});

test('nothing could be deleted: the installation is whole, so there is nothing to cancel on GitHub', () => {
  const d = installed();
  const before = tree(d);
  const real = fs.unlinkSync;
  fs.unlinkSync = () => { throw new Error('EACCES'); };
  syncBuiltinESMExports();
  let p;
  try { p = applyRemoval(d); } finally { fs.unlinkSync = real; syncBuiltinESMExports(); }
  assert.deepEqual(tree(d), before);
  assert.deepEqual([p.remove, p.outside, p.running.scheduled, p.manifest], [[], null, [], 'left']);
  assert.ok(p.running.staying.includes(WORKFLOW));
});
