// Parity port of upstream scripts/release/__tests__/actions-pinned.test.mjs @ f10df66 (AKCE-SHA-1 #2221), here over the workflows and actions teamwain ships:
// .github/workflows, actions/**, templates/**. Every `uses:` is local, a first-party teamwain reference (versioned by the project, see below) or pinned to a 40-hex commit.
// POUCENI(#2221): a moved tag runs foreign code on our runners; pin by SHA, keep the version as a comment.
// First-party exemption: `teamwain/teamwain/...@<ref>` is how a project consumes teamwain (`@v0` / the `__TEAMWAIN_REF__` placeholder that `teamwain init` fills in); pinning it is the project's decision.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const FIRST_PARTY = /^teamwain\/teamwain\//;

export const unpinned = (text) => [...text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n').matchAll(/(?<![\w-])uses:\s*['"]?([^\s'",}#]+)/g)]
  .map((m) => m[1]).filter((u) => !u.startsWith('./') && !FIRST_PARTY.test(u) && !/@[0-9a-f]{40}$/.test(u));
const walk = (d) => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.ya?ml$/.test(e.name) ? [join(d, e.name)] : [])) : []);

test('every third-party action in workflows, actions and templates is pinned to a full SHA', () => {
  const files = ['.github', 'actions', 'templates'].flatMap((d) => walk(join(ROOT, d))).map((f) => readFileSync(f, 'utf8'));
  assert.ok(files.join('\n').match(/(?<![\w-])uses:/g).length > 100, 'scan found too few uses:');
  assert.deepEqual(files.flatMap(unpinned), []);
});

test('self-test: mutations are reported, local / first-party / pinned are not', () => {
  for (const u of ['actions/checkout@v5', 'actions/cache@main', 'actions/checkout@93cb6efe']) assert.equal(unpinned(`  - uses: ${u}`).length, 1, u);
  assert.equal(unpinned('  - { uses: actions/checkout@v5 }').length, 1);
  assert.equal(unpinned('  # uses: actions/checkout@v5\n  - uses: ./local\n  - uses: a/b@' + 'a'.repeat(40) + ' # v1').length, 0);
  assert.equal(unpinned('  - uses: teamwain/teamwain/actions/setup@v0\n  - uses: teamwain/teamwain/.github/workflows/x.yml@__TEAMWAIN_REF__').length, 0);
  assert.equal(unpinned('  - uses: other/teamwain-lookalike/actions/setup@v0').length, 1);
});
