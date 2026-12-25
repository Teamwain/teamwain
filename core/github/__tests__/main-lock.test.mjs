// T88d (#823): the lock of the main branch of a BEGINNER project: a green change can be merged, nothing goes straight into the branch, and nobody of the project tries to. OFFLINE (local git only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { parse } from 'yaml';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { runInit } from '#core/init/init.mjs';
import { BEGINNER } from '#core/template/profile.mjs';
import { AI_SCHEDULE_BRANCH, AI_SCHEDULE_FILE, readScheduleText } from '#core/dispatch/ai-mode.mjs';
import { MAP_BRANCH, MAP_PATH, buildMapText } from '#core/repomap/build.mjs';
import { readsFromBranch } from '#core/repomap/publish.mjs';
import { installItems, verifyItems } from '#core/setup/checklist.mjs';
import { limitedStep } from '#core/setup/steps/ci-steps.mjs';
import { checkMainLockOnline } from '#core/doctor/checks-main-lock.mjs';
import { onlineChecks } from '#core/doctor/online.mjs';
import { BEGINNER_REPO_REF, PR_TESTS_CHECK, REUSABLE_JOBS, branchRuleset, loadRulesetSettings, readWorkflows, requiredChecksProblems, skippingFilters, validateRulesetData } from '../ruleset.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (...p) => readFileSync(join(ROOT, ...p), 'utf8');
const lockFile = JSON.parse(read('templates', 'setup', 'main-lock.json'));
const temp = (p) => realpathSync(mkdtempSync(join(tmpdir(), `teamwain-${p}-`)));
const install = (over = {}) => { const dir = temp('lock'); const r = runInit({ ...BEGINNER, dir, repo: 'acme/demo', owner: 'acme', ...over }); assert.equal(r.code, 0, r.lines?.join('\n')); return dir; };
const project = install();
const chat = Object.fromEntries(['cs', 'en', 'de'].map((l) => [l, install({ aiMode: 'chat-task', language: l })]));

/** What GitHub does with a rule: may this be merged by a PR / pushed directly? `checks` = names of the green checks of the head. */
const mayMerge = (rule, checks) => rule.rules.filter((r) => r.type === 'required_status_checks').flatMap((r) => r.parameters.required_status_checks).every((c) => checks.includes(c.context));
const mayPush = (rule) => rule.bypass_actors.length > 0 || rule.enforcement !== 'active' || !rule.rules.some((r) => r.type === 'pull_request');
/** Names of the checks GitHub shows on a PR into main: `<job>` or `<caller job> / <job of the reusable workflow>`, from the real files. */
const checksOfPr = (dir) => readWorkflows(dir).flatMap(({ text }) => {
  const wf = parse(text);
  if (!(wf.on && typeof wf.on === 'object' && 'pull_request' in wf.on) || skippingFilters(text, 'main').length) return [];
  return Object.entries(wf.jobs).flatMap(([id, job]) => {
    const lib = /\/([\w.-]+\.ya?ml)@/.exec(job.uses ?? '')?.[1];
    if (!lib) return [job.name ?? id];
    return Object.entries(parse(read('.github', 'workflows', lib)).jobs).map(([k, j]) => `${job.name ?? id} / ${j.name ?? k}`);
  });
});

test('the generated rule of a beginner: a normal green change can be merged, a direct push cannot; with the gate stamp nothing could be merged', () => {
  const s = loadRulesetSettings(project);
  assert.deepEqual(s.requiredChecks, [PR_TESTS_CHECK]);
  const rule = branchRuleset(s);
  const green = checksOfPr(project);
  assert.ok(green.includes(PR_TESTS_CHECK), green.join(', '));
  assert.equal(mayMerge(rule, green), true);
  assert.equal(mayMerge(rule, green.filter((c) => c !== PR_TESTS_CHECK)), false, 'without green tests nothing is merged');
  assert.equal(mayPush(rule), false);
  assert.deepEqual(requiredChecksProblems(s.requiredChecks, readWorkflows(project), { branch: s.branch }), []);
  assert.equal(mayMerge(branchRuleset({ ...s, requiredChecks: [GATE_CONTEXT] }), green), false, 'the trap of the issue: nobody writes the stamp in a beginner project');
});

