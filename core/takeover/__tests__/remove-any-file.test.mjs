// T94p (#1000), review: no list of file names knows every tool, so the whole path of a hook in any text file except .md and .txt keeps the hook. Also other letter case, patterns and the bare name.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LANGUAGES, missingKeys, resetMissing, t } from '#core/i18n/index.mjs';
import { neededBy, namedIn } from '../references.mjs';
import { applyRemoval, removalPlan } from '../remove.mjs';
import { MAX_NAMED, removeLines } from '../remove-report.mjs';
import { RULE, SIMPLE, WORKFLOW, install, project, put, read, tree } from './remove-helpers.mjs';

const HOOK = '.claude/hooks/addon-guard.mjs';
const START = '.claude/hooks/session-start.sh';
const installed = () => { const d = project(SIMPLE); install(d, { sessions: 'claude-routines' }); assert.ok(existsSync(join(d, HOOK))); return d; };
const kept = (p, path) => p.keep.find((k) => k.path === path);
const why = (from, text, path = HOOK) => neededBy(from, text, [path], { runs: false }).get(path);

/** Removes and checks that the hook stays because of `path`, the rest goes and the file of the person is as it was. */
function holds(path, text, reason) {
  const d = installed();
  put(d, path, text);
  const p = applyRemoval(d);
  assert.deepEqual(kept(p, HOOK), { path: HOOK, why: reason, by: [path] });
  assert.ok(existsSync(join(d, HOOK)) && !existsSync(join(d, WORKFLOW)) && !existsSync(join(d, RULE)));
  assert.equal(read(d, path), text);
}

describe('the whole path in any text file', () => {
  for (const path of ['.lintstagedrc', 'turbo.json', 'composer.json', 'deno.json', '.mcp.json', 'Jenkinsfile', 'Procfile', 'GNUmakefile', 'src/A.svelte', 'src/a.astro', 'x.zsh', 'a.unknown', 'crontab']) {
    test(`${path}: the hook stays`, () => holds(path, `* * * * * node ${HOOK}\n`, 'maybe'));
  }

  test('a comment on a line of its own is a mention in code; in an unknown format nobody knows what a comment is', () => {
    assert.deepEqual([why('src/c.mjs', `// ${HOOK}\n`), why('Jenkinsfile', `// ${HOOK}\n`)], [undefined, 'maybe']);
  });

  test('a text for people, a binary file and a path of something that is not a script hold nothing', () => {
    assert.deepEqual([why('docs/a.md', `node ${HOOK}`), why('A.TXT', `node ${HOOK}`), why('a.bin', `\0${HOOK}`), why('turbo.json', RULE, RULE), why('turbo.json', '.claude/hooks')], Array(5).fill(undefined));
  });

  for (const path of ['.claude/commands/check.md', '.claude/skills/x/SKILL.md', '.codex/prompts/x.md', '.gemini/commands/x.toml', '.github/prompts/x.prompt.md', '.cursor/commands/x.md', '.windsurf/workflows/x.md', '.opencode/command/x.md', '.agents/skills/x/SKILL.md', 'app/.claude/commands/x.md']) {
    test(`a command of the AI starts it: ${path}`, () => holds(path, `* node ${HOOK}\n`, 'needed'));
  }
});

