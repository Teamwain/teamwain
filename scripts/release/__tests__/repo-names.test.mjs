// T28f (#470), T63a (#605): the public repositories live in the Teamwain organization (teamwain/teamwain, teamwain/teamwain-start). The old names must not come back: `moodal-sro/tovarna*`, `moodal-sro.github.io` (`github.com/sponsors/moodal-sro` stays) and the personal ones:
// outside the exceptions below, `FilHerCZ/tovarna` may appear only as the development repo (`-dev`) or the private scratch repo of the live test (`-e2e`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { DEV_REPO, PUBLIC_REPO, TEMPLATE_REPO } from '../repos.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..', '..');
/** Historical records (the temporary exception for docs/zacatecnik.md ended with #471) and the migration table core/rename/. */
export const EXCEPTIONS = [/^import\//, /^docs\/rozhodnuti\//, /^docs\/archiv\/T24-audit-b\.md$/, /^docs\/plan\.md$/, /^CHANGELOG/i, /^release-notes/i, /^scripts\/release\/__tests__\/repo-names\.test\.mjs$/,
  /^core\/rename\//]; // T63b+c (#607): the rename table and `teamwain migrate` must name the old repositories to rewrite them
export const OLD_NAME = /FilHerCZ\/tovarna(?!-dev(?![\w-])|-e2e(?![\w-]))|filhercz\.github\.io\/tovarna|moodal-sro(?:\\?\/tovarna|\.github\.io)/i;

/** Places (`file:line`) where the old name appears outside the exceptions. */
export function oldNameHits(lines, exceptions = EXCEPTIONS) {
  return lines.filter((l) => { const [file] = l.split(':'); return !exceptions.some((re) => re.test(file)) && OLD_NAME.test(l.slice(file.length)); }).map((l) => l.split(':').slice(0, 2).join(':'));
}

const tracked = () => execFileSync('git', ['grep', '-n', '-I', '-i', '-E', 'filhercz/tovarna|filhercz\\.github\\.io/tovarna|moodal-sro(\\\\)?/tovarna|moodal-sro\\.github\\.io'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);

test('the old personal names of the public repositories appear nowhere outside the exceptions', () => {
  assert.deepEqual(oldNameHits(tracked()), []);
});

test('mutation: the guard catches an old name and lets -dev, -e2e and the exceptions through', () => {
  assert.deepEqual(oldNameHits(['a.yml:3:  uses: FilHerCZ/tovarna/actions/setup@v0']), ['a.yml:3']);
  assert.deepEqual(oldNameHits(['a.md:1:FilHerCZ/tovarna-start']), ['a.md:1']);
  assert.deepEqual(oldNameHits(['a.md:1:https://filhercz.github.io/tovarna/']), ['a.md:1']);
  assert.deepEqual(oldNameHits(['a.yml:3:  uses: moodal-sro/tovarna/actions/setup@v0']), ['a.yml:3']);
  assert.deepEqual(oldNameHits(['a.js:3:/moodal-sro\\/tovarna-start/']), ['a.js:3']);
  assert.deepEqual(oldNameHits(['a.md:1:https://moodal-sro.github.io/tovarna/wizard/']), ['a.md:1']);
  assert.deepEqual(oldNameHits(['a.html:1:https://github.com/sponsors/moodal-sro']), []);
  assert.deepEqual(oldNameHits(['a.md:1:FilHerCZ/tovarna-dev and FilHerCZ/tovarna-e2e']), []);
  assert.deepEqual(oldNameHits(['docs/rozhodnuti/x.md:1:FilHerCZ/tovarna']), []);
  assert.deepEqual(oldNameHits(['core/rename/map.mjs:1:moodal-sro/tovarna', 'core/renamed.mjs:1:moodal-sro/tovarna']), ['core/renamed.mjs:1']);
});

test('one source of the release repositories: the Teamwain organization owns the public and the template repo, the development repo is not one of them', () => {
  assert.equal(PUBLIC_REPO, 'teamwain/teamwain');
  assert.equal(TEMPLATE_REPO, 'teamwain/teamwain-start');
  assert.match(DEV_REPO, /^FilHerCZ\/tovarna-dev$/);
});