test('one rule in three places: the file to import, the copy of the wizard, `teamwain ruleset`; no exception for anyone', () => {
  assert.deepEqual(lockFile, branchRuleset(loadRulesetSettings(project)));
  const model = createRequire(import.meta.url)(join(ROOT, 'wizard', 'js', 'model.js'));
  assert.deepEqual(model.LOCK_RULE, lockFile);
  assert.deepEqual(JSON.parse(decodeURIComponent(model.lockFileHref().split(',').slice(1).join(','))), lockFile);
  assert.deepEqual(lockFile.bypass_actors, []);
});

test('the names are the real ones: the reusable workflow, the marker of a beginner', () => {
  for (const [file, name] of Object.entries(REUSABLE_JOBS)) assert.ok(Object.values(parse(read('.github', 'workflows', file)).jobs).some((j) => j.name === name), `${file}: ${name}`);
  assert.equal(BEGINNER_REPO_REF, BEGINNER.repoRef);
});

test('a project that is not a beginner keeps the gate stamp, and may not drop it', () => {
  const classic = install({ repoRef: undefined });
  assert.deepEqual(loadRulesetSettings(classic).requiredChecks, [GATE_CONTEXT]);
  assert.equal(readFileSync(join(classic, 'deploy', 'ruleset.json'), 'utf8'), read('templates', 'starter', 'ruleset.json'));
  assert.throws(() => validateRulesetData({ schemaVersion: 1, requiredChecks: [PR_TESTS_CHECK] }), /gate stamp/);
  assert.throws(() => validateRulesetData({ schemaVersion: 1, requiredChecks: ['other'] }, { beginner: true }), /gate stamp/);
});

test('filters: only those that leave out no PR into the default branch pass', () => {
  const wf = (on) => `on:\n  pull_request:\n${on}\njobs:\n  a:\n    name: x\n`;
  const skipped = (on, branch = 'main') => skippingFilters(wf(on), branch);
  assert.deepEqual(skipped('    branches: [main]\n    types: [opened, synchronize, reopened, ready_for_review]'), []);
  assert.deepEqual(skipped("    branches:\n      - 'main' # the default\n      - dev"), []);
  assert.deepEqual(skipped("    branches: ['**']"), []);
  assert.deepEqual(skipped('    branches: [dev]'), ['branches']);
  assert.deepEqual(skipped("    branches: ['**', '!main']"), ['branches']);
  assert.deepEqual(skipped('    branches: [main]', ''), ['branches'], 'an unknown default branch proves nothing');
  assert.deepEqual(skipped('    branches-ignore: [main]'), ['branches-ignore']);
  assert.deepEqual(skipped('    types: [opened, reopened]'), ['types'], 'a new commit would get no run');
  assert.deepEqual(skipped("    paths: ['src/**']"), ['paths']);
});

test('a caller job with `name:`, `if:` or `needs:`, another job id or another reusable workflow is not the required check', () => {
  const file = 'pr-tests.yml';
  const { text } = readWorkflows(project).find((w) => w.file === file);
  const problems = (t) => requiredChecksProblems([PR_TESTS_CHECK], [{ file, text: t }], { branch: 'main' });
  assert.deepEqual(problems(text), []);
  for (const line of ['    name: Tests', '    if: github.actor != \'x\'', '    needs: build', '    needs: [build]']) assert.match(problems(text.replace('  pr-tests:\n', `  pr-tests:\n${line}\n`))[0] ?? '', /no workflow has a job/, line);
  assert.match(problems(text.replace('  pr-tests:\n', '  tests:\n'))[0] ?? '', /no workflow/);
  assert.match(problems(text.replace('teamwain-lib-pr-tests.yml', 'teamwain-lib-ack.yml'))[0] ?? '', /no workflow/);
  assert.match(requiredChecksProblems(['pr-tests / Other'], [{ file, text }], { branch: 'main' })[0] ?? '', /no workflow/, 'a job the reusable workflow does not have');
});

// -- nobody writes into the main branch ---------------------------------------------------------------------------------------------------

