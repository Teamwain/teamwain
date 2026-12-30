// T74a (#637): `.github/dependabot.yml` is installed by init / sync, a project's own file is never touched, a pin moved by Dependabot is not an edit of the user.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp } from './helpers.mjs';
import { classify, pinsAhead } from '../sync.mjs';
import { UPSTREAM_REPO } from '#core/update/constants.mjs';
import { fingerprint, matchesRecorded, sha256 } from '../manifest.mjs';

const DEP = '.github/dependabot.yml';
const CAPTAIN = '.github/workflows/teamwain-captain.yml';
const sync = (dir, ...extra) => cli('sync', '--dir', dir, ...extra);
const manifestOf = (dir) => JSON.parse(read(dir, '.teamwain/manifest.json'));
const movePin = (text, to) => text.replace(/(uses: teamwain\/teamwain\/[A-Za-z0-9._/-]+@)[^\s#'"]+/g, `$1${to}`);

describe('dependabot.yml (T74a)', () => {
  test('init on an empty project writes it, tracked in the manifest, with only the Teamwain dependency allowed', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const text = read(dir, DEP);
    assert.match(text, /package-ecosystem: github-actions/);
    assert.match(text, /dependency-name: "teamwain\/teamwain\*"/);
    assert.ok(manifestOf(dir).files[DEP]);
    assert.equal(sync(dir, '--check').code, 0);
  });
  test('init keeps an existing own dependabot.yml; sync neither overwrites nor reports it', () => {
    const dir = tmp();
    mkdirSync(join(dir, '.github'), { recursive: true });
    const own = 'version: 2\nupdates: []\n';
    writeFileSync(join(dir, DEP), own);
    const r = initIn(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(read(dir, DEP), own);
    assert.equal(manifestOf(dir).files[DEP], undefined);
    const s = sync(dir);
    assert.equal(s.code, 0, s.lines.join('\n'));
    assert.equal(read(dir, DEP), own);
    assert.ok(!s.lines.some((l) => l.includes(DEP)));
  });
  test('sync adds the file to a project installed before (file missing, not in the manifest)', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const m = manifestOf(dir);
    delete m.files[DEP];
    const wrote = read(dir, DEP);
    writeFileSync(join(dir, '.teamwain/manifest.json'), `${JSON.stringify(m, null, 2)}\n`);
    rmSync(join(dir, DEP));
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.equal(read(dir, DEP), wrote);
    assert.ok(manifestOf(dir).files[DEP]);
  });
  test('a pin moved by Dependabot is untouched for sync and doctor; a real edit is still a conflict', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'v0.4.0').code, 0);
    const path = join(dir, CAPTAIN);
    writeFileSync(path, movePin(readFileSync(path, 'utf8'), 'v0.4.1'));
    const check = sync(dir, '--check');
    assert.ok(!check.lines.some((l) => /conflict/.test(l) && l.includes(CAPTAIN)), check.lines.join('\n'));
    const up = sync(dir, '--ref', 'v0.4.2');
    assert.equal(up.code, 0, up.lines.join('\n'));
    assert.match(read(dir, CAPTAIN), /@v0\.4\.2/);
    writeFileSync(path, `${readFileSync(path, 'utf8')}# my edit\n`);
    assert.equal(sync(dir, '--ref', 'v0.4.3').code, 1);
  });
  test('classify: old plain-sha256 manifests keep working', () => {
    const text = 'uses: teamwain/teamwain/.github/workflows/teamwain-lib-x.yml@v0.4.0\n';
    const next = { path: 'p', text: movePin(text, 'v0.4.9') };
    assert.equal(classify(next, 'file', text, sha256(text)), 'update', 'old manifest, untouched file');
    assert.equal(classify(next, 'file', `${text}#edit\n`, sha256(text)), 'conflict', 'old manifest, edited file');
    assert.equal(classify(next, 'file', movePin(text, 'v0.4.1'), fingerprint(text)), 'update', 'new manifest, moved pin');
    assert.equal(classify(next, 'file', `${text}#edit\n`, fingerprint(text)), 'conflict');
  });
  test('fingerprint normalizes only the ref of a teamwain pin; other actions and text stay', () => {
    const a = 'uses: teamwain/teamwain/actions/setup@v0.4.0\nuses: actions/checkout@v4\n';
    assert.equal(fingerprint(a), fingerprint(a.replace('@v0.4.0', '@v9.9.9')));
    assert.notEqual(fingerprint(a), fingerprint(a.replace('checkout@v4', 'checkout@v5')));
    assert.equal(fingerprint('no pin here\n'), sha256('no pin here\n'));
    assert.equal(matchesRecorded(undefined, a), false);
  });
  test('sync from an older CLI never moves a newer pin back (no update, no drift)', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'v0.4.0').code, 0);
    const path = join(dir, CAPTAIN);
    const moved = movePin(readFileSync(path, 'utf8'), 'v0.4.1');
    writeFileSync(path, moved);
    const r = sync(dir, '--ref', 'v0.4.0');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!r.lines.some((l) => /^update:/.test(l)), r.lines.join('\n'));
    assert.ok(r.lines.some((l) => /newer than this teamwain/.test(l)));
    assert.equal(read(dir, CAPTAIN), moved);
    assert.equal(sync(dir, '--check', '--ref', 'v0.4.0').code, 0);
    writeFileSync(path, movePin(moved, 'v0.3.9')); // older pin = update
    assert.match(sync(dir, '--ref', 'v0.4.0').lines.join('\n'), /update:/);
    assert.match(read(dir, CAPTAIN), /@v0\.4\.0/);
    assert.equal(pinsAhead(movePin(moved, 'a'.repeat(40)), 'v0.4.0'), true, 'SHA is never rewritten');
  });
  test('a floating pin (v0 / v0.4) is kept silently; mixed pins with an older one are an update', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'v0.4.0').code, 0);
    const path = join(dir, CAPTAIN);
    const text = read(dir, CAPTAIN);
    for (const fl of ['v0', 'v0.4']) {
      writeFileSync(path, movePin(text, fl));
      const out = sync(dir, '--ref', 'v0.4.0');
      assert.equal(out.code, 0);
      assert.doesNotMatch(out.lines.join('\n'), /newer than this teamwain/);
      assert.match(read(dir, CAPTAIN), new RegExp(`@${fl.replace('.', '\\.')}\\b`), 'floating pin untouched');
    }
    writeFileSync(path, movePin(text, 'v0.5.0'));
    assert.match(sync(dir, '--ref', 'v0.4.0').lines.join('\n'), /newer than this teamwain/);
    assert.equal(pinsAhead(movePin(text, 'v0'), 'v0.4.0'), true);
    const mixed = 'uses: teamwain/teamwain/.github/workflows/a.yml@v0.5.0\nuses: teamwain/teamwain/.github/workflows/b.yml@v0.3.0\n';
    assert.equal(pinsAhead(mixed, 'v0.4.0'), false, 'an older pin means update');
  });
  test('an old plain-sha256 manifest is converted by sync at the same ref; a later pin move is then an update', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'v0.4.0').code, 0);
    const m = manifestOf(dir);
    for (const p of Object.keys(m.files)) m.files[p] = { sha256: sha256(read(dir, p)) }; // no `fingerprint` field: a manifest of an older CLI
    const old = m.files[CAPTAIN].sha256;
    assert.notEqual(old, fingerprint(read(dir, CAPTAIN)));
    writeFileSync(join(dir, '.teamwain/manifest.json'), `${JSON.stringify(m, null, 2)}\n`);
    assert.equal(sync(dir, '--check', '--ref', 'v0.4.0').code, 0);
    assert.equal(manifestOf(dir).files[CAPTAIN].fingerprint, undefined, '--check writes nothing');
    assert.equal(sync(dir, '--ref', 'v0.4.0').code, 0);
    assert.equal(manifestOf(dir).files[CAPTAIN].sha256, old, 'plain sha256 stays (an older CLI still reads it)');
    assert.equal(manifestOf(dir).files[CAPTAIN].fingerprint, fingerprint(read(dir, CAPTAIN)));
    const path = join(dir, CAPTAIN);
    writeFileSync(path, movePin(readFileSync(path, 'utf8'), 'v0.4.1'));
    const r = sync(dir, '--ref', 'v0.4.2');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(read(dir, CAPTAIN), /@v0\.4\.2/);
  });
  test('the manifest written by this CLI is readable by the older logic: `sha256` is the plain hash of the disk, no conflict', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--ref', 'v0.4.0').code, 0);
    assert.equal(sync(dir, '--ref', 'v0.4.0').code, 0);
    const files = manifestOf(dir).files;
    for (const f of Object.keys(files)) {
      const text = read(dir, f);
      assert.equal(files[f].sha256, sha256(text), f);
      assert.equal(classify({ path: f, text }, 'file', text, files[f].sha256), 'same', `older classify: ${f}`);
    }
    assert.equal(files[CAPTAIN].fingerprint, fingerprint(read(dir, CAPTAIN)));
    assert.ok(Object.values(files).some((e) => e.fingerprint === undefined), 'a file without a pin has no extra field');
  });
  test('allow / groups.patterns of the template follow UPSTREAM_REPO (a rename of the repo cannot silently break it)', () => {
    const text = readFileSync(new URL('../../../templates/dependabot.yml', import.meta.url), 'utf8');
    const quoted = [...text.matchAll(/"([^"]+\*)"/g)].map((m) => m[1]);
    assert.deepEqual(quoted, [`${UPSTREAM_REPO}*`, `${UPSTREAM_REPO}*`]);
  });
});
