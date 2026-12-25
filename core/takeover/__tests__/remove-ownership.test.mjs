// T94h1 (#921): the manifest says which files Teamwain created (`wrote`), and only when that is certain. The removal (remove.test.mjs) deletes nothing else.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { runInit } from '#core/init/init.mjs';
import { runSync } from '#core/init/sync.mjs';
import { MANIFEST_FILE, entryOf, manifestText, parseManifest, wroteIt } from '#core/init/manifest.mjs';
import { stagedInit } from '#core/setup/ci.mjs';
import { RULE, SIMPLE, WORKFLOW, install, manifestOf, patchManifest, project, put, read } from './remove-helpers.mjs';

const CONFIG = 'teamwain.config.json';
const VARS = 'teamwain.templates.json';
const noMarks = (m) => { for (const e of Object.values(m.files)) delete e.wrote; delete m.extras; };
const sync = (d, o = {}) => { const r = runSync({ dir: d, ...o }); assert.equal(r.code, 0, r.lines.join('\n')); };

describe('the installation marks only what it created', () => {
  test('an identical file of the project is tracked as a file that was here before, the created ones have the mark', () => {
    const model = project(SIMPLE);
    install(model);
    assert.ok(Object.values(manifestOf(model).files).every(wroteIt));
    const d = project({ ...SIMPLE, [RULE]: read(model, RULE) });
    assert.ok(!install(d).includes(RULE));
    const { files } = manifestOf(d);
    assert.deepEqual(files[RULE], entryOf(read(d, RULE), false), 'tracked, so `sync` updates it as before');
    assert.deepEqual(Object.keys(files).filter((f) => !wroteIt(files[f])), [RULE]);
  });

  test('the settings, the template values and the chat files are recorded beside `files`; `sync` does not call them orphans', () => {
    const d = project(SIMPLE);
    const written = install(d, { chat: 'ano' });
    const { files, extras } = manifestOf(d);
    assert.deepEqual(written.filter((f) => !files[f] && !extras[f]), [MANIFEST_FILE]);
    assert.ok(extras[CONFIG].wrote && extras[VARS].wrote);
    const r = runSync({ dir: d, lang: 'en' });
    assert.doesNotMatch(r.lines.join('\n'), /orphan|teamwain\.config\.json/);
    assert.deepEqual(manifestOf(d).extras, extras);
  });

  test('settings that were here before get no record; ours follow a later installation unless a person edited them', () => {
    const model = project(SIMPLE);
    install(model);
    const before = project({ ...SIMPLE, [CONFIG]: read(model, CONFIG) });
    install(before, { sessions: 'codex' });
    assert.equal(manifestOf(before).extras[CONFIG], undefined);

    install(model, { sessions: 'codex' });
    assert.deepEqual(manifestOf(model).extras[CONFIG], entryOf(read(model, CONFIG), true));
    const edited = project(SIMPLE);
    install(edited);
    const { extras } = manifestOf(edited);
    put(edited, CONFIG, read(edited, CONFIG).replace('"UTC"', '"Europe/Prague"'));
    install(edited, { sessions: 'codex' });
    assert.deepEqual(manifestOf(edited).extras[CONFIG], extras[CONFIG]);
  });

  test('`init` marks everything it wrote, a kept file is not in the manifest', () => {
    const d = project({ '.github/dependabot.yml': 'mine' });
    const r = runInit({ dir: d, repo: 'acme/app', chat: true, packageJson: 'create' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { files, extras } = manifestOf(d);
    assert.deepEqual(r.files.filter((f) => !wroteIt(files[f] ?? extras[f])), [MANIFEST_FILE]);
    assert.ok(extras['package.json'] && extras['package-lock.json']);
    assert.equal(files['.github/dependabot.yml'], undefined);
  });

  test('`setup --ci`: a workflow the template repository already had is not marked, the settings are recorded as they end up', () => {
    const d = project({ [WORKFLOW]: 'mine' });
    const r = stagedInit({ dir: d, repo: 'acme/app', language: 'en', app: { profile: 'web-pwa' }, adopt: undefined, lockfile: () => '{}' });
    assert.equal(r.code, 0, r.lines.join('\n'));
    const { files, extras } = manifestOf(d);
    for (const [path, entry] of Object.entries(files)) assert.equal(wroteIt(entry), !path.startsWith('.github/workflows/'), path);
    assert.deepEqual(extras[CONFIG], entryOf(read(d, CONFIG), true));
  });
});

describe('`sync` keeps the mark and never invents one', () => {
  test('kept over an update, an unchanged file and the conversion of an old record; a new file gets it', () => {
    const d = project(SIMPLE);
    install(d);
    put(d, RULE, 'older template\n');
    patchManifest(d, (m) => {
      m.files[RULE] = entryOf('older template\n', true);
      delete m.files[WORKFLOW].fingerprint; // written before T74a
      delete m.files['.claude/rules/brana-git.md'];
    });
    unlinkSync(join(d, '.claude/rules/brana-git.md'));
    sync(d);
    assert.notEqual(read(d, RULE), 'older template\n');
    assert.ok(manifestOf(d).files[WORKFLOW].fingerprint);
    assert.ok(Object.values(manifestOf(d).files).every(wroteIt));
    sync(d, { ref: 'v9.9.9' });
    assert.ok(Object.values(manifestOf(d).files).every(wroteIt));
  });

  test('kept when only the pin is newer (Dependabot)', () => {
    const d = project(SIMPLE);
    install(d);
    put(d, WORKFLOW, read(d, WORKFLOW).replaceAll(/(teamwain\/teamwain\/[^@\s]+@)\S+/g, '$1v99.0.0'));
    sync(d);
    assert.ok(wroteIt(manifestOf(d).files[WORKFLOW]));
  });

  test('lost when a person changed the file to exactly the new template (an old record of another text)', () => {
    const d = project(SIMPLE);
    install(d);
    patchManifest(d, (m) => { m.files[RULE] = entryOf('older template\n', true); });
    sync(d);
    assert.deepEqual(manifestOf(d).files[RULE], entryOf(read(d, RULE)));
  });

  test('a file that was on the disk never gets it: tracked anew, updated, or taken over with --adopt', () => {
    const d = project(SIMPLE);
    install(d);
    const OWN = '.claude/rules/testy-skenery.md';
    put(d, OWN, 'mine');
    put(d, WORKFLOW, 'older template\n');
    patchManifest(d, (m) => { delete m.files[RULE]; delete m.files[OWN]; m.own = [OWN]; m.files[WORKFLOW] = entryOf('older template\n'); });
    sync(d, { adopt: [OWN] });
    const { files } = manifestOf(d);
    for (const path of [RULE, OWN, WORKFLOW]) { assert.ok(files[path], path); assert.ok(!wroteIt(files[path]), path); }
  });

  test('a project nothing changes for keeps its manifest byte for byte, with the marks and without them', () => {
    const d = project(SIMPLE);
    install(d);
    const marked = read(d, MANIFEST_FILE);
    sync(d);
    assert.equal(read(d, MANIFEST_FILE), marked);
    patchManifest(d, noMarks);
    const old = read(d, MANIFEST_FILE);
    sync(d);
    assert.equal(read(d, MANIFEST_FILE), old);
    install(d);
    assert.equal(read(d, MANIFEST_FILE), old, 'neither does a second installation');
    const m = parseManifest(old);
    assert.equal(manifestText(m.ref, m.files, m.own, m.extras), old);
  });

  test('a damaged record beside `files` is an error', () => {
    for (const extras of [[], 'x', { a: { sha256: 'x' } }, { a: null }]) assert.throws(() => parseManifest(JSON.stringify({ schemaVersion: 1, files: {}, extras })), /unexpected shape|fingerprint/);
  });
});
