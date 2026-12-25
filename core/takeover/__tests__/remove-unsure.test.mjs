// T94p (#1000): the removal admits what it does not understand and never deletes a hook something in the project may start. Every case was a hook deleted without a word.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing, t } from '#core/i18n/index.mjs';
import { MANIFEST_FILE } from '#core/init/manifest.mjs';
import { MAX_FILE_BYTES } from '#core/security/secrets.mjs';
import { neededBy } from '../references.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { removeLines } from '../remove-report.mjs';
import { RULE, SIMPLE, WORKFLOW, install, project, put, read, tree } from './remove-helpers.mjs';

const HOOK = '.claude/hooks/addon-guard.mjs';
const HOOKS = [HOOK, '.claude/hooks/addon-guard-parse.mjs', '.claude/hooks/connector-guard.mjs'];
const installed = () => { const d = project(SIMPLE); install(d, { sessions: 'claude-routines' }); assert.ok(HOOKS.every((h) => existsSync(join(d, h)))); return d; };
const kept = (p, path) => p.keep.find((k) => k.path === path);
const link = (d, path, to) => { mkdirSync(dirname(join(d, path)), { recursive: true }); symlinkSync(to, join(d, path)); };

/** The plan and the removal agree; the file of the person is as it was. */
function removed(d, mine) {
  const before = mine && read(d, mine);
  const plan = removalPlan(d);
  const p = applyRemoval(d);
  assert.deepEqual([p.keep, p.unread, p.complete], [plan.keep, plan.unread, plan.complete]);
  if (mine) assert.equal(read(d, mine), before, 'a file of the person is never rewritten');
  return p;
}

describe('a file of the project that starts the hook holds it', () => {
  const CASES = [
    ['a path of Windows in the settings of the AI', '.claude/settings.local.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node .claude\\hooks\\addon-guard.mjs' }] }] } }), 'needed'],
    ['a git hook without an extension', '.githooks/pre-commit', 'node .claude/hooks/addon-guard.mjs\n', 'needed'],
    ['a script known by its first line only', 'tools/check', '#!/bin/sh\nnode .claude/hooks/addon-guard.mjs\n', 'needed'],
    ['PowerShell', 'x.ps1', 'node "$PSScriptRoot\\.claude\\hooks\\addon-guard.mjs"\r\n', 'needed'],
    ['.cmd with the folder of the script', 'x.cmd', '@node "%~dp0.claude\\hooks\\addon-guard.mjs"\r\n', 'needed'],
    ['.bat', 'tools/x.bat', 'node ..\\.claude\\hooks\\addon-guard.mjs\r\n', 'needed'],
    ['.vue', 'src/App.vue', "<script>\nimport '../.claude/hooks/addon-guard.mjs';\n</script>", 'needed'],
    ['.html', 'index2.html', '<script src=".claude/hooks/addon-guard.mjs"></script>', 'needed'],
    ['an import without the extension', 'src/a.ts', "import '../.claude/hooks/addon-guard';", 'maybe'],
    ['a path put together by join', 'src/b.mjs', "run(join('.claude', 'hooks', 'addon-guard.mjs'));", 'maybe'],
    ['a pattern in the folder', '.github/workflows/mine.yml', 'jobs:\n  a:\n    steps:\n      - run: node --check .claude/hooks/*.mjs\n', 'maybe'],
    ['the whole folder', 'copy.sh', 'cp -r .claude/hooks dist\n', 'maybe'],
    ['the folder from beside it', '.claude/tools/copy.sh', 'cp -r ../hooks dist\n', 'maybe'],
    ['a name put into the folder', 'src/c.mjs', 'run(`.claude/hooks/${name}`);', 'maybe'],
    ['the parts of the folder', 'src/d.mjs', "run(join(root, '.claude', 'hooks', name));", 'maybe'],
  ];
  for (const [what, path, text, why] of CASES) {
    test(what, () => {
      const d = installed();
      put(d, path, text);
      const p = removed(d, path);
      assert.deepEqual(kept(p, HOOK), { path: HOOK, why, by: [path] });
      assert.ok(HOOKS.slice(0, 2).every((h) => existsSync(join(d, h))), 'also what the hook itself loads');
      assert.deepEqual([p.manifest, p.unread, p.complete], ['left', [], true]);
      assert.ok(!existsSync(join(d, WORKFLOW)) && !existsSync(join(d, RULE)), 'the rest goes');
    });
  }

  test('join: the whole path counts, not only a folder with a dot in its name', () => {
    assert.deepEqual([...neededBy('src/a.mjs', "run(join('tools', 'x.mjs'));", ['tools/x.mjs', 'tools/y.mjs'], { runs: false })], [['tools/x.mjs', 'maybe']]);
  });

  test('one other file of the folder, a longer name of it and a plain word hold nothing', () => {
    const d = installed();
    put(d, 'a.sh', 'node .claude/hooks/mine.mjs\ncp -r my.claude/hooks .claude/hooks-old hooks deploy dist\n');
    const p = removed(d, 'a.sh');
    assert.deepEqual([HOOKS.map((h) => kept(p, h)), p.manifest], [HOOKS.map(() => undefined), null]);
  });

  test('a mention of a folder holds scripts only: workflows and rules go and nothing is named', () => {
    const d = installed();
    put(d, 'a.sh', 'cat .github/workflows/*.yml .claude/rules/*.md\n');
    const p = removed(d, 'a.sh');
    assert.ok(p.remove.includes(WORKFLOW) && p.remove.includes(RULE) && p.remove.includes(HOOK));
    assert.deepEqual(p.mentions, []);
  });
});

