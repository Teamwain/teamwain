// T12a2 (issue #300): the starter ships the secret-scan check; what that means for installed projects (`sync`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256 } from '../manifest.mjs';
import { cli, initIn, read, tmp } from './helpers.mjs';

const FILES = ['deploy/local-checks.json', 'deploy/gate-risk.json'];
const without = (rel, text) => {
  const j = JSON.parse(text);
  if (rel.endsWith('local-checks.json')) j.checks = j.checks.filter((c) => c.name !== 'secret-scan');
  else delete j.areas.checks['secret-scan'];
  return `${JSON.stringify(j, null, 2)}\n`;
};
// A project installed before this change: the old starter content, recorded in the manifest.
function legacyProject({ edit = false } = {}) {
  const dir = tmp();
  initIn(dir);
  const mp = join(dir, '.teamwain/manifest.json');
  const m = JSON.parse(readFileSync(mp, 'utf8'));
  for (const f of FILES) {
    const old = without(f, read(dir, f));
    m.files[f].sha256 = sha256(old);
    writeFileSync(join(dir, f), edit ? `${old.trimEnd()}\n\n` : old);
  }
  writeFileSync(mp, JSON.stringify(m));
  return dir;
}

test('a new install has the secret-scan check and its gate-risk area', () => {
  const dir = tmp();
  initIn(dir);
  assert.ok(JSON.parse(read(dir, 'deploy/local-checks.json')).checks.some((c) => c.name === 'secret-scan' && c.secGate));
  assert.deepEqual(JSON.parse(read(dir, 'deploy/gate-risk.json')).areas.checks['secret-scan'], ['*']);
});

test('sync: an UNTOUCHED old starter is updated (the check arrives); an EDITED one is left alone, never a conflict', () => {
  const plain = legacyProject();
  const r1 = cli('sync', '--check', '--dir', plain);
  assert.equal(r1.code, 1);
  assert.deepEqual(r1.lines.filter((l) => l.startsWith('would update')).sort(), FILES.map((f) => `would update: ${f}`).sort());
  const edited = legacyProject({ edit: true });
  const r2 = cli('sync', '--check', '--dir', edited);
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.ok(!JSON.parse(read(edited, 'deploy/local-checks.json')).checks.some((c) => c.name === 'secret-scan'));
});
