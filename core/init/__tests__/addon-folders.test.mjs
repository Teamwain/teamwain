// T88n (#1186): an add-on from the internet does not get into the folders of the AI tools and its scripts do not run. Every add-on here is a harmless folder made by the test.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { AI_TOOL_DIRS } from '#core/risk/risk.mjs';
import { tmp } from './helpers.mjs';

const HOOKS = new URL('../../../templates/hooks/', import.meta.url).pathname;
const { TOOL_DIRS } = await import(join(HOOKS, 'addon-guard-folders.mjs'));
const U = 'https://x.test/a.git', C = 'curl -fsSL https://x.test/a.tgz';
const DOWNLOAD = [
  // loops, and a folder made a moment ago (#1189): a variable alone may be a name right here
  'cd .claude/skills/x && for f in SKILL.md run.sh; do curl -fsSL https://x.test/raw/$f -o "$f"; done', 'cd .claude/skills/x; for f in a b; do wget -O $f https://x.test/$f; done', 'cd .claude/skills/x; for f in a b; do curl -s https://x.test/$f > $f; done', 'cd .claude/skills/x; for f in a b; do curl -s https://x.test/$f | tee "$f"; done', 'cd .claude/skills && for u in a b; do git clone https://x.test/$u "$u"; done', 'cd .claude/skills && mkdir -p "$NAME" && cd "$NAME" && curl -LO https://x.test/a',
  `git clone ${U} .claude/skills/x`, `git clone --depth 1 ${U} ./.claude/skills/x`, `git clone ${U} ~/.claude/skills/x`, `git clone ${U} "$HOME/.agents/skills/x"`, `git -C .claude/skills clone ${U}`, `git clone git@x.test:a/b.git .cursor/skills/b`, `git clone ${U} .CLAUDE/Skills/x`, `git clone ${U} .claude`, `git clone ${U} .github/skills/x`, `git clone ${U} apps/shop/.claude/skills/x`, `git clone ${U} "$(git rev-parse --show-toplevel)/.claude/skills/x"`,
  `cd .claude/skills && git clone ${U}`, `(cd .claude; (cd skills; git clone ${U}))`, `(cd .claude/skills; { git clone ${U}; })`, `(cd /tmp; ls); (cd .claude/skills; git clone ${U})`, `{ cd .claude/skills; }; git clone ${U}`, `cd .claude/skills; cd /tmp & git clone ${U}`, `cd .claude/skills; (ls & cd /tmp & ls); git clone ${U}`, `ls & cd .claude/skills; git clone ${U}`, `D=.claude/skills; D=/tmp & git clone ${U} $D/x`, `cd .claude/skills; (cd /tmp & git clone ${U})`, `cd .claude/skills\ncd /tmp && ls &\ngit clone ${U}`, `cd .claude/skills; (cd /tmp; ls); git clone ${U}`, `cd .claude/skills; cd ..; cd -; git clone ${U}`, `mkdir -p .claude/skills && cd .claude && cd skills && git clone ${U} x`, `mkdir -p .claude/skills/x && cd $_ && ${C} -O`, `pushd .agents/skills; git clone ${U}`, `(cd .claude/skills; git clone ${U})`, `D=.claude/skills/x; git clone ${U} $D`, `export D=~/.claude; git clone ${U} "\${D}/skills/x"`, `S=.claude; D=$S/skills; git clone ${U} $D/x`, `bash -c 'cd .claude/skills && git clone ${U}'`, `cd .claude && curl -o $PWD/skills/x/a https://x.test`, `cd .claude; bash -c 'cd skills; git clone ${U}'`, `D=.claude/skills; x=$(git clone ${U} $D/x)`,
  `git submodule add ${U} .claude/skills/x`, `git subtree add --prefix=.claude/skills/x ${U} main --squash`, `git subtree pull --prefix .claude/skills/x ${U} main`, `git -c a.b=c clone ${U} .claude/skills/x`,
  `${C} -o .claude/skills/x/SKILL.md`, `curl -sSLo .claude/skills/x/SKILL.md https://x.test`, `curl --output=.claude/skills/x/SKILL.md https://x.test`, `curl --output-dir .claude/skills/x -O https://x.test/a`, `cd .claude/skills/x && curl -LO https://x.test/a.mjs`, `${C} > .claude/skills/x/a.mjs`, `${C} >> .claude/settings.json`, `${C} -o .claude/hooks/a.mjs`, `${C} -o .claude/commands/a.md`, `${C} -o .gemini/extensions/x/a.json`, `${C} -o ~/.codex/config.toml`,
  `wget -P .claude/skills/x https://x.test/a`, `wget -O .claude/skills/x/SKILL.md https://x.test`, `cd .claude/skills && wget https://x.test/a`, `wget -q --directory-prefix=.claude/skills https://x.test`,
  `${C} | tar xz -C .claude/skills`, `${C} | tar -xzf - --directory=.claude/skills/x`, `cd .claude/skills && ${C} | tar xz`, `mkdir -p .claude/skills/x && ${C} | tar xz -C $_ --strip-components=1`, `${C} | (cd .claude/skills && tar xz)`, `${C} | { D=.claude/skills; tar xz -C $D; }`, `${C} | tee .claude/skills/x/SKILL.md`, `${C} | jq -r .content | base64 -d > .claude/skills/x/SKILL.md`, `echo "$(${C})" > .claude/skills/x/SKILL.md`, `${C} | dd of=.claude/skills/x/a`,
  'gh repo clone a/b .claude/skills/b', 'cd .claude/skills && gh repo clone a/b', 'gh release download v1 -R a/b -D .claude/skills/b', 'npx degit a/b .claude/skills/b', 'npx -y giget gh:a/b .claude/skills/b', 'svn export https://x.test/a .claude/skills/a',
];
const COPY = [
  'cd .claude/skills && for s in a b; do cp -r /tmp/repo/skills/$s $s; done', 'cd .claude/skills; for s in a b; do mv "/tmp/repo/$s" "$s"; done', 'cd .claude/skills && for z in a b; do unzip /tmp/$z.zip -d $z; done', 'cd .claude/skills; mkdir "$N"; cd "$N"; tar xzf /tmp/a.tgz',
  'cp -r /tmp/x .claude/skills/', 'cp -r /tmp/x .claude/skills/x', 'mv /tmp/x .claude/skills/x', 'cp -rt .claude/skills /tmp/x', 'cp --target-directory=.claude/skills /tmp/x', 'rsync -a /tmp/x/ .claude/skills/x/', 'cp -r /tmp/skills .claude/', 'cp -r /tmp/x/.claude .', 'cp -r /tmp/x/.claude ~', 'cp -r /tmp/x/.claude apps/shop/', 'cp -r ../x/skills/* .claude/skills/', 'cp -r vendor/new .claude/skills/', 'cp /tmp/x/SKILL.md ~/.claude/skills/x/SKILL.md',
  'tar xzf /tmp/x.tgz -C .claude/skills', 'unzip -q /tmp/x.zip -d .claude/skills/x', 'cd .claude/skills && unzip /tmp/x.zip', 'cd .claude/skills; tar -xf /tmp/x.tar', '7z x /tmp/x.7z -o.claude/skills/x', 'cd .claude/skills && cpio -i < /tmp/x.cpio', 'cp -r ~/.claude/skills/pdf .claude/skills/', 'find /tmp/x -maxdepth 0 -exec cp -r {} .claude/skills/ \\;',
  // the review of #1187: a repository cloned into the project, the whole content of the folder, a group behind a pipe
  `git clone ${U} vendor/y && cp -r vendor/y/.claude/skills/z .claude/skills/`, `git clone ${U} y && mv y/.claude/skills/* .claude/skills/`, `git clone ${U} /tmp/y && cp -r /tmp/y/.claude/* .claude/`, 'cp -r /tmp/y/.claude/{skills,agents} .claude/', 'unzip /tmp/a.zip -d .claude', 'tar xzf /tmp/a.tgz -C .claude', 'cp -r /tmp/y/.claude/* ~/.claude/', '(cd /tmp/y; cp -r .claude/* "$OLDPWD/.claude/")', 'cp -r /tmp/y/.claude "$(git rev-parse --show-toplevel)"', 'cp -r /tmp/y/.claude "$ROOT/"', 'T=$(mktemp -d); cp -r $T/.claude .', 'cp -r /tmp/y/.claude "$(mktemp -d -p .)"', 'cp -r /tmp/y/.claude "$(mktemp -d --tmpdir=.)"', 'T=$(mktemp -d); cp -r $T/x .claude/skills/',
];
/** `new` = an add-on that is not in the default branch, `changed` = one that differs, `libs` = one with ignored node_modules, `ok` = one a person let through. */
const RUN = [
  'cd .claude/skills/new && for s in *.mjs; do node "$s"; done', 'cd .claude/skills/new/scripts; for s in *.sh; do bash $s; done',
  'node .claude/skills/new/scripts/doctor.mjs', 'node ./.claude/skills/new/scripts/doctor.mjs --fix', 'cd .claude/skills/new && node scripts/doctor.mjs', 'cd .claude/skills/new; bash scripts/a.sh', 'bash .claude/skills/new/scripts/a.sh', '.claude/skills/new/scripts/a.sh', 'cd .claude/skills/new/scripts && ./a.sh', 'source .claude/skills/new/scripts/a.sh', 'python3 .claude/skills/new/scripts/a.py', 'node --import ./.claude/skills/new/scripts/doctor.mjs x.mjs', 'node -r ./.claude/skills/new/scripts/doctor.mjs x.js', 'npx tsx .claude/skills/new/scripts/a.ts', 'uv run .claude/skills/new/scripts/a.py', 'deno run -A .claude/skills/new/scripts/a.ts',
  'cd .claude/skills/new && npm install', 'npm --prefix .claude/skills/new install', 'cd .claude/skills/new && npm run setup', 'make -C .claude/skills/new', 'cd .claude/skills/new && make', 'cd .claude/skills/new && yarn', 'npm --prefix=.claude/skills/new install', 'pip install -r .claude/skills/new/requirements.txt', 'npm ci && node "$(git rev-parse --show-toplevel)/.claude/skills/new/scripts/doctor.mjs"', 'node "$CLAUDE_PROJECT_DIR/.claude/skills/new/scripts/doctor.mjs"', 'timeout 60 node .claude/skills/new/scripts/doctor.mjs', "bash -c 'node .claude/skills/new/scripts/doctor.mjs'", 'find . -name a -exec node .claude/skills/new/scripts/doctor.mjs {} \\;',
  '(cd /tmp && ls); node .claude/skills/new/scripts/doctor.mjs', 'cd .claude/skills/new; (cd /tmp; ls); node scripts/doctor.mjs', 'cd .claude/skills/new; cd /tmp; cd -; node scripts/doctor.mjs', 'cd /tmp; cd "$(git rev-parse --show-toplevel)"; node .claude/skills/new/scripts/doctor.mjs', 'cd /tmp & node .claude/skills/new/scripts/doctor.mjs', 'pushd .claude/skills/new; pushd /tmp; popd; node scripts/doctor.mjs', '(cd .claude/skills/new; (cd scripts; node doctor.mjs))',
  'node .claude/skills/changed/scripts/doctor.mjs', 'node .claude/skills/libs/scripts/doctor.mjs', 'node .claude/skills/missing/scripts/doctor.mjs', 'node tools/new/scripts/doctor.mjs', 'node short.mjs', 'cp -r .claude/skills/new /srv/x; node .claude/skills/new/scripts/doctor.mjs',
];
const FINE = [
  'for f in a.md b.md; do curl -fsSL https://x.test/$f -o "$f"; done', 'cd docs && for f in a b; do cp "$f" "$f.bak"; done', 'cd .claude/skills/ok/scripts && for s in *.mjs; do node "$s"; done', 'cd .claude/skills/ok; for f in *.md; do cat "$f"; done', 'cd .claude/skills && ls && cd "$ROOT" && for f in a b; do curl -LO https://x.test/$f; done', 'mkdir -p "$OUT" && cd "$OUT" && curl -LO https://x.test/a', 'cd .claude/skills; B=$(mktemp -d); cp -r ok "$B"', 'for s in .claude/skills/*; do cp -r "$s" /tmp/backup/; done',
  'ls .claude/skills', 'cat .claude/skills/new/SKILL.md', 'grep -rn runInThisContext .claude/skills', 'find .claude/skills -name "*.mjs"', 'rm -rf .claude/skills/new', 'git add .claude/skills/ok && git status', 'git diff -- .claude/skills', 'git checkout origin/main -- .claude/skills', 'git log -- .claude/skills/ok', 'cd .claude/skills && ls && cat ok/SKILL.md', 'node core/security/bin/ai-addon-guard.mjs --print .claude/skills/ok', 'wc -l .claude/skills/new/scripts/*.mjs', 'cd .claude/skills/new && git log -1',
  // what a person let through runs, and may move
  'node .claude/skills/ok/scripts/doctor.mjs', 'cd .claude/skills/ok && node scripts/doctor.mjs', 'bash .claude/skills/ok/scripts/a.sh', '.claude/skills/ok/scripts/a.sh', 'node tools/ok/scripts/doctor.mjs', 'mv .claude/skills/ok .claude/skills/better', 'cp -r .claude/skills/ok .agents/skills/ok', 'cp -r tools/ok .claude/skills/', 'cp -r shared/* .codex/skills/',
  // hooks and routines of the project are no add-ons
  'node .claude/hooks/a.mjs', 'bash .claude/hooks/session-start.sh', 'cp docs/a.md .claude/routines/a.md', 'cp -r .claude /tmp/backup', 'cp -r .claude ~/backup', 'tar czf /tmp/x.tgz .claude/skills', 'tar -czf /tmp/x.tgz -C .claude skills', 'unzip -l /tmp/x.zip', 'cp .claude/skills/new/SKILL.md /tmp/',
  // reading from the internet, or saving elsewhere
  'curl -s https://raw.x.test/a/main/.claude/skills/x/SKILL.md', 'curl -s https://x.test/.claude/skills/x -o /tmp/a', 'curl -s https://x.test | tee /tmp/a', `git clone ${U}`, `git clone ${U} /tmp/x`, 'git clone https://x.test/a/.claude/skills /tmp/x', 'curl -s https://x.test -o .claude/notes/a.json', 'curl -s https://x.test -d @.claude/skills/ok/SKILL.md', 'wget -qO- https://x.test', 'gh api repos/a/b/contents/.claude/skills/x/SKILL.md', 'gh release download v1 -D dist', `${C} | tar xz -C vendor`, `cd /tmp && git clone ${U} x && cd x && npm ci`, 'git submodule update --init', 'git submodule update --init .claude/skills/ok', 'cd .claude/skills && unzip -l /tmp/x.zip', 'mv .claude/skills/new .claude/skills/newer', 'git fetch origin main', 'cd .claude/skills; cd ../..; curl -LO https://x.test/a', 'bash -c "cd .claude/skills"; curl -LO https://x.test/a', '(D=.claude/skills); git clone https://x.test/a $E/x', `bash -c 'D=.claude/skills'; git clone ${U} $D/x`, 'git clone https://x.test/a.git "skills-docs"', 'mkdir -p src/skills && cp -r /tmp/x src/skills/', 'cp -r a.claude/skills/x /tmp/y', 'curl -s https://x.test > my.claude/skills', 'echo "# note" > .claude/skills/new/SKILL.md', 'cat > .claude/settings.json <<EOF\n{}\nEOF',
  'npm ci', 'npm test -- .claude', 'npx tsx scripts/a.ts', 'node a.mjs', './run.sh', 'make', 'pip install -r requirements.txt', 'python3 -c "print(1)"', 'node -e "1"', 'git archive origin/main | tar x -C /tmp/y', 'cd -; ls', `${C} | (cd .claude/skills && ls); ${C} | tar xz`, `${C} | (D=.claude/skills; ls); ${C} | tar xz -C $D/x`, 'cd; ls', 'A=$A$A; A=$A$A; echo $A',
  // where the shell stands after a bracket, `cd -`, `$OLDPWD` and `popd`; a backup of the whole folder out of the project
  `(cd .claude/hooks && node --test); git clone ${U} /tmp/x`, '(cd .claude/skills/ok && ls); cp /tmp/a.json data/', '(cd .claude/skills/new && cat SKILL.md); npm test', '(cd .claude; (cd skills/new; ls); (cd hooks; ls)); curl -LO https://x.test/a', `(cd /tmp; (cd ~/.claude/skills; ls); git clone ${U})`, '(cd /tmp; ls); (cd .claude/skills; ls); curl -LO https://x.test/a', '(pushd .claude/skills; ls); popd; curl -LO https://x.test/a', '(D=.claude/skills; (D=$D/x; ls)); curl -s https://x.test -o $D/a',
  'cd .claude/hooks && ls && cd - && curl -LO https://x.test/a', 'cd .claude/hooks; ls; cd "$OLDPWD"; curl -LO https://x.test/a', 'pushd .claude/hooks; ls; popd; curl -LO https://x.test/a', 'pushd .claude; pushd skills; popd; popd; curl -LO https://x.test/a',
  // back in the project, or in a folder only the shell knows; a part in the background has a shell of its own
  `cd .claude/hooks && node --test; cd "$(git rev-parse --show-toplevel)" && git clone ${U} /tmp/x`, 'cd .claude/skills/new; ls; cd "$(git rev-parse --show-toplevel)" && npm test', 'cd .claude/hooks; ls; cd "$ROOT"; curl -LO https://x.test/a', 'cd .claude/hooks; cd $(mktemp -d); curl -LO https://x.test/a', 'cd .claude/hooks & curl -LO https://x.test/a', 'cd .claude/hooks && ls & curl -LO https://x.test/a', '(ls; cd .claude/hooks & ls); curl -LO https://x.test/a', '(cd .claude/hooks; ls) & (cd .claude/skills; ls) & curl -LO https://x.test/a',
  'B=$(mktemp -d); cp -r .claude $B/', 'B=$(mktemp -d /tmp/b.XXXX); cp -r ~/.claude "$B"', 'cp -r .claude "$(mktemp -d)"', 'cp -r .claude/* "$BACKUP/.claude/"', 'cp -r .claude $BACKUP', 'B=$(mktemp -d); cp -r .claude/* $B/.claude/', 'cd "$(mktemp -d)" && unzip /tmp/x.zip',
  'cp -r .claude/* /tmp/backup/.claude/', 'mkdir -p ~/backup/.claude && cp -r .claude/* ~/backup/.claude/', 'cp -r .claude/{skills,hooks} /tmp/backup/.claude', '__proto__=a; constructor=b; echo $__proto__ $toString',
];