/** Every `git push` of a text that is a command, with the place it goes to. A push that names no other branch counts as a push to main. */
const PUSH_OK = /^git push (-u origin <[^>]+>|(-q )?origin "\$(commit|C):refs\/heads\/\$(branch|B)"|origin HEAD:<[^>]+>|-q origin "\$branch")/;
const directWrites = (text) => text.split('\n').filter((l) => !/^\s*#/.test(l)).flatMap((l) => [...l.matchAll(/git push(?=\s+[-"$oH<]|\s*$|\s*\|\|)[^`]*/g)].map((m) => m[0].trim())).filter((c) => !PUSH_OK.test(c));

test('no workflow and no role of a beginner project pushes into the main branch', () => {
  assert.deepEqual(directWrites("  git push || echo 'x'\n  git push origin main\n  git push origin HEAD:main"), ["git push || echo 'x'", 'git push origin main', 'git push origin HEAD:main'], 'the scan can fail');
  for (const dir of [project, ...Object.values(chat)]) {
    const files = ['.github/workflows', '.claude/routines'].flatMap((d) => readdirSync(join(dir, d)).map((f) => join(d, f)));
    assert.ok(files.length > 20);
    let pushes = 0;
    for (const f of files) { const text = readFileSync(join(dir, f), 'utf8'); pushes += text.split('git push').length - 1; assert.deepEqual(directWrites(text).filter((c) => !(f.endsWith('repomap.yml') && c.startsWith('git push || echo '))), [], f); }
    assert.ok(pushes >= 4, 'the scan sees the pushes');
    assert.equal(readsFromBranch(dir), true, 'the one push of the frozen repomap.yml has nothing to push (the tests of the repo map below run it)');
  }
});

/** A repository whose `main` refuses every push, like a locked one. */
function lockedRemote() {
  const base = temp('remote');
  const bare = join(base, 'origin.git'); const work = join(base, 'work');
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(base, 'init', '-q', '--bare', '-b', 'main', bare);
  git(base, 'init', '-q', '-b', 'main', work);
  writeFileSync(join(work, 'a.txt'), 'a\n');
  git(work, 'add', '.'); git(work, 'commit', '-q', '-m', 'first'); git(work, 'remote', 'add', 'origin', bare); git(work, 'push', '-q', 'origin', 'main');
  writeFileSync(join(bare, 'hooks', 'update'), '#!/bin/sh\n[ "$1" != refs/heads/main ] || { echo "GH013: Repository rule violations" >&2; exit 1; }\n');
  chmodSync(join(bare, 'hooks', 'update'), 0o755);
  const bash = (script) => spawnSync('bash', ['-e', '-c', script], { cwd: work, env, encoding: 'utf8' });
  const files = (branch) => git(bare, 'ls-tree', '-r', '--name-only', branch);
  return { bare, work, git, bash, files, main: () => git(bare, 'rev-parse', 'main'), count: (b) => Number(git(bare, 'rev-list', '--count', b)) };
}

/** One run of the job `repomap` as GitHub does it: the run steps of the real action, then the run step of the unchanged caller, on a fresh checkout of `main`. */
function mapJob(r) {
  const action = parse(read('actions', 'repomap', 'action.yml')).runs.steps.filter((s) => s.run).map((s) => s.run);
  const caller = parse(read('templates', 'workflows', 'repomap.yml')).jobs.repomap.steps.filter((s) => s.run).map((s) => s.run);
  assert.deepEqual([action.length, caller.length], [2, 1]);
  r.git(r.work, 'fetch', '-q', 'origin', '+main:refs/remotes/origin/main'); r.git(r.work, 'checkout', '-q', '--force', '-B', 'main', 'refs/remotes/origin/main'); // as actions/checkout
  return [...action, ...caller].map((script) => {
    const out = r.bash(`export GITHUB_ACTION_PATH='${join(ROOT, 'actions', 'repomap')}' GITHUB_WORKSPACE="$PWD"\n${script}`);
    assert.equal(out.status, 0, out.stderr);
    return out.stdout;
  }).join('');
}
const ROLE = join('.claude', 'routines', 'implementator.md');
const NEW_ROLE = readFileSync(join(project, ROLE), 'utf8');
const OLD_ROLE = 'First read `.teamwain/map.md` (if there is one).\n';
/** Adds files to the locked main (as a merged PR would). */
function merged(r, files) {
  for (const [f, text] of Object.entries(files)) { mkdirSync(join(r.work, f, '..'), { recursive: true }); writeFileSync(join(r.work, f), text); r.git(r.work, 'add', '--', f); }
  r.git(r.work, 'commit', '-q', '-m', 'merged');
  r.git(r.bare, 'fetch', '-q', r.work, '+HEAD:refs/heads/main');
  return r.main();
}

test('the repo map of a project with the current roles: the action writes it to its own branch of a locked repository, only when it differs; the unchanged caller has nothing to push', () => {
  for (const old of [undefined, 'a stale map\n']) { // a new project, and one that still has the map in the default branch
    const r = lockedRemote();
    assert.notEqual(r.bash('git commit -q --allow-empty -m b; git push origin main').status, 0, 'the fake main is locked');
    r.git(r.work, 'reset', '-q', '--hard', 'HEAD~1');
    let main = merged(r, { [ROLE]: NEW_ROLE, ...(old ? { [MAP_PATH]: old } : {}) });
    for (const [i, commits] of [1, 1, 2].entries()) {
      if (i === 2) main = merged(r, { 'src/new.mjs': '// new\n' });
      const out = mapJob(r);
      assert.doesNotMatch(out, /::warning::/);
      assert.match(out, /the map is current/, 'the caller saw no change');
      assert.equal(r.files(MAP_BRANCH), MAP_PATH);
      assert.equal(r.git(r.bare, 'show', `${MAP_BRANCH}:${MAP_PATH}`), buildMapText(r.work).trim());
      assert.equal(r.count(MAP_BRANCH), commits);
      assert.equal(r.git(r.work, 'status', '--porcelain'), '');
      assert.equal(existsSync(join(r.work, MAP_PATH)) ? readFileSync(join(r.work, MAP_PATH), 'utf8') : undefined, old, 'the committed state is back');
      assert.equal(r.main(), main);
    }
  }
});

test('the repo map of a project with an older role stays in the default branch as before; a locked one refuses it with a warning and the run is green', () => {
  for (const roles of [{ [ROLE]: OLD_ROLE }, { [ROLE]: NEW_ROLE, '.claude/routines/opravar.md': OLD_ROLE }, {}]) {
    const r = lockedRemote(); const main = merged(r, { 'b.txt': 'b\n', ...roles });
    assert.match(mapJob(r), /::warning::/);
    assert.equal(r.main(), main);
    rmSync(join(r.bare, 'hooks', 'update'));
    assert.doesNotMatch(mapJob(r), /::warning::/);
    assert.equal(r.git(r.bare, 'show', `main:${MAP_PATH}`), buildMapText(r.work).trim());
    assert.throws(() => r.count(MAP_BRANCH), 'no second place of the map');
  }
});

test('the repo map: a refused push to its own branch is a warning, not a failed run, and nothing goes to main instead', () => {
  const r = lockedRemote(); const main = merged(r, { [ROLE]: NEW_ROLE });
  writeFileSync(join(r.bare, 'hooks', 'update'), '#!/bin/sh\nexit 1\n');
  assert.equal(mapJob(r).split('::warning::').length, 2, 'one warning, of the action');
  assert.equal(r.main(), main);
  assert.equal(r.git(r.work, 'status', '--porcelain'), '');
});

test('the hourly task: the commands of the role file write the schedule to its own branch of a locked repository, in every language', () => {
  for (const [lang, dir] of Object.entries(chat)) {
    const text = readFileSync(join(dir, '.claude', 'routines', 'hodinova.md'), 'utf8');
    const script = /```bash\n([\s\S]*?)```/.exec(text)[1];
    const readCmd = /`(git fetch origin \+refs[^`]+)`/.exec(text)[1];
    const r = lockedRemote(); const before = r.main();
    for (const commits of [1, 2]) {
      r.bash(readCmd);
      const out = r.bash(script.replace('P=$(git rev-parse -q --verify "refs/remotes/origin/$B")', '$& || true')); // the shell of a session has no -e
      assert.equal(out.status, 0, `${lang}: ${out.stderr}`);
      assert.equal(r.files(AI_SCHEDULE_BRANCH), AI_SCHEDULE_FILE);
      assert.equal(r.count(AI_SCHEDULE_BRANCH), commits, `${lang}: on top of the previous one`);
    }
    const written = JSON.parse(r.bash(readCmd).stdout);
    assert.ok(Number.isInteger(written.minute) && !Number.isNaN(Date.parse(written.lastRun)), lang);
    assert.equal(r.main(), before);
    assert.equal(r.git(r.work, 'status', '--porcelain'), '');
  }
});

test('the schedule is read from its branch; an older project (file in the default branch) still works; no answer is no error', async () => {
  const asked = [];
  const api = async (m, path) => { asked.push(`${m} ${path}`); return { content: Buffer.from('{"minute":5}').toString('base64') }; };
  const none = async () => { throw Object.assign(new Error('Not Found'), { status: 404 }); };
  assert.equal(await readScheduleText({ api, repo: 'acme/demo', readLocal: () => '{"minute":9}' }), '{"minute":5}');
  assert.deepEqual(asked, [`GET /repos/acme/demo/contents/${AI_SCHEDULE_FILE}?ref=${encodeURIComponent(AI_SCHEDULE_BRANCH)}`]);
  assert.equal(await readScheduleText({ api: none, repo: 'acme/demo', readLocal: () => '{"minute":9}' }), '{"minute":9}');
  assert.equal(await readScheduleText({ api: none, repo: 'acme/demo', readLocal: () => { throw new Error('ENOENT'); } }), '');
});

// -- the unfinished step ------------------------------------------------------------------------------------------------------------------

const config = (over = {}) => ({ project: { repo: 'acme/demo', defaultBranch: 'main', private: false, ...over }, workflows: { repoRef: BEGINNER.repoRef } });
const active = lockFile.rules;

test('checklist: required for a public or unknown project, optional with its own reason for a private one; ticked also with the token of a workflow; unreadable = unknown', async () => {
  const profile = (over) => ({ repo: 'acme/demo', sessions: 'claude-routines', aiMode: 'chat-task', beginner: true, ...over });
  const lock = (over) => installItems(profile(over)).find((i) => i.id === 'step-ruleset');
  assert.ok(!lock({ private: false }).optional && !lock({}).optional);
  assert.equal(lock({ private: true }).optional, true);
  assert.equal(lock({ private: true }).risk, 'step-ruleset.private');
  assert.equal(lock({}).url, 'https://github.com/acme/demo/settings/rules');
  assert.equal(installItems(profile({ beginner: false })).find((i) => i.id === 'step-ruleset').who, 'auto', 'other projects as before');
  const state = async (answer) => (await verifyItems([lock({})], { api: async (m, p) => { assert.equal(`${m} ${p}`, 'GET /repos/acme/demo/rules/branches/main?per_page=100'); return answer(); }, repo: 'acme/demo', config: config(), limited: true }))[0].state;
  assert.equal(await state(() => active), 'done');
  assert.equal(await state(() => []), 'todo');
  assert.equal(await state(() => { throw Object.assign(new Error('Upgrade'), { status: 403 }); }), 'unknown');
});

test('installation: a refused rule stays a step of the person in a public project, an optional line in a private one', async () => {
  const step = limitedStep({ id: 'ruleset', apply: async () => ({ status: 'manual', lines: [], manual: ['lock it'] }) });
  assert.deepEqual((await step.apply({ config: config(), lang: 'en' })).manual, ['lock it']);
  const priv = await step.apply({ config: config({ private: true }), lang: 'en' });
  assert.deepEqual([priv.manual, priv.optional], [[], ['lock it']]);
});

test('doctor --online says that the main branch is not locked until it is; a private or another project is not judged', async () => {
  const run = (rules, cfg = config()) => checkMainLockOnline({ call: async () => { if (rules instanceof Error) throw rules; return rules; } }, { config: cfg });
  const [f] = await run([]);
  assert.equal(f.id, 'main-lock');
  assert.match(f.message, /not locked[\s\S]*settings\/rules/);
  assert.deepEqual(await run(active), []);
  assert.match((await run(Object.assign(new Error('x'), { status: 403 })))[0].message, /cannot tell[\s\S]*403/);
  assert.deepEqual(await run([], config({ private: true })), []);
  assert.deepEqual(await run([], { ...config(), workflows: {} }), []);
  assert.match(String(onlineChecks), /checkMainLockOnline/, 'it is one of the online checks');
});
