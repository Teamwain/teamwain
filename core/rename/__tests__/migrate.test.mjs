// T63b+c (#607): `teamwain migrate` on a fixture project (temp dir, no git, no network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { planMigration, runMigrate, manualCommands } from '../migrate.mjs';
import { oldRepoPins } from '../lib-names.mjs';
import { run } from '#bin/teamwain.mjs';

const FIXTURE = {
  'tovarna.config.json': '{ "tovarnaDir": ".tovarna/pin", "names": { "environment": "tovarna-workflows" } }\n',
  'tovarna.slop.json': '{}\n',
  '.github/workflows/tovarna-captain.yml': 'jobs:\n  c:\n    uses: moodal-sro/tovarna/.github/workflows/tovarna-captain.yml@v0.4.0\n    with: { workflows-environment: tovarna-workflows, profile: ${{ vars.TOVARNA_PROFILE }} }\n    secrets: { token: ${{ secrets.TOVARNA_UNDO_TOKEN }} }\n',
  '.github/workflows/ci.yml': 'on: push\njobs:\n  t:\n    if: contains(github.event.issue.labels.*.name, \'tovarna:idea\')\n    env: { TOVARNA_PROJECT_ROOT: . }\n',
  '.tovarna/state/control.json': '{}\n',
  'deploy/local-checks.json': '{ "argv": ["node", "{TOVARNA}/core/x.mjs"] }\n',
  'src/app.js': '// my own code mentions tovarna\n',
  'README.md': 'My app.\n',
};

const make = () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-'));
  for (const [p, s] of Object.entries(FIXTURE)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); }
  return root;
};

