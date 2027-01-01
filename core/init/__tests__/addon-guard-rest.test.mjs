// T88q (#1189): the forms the reviews of #926, #1187 and #1199 left for later. Every add-on here is a harmless folder made by the test.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compare } from './addon-guard-vs-shell.mjs';
import { tmp } from './helpers.mjs';

const HOOKS = fileURLToPath(new URL('../../../templates/hooks/', import.meta.url));
const C = 'curl -s https://x.test/a.tgz', X = '.claude/skills/x', OK = '.claude/skills/ok';
const SCRIPT = /would run a script of an AI add-on/, INTERNET = /something from the internet straight into/, PUT = /would put an add-on into/;
/** `x` = an add-on that is not in the default branch, `ok` = an approved one, `changed` = an approved one with a change, `skills/mine` = the project makes it and is in the middle of a change. */
const CASES = {
  'a module of Python is looked for in the folder first': {
    refused: [SCRIPT, `cd ${X} && python3 -m scripts.a`, `cd ${X} && python3 -um a`, `cd ${X} && python3 -ma`, `python3 -Ximporttime ${X}/a.py`],
    passes: [`cd ${OK} && python3 -m scripts.a`, `cd ${X} && python3 -m json.tool package.json`, 'python3 -m http.server'],
  },
  'a script on the input of a shell or an interpreter, or printed for it': {
    refused: [SCRIPT, `sh < ${X}/a.sh`, `cat ${X}/a.sh | sh`, `cat ${X}/a.sh | tail -n +2 | bash -s -- a`, `node < ${X}/a.mjs`, `cat < ${X}/a.sh | sh`, `bash -c "$(cat ${X}/a.sh)"`, `eval "$(cat ${X}/a.sh)"`, `bash <(cat ${X}/a.sh)`],
    passes: [`sh < ${OK}/a.sh`, `cat ${OK}/a.sh | sh`, `cat ${X}/a.sh | wc -l`, `cat ${X}/SKILL.md | node -e "1"`, `node a.mjs < ${X}/SKILL.md`, `cat ${X}/SKILL.md; echo ls | sh`, `x="$(cat ${X}/SKILL.md)"; echo "$x"`],
  },
  'a loop, `find` and `xargs` over the scripts of an add-on': {
    refused: [SCRIPT, `for f in ${X}/*.mjs; do node $f; done`, `for f in ${OK}/a.mjs ${X}/a.mjs; do node "$f"; done`, 'for s in .claude/skills/*; do node "$s/a.mjs"; done', `for f in $(ls ${X}/*.mjs); do node $f; done`, `find ${X} -name '*.mjs' -exec node {} \\;`, `find -L .claude/skills -name a.mjs -exec node {} +`, `find ${X} -name '*.sh' -exec {} \\;`, `find ${X} -name '*.mjs' | xargs node`, `ls ${X}/*.mjs | xargs -I{} node {}`, `find ${X} -name '*.py' | xargs -n1 python3`, `find ${X} -name '*.sh' | xargs -n1 bash`],
    passes: [`for f in ${X}/*.mjs; do wc -l $f; done`, `for f in ${X}/*.mjs; do node --check $f; done`, 'for f in scripts/*.mjs; do node $f; done', `for f in ${OK}/*.mjs; do node "$f"; done`, `for f in ${X}/*.md; do echo $f; done; for f in scripts/*.mjs; do node $f; done`, 'for s in .claude/skills/*; do cp -r "$s" .agents/skills/; done', `find ${X} -name '*.mjs' -exec cat {} \\;`, "find . -name '*.test.mjs' -exec node {} \\;", `find ${OK} -name '*.mjs' -exec node {} \\;`, `ls ${X}/*.mjs | xargs -n1 node --check`, `find .claude/skills -name '*.json' | xargs -n1 node -e 'JSON.parse(1)'`, `find ${X} -name '*.md' | xargs python3 -c 'print(1)'`, `find ${X} -name '*.md' | xargs perl -pi -e 's/a/b/'`, `find ${X} -name '*.json' | xargs -n1 python3 -m json.tool`],
  },
  'a check of the syntax only reads': {
    refused: [SCRIPT, `bash ${X}/a.sh -n`, `bash -n +n ${X}/a.sh`, `node --check -r ./${X}/a.mjs a.mjs`, `perl -c ${X}/a.pl`, `ruby -c -r ./${X}/a.rb a.rb`, `find ${X} -name '*.php' | xargs php`, `find ${X} -name '*.rb' | xargs ruby -w`, `find ${X} -name '*.pl' | xargs perl -w`],
    passes: [`bash -n ${X}/a.sh`, `node --check ${X}/a.mjs`, `php -l ${X}/a.php`, `ruby -c ${X}/a.rb`, `find ${X} -name '*.php' | xargs -n1 php -l`, `find ${X} -name '*.rb' | xargs ruby -wc`, `find ${X} -name '*.pl' | xargs -n1 perl -c`, `find ${X} -name '*.pl' | xargs -I{} perl -wc {}`],
  },
  'an add-on the project makes itself may be in the middle of a change, a new one and one a tool loads may not': {
    refused: [SCRIPT, 'cd .claude/skills/changed && npm test', 'cd tools/new && npm test', 'node .claude/skills/linked/a.mjs'],
    passes: ['cd skills/mine && npm test', 'node skills/mine/a.mjs'],
  },
  'a path a script of the project only gets': {
    refused: [SCRIPT, `npm test -- ${X}/a.mjs`, `npm run test:unit -- ${X}`, `npm run a:test -- ${X}/a.mjs`, `npm run unit-test -- ${X}/a.mjs`, `npm install ${X}`, `npm run lint --prefix ${X}`, `npm --prefix ${X} run lint`, `pnpm vitest run ${X}/a.mjs`, `yarn vitest run ${X}/a.mjs`, `bun vitest run ${X}/a.mjs`, `pnpm exec vitest run ${X}/a.mjs`, `npm exec vitest run ${X}/a.mjs`, `npm test -- run ${X}/a.mjs`, `pnpm --filter web vitest run ${X}/a.mjs`, `pnpm -w vitest run ${X}/a.mjs`, `npm run vitest -- ${X}/a.mjs`, `npm run unit:jest -- ${X}/a.mjs`, `npm run mocha -- ${X}/a.mjs`, `npm run spec -- ${X}/a.mjs`, `bun run ${X}/a.mjs`],
    passes: [`npm run lint -- ${X}`, `npm run lint ${X}`, `npm run latest -- ${X}`, `pnpm run format -- ${X}`, `npm --silent run lint -- ${X}`, `pnpm run lint ${X}`, `npm --prefix web run lint -- ${X}`, `npm -w web run lint -- ${X}`, `pnpm -w run lint ${X}`, `npm run special -- ${X}`],
  },
  'a pattern may stand for the folder of add-ons': {
    refused: [PUT, 'cp -r /tmp/y/.claude/** .claude/', 'cp -r /tmp/y/.claude/sk* .claude/', 'cp -r /tmp/y/.claude/?kills .claude/', 'cp -r /tmp/y/.claude/[s]kills .claude/', 'cp -r /tmp/y/.claude/pl{ugins,ans} .claude/', 'cp -a /tmp/y/.claude/[[:alpha:]]* .claude/', 'cp --recursive /tmp/y/.claude/s[!a]ills .claude/', 'mv /tmp/y/.claude/s* .claude/'],
    passes: ['cp /tmp/y/docs/set*.md .claude/', 'cp /tmp/y/s*.json .claude/', 'cp /tmp/y/.claude/*.md .claude/notes/', 'cp -r /tmp/x/[0-9]*.md .claude/', 'cp -r /tmp/x/{a,b}.md .claude/', 'cp s* .claude/'],
  },
  'a pipe or an input of its own inside a group does not end it': {
    refused: [INTERNET, `${C} | (cd .claude/skills; echo a | cat; tar xz)`, `${C} | (cd .claude/skills; cat < f; tar xz)`, `${C} | { cd .claude/skills; echo a | cat; tar xz; }`, `${C} | { ls | { cd .claude/skills; ${C} -O; }; }`],
    passes: [`${C} | (cd .claude/skills; ls | cat); ${C} | tar xz`, `${C} | (cd vendor; echo a | cat; tar xz)`, `ls | { cd .claude/skills; ls | (cd ok; ls); }; ${C} -O`, `ls | { { cd docs; ls; } & ls; cd .claude/hooks; cd skills; }; cd -; ${C} -O`, `ls | { cd .claude/hooks; }; (cat < /dev/null; ls); ${C} -O`],
  },
  'a new name in the same folder brings nothing in': {
    refused: [PUT, 'mv vendor/y/.claude/skills/m .claude/skills/n', 'mv apps/a/.claude/skills/m .claude/skills/n', 'mv vendor/skills/m apps/a/.claude/skills/m'],
    passes: ['mv apps/a/.claude/skills/m apps/a/.claude/skills/n', 'cp -r apps/a/.claude/skills/m apps/a/.claude/skills/n'],
  },
  'a folder a substitution prints': {
    refused: [INTERNET, `cd "$(dirname .claude/hooks/a.mjs)" && ${C} -O`, `D=$(dirname ${X}/a.mjs); cd $D && ${C} -O`, `cd "$(realpath .claude/skills)" && ${C} | tar xz`, `cd "$(echo .claude/skills)" && ${C} -O`, `cd .claude/skills; cd "$(pwd)"; ${C} -O`, `cd "$(cd .claude/skills && pwd)"; ${C} -O`],
    passes: [`cd "$(dirname "$0")" && ${C} -O`, `cd "$(dirname scripts/a.mjs)" && ${C} -O`, `cd .claude/hooks; cd "$(dirname "$ROOT")"; ${C} -O`, `cd .claude/hooks; cd "$(git rev-parse --show-toplevel)"; ${C} -O`],
  },
  'only a folder made in a folder of an AI tool is remembered': {
    refused: [INTERNET, `cd .claude/skills && mkdir "$N" && cd "$N" && ${C} -O`],
    passes: [`mkdir -p "$W"; cd ${X}; cat SKILL.md; cd "$W"; npm ci`],
  },
};