describe('what could not be read is named and the scripts stay', () => {
  const CALL = 'node .claude/hooks/addon-guard.mjs\n';
  const CASES = [
    ['over the limit', 'big.sh', (d) => put(d, 'big.sh', CALL + '#'.repeat(MAX_FILE_BYTES))],
    ['UTF-16', 'x.ps1', (d) => writeFileSync(join(d, 'x.ps1'), Buffer.from(`\uFEFF${CALL}`, 'utf16le'))],
    ['UTF-16 without a mark', 'x.cmd', (d) => writeFileSync(join(d, 'x.cmd'), Buffer.from(CALL, 'utf16le'))],
    ['UTF-16 without an extension', 'run', (d) => writeFileSync(join(d, 'run'), Buffer.from(`\uFEFF${CALL}`, 'utf16le'))],
    ['a link out of the project', 'x.sh', (d) => link(d, 'x.sh', join(project({ 'x.sh': CALL }), 'x.sh'))],
    ['a link to a folder out of the project', 'tools', (d) => link(d, 'tools', project({ 'x.sh': CALL }))],
    ['a link that leads nowhere', '.githooks/pre-commit', (d) => link(d, '.githooks/pre-commit', 'none')],
    ['a link into a folder that is not gone through', 'y.sh', (d) => { put(d, 'node_modules/y/y.sh', CALL); link(d, 'y.sh', 'node_modules/y/y.sh'); }],
  ];
  const SETTINGS = ['turbo.json', 'composer.json', 'deno.json', 'deno.jsonc', '.mcp.json', '.lintstagedrc', 'any.json', 'apps/a/turbo.json', 'apps/a/.mcp.json', 'apps/a/.lintstagedrc', 'apps/a/.lintstagedrc.json', 'apps/a/my.config.json'];
  for (const path of SETTINGS) {
    CASES.push([`settings over the limit: ${path}`, path, (d) => put(d, path, CALL + ' '.repeat(MAX_FILE_BYTES))]);
    CASES.push([`settings in UTF-16: ${path}`, path, (d) => writeFileSync(join(d, path), Buffer.from(`\uFEFF${CALL}`, 'utf16le'))]);
    CASES.push([`settings with a zero byte: ${path}`, path, (d) => put(d, path, `${CALL}\0`)]);
  }
  for (const [what, path, make] of CASES) {
    test(what, () => {
      const d = installed();
      mkdirSync(dirname(join(d, path)), { recursive: true });
      make(d);
      const p = removed(d);
      assert.deepEqual([p.unread, p.complete, p.manifest], [[path], true, 'left']);
      for (const h of HOOKS) { assert.ok(existsSync(join(d, h)), h); assert.ok(['unsure', 'needed'].includes(kept(p, h).why), h); }
      assert.deepEqual(kept(p, HOOK), { path: HOOK, why: 'unsure' });
      assert.ok(!existsSync(join(d, WORKFLOW)), 'the rest goes');
    });
  }

  test('scripts that stay only because of it keep the list of files: the next run must still know them', () => {
    const d = installed();
    for (const h of HOOKS.slice(0, 2)) rmSync(join(d, h));
    for (const e of readdirSync(join(d, '.teamwain/blocks'), { withFileTypes: true })) if (e.isDirectory()) rmSync(join(d, '.teamwain/blocks', e.name, 'files'), { recursive: true, force: true }); // their files load each other, like the two hooks: they would stay as `needed`
    put(d, 'x.sh', '\0');
    const p = removed(d);
    assert.deepEqual([[...new Set(p.keep.filter((k) => k.why !== 'project').map((k) => k.why))], p.manifest], [['unsure'], 'left']);
  });

  test('a project that is not gone through whole', () => {
    const d = installed();
    put(d, `${'a/'.repeat(18)}x.sh`, CALL);
    const p = removed(d);
    assert.deepEqual([p.complete, p.unread, kept(p, HOOK).why, p.manifest], [false, [], 'unsure', 'left']);
    assert.ok(existsSync(join(d, HOOK)));
  });

  test('pictures, programs, large data and links inside the project are no reason: everything goes', () => {
    const d = installed();
    writeFileSync(join(d, 'a.png'), Buffer.from([0x89, 0x50, 0, 0, 1]));
    writeFileSync(join(d, 'program'), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0, 0]));
    for (const path of ['data.csv', 'data/large.json', 'src/data/products.json', 'package-lock.json', '.eslintcache']) put(d, path, 'x'.repeat(MAX_FILE_BYTES + 1));
    for (const path of ['.DS_Store', 'src/.DS_Store', '.coverage', 'data/binary.json']) put(d, path, '\0');
    put(d, 'src/a.sh', 'ls\n');
    link(d, 'a.sh', 'src/a.sh');
    link(d, 'sources', 'src');
    link(d, '.venv', project({ 'bin/x.sh': 'ls' }));
    const p = removed(d);
    assert.deepEqual([p.unread, p.manifest, HOOKS.filter((h) => existsSync(join(d, h)))], [[], null, []]);
  });

  test('a link to the hook needs it, a link to its folder may', () => {
    const d = installed();
    link(d, 'guard', HOOK);
    assert.deepEqual(kept(removalPlan(d), HOOK), { path: HOOK, why: 'needed', by: ['guard'] });
    const other = installed();
    link(other, 'hooks', '.claude/hooks');
    assert.deepEqual(kept(removed(other), HOOK), { path: HOOK, why: 'maybe', by: ['hooks'] });
  });
});