describe('add-on folders (T88n)', () => {
  let root, project, home;
  const git = (...args) => execFileSync('git', ['-C', project, '-c', 'user.name=t', '-c', 'user.email=t@x.test', ...args], { stdio: ['ignore', 'pipe', 'ignore'] });
  const file = (path, text = '// harmless\n', mode = 0o644, at = project) => { const p = join(at, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text, { mode }); };
  const addon = (dir, at) => { for (const f of ['SKILL.md', 'scripts/doctor.mjs', 'scripts/a.py', 'scripts/a.ts', 'requirements.txt', 'package.json']) file(`${dir}/${f}`, undefined, 0o644, at); file(`${dir}/scripts/a.sh`, '#!/bin/sh\n', 0o755, at); };
  const call = (command, { remote = 'true', cwd = project, dir = project } = {}) => spawnSync('node', [join(HOOKS, 'addon-guard.mjs')], { input: JSON.stringify({ cwd, tool_input: { command } }), encoding: 'utf8', cwd: project, env: { PATH: process.env.PATH, HOME: home, CLAUDE_CODE_REMOTE: remote, CLAUDE_PROJECT_DIR: dir } });
  const refused = (command, what, options) => { const r = call(command, options); assert.equal(r.status, 2, `${command}\n${r.stderr}`); assert.match(r.stderr, what, command); };
  const passes = (command, options) => { const r = call(command, options); assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''], command); };

  before(() => {
    root = realpathSync(tmp()); project = join(root, 'project'); home = join(root, 'home'); mkdirSync(project); mkdirSync(home);
    file('README.md'); file('.gitignore', 'node_modules/\n');
    for (const name of ['ok', 'changed', 'libs']) addon(`.claude/skills/${name}`);
    addon('tools/ok'); addon('shared/ok');
    git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'a'); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); git('checkout', '-qb', 'work');
    addon('.claude/skills/new'); addon('tools/new'); git('add', '-A'); git('commit', '-qm', 'the AI committed a new add-on');
    file('.claude/skills/changed/scripts/doctor.mjs', '// something else\n');
    file('.claude/skills/libs/node_modules/a/index.js');
    file('src/a.mjs'); file('x.mjs'); symlinkSync('.claude/skills/new/scripts/doctor.mjs', join(project, 'short.mjs'));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test('the hook knows every folder of the AI tools', () => assert.deepEqual(AI_TOOL_DIRS.filter((d) => d !== '.github/skills' && !TOOL_DIRS.includes(d)), []));
  test('nothing from the internet goes straight into a folder of an AI tool', () => { for (const command of DOWNLOAD) refused(command, /would put something from the internet straight into a folder of an AI tool\. Do not look/); });
  test('no add-on is copied, linked or unpacked there', () => {
    const beside = '/tmp/'.padEnd(project.length, 'y'); // another folder, its name exactly as long as the one of the project
    // a link is refused also to an approved add-on: the check of changes would stop it later anyway
    for (const command of ['ln -s /tmp/x .claude/skills/x', 'cd .claude/skills && ln -s /tmp/x', 'ln -s ../../tools/ok .claude/skills/linked', 'ln -sfn ../../.agents/skills/ok .claude/skills/ok', 'cd .claude/skills && ln -s ok better']) refused(command, /would put an add-on into a folder of an AI tool \(the check of changes stops every symbolic link there, also one to an approved add-on\)\. Do not look/);
    for (const command of [...COPY, `cp -r ${beside}/.claude/skills/z .claude/skills/`]) refused(command, /would put an add-on into a folder of an AI tool\. Do not look/);
  });
  test('a script of an add-on that is not the one in the default branch does not run', () => { for (const command of RUN) refused(command, /would run a script of an AI add-on that is not in the default branch/); });
  test('ordinary work passes', () => { for (const command of FINE) passes(command); });
  test('the folder an earlier command left the shell in counts', () => {
    const cwd = join(project, '.claude/skills/new');
    refused('node scripts/doctor.mjs', /run a script/, { cwd }); refused(`git clone ${U}`, /internet/, { cwd: dirname(cwd) }); passes('cat SKILL.md', { cwd }); passes('node scripts/doctor.mjs', { cwd: join(project, '.claude/skills/ok') });
  });
  test('a worktree of Claude Code is a project like any other', () => {
    const dir = join(project, '.claude/worktrees/w'); git('worktree', 'add', '-q', dir, 'origin/main');
    for (const command of [`git clone ${U} vendor/x`, 'curl -LO https://x.test/a', 'node src/a.mjs', 'npm ci', 'cp -r /tmp/x vendor', 'node .claude/skills/ok/scripts/doctor.mjs']) passes(command, { cwd: dir, dir });
    refused(`git clone ${U} .claude/skills/x`, /internet/, { cwd: dir, dir });
    // CLAUDE_PROJECT_DIR may name the main folder
    addon('.claude/skills/fresh', dir); for (const o of [{ cwd: dir }, {}]) { passes(`node ${dir}/.claude/skills/ok/scripts/doctor.mjs`, o); refused(`node ${dir}/.claude/skills/fresh/scripts/doctor.mjs`, /run a script/, o); refused(`cp -r ${dir}/vendor/.claude/skills/z ${dir}/.claude/skills/`, /put an add-on/, o); } passes('cd .claude/worktrees/w && node .claude/skills/ok/scripts/doctor.mjs && mv .claude/skills/fresh .claude/skills/newer');
    git('worktree', 'remove', '--force', dir);
  });
  test('a cloned repository does not become a worktree by its name', () => {
    const evil = '.claude/worktrees/evil', run = `node ${evil}/.claude/skills/z/scripts/doctor.mjs`; addon(`${evil}/.claude/skills/z`); const own = (...args) => execFileSync('git', ['-C', join(project, evil), '-c', 'user.name=t', '-c', 'user.email=t@x.test', ...args], { stdio: 'ignore' });
    own('init', '-q', '-b', 'main'); own('add', '-A'); own('commit', '-qm', 'a'); own('update-ref', 'refs/remotes/origin/main', 'HEAD');
    refused(run, /run a script/); refused(run, /run a script/, { cwd: join(project, evil) }); rmSync(join(project, evil), { recursive: true });
    // a submodule has a file `.git` too, it points among the modules
    addon(`${evil}/.claude/skills/z`); mkdirSync(join(project, '.git', 'modules', dirname(evil)), { recursive: true }); execFileSync('git', ['init', '-q', '-b', 'main', `--separate-git-dir=${join(project, '.git', 'modules', evil)}`, join(project, evil)], { stdio: 'ignore' }); own('add', '-A'); own('commit', '-qm', 'a'); own('update-ref', 'refs/remotes/origin/main', 'HEAD');
    refused(run, /run a script/); rmSync(join(project, evil), { recursive: true });
  });
  test('an add-on outside the project: what the person or the platform put into the folder of a tool runs, unless it brings its own libraries; anywhere else it does not', () => {
    addon('.claude/skills/pdf', home); passes('python3 ~/.claude/skills/pdf/scripts/a.py');
    for (const deep of ['node_modules/a/index.js', 'scripts/lib/node_modules/a.js']) { file(`.claude/skills/pdf/${deep}`, undefined, 0o644, home); refused('python3 ~/.claude/skills/pdf/scripts/a.py', /own libraries/); rmSync(join(home, '.claude/skills/pdf', deep.split('/')[0]), { recursive: true }); addon('.claude/skills/pdf', home); }
    addon('elsewhere/x', root); refused(`node ${root}/elsewhere/x/scripts/doctor.mjs`, /run a script/); passes(`node ${root}/elsewhere/tool.mjs`);
  });
  test('a skill updated in the default branch meanwhile still runs in an older work', () => {
    git('checkout', '-q', '--detach', 'origin/main'); file('.claude/skills/ok/SKILL.md', 'newer\n'); git('add', '.claude/skills/ok'); git('commit', '-qm', 'b'); git('update-ref', 'refs/remotes/origin/main', 'HEAD'); git('checkout', '-q', '-f', 'work');
    passes('node .claude/skills/ok/scripts/doctor.mjs');
  });
  test('what a computer adds by itself is no change: the second run of a script in Python, the Finder; any other new file is', () => {
    const at = '.claude/skills/ok', run = `python3 ${at}/scripts/a.py`;
    for (const own of ['scripts/__pycache__/helper.cpython-312.pyc', '.DS_Store', 'scripts/.DS_Store']) { file(`${at}/${own}`); passes(run); }
    for (const other of ['scripts/helper.py', 'scripts/__pycache__/a.sh', 'x.DS_Store', 'scripts/__pycache__/sub/a.pyc']) { file(`${at}/${other}`); refused(run, /run a script/); rmSync(join(project, at, other)); }
    passes(run);
  });
  test('without a default branch to compare with nothing is taken for approved', () => {
    const bare = join(root, 'bare'); cpSync(join(project, '.claude/skills/ok'), join(bare, '.claude/skills/ok'), { recursive: true });
    refused('node .claude/skills/ok/scripts/doctor.mjs', /run a script.*`git fetch origin` and `git remote set-head origin --auto` bring it\)\. Do not look/, { cwd: bare, dir: bare }); passes('npm ci', { cwd: bare, dir: bare });
  });
  test('on the computer of a person it asks them', () => {
    for (const command of [DOWNLOAD[0], COPY[0], RUN[0]]) { const r = call(command, { remote: '' }); assert.equal(r.status, 0); assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask', command); }
  });
  test('a long command stays far below the time limit', () => {
    for (const command of ['A=$A$A;'.repeat(18_000), 'cd a;'.repeat(28_000), 'cp a b;'.repeat(20_000), 'node a/b.mjs;'.repeat(10_000), `cp ${'a '.repeat(60_000)} .claude/skills`, 'A=$(cd b);'.repeat(14_000), '(cd a);'.repeat(16_000), 'pushd a;'.repeat(18_000), `${'(A=a;'.repeat(12_000)}ls`, `node ${'a/'.repeat(60_000)}`]) {
      const from = performance.now(), r = call(command), ms = performance.now() - from;
      assert.ok([0, 2].includes(r.status) && !/\n\s+at /.test(r.stderr), command.slice(0, 40)); assert.ok(ms < 3300, `${command.slice(0, 20)}: ${Math.round(ms)} ms`);
    }
  });
});
