// T9a (issue #233): the release plan checks the references and prints commands; it never pushes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { releasePlan, selfRefs, tagsOf } from '../plan.mjs';
import { repoOfRemote, stateOfRuns } from '../tag.mjs';
import { unpinText } from '../pin.mjs';
import { pushCommands } from '../publish-public.mjs';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const WF = { '.github/workflows/a.yml': 'jobs:\n  x:\n    steps:\n      - uses: acme/teamwain/actions/setup@v0\n      # - uses: acme/teamwain/actions/old@v9\n    uses: acme/teamwain/.github/workflows/b.yml@v0\n' };
const base = (o = {}) => ({ version: '0.1.0', notes: '## Pro uživatele\n- x', changelog: '# Changelog\n## 0.1.0\n### x\n', sha: SHA, files: WF, packageVersion: '0.1.0', main: { state: 'green' }, ...o });

test('tagsOf: X.Y.Z gives the full and the moving tag; anything else is null', () => {
  assert.deepEqual(tagsOf('0.1.0'), { tag: 'v0.1.0', major: 'v0' });
  assert.deepEqual(tagsOf('12.3.4'), { tag: 'v12.3.4', major: 'v12' });
  for (const v of ['v0.1.0', '0.1', '0.1.0-rc1', '', undefined]) assert.equal(tagsOf(v), null, String(v));
});

test('selfRefs reads uses: <owner>/teamwain/...@ref and ignores comments', () => {
  assert.deepEqual(selfRefs(WF), [{ file: '.github/workflows/a.yml', ref: 'v0' }, { file: '.github/workflows/a.yml', ref: 'v0' }]);
});

test('a consistent green release prints git tag / git push commands and nothing else', () => {
  const r = releasePlan(base());
  assert.equal(r.ok, true);
  assert.deepEqual(r.commands, ['git fetch origin main', `git tag -a v0.1.0 ${SHA} -m "teamwain 0.1.0"`, 'git push origin v0.1.0']);
  assert.ok(r.commands.every((c) => c.startsWith('git ')), 'only git commands');
});

/** T88a (#820): the commands that could move or delete an existing tag. A push may name only `main` (the snapshot branch) or a full tag, and only the branch may be forced. */
const tagMoves = (commands) => commands.filter((c) => {
  if (/\bgit tag\b/.test(c)) return !/^git tag -a v\d+\.\d+\.\d+ /.test(c);
  if (/\bgit push\b/.test(c)) return !/^git push (--force origin main|origin v\d+\.\d+\.\d+)$/.test(c);
  return /\b(DELETE|PATCH)\b|gh release (delete|edit)/.test(c);
});

test('T88a: no printed release command moves or deletes an existing tag (both scripts)', () => {
  const plan = releasePlan(base()).commands;
  const publish = pushCommands({ out: '/o', tag: 'v0.4.0', repo: 'o/r', notes: '/n.md', sbom: '/s.json' });
  assert.ok(plan.some((c) => c.startsWith('git push')) && publish.some((c) => c.startsWith('git push')), 'both lists push something');
  assert.deepEqual(tagMoves([...plan, ...publish]), []);
  assert.ok(![...plan, ...publish].some((c) => /\bv\d+(?![\d.])/.test(c)), 'no moving tag is named at all');
  const bad = ['git push --force origin v0', 'git push -f origin v0.4.0', 'git push origin +v0.4.0', 'git push origin :v0.4.0', 'git push --tags origin', 'git tag -f -a v0 abc -m "x"', 'git tag -d v0.4.0', 'gh release delete v0.4.0'];
  assert.deepEqual(tagMoves(bad), bad, 'the check itself catches every form');
});