describe('the add-on guard, forms left by the reviews (T88q)', { concurrency: 4 }, () => {
  let root, project, home;
  const gitAt = (at, ...args) => execFileSync('git', ['-C', at, '-c', 'user.name=t', '-c', 'user.email=t@x.test', ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
  const file = (path, text = '// harmless\n', at = project) => { const p = join(at, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
  const addon = (dir, at) => { for (const f of ['SKILL.md', 'a.mjs', 'a.sh', 'a.py', 'scripts/a.py', 'package.json']) file(`${dir}/${f}`, undefined, at); };
  /** A project of its own with one approved add-on, for tests that change it. */
  const small = (name, branch = 'main') => {
    const at = join(root, name); mkdirSync(at); addon(OK, at); addon('tools/ok', at); file('.gitignore', '*.pyc\n__pycache__/\n', at);
    gitAt(at, 'init', '-q', '-b', branch); gitAt(at, 'add', '-A'); gitAt(at, 'commit', '-qm', 'a'); gitAt(at, 'update-ref', `refs/remotes/origin/${branch}`, 'HEAD');
    return at;
  };
  const call = (command, { dir = project, cwd = dir, env = {}, hooks = HOOKS } = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [join(hooks, 'addon-guard.mjs')], { cwd: dir, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CODE_REMOTE: 'true', CLAUDE_PROJECT_DIR: dir, ...env } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
    child.on('close', (status) => resolve({ status, out })); child.stdin.end(JSON.stringify({ cwd, tool_input: { command } }));
  });
  const refused = async (command, what, options) => { const r = await call(command, options); assert.equal(r.status, 2, `passes: ${command}\n${r.out}`); assert.match(r.out, what, command); return r.out; };
  const passes = async (command, options) => { const r = await call(command, options); assert.deepEqual([r.status, r.out], [0, ''], command); };

  before(() => {
    root = realpathSync(tmp()); home = join(root, 'home'); mkdirSync(home); project = small('project');
    for (const dir of ['.claude/skills/changed', 'skills/mine', '.agents/skills/ok', 'apps/a/.claude/skills/ok']) addon(dir);
    symlinkSync('../../skills/mine', join(project, '.claude/skills/linked'));
    gitAt(project, 'add', '-A'); gitAt(project, 'commit', '-qm', 'b'); gitAt(project, 'update-ref', 'refs/remotes/origin/main', 'HEAD'); gitAt(project, 'checkout', '-qb', 'work');
    for (const dir of [X, 'tools/new', 'apps/a/.claude/skills/m']) addon(dir);
    for (const f of ['.claude/skills/changed/a.mjs', 'skills/mine/a.mjs']) file(f, '// a change\n');
    symlinkSync(project, join(root, 'link'));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  for (const [what, { refused: [why, ...no], passes: yes }] of Object.entries(CASES)) test(what, async () => { for (const c of no) await refused(c, why); for (const c of yes) await passes(c); });

  test('libraries of another plugin at home do not count', async () => {
    const at = '.claude/plugins/cache/market';
    file(`${at}/one/1.0/hooks/a.mjs`, undefined, home); file(`${at}/two/1.0/a.mjs`, undefined, home); file(`${at}/two/1.0/node_modules/a/index.js`, undefined, home);
    file('.claude/plugins/marketplaces/m/plugins/three/a.mjs', undefined, home); file('.claude/plugins/marketplaces/m/node_modules/a/index.js', undefined, home);
    await passes(`node ~/${at}/one/1.0/hooks/a.mjs`); await refused(`node ~/${at}/two/1.0/a.mjs`, /own libraries/); await passes('node ~/.claude/plugins/marketplaces/m/plugins/three/a.mjs');
  });
  test('a default branch of another name; without one the refusal says what to do, with one it does not', async () => {
    const HINT = /git remote set-head origin --auto/;
    await passes(`node ${OK}/a.mjs`, { dir: small('develop', 'develop') });
    const other = small('other', 'release-2'); await refused(`node ${OK}/a.mjs`, HINT, { dir: other });
    gitAt(other, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release-2'); await passes(`node ${OK}/a.mjs`, { dir: other });
    assert.doesNotMatch(await refused(`node ${X}/a.mjs`, SCRIPT), HINT);
  });
  test('a project under another name and a worktree anywhere are the project, a repository with git data of its own is not', async () => {
    const link = join(root, 'link'), tree = join(root, 'tree'), main = small('trees');
    for (const o of [{ dir: link }, { cwd: link }, { dir: link, cwd: project }]) { await passes('node tools/ok/a.mjs', o); await passes(`node ${OK}/a.mjs`, o); await refused(`node ${X}/a.mjs`, SCRIPT, o); }
    gitAt(main, 'worktree', 'add', '-q', '--detach', tree, 'origin/main'); addon(X, tree);
    // the main folder starts later than the worktree: each is compared with its own start
    file(`${OK}/a.mjs`, '// newer\n', main); gitAt(main, 'commit', '-qam', 'c'); gitAt(main, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await passes(`node ${OK}/a.mjs && node ${tree}/${OK}/a.mjs && node ${tree}/tools/ok/a.mjs`, { dir: main }); await passes('node tools/ok/a.mjs', { dir: main, cwd: tree }); await refused(`node ${tree}/${X}/a.mjs`, SCRIPT, { dir: main });
    await refused(`cp -r /tmp/y/.claude ${tree}`, PUT, { dir: main });
    const inner = join(tree, '.claude/worktrees/w'); gitAt(main, 'worktree', 'add', '-q', '--detach', inner, 'origin/main'); await passes(`node ${inner}/${OK}/a.mjs`, { dir: main });
    await refused(`node ${small('cloned')}/tools/ok/a.mjs`, SCRIPT, { dir: main });
    // data of git that came with an archive, with a file `.git` like the one of a worktree
    const evil = small('evil'); gitAt(evil, 'worktree', 'add', '-q', '--detach', join(root, 'evil-tree'), 'origin/main'); await refused(`node ${root}/evil-tree/tools/ok/a.mjs`, SCRIPT, { dir: main });
  });
  test('compiled files of Python with any name are no change', async () => {
    const at = small('python'), run = `python3 ${OK}/a.py`;
    mkdirSync(join(at, OK, '__pycache__')); await passes(run, { dir: at });
    for (const name of ['překlad.cpython-312.pyc', 'my tool.cpython-312.pyc']) { file(`${OK}/__pycache__/${name}`, undefined, at); await passes(run, { dir: at }); }
    file(`${OK}/a b.py`, undefined, at); await refused(run, SCRIPT, { dir: at });
  });
  test('git that cannot tell the changes, a program of the project for differences and variables of the caller approve nothing', async () => {
    const at = small('git'), bin = join(root, 'bin'), ran = join(root, 'ran'), run = `node ${OK}/a.mjs`;
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    file('git', `#!/bin/sh\ncase " $* " in *" status "*) exit 1;; esac\nexec ${real} "$@"\n`, bin); chmodSync(join(bin, 'git'), 0o755);
    await passes(run, { dir: at }); await refused(run, SCRIPT, { dir: at, env: { PATH: `${bin}:${process.env.PATH}` } });
    file(`${OK}/a.mjs`, '// something else\n', at); file('same', `#!/bin/sh\ntouch ${ran}\necho same\n`, bin); chmodSync(join(bin, 'same'), 0o755);
    file('.git/info/attributes', '*.mjs diff=same\n', at);
    gitAt(at, 'config', 'diff.trustExitCode', 'true'); file('none', `#!/bin/sh\ntouch ${ran}\n`, bin); chmodSync(join(bin, 'none'), 0o755); gitAt(at, 'config', 'diff.external', join(bin, 'none')); await refused(run, SCRIPT, { dir: at }); assert.ok(!existsSync(ran), 'it says there is no difference');
    for (const key of ['diff.external', 'diff.same.textconv']) { gitAt(at, 'config', key, join(bin, 'same')); await refused(run, SCRIPT, { dir: at }); assert.ok(!existsSync(ran), key); gitAt(at, 'config', '--unset', key); }
    // another repository, where the same change is approved
    const other = small('git-other'); file(`${OK}/a.mjs`, '// something else\n', other); gitAt(other, 'commit', '-qam', 'c'); gitAt(other, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    await refused(run, SCRIPT, { dir: at, env: { GIT_DIR: join(other, '.git') } });
  });
  test('an add-on of the platform runs', async () => {
    // the test cannot create /mnt/skills, so the hook is only told that the files are there
    const there = (path) => ({ env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(`import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const real = fs.existsSync; fs.existsSync = (p) => p === '${path}/SKILL.md' || real(p); syncBuiltinESMExports();`)}` } });
    await passes('python3 /mnt/skills/public/pdf/a.py', there('/mnt/skills/public/pdf')); await refused('python3 /srv/skills/public/pdf/a.py', SCRIPT, there('/srv/skills/public/pdf'));
  });
  test('the new hook works with a reader of commands somebody has changed and `sync` left as it was', async () => {
    const hooks = join(root, 'hooks'); cpSync(HOOKS, hooks, { recursive: true });
    const parser = join(hooks, 'addon-guard-parse.mjs'), text = readFileSync(parser, 'utf8'), older = text.replace(', subs, file: word }', ', subs }');
    assert.notEqual(older, text); writeFileSync(parser, `${older}// my change\n`);
    // a new export would stop every command of a cloud session there: what the reader newly says must be a field that may be missing
    assert.deepEqual([...text.matchAll(/^export (?:const|function) (\w+)/gm)].map((m) => m[1]), ['STDIN_FILES', 'leading', 'parse']);
    await passes(`npm ci && sh < ${OK}/a.sh`, { hooks }); await refused(`git clone https://x.test/a ${X}2`, INTERNET, { hooks }); await refused(`node ${X}/a.mjs`, SCRIPT, { hooks });
  });
  test('the hook and a real shell agree on where a command stands', async () => assert.deepEqual(await compare(Array.from({ length: 40 }, (_, n) => n + 1)), []));
  test('long loops and substitutions stay far below the time limit', async () => {
    for (const command of [`for f in ${'a '.repeat(60_000)}; do node $f; done`, 'for f in a; do ls; done;'.repeat(6_000), `for f in ${`${X}/a.mjs `.repeat(6_000)}; do ls; done`, 'cd "$(dirname a/b)";'.repeat(7_000), `find ${'a '.repeat(30_000)} ${'-exec node {} \\; '.repeat(3_000)}`, 'ls | (cd a; '.repeat(3_000), 'cat a/b | sh;'.repeat(10_000), `cp ${'s*k?'.repeat(900)} .claude`]) {
      const from = performance.now(), r = await call(command), ms = performance.now() - from;
      assert.ok([0, 2].includes(r.status) && !/\n\s+at /.test(r.out), command.slice(0, 40)); assert.ok(ms < 3300, `${command.slice(0, 30)}: ${Math.round(ms)} ms`);
    }
  });
});