describe('less certain ways to start a script', () => {
  for (const [what, path, text] of [
    ['other letter case with the paths of Windows', 'x.ps1', 'node .Claude\\Hooks\\Addon-Guard.mjs\r\n'],
    ['other letter case in a file of any kind', 'Procfile', 'x: node .Claude/Hooks/addon-guard.mjs\n'],
    ['the folder in other letter case', 'x.sh', 'cp -r .Claude/Hooks dist\n'],
    ['a pattern over all folders', 'x.sh', 'node --check **/*.mjs\n'],
    ['a pattern with a choice', 'Jenkinsfile', "sh 'node --check **/*.{js,mjs}'\n"],
    ['a pattern with a choice in brackets', 'x.sh', 'node --check "./**/*.?(c|m)js"\n'],
    ['a pattern with a folder', 'x.sh', 'node --check **/hooks/*.mjs\n'],
    ['the bare name', 'x.sh', 'cd .claude; cd hooks; node addon-guard.mjs\n'],
    ['the bare name with ./', 'Procfile', 'x: sh -c "cd $H && node ./addon-guard.mjs"\n'],
  ]) test(`${what}: the hook stays`, () => holds(path, text, 'maybe'));

  for (const [path, text] of [
    ['.claude/hooks/mine.sh', 'node "$(dirname "$0")/addon-guard.mjs"\n'],
    ['.claude/hooks/mine.sh', 'node "$DIR/addon-guard.mjs"\n'],
    ['.claude/hooks/mine.sh', 'node "$DIR"/addon-guard.mjs\n'],
    ['.claude/hooks/mine.sh', 'node `dirname $0`/addon-guard.mjs\n'],
    ['.claude/hooks/mine.sh', 'node "$DIR/../addon-guard.mjs"\n'],
    ['x.sh', 'node "$ROOT/hooks/addon-guard.mjs"\n'],
    ['.claude/hooks/mine.mjs', "run(__dirname + '/addon-guard.mjs');\n"],
    ['.claude/hooks/mine.cjs', 'run(`node ${__dirname}/addon-guard.mjs`);\n'],
    ['.claude/hooks/mine.py', 'run(f"{here}/addon-guard.mjs")\n'],
    ['.claude/hooks/mine.py', 'run("%s/addon-guard.mjs" % here)\n'],
    ['.claude/hooks/mine.ps1', 'node "$PSScriptRoot\\addon-guard.mjs"\r\n'],
    ['.claude/hooks/mine.ps1', 'node "$env:DIR/addon-guard.mjs"\r\n'],
    ['.claude/hooks/mine.cmd', 'node "%DIR%\\addon-guard.mjs"\r\n'],
    ['Jenkinsfile', 'sh "node ${DIR}/addon-guard.mjs"\n'],
  ]) test(`the name behind an unknown folder, ${path}: ${text.trim()}`, () => holds(path, text, 'maybe'));

  test('the name behind an unknown folder: another script too', () => {
    const d = installed();
    put(d, '.claude/hooks/mine.sh', '. "${BASH_SOURCE%/*}/session-start.sh"\n');
    assert.deepEqual(kept(applyRemoval(d), START), { path: START, why: 'maybe', by: ['.claude/hooks/mine.sh'] });
  });

  test('a certain other folder is another file, also behind a variable', () => {
    for (const text of ['node other/addon-guard.mjs', 'node "$DIR/other/addon-guard.mjs"', 'node /usr/lib/addon-guard.mjs', 'node "$DIR/my-addon-guard.mjs"', 'node "$DIR/addon-guard.mjs.bak"']) {
      for (const from of ['.claude/hooks/mine.sh', '.claude/hooks/mine.mjs']) assert.equal(why(from, text), undefined, `${from}: ${text}`);
    }
  });

  for (const text of ['cp -r .claude/hooks/. /tmp/x', 'cp -r .claude/hooks/./ /tmp/x', 'cp -r ./.claude/./hooks /tmp/x', 'node --check .claude/hooks/./*.mjs', 'cp -r .claude/. /tmp/x']) {
    test(`the folder with a dot behind it: ${text}`, () => holds('x.sh', `${text}\n`, 'maybe'));
  }

  test('a dot in the path of the script changes nothing, a hidden file of the folder is another file', () => {
    assert.equal(why('x.sh', 'node .claude/hooks/./addon-guard.mjs'), 'sure');
    assert.equal(why('x.sh', 'cat .claude/hooks/.env'), undefined);
    assert.deepEqual(['cp -r deploy/. x', 'cat deploy/.env'].map((text) => why('x.sh', text, 'deploy/a.sh')), ['maybe', undefined]);
  });

  test('a pattern counts from the folder of its file', () => assert.equal(why('.claude/Procfile', 'ls hooks/**/*.mjs'), 'maybe'));

  test('other letter case is found also when nothing else of the text looks like a path of ours', () => assert.equal(why('x.sh', 'node .CLAUDE/HOOKS/ADDON-GUARD.MJS'), 'maybe'));

  test('another kind of file, a list of paths, all files, a comment and a damaged pattern hold nothing', () => {
    const none = ['ls **/*.ts', 'ls **/*.{ts,png}', "x({ files: ['**/*.mjs'] })", 'ls **/*', '/** text **/', 'ls src/**/*.mjs', 'ls **/*.{mjs'];
    for (const text of none) assert.equal(why('x.sh', text), undefined, text);
  });

  test('a part of a longer name, a name in another folder and the file beside a JavaScript file hold nothing', () => {
    for (const [from, text] of [['x.sh', 'node my-addon-guard.mjs addon-guard.mjs.bak lib/addon-guard.mjs'], ['src/a.mjs', "import './addon-guard.mjs'"]]) assert.equal(why(from, text), undefined, text);
  });
});