describe('a mention', () => {
  test('is looked for in every text file of the project; it is only named', () => {
    const d = installed();
    const mine = { 'docs/how.md': `see ${HOOK}`, 'notes.txt': '.claude\\hooks\\addon-guard.mjs', 'turbo.json': `{"x":"${RULE}"}`, 'src/c.mjs': `// ${HOOK}\n`, 'other.md': 'nothing' };
    for (const [path, text] of Object.entries(mine)) put(d, path, text);
    const p = removed(d);
    assert.deepEqual([p.mentions, p.keep.filter((k) => k.why !== 'project'), p.manifest], [['docs/how.md', 'notes.txt', 'src/c.mjs', 'turbo.json'], [], null]);
    for (const [path, text] of Object.entries(mine)) assert.equal(read(d, path), text);
  });

  test('the list of files of Teamwain that stays is not one', () => {
    const d = installed();
    put(d, RULE, 'mine');
    const p = removed(d);
    assert.equal(p.manifest, 'left');
    assert.ok(!p.mentions.includes(MANIFEST_FILE));
  });

  for (const [what, path, text] of [
    ['paths-ignore', '.github/workflows/mine.yml', `on:\n  push:\n    paths-ignore:\n      - 'docs/**'\n      - '${HOOK}'\njobs: {}\n`],
    ['paths-ignore in one line', '.github/workflows/mine.yml', `on:\n  push:\n    paths-ignore: ['${HOOK}']\n`],
    ['ignores', 'eslint.config.mjs', `export default [{ ignores: ['dist', '${HOOK}'] }];`],
    ['a permission of the AI', '.claude/settings.local.json', JSON.stringify({ permissions: { deny: [`Edit(${HOOK})`] } })],
    ['a comment behind the code', 'a.sh', `ls # like ${HOOK}\n`],
    ['a comment behind the code in JavaScript', 'a.mjs', `run(); // like ${HOOK}\n`],
    ['a comment of a page', 'a.html', `<p><!-- ${HOOK} --></p>`],
    ['a comment of .cmd', 'a.cmd', `rem ${HOOK}\r\n`],
  ]) test(`${what}: the hook stays and the report says "may need", not "would stop working"`, () => {
    const d = installed();
    put(d, path, text);
    assert.deepEqual(kept(removed(d, path), HOOK), { path: HOOK, why: 'maybe', by: [path] });
  });

  test('a command behind a list of paths is still certain', () => {
    const d = installed();
    put(d, '.github/workflows/mine.yml', `on:\n  push:\n    paths:\n      - '${HOOK}'\njobs:\n  a:\n    steps:\n      - run: node ${HOOK} # check\n`);
    assert.equal(kept(removed(d), HOOK).why, 'needed');
  });
});

test('the report says each of it in every language', () => {
  const d = installed();
  put(d, 'a.sh', `node ${HOOK}\n`);
  put(d, 'b.sh', `ls # ${HOOK}\n`);
  writeFileSync(join(d, 'x.ps1'), Buffer.from('\uFEFFls', 'utf16le'));
  put(d, `${'a/'.repeat(18)}x.sh`, '');
  const p = removalPlan(d);
  assert.deepEqual(kept(p, HOOK), { path: HOOK, why: 'needed', by: ['a.sh'], maybeBy: ['b.sh'] });
  const unsure = p.keep.filter((k) => k.why === 'unsure').map((k) => k.path).join(', ');
  assert.ok(unsure);
  for (const lang of LANGUAGES) {
    resetMissing();
    const out = removeLines(p, lang);
    assert.deepEqual(missingKeys(), []);
    const T = (key, vars) => `- ${t(`takeover.remove.${key}`, vars, lang)}`;
    for (const line of [T('keep.needed', { by: 'a.sh', files: HOOK }), T('keep.maybe', { by: 'b.sh', files: HOOK }), T('keep.unsure', { files: unsure }), T('unread.files', { files: 'x.ps1' }), T('unread.incomplete')]) assert.ok(out.includes(line), `${line}\n${out.join('\n')}`);
  }
  const clean = removeLines(removalPlan(installed()), 'en').join('\n');
  assert.ok(!clean.includes(t('takeover.remove.unreadHeading', {}, 'en')));
  assert.ok(Object.keys(tree(d)).length);
});