test('plan: moves, owned rewrites, manual GitHub steps, own code only reported', () => {
  const root = make();
  try {
    const plan = planMigration(root);
    assert.deepEqual(plan.moves.map((m) => m.to).sort(), ['.github/workflows/teamwain-captain.yml', '.teamwain/state/control.json', 'teamwain.config.json', 'teamwain.slop.json']);
    assert.deepEqual(plan.edits.map((e) => e.path).sort(), ['.github/workflows/ci.yml', '.github/workflows/teamwain-captain.yml', 'deploy/local-checks.json', 'teamwain.config.json']);
    assert.deepEqual(plan.manual, { variables: ['TOVARNA_PROFILE'], secrets: ['TOVARNA_UNDO_TOKEN'], environments: ['tovarna-workflows'], labels: ['tovarna:idea'], updateFirst: [] });
    assert.deepEqual(plan.leftovers, ['src/app.js']);
    const cmds = manualCommands(plan.manual).join('\n');
    assert.match(cmds, /gh label edit "tovarna:idea" --name "teamwain:idea"/);
    assert.match(cmds, /gh variable set TEAMWAIN_PROFILE --body "\$\(gh variable get TOVARNA_PROFILE\)" && gh variable delete TOVARNA_PROFILE/);
    assert.match(cmds, /gh secret set TEAMWAIN_UNDO_TOKEN/);
    assert.match(cmds, /environment tovarna-workflows → teamwain-workflows/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('dry run (default) writes nothing; --apply writes; a second run has nothing left', async () => {
  const root = make();
  try {
    const dry = await run(['migrate', '--dir', root]);
    assert.equal(dry.code, 0);
    assert.match(dry.lines[0], /--dry-run/);
    assert.ok(existsSync(join(root, 'tovarna.config.json')) && !existsSync(join(root, 'teamwain.config.json')));
    assert.equal(runMigrate({ dir: root, apply: true }).code, 0);
    assert.ok(!existsSync(join(root, 'tovarna.config.json')));
    assert.equal(readFileSync(join(root, 'teamwain.config.json'), 'utf8'), '{ "teamwainDir": ".teamwain/pin", "names": { "environment": "teamwain-workflows" } }\n');
    const wf = readFileSync(join(root, '.github/workflows/teamwain-captain.yml'), 'utf8');
    assert.match(wf, /uses: teamwain\/teamwain\/\.github\/workflows\/teamwain-lib-captain\.yml@v0\.4\.0/); // T63e: the library workflow is teamwain-lib-*
    assert.match(wf, /vars\.TEAMWAIN_PROFILE/);
    assert.match(readFileSync(join(root, 'deploy/local-checks.json'), 'utf8'), /\{TEAMWAIN\}/);
    assert.equal(readFileSync(join(root, 'src/app.js'), 'utf8'), FIXTURE['src/app.js'], 'own code is never rewritten');
    const again = planMigration(root);
    assert.deepEqual([again.moves.length, again.edits.length], [0, 0]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a target that exists already = exit 2, nothing written', () => {
  const root = make();
  try {
    writeFileSync(join(root, 'teamwain.config.json'), '{}\n');
    const r = runMigrate({ dir: root, apply: true });
    assert.equal(r.code, 2);
    assert.match(r.lines[0], /target exists already: teamwain\.config\.json/);
    assert.ok(existsSync(join(root, 'tovarna.config.json')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('bad usage = exit 2', async () => {
  assert.equal((await run(['migrate', '--nope'])).code, 2);
});

// T63e (#622): a project that is already on teamwain-* (v0.4.0-pre, `aif`, `tovarna-e2e`) only needs its `uses:` pointed at the teamwain-lib-* library workflows.
test('T63e: a project already on teamwain-* gets its library references repointed, its own files stay', async () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-lib-'));
  const put = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); };
  try {
    put('.github/workflows/teamwain-captain.yml', 'jobs:\n  c:\n    uses: teamwain/teamwain/.github/workflows/teamwain-captain.yml@v0.4.0-pre\n  w:\n    uses: teamwain/teamwain/.github/workflows/teamwain-window.yml@v0.4.0-pre\n');
    put('.github/workflows/ci.yml', 'on: push\njobs:\n  t:\n    uses: other/repo/.github/workflows/teamwain-other.yml@v1\n');
    put('teamwain.config.json', '{}\n');
    const dry = planMigration(root);
    assert.deepEqual(dry.moves, [], 'no file is renamed');
    assert.deepEqual(dry.edits.map((e) => e.path), ['.github/workflows/teamwain-captain.yml']);
    assert.equal(runMigrate({ dir: root, apply: true }).code, 0);
    const wf = readFileSync(join(root, '.github/workflows/teamwain-captain.yml'), 'utf8');
    assert.match(wf, /workflows\/teamwain-lib-captain\.yml@v0\.4\.0-pre/);
    assert.match(wf, /workflows\/teamwain-lib-window\.yml@v0\.4\.0-pre/);
    assert.match(readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8'), /teamwain-other\.yml@v1/, 'an unknown name is left alone');
    const again = planMigration(root);
    assert.deepEqual([again.moves.length, again.edits.length], [0, 0], 'a second run has nothing left');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// T63e review (#622): an exact tag older than LIB_NAMES_SINCE has no teamwain-lib-* file: migrate keeps the name there and says so.
test('T63e: a pin to an exact tag older than v0.4.0 keeps the old name and is listed with what to do first; a SHA keeps the name too; branch / newer / later major tag are renamed', () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-pins-'));
  const u = (x, ref) => `    uses: teamwain/teamwain/.github/workflows/teamwain-${x}.yml@${ref}\n`;
  try {
    mkdirSync(join(root, '.github/workflows'), { recursive: true });
    writeFileSync(join(root, '.github/workflows/teamwain-captain.yml'), `jobs:\n  a:\n${u('captain', 'v0.3.2')}  b:\n${u('window', 'main')}  c:\n${u('hotfix', 'a'.repeat(40))}  d:\n${u('help', 'v0.4.0')}  e:\n${u('undo', 'v1')}`);
    writeFileSync(join(root, 'teamwain.config.json'), '{}\n');
    const plan = planMigration(root);
    const after = plan.edits.find((e) => e.path.endsWith('teamwain-captain.yml')).after;
    assert.match(after, /teamwain-captain\.yml@v0\.3\.2/, 'old tag: name kept');
    assert.match(after, /teamwain-hotfix\.yml@a{40}/, 'SHA: name kept');
    for (const x of ['window', 'help', 'undo']) assert.match(after, new RegExp(`teamwain-lib-${x}\\.yml@`), x);
    assert.deepEqual(plan.manual.updateFirst, ['a'.repeat(40), 'v0.3.2'].sort());
    assert.match(manualCommands(plan.manual).join('\n'), /the SHA a{40} .*first change @a{40} to @v0\.4\.0.*then run `teamwain migrate --apply` again/);
    assert.match(manualCommands(plan.manual).join('\n'), /first change @v0\.3\.2 to @v0\.4\.0.*then run `teamwain migrate --apply` again/);
    // only old tags: nothing to rewrite, still reported
    writeFileSync(join(root, '.github/workflows/teamwain-captain.yml'), `jobs:\n  a:\n${u('captain', 'v0.3.2')}`);
    const only = planMigration(root);
    assert.deepEqual(only.edits, []);
    assert.deepEqual(only.manual.updateFirst, ['v0.3.2']);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// T63e review round 2 (#622): a quoted `uses:` is renamed too.
test('T63e: a quoted uses: reference is repointed (any owner/repo)', async () => {
  const { renameLibUses } = await import('../lib-names.mjs');
  assert.equal(renameLibUses('uses: "o/r/.github/workflows/teamwain-captain.yml@main"'), 'uses: "o/r/.github/workflows/teamwain-lib-captain.yml@main"');
  assert.equal(renameLibUses("uses: 'o/r/.github/workflows/teamwain-captain.yml@v1'"), "uses: 'o/r/.github/workflows/teamwain-lib-captain.yml@v1'");
});

// T88g (#835): `v0` stays on 0.3.2 (T88a), which has no teamwain-lib-* files, so the rename would break the project.
test('T88g: migrate --apply keeps the name at @v0 and says what to do first; after the pin is @v0.4.0 it renames', () => {
  const root = mkdtempSync(join(tmpdir(), 'teamwain-migrate-v0-'));
  const file = join(root, '.github/workflows/teamwain-captain.yml');
  const wf = (ref) => `jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/teamwain-captain.yml@${ref}\n`;
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(join(root, 'teamwain.config.json'), '{}\n');
    writeFileSync(file, wf('v0'));
    const r = runMigrate({ dir: root, apply: true });
    assert.equal(r.code, 0);
    assert.equal(readFileSync(file, 'utf8'), wf('v0'));
    assert.match(r.lines.join('\n'), /first change @v0 to @v0\.4\.0 .*then run `teamwain migrate --apply` again/);
    writeFileSync(file, wf('v0.4.0'));
    assert.doesNotMatch(runMigrate({ dir: root, apply: true }).lines.join('\n'), /first change/);
    assert.match(readFileSync(file, 'utf8'), /teamwain-lib-captain\.yml@v0\.4\.0/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

// #835: releases up to 0.3.2 read only the old names, so a project pinned to one of them must not be renamed before its pin changes.
for (const ref of ['v0', 'v0.3.2', 'b'.repeat(40)]) {
  test(`a project with the old name pinned to @${ref.slice(0, 8)}: --apply writes nothing and says what to do first; after @v0.4.0 it migrates`, () => {
    const root = make();
    const wf = join(root, '.github/workflows/tovarna-captain.yml');
    const pinned = FIXTURE['.github/workflows/tovarna-captain.yml'].replace('@v0.4.0', `@${ref}`);
    try {
      writeFileSync(wf, pinned);
      const dry = runMigrate({ dir: root });
      assert.equal(dry.code, 0);
      assert.match(dry.lines.slice(0, 2).join('\n'), new RegExp(`will not run yet[\\s\\S]*first change @${ref} to @v0\\.4\\.0`));
      const r = runMigrate({ dir: root, apply: true });
      assert.equal(r.code, 2);
      assert.match(r.lines.join('\n'), new RegExp(`nothing written[\\s\\S]*first change @${ref} to @v0\\.4\\.0[\\s\\S]*tovarna-captain\\.yml`));
      assert.equal(readFileSync(wf, 'utf8'), pinned);
      assert.ok(existsSync(join(root, 'tovarna.config.json')) && !existsSync(join(root, 'teamwain.config.json')));
      writeFileSync(wf, FIXTURE['.github/workflows/tovarna-captain.yml']);
      assert.equal(runMigrate({ dir: root, apply: true }).code, 0);
      assert.ok(existsSync(join(root, 'teamwain.config.json')));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
}

test('oldRepoPins: also an old file name under another repository name; new names, new releases, branches and prose are not pins', () => {
  assert.deepEqual(oldRepoPins('uses: "teamwain/teamwain/.github/workflows/tovarna-ci.yml@v0"\nuses: o/tovarna/actions/x@v0.3.2 # note'), ['v0', 'v0.3.2']);
  assert.deepEqual(oldRepoPins('uses: teamwain/teamwain/.github/workflows/teamwain-lib-ci.yml@v0\nuses: o/tovarna/actions/x@v0.4.0\nuses: o/tovarna/actions/x@main\nsee o/tovarna/actions/x@v0'), []);
});