test('a clean installation goes whole, also beside files that name nothing of it', () => {
  const d = installed();
  put(d, 'turbo.json', '{"tasks":{"build":{"inputs":["src/**/*.ts"]}}}');
  const p = applyRemoval(d);
  assert.deepEqual([p.keep.filter((k) => k.why !== 'project'), p.mentions, p.manifest], [[], [], null]);
  assert.deepEqual(Object.keys(tree(d)).sort(), [...Object.keys(SIMPLE), 'turbo.json'].sort());
});

describe('the list of mentions', () => {
  test('has whole paths only, in any letter case, not a folder', () => {
    const d = installed();
    for (let i = 0; i < 30; i += 1) put(d, `src/${i}.sh`, 'ls .github/workflows .claude/rules/*.md\n');
    put(d, 'one.md', RULE);
    put(d, 'two.md', RULE.toUpperCase());
    assert.deepEqual(applyRemoval(d).mentions, ['one.md', 'two.md']);
    assert.deepEqual([namedIn('a.sh', 'ls .claude/hooks # addon-guard', [HOOK]), namedIn('a.md', 'see docs/how.md', ['docs/How.md'])], [[], ['docs/How.md']]);
  });

  test('a long one is cut and says how many there are; the plan has all', () => {
    const d = installed();
    const names = Array.from({ length: MAX_NAMED + 5 }, (_, i) => `n${String(i).padStart(2, '0')}`);
    for (const n of names) { put(d, `${n}.md`, RULE); put(d, `${n}.sh`, `node ${START}\n`); }
    const p = removalPlan(d);
    assert.deepEqual([p.mentions, kept(p, START).by], [names.map((n) => `${n}.md`), names.map((n) => `${n}.sh`)]);
    for (const lang of LANGUAGES) {
      resetMissing();
      const out = removeLines(p, lang).join('\n');
      assert.deepEqual(missingKeys(), []);
      for (const ext of ['md', 'sh']) {
        const some = t('takeover.remove.some', { files: names.slice(0, MAX_NAMED).map((n) => `${n}.${ext}`).join(', '), count: names.length }, lang);
        assert.ok(out.includes(some), `${some}\n${out}`);
        assert.ok(!out.includes(`${names[MAX_NAMED]}.${ext}`));
      }
      assert.doesNotMatch(out, /UTF-16/);
    }
    const short = removeLines({ ...p, mentions: p.mentions.slice(0, MAX_NAMED) }, 'en').join('\n');
    assert.ok(short.includes(t('takeover.remove.keep.mentions', { files: p.mentions.slice(0, MAX_NAMED).join(', ') }, 'en')));
  });
});
