// `teamwain init --server` renders the Dispatcher server templates into deploy/server/dispatcher/ of a temporary project; without `server` nothing changes.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const SERVER_DIR = 'deploy/server/dispatcher';

describe('init --server', () => {
  const dir = tmp();
  const r = initIn(dir, '--server');
  test('exit 0 and the files are created', () => {
    assert.equal(r.code, 0, r.lines.join('\n'));
    const server = tree(dir).filter((f) => f.startsWith(`${SERVER_DIR}/`));
    assert.ok(server.includes(`${SERVER_DIR}/install.sh`) && server.includes(`${SERVER_DIR}/teamwain-dispatch.service`) && server.includes(`${SERVER_DIR}/teamwain-recenzent-sign.socket`), server.join(', '));
    assert.equal(server.length, 14);
  });
  test('the written config carries only `server: {}` (the defaults stay in the schema)', () => assert.deepEqual(JSON.parse(read(dir, 'teamwain.config.json')).server, {}));
  test('scripts are executable, the repo and branch come from the config', () => {
    assert.ok(statSync(join(dir, SERVER_DIR, 'install.sh')).mode & 0o100);
    assert.match(read(dir, `${SERVER_DIR}/update.sh`), /https:\/\/github\.com\/acme\/demo\.git/);
    assert.match(read(dir, `${SERVER_DIR}/update.sh`), /refs\/heads\/main:refs\/remotes\/origin\/main/);
  });
  test('the files are in the manifest and `sync --check` is clean', () => {
    assert.match(read(dir, '.teamwain/manifest.json'), /deploy\/server\/dispatcher\/install\.sh/);
    const s = cli('sync', '--dir', dir, '--check');
    assert.equal(s.code, 0, s.lines.join('\n'));
  });
  test('a second init refuses to overwrite (nothing written)', () => assert.equal(initIn(dir, '--server').code, 1));
  test('invalid server value in the config → sync reports exit 2', () => {
    const d = tmp();
    assert.equal(initIn(d, '--server').code, 0);
    const bad = JSON.parse(read(d, 'teamwain.config.json')); bad.server = { user: 'Bad User' };
    // the schema validation of the config fails first (exit 2)
    return import('node:fs').then((fs) => { fs.writeFileSync(join(d, 'teamwain.config.json'), JSON.stringify(bad)); assert.equal(cli('sync', '--dir', d, '--check').code, 2); });
  });
});

describe('init without --server', () => {
  test('nothing of the server templates is rendered', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    assert.deepEqual(tree(dir).filter((f) => f.startsWith('deploy/server/')), []);
    assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).server, undefined);
  });
  test('--dry-run lists the server files without writing them', () => {
    const dir = tmp();
    const r = initIn(dir, '--server', '--dry-run');
    assert.equal(r.code, 0);
    assert.ok(r.lines.some((l) => l.includes(`${SERVER_DIR}/install.sh`)));
    assert.deepEqual(tree(dir), []);
  });
});