test('every problem blocks the commands', () => {
  const cases = {
    'a wrong moving ref': base({ files: { 'x.yml': '      - uses: acme/teamwain/actions/setup@v1\n' } }),
    'package.json differs from the release': base({ packageVersion: '0.2.0' }),
    'no references at all': base({ files: {} }),
    'main is red': base({ main: { state: 'red', detail: 'failure' } }),
    'main cannot be verified': base({ main: { state: 'unknown', detail: 'gh api failed' } }),
    'the tag already exists': base({ existingTags: ['v0.1.0'] }),
    'no commit': base({ sha: undefined }),
    'bad version': base({ version: 'v0.1' }),
    'the changelog does not name the version': base({ changelog: '## 0.1.01\n## 0.0.9\n### 0.1.0\n' }),
    'no changelog at all': base({ changelog: undefined }),
    'entries are still under Unreleased': base({ changelog: '## Unreleased\n### y\n## 0.1.0 (1 May 2026)\n### x\n' }),
  };
  for (const [name, input] of Object.entries(cases)) {
    const r = releasePlan(input);
    assert.equal(r.ok, false, name);
    assert.deepEqual(r.commands, [], name);
    assert.ok(r.lines.some((l) => l.startsWith('✗')), name);
  }
});

test('T221: the plan says what is wrong with the changelog, and the committed one names every version from 0.8.0 down', () => {
  const said = (changelog) => releasePlan(base({ changelog })).lines.filter((l) => l.includes('CHANGELOG.md'));
  assert.deepEqual(said('## [0.1.0] - 1 May 2026\n'), ['✓ CHANGELOG.md says what 0.1.0 brings']);
  assert.match(said('## Unreleased\n').join('\n'), /^✗ .*no heading `## 0\.1\.0`.*\n✗ .*move its entries under `## 0\.1\.0`$/);
  const own = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
  assert.deepEqual([...own.matchAll(/^## (\d\S*)/gm)].map((m) => m[1]).slice(-5), ['0.8.0', '0.7.2', '0.7.1', '0.5.0', '0.4.0']);
});

test('the plan is localized (cs) through t()', () => assert.match(releasePlan(base({ lang: 'cs' })).lines[0], /^Plán vydání Teamwain v0\.1\.0/));

test('stateOfRuns: only finished successful runs are green; failures are red; the rest is unknown', () => {
  assert.equal(stateOfRuns(['success', 'skipped']).state, 'green');
  assert.equal(stateOfRuns(['success', 'failure']).state, 'red');
  assert.equal(stateOfRuns(['success', 'pending']).state, 'unknown');
  assert.equal(stateOfRuns([]).state, 'unknown');
});

test('repoOfRemote: https and ssh remotes', () => {
  assert.equal(repoOfRemote('https://github.com/acme/teamwain.git'), 'acme/teamwain');
  assert.equal(repoOfRemote('git@github.com:acme/teamwain.git'), 'acme/teamwain');
  assert.equal(repoOfRemote('https://example.com/x/y'), null);
});

test('the real repository: the references of teamwain itself and the default ref of generated workflows are the same release (v0 / v0.1.0)', async () => {
  const { readdirSync } = await import('node:fs');
  const root = new URL('../../../', import.meta.url);
  const files = Object.fromEntries(readdirSync(new URL('.github/workflows/', root)).filter((f) => f.endsWith('.yml')).map((f) => [f, readFileSync(new URL(`.github/workflows/${f}`, root), 'utf8')]));
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  // T24a (#565): the public snapshot has every self reference pinned to the full tag (scripts/release/pin.mjs); the development tree has none pinned. Never a mix.
  const { tag, major } = tagsOf(version);
  const refs = selfRefs(files).map((x) => x.ref);
  assert.ok(refs.every((x) => x === major) || refs.every((x) => x === tag), `self references mix ${[...new Set(refs)].join(', ')}`);
  const plain = Object.fromEntries(Object.entries(files).map(([f, t]) => [f, unpinText(t, version)]));
  const r = releasePlan({ version, sha: SHA, files: plain, packageVersion: version, main: { state: 'green' }, notes: '## For users\n- x', changelog: `## ${version}` });
  assert.equal(r.ok, true, r.lines.join('\n'));
});
