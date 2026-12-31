// T79a (#734): the public text of the v0.4.0 release and the Worker instructions followed during it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hasUserSection } from '../plan.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const NOTES = 'docs/vydani/v0.4.0.md';

/** The "Pro uživatele" section alone: what the projects get from the release. */
const userSection = (text) => text.split(/^## Pro uživatele[ \t]*$/m)[1]?.split(/^## /m)[0] ?? '';

test('release notes: user section with the migration command, at most 12 lines', () => {
  const notes = read(NOTES);
  assert.ok(hasUserSection(notes));
  const section = userSection(notes).trim();
  assert.match(section, /teamwain migrate --apply/);
  assert.ok(section.split('\n').length <= 12);
});

test('release notes: the whole file is published, so it holds no maintainer instructions', () => {
  assert.doesNotMatch(read(NOTES), /Postup vydání|vlastník|owner/i);
});

test('release notes: the version of package.json is the one in the heading', () => {
  const { version } = JSON.parse(read('package.json'));
  // A later release has its own notes file; this one stays as written.
  if (!version.startsWith('0.4.')) return;
  assert.equal(/^# Teamwain v(\S+)/.exec(read(NOTES))?.[1], version);
});

test('worker/README.md names every variable and secret deploy-worker.yml reads', () => {
  const names = [...new Set([...read('.github', 'workflows', 'deploy-worker.yml').matchAll(/\b(?:vars|secrets)\.([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]))];
  assert.ok(names.length > 0);
  const readme = read('worker', 'README.md');
  assert.deepEqual(names.filter((n) => !new RegExp(`\\b${n}\\b`).test(readme)), []);
});
