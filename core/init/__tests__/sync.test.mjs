// T2i: `teamwain sync` — updates what the user did not touch, reports what they changed, `--check` exit codes, the ref pin.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp } from './helpers.mjs';
import { classify } from '../sync.mjs';
import { sha256 } from '../manifest.mjs';

const sync = (dir, ...extra) => cli('sync', '--dir', dir, ...extra);
const setup = () => { const dir = tmp(); assert.equal(initIn(dir).code, 0); return dir; };
const CAPTAIN = '.github/workflows/teamwain-captain.yml';

describe('sync', () => {
  test('right after init everything is in sync (also --check: exit 0)', () => {
    const dir = setup();
    assert.equal(sync(dir, '--check').code, 0);
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.at(-1), /0 changed, 0 conflict/);
  });
  test('a new ref updates the untouched workflows and the manifest; --check only reports it (exit 1, nothing written)', () => {
    const dir = setup();
    const before = read(dir, CAPTAIN);
    const check = sync(dir, '--check', '--ref', 'v9.9.9');
    assert.equal(check.code, 1);
    assert.match(check.lines.join('\n'), /would update: \.github\/workflows\/teamwain-captain\.yml/);
    assert.equal(read(dir, CAPTAIN), before);
    const r = sync(dir, '--ref', 'v9.9.9');
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(read(dir, CAPTAIN), /@v9\.9\.9/);
    assert.equal(JSON.parse(read(dir, '.teamwain/manifest.json')).ref, 'v9.9.9');
    assert.equal(sync(dir, '--check', '--ref', 'v9.9.9').code, 0, 'in sync again');
  });
  test('a file the user changed is only reported with a diff (exit 1) and stays as it is; the others are still updated', () => {
    const dir = setup();
    const mine = `${read(dir, CAPTAIN)}# my change\n`;
    writeFileSync(join(dir, CAPTAIN), mine);
    const r = sync(dir, '--ref', 'v2.0.0');
    assert.equal(r.code, 1);
    const out = r.lines.join('\n');
    assert.match(out, /conflict: \.github\/workflows\/teamwain-captain\.yml/);
    assert.match(out, /^-# my change$/m);
    assert.equal(read(dir, CAPTAIN), mine, 'not touched');
    assert.match(read(dir, '.github/workflows/teamwain-window.yml'), /@v2\.0\.0/, 'an untouched file is updated');
    assert.equal(sync(dir, '--check', '--ref', 'v2.0.0').code, 1, 'the conflict stays');
  });
  test('a user change that makes the file equal to the template is adopted (no conflict); a deleted tracked file is skipped, not recreated', () => {
    const dir = setup();
    const rules = '.claude/rules/brana-git.md';
    const text = read(dir, rules);
    writeFileSync(join(dir, rules), `${text}x`); // changed ...
    writeFileSync(join(dir, rules), text); // ... and back: same as the manifest
    assert.equal(sync(dir, '--check').code, 0);
    unlinkSync(join(dir, '.claude/rules/release-vlak.md'));
    const r = sync(dir);
    assert.equal(r.code, 0);
    assert.match(r.lines.join('\n'), /skipped: \.claude\/rules\/release-vlak\.md/);
    assert.throws(() => readFileSync(join(dir, '.claude/rules/release-vlak.md')), /ENOENT/);
  });
  test('a config change is rendered into the untouched files (command install), a missing manifest adopts identical files', () => {
    const dir = setup();
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    cfg.commands.install = 'pnpm install --frozen-lockfile --ignore-scripts';
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify(cfg));
    assert.equal(sync(dir).code, 0);
    assert.match(read(dir, '.github/workflows/pr-tests.yml'), /pnpm install --frozen-lockfile/);
    unlinkSync(join(dir, '.teamwain/manifest.json'));
    const r = sync(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /adopt:/);
    assert.equal(sync(dir, '--check').code, 0);
  });
  test('a file that is missing and not tracked is created (sync works as init for an existing config)', () => {
    const dir = setup();
    const m = JSON.parse(read(dir, '.teamwain/manifest.json'));
    delete m.files['.claude/rules/testy-skenery.md'];
    writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(m));
    unlinkSync(join(dir, '.claude/rules/testy-skenery.md'));
    assert.equal(sync(dir, '--check').code, 1);
    assert.equal(sync(dir).code, 0);
    assert.ok(read(dir, '.claude/rules/testy-skenery.md').length > 50);
  });
  test('errors: no config, invalid config, unknown variable -> exit 2', () => {
    const empty = tmp();
    assert.equal(sync(empty).code, 2);
    const dir = setup();
    writeFileSync(join(dir, 'teamwain.config.json'), '{"schemaVersion":1,"project":{"repo":"nope"}}');
    assert.equal(sync(dir).code, 2);
    const bad = setup();
    writeFileSync(join(bad, 'teamwain.templates.json'), '{"schemaVersion":1,"vars":{}}'); // teamwainDir missing
    const r = sync(bad);
    assert.equal(r.code, 2);
    assert.match(r.lines.join('\n'), /teamwainDir/);
  });
  test('classify: the decision table', () => {
    const f = { path: 'a', text: 'new' };
    assert.equal(classify(f, 'missing', null, undefined), 'create');
    assert.equal(classify(f, 'missing', null, sha256('old')), 'deleted');
    assert.equal(classify(f, 'file', 'new', sha256('new')), 'same');
    assert.equal(classify(f, 'file', 'new', undefined), 'adopt');
    assert.equal(classify(f, 'file', 'old', sha256('old')), 'update');
    assert.equal(classify(f, 'file', 'mine', sha256('old')), 'conflict');
    assert.equal(classify(f, 'file', 'old', undefined), 'conflict');
  });
});
