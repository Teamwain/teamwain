// T98c (#1005): the commands `node {{teamwainDir}}/…` written in the role instructions really run. The project comes from `teamwain init` in every language, the command
// is read from the INSTALLED instructions (what the role gets) and executed in a shell; only the `<placeholders>` are filled in. No network: `gh` is a stub.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { translator } from '#core/i18n/index.mjs';
import { MANIFEST_FILE, entryOf } from '#core/init/manifest.mjs';
import { ROOT } from './sample.mjs';

const LANGS = ['cs', 'en', 'de'];
const DRAFT = /prompt-queue\.mjs check 0 /;
const TOOL_ERROR = /^CHYBA:/m; // prompt-queue.mjs reports a refused argument with exit 1, the same code as an invalid task
const REVIEW_RISK = /node --input-type=module -e /;
const ISSUE = 5;
const SMALL = { 'src/page.js': 'export const title = 2;\n' };

/** Values of the placeholders and what proves that the arguments were accepted. Every command of the instructions must match exactly one row; `skip` = known, not run, with the reason. */
const CASES = [
  { id: 'check draft', match: DRAFT, codes: [2] },
  { id: 'check issue', match: /prompt-queue\.mjs check <N> /, fill: (c) => c.replace(/--issue-json \S+/, '--issue-json "$TMP/issue.json"').replace('<N>', ISSUE), codes: [2] },
  { id: 'claim night', match: /prompt-queue\.mjs claim --night /, codes: [0, 2] },
  { id: 'claim day', match: /prompt-queue\.mjs claim --day /, fill: (c) => c.replace(/<[^>]+>/, 'sonnet').replace(/\[[^\]]+\]/, ISSUE), codes: [0, 2] },
  { id: 'claim input', match: /claim-input\.mjs /, codes: [0], out: /^issues: 1, dependencies: 0$/m },
  { id: 'diff guard', match: /workflow-diff-guard\.mjs /, fill: (c) => c.replace(/<[^>]+>/, 'HEAD~1'), codes: [0], out: /^✅ workflow-diff-guard/m },
  { id: 'weak tests', match: /weak-tests\.mjs /, fill: (c) => c.replace(/<[^>]+>/, '$(git rev-parse HEAD)'), codes: [0], out: /^✅ weak-tests/m },
  { id: 'self-check', match: /self-check\.mjs$/, codes: [0], out: /local-checks \| ✅/ },
  { id: 'endpoint scan', match: /endpoint-scan\.mjs /, codes: [0], out: /^\s*[[{]/ },
  { id: 'watch facts', match: /hlidka-fakta\.mjs /, fill: (c) => c.replace(/<[^>]+>/, '7'), codes: [0], out: /^\{"pr":7,/m }, // the API answers come from the stub
  { id: 'forbidden touches', match: /m\.forbiddenTouches\(/, codes: [0], out: /^\[\]$/m },
  { id: 'touches collide', match: /m\.touchesCollide\(/, codes: [0], out: /src\/x\.js/ },
  { id: 'example table', match: /intake\/bin\/example\.mjs /, fill: (c) => c.replace(/<[^>]+>/, '"$TMP/table.csv"'), codes: [0], out: /quantity/ },
  { id: 'files download', match: /fetch-ideas\.mjs .*--raw /, fill: (c) => c.replace('--out "$TMP"', '--out "$(mktemp -d)"'), codes: [0], out: /^ideas: 0\/1$/m }, // the stubs answer nothing: the arguments are accepted and the idea is missing
  { id: 'file download', match: /fetch-ideas\.mjs .*--idea /, fill: (c) => `D="$(mktemp -d)"; ${c.replaceAll('<N>', ISSUE)}`, codes: [0], out: /^ideas: 0\/1$/m },
  { id: 'same report', match: /dispatch\/bin\/same-report\.mjs /, fill: (c) => c.replace('<N>', ISSUE).replace(/'<[^>]+>'/, "'src/page.js'"), codes: [0], out: /^\{"third":false,"earlier":\[\],"undo":null\}$/m }, // T195: the stub has no earlier idea
  { id: 'files closed', match: /connections\.mjs closed /, fill: (c) => c.replace('<I>', ISSUE), codes: [0], out: /^<!-- teamwain-connections-closed v1 -->$/m },
  { id: 'files state', match: /connections\.mjs state /, fill: (c) => `D="$TMP"; ${c.replaceAll('<N>', ISSUE)}`, codes: [0], out: /"state": "ask"/ },
  { id: 'may it start', match: /connections\.mjs start /, fill: (c) => `D="$TMP"; ${c.replaceAll('<N>', ISSUE)}`, codes: [0], out: /^start$/m }, // the draft is risk A
  { id: 'time today', match: /connections\.mjs time /, fill: (c) => `D="$TMP"; ${c.replaceAll('<N>', ISSUE)}`, codes: [0], out: /^$/ }, { id: 'time after a month', match: /connections\.mjs month /, codes: [0], out: /^none$/m }, // T194: no confirmed plan, no idea: nothing to ask
  { id: 'held touches', match: /connections\.mjs touches /, codes: [0], out: /^none$/m }, { id: 'words under a change', match: /change-next\.mjs returns /, fill: (c) => c.replace('<yes|no|unknown>', 'no'), codes: [0], out: /^none$/m }, // CH29, CH30: the stub has no task and no change
  { id: 'risk B ends', match: /change-next\.mjs outcome /, fill: (c) => c.replace('<n>', '1').replace('<yes|no|unknown>', 'no'), codes: [0], out: /^(?:chat|fix)$/m }, { id: 'files of the conversion', match: /teamwain\.mjs office files --touches$/, codes: [0], out: /^touches: .*src\/app\.mjs/m },
  { id: 'files question', match: /connections\.mjs render /, fill: (c) => `D="$TMP"; ${c.replaceAll('<N>', ISSUE)}`, codes: [0], out: /^<!-- teamwain-plan v1 -->$/m },
  { id: 'wait for the person', match: /connections\/bin\/wait\.mjs /, fill: (c) => `timeout 2 ${c.replace('<M>,<M0>', '4,12').replace('<S>', '2026-12-30T08:04:00Z').replace('<N>', ISSUE)}; test $? = 124 && echo listening`, codes: [0], out: /^listening$/m }, // T154: the stubs answer nothing, so it listens until it is stopped; wrong arguments would end it at once
  { id: 'weekly walk', match: /deploy-pages\/bin\/app-walk\.mjs --which=look /, codes: [0], out: /^none$/m }, // T196: the walk is off in a new project
  // Without a token: the arguments are accepted and the command ends at the missing token (or at the data of the stub).
  { id: 'chat-ok', match: /teamwain\.mjs chat-ok <PR> /, fill: (c) => c.replace('<PR>', '7').replace('<sha>', 'a'.repeat(40)).replace(/'<[^']+'/, "'src/x.js,src/y.js'"), codes: [1], out: /^❌ GH_TOKEN/m },
  { id: 'chat-ok option', match: /teamwain\.mjs chat-ok --rozsah$/, skip: 'the name of an option, the whole command is the row above' },
  { id: 'model check', match: /teamwain\.mjs routines --model-check /, fill: (c) => c.replace(/--told <[^>]+>/, '--told some-model').replace(/--told-at <[^>]+>/, '--told-at 2026-01-01T00:00:00Z'), codes: [0], out: /^none$/m },
  { id: 'touches scope', match: /teamwain\.mjs touches-scope <N> /, fill: (c) => `${c.replace('<N>', '7')}\necho "$SCOPE"`, codes: [0], out: /^\{"pr":7,"status":/m },
  { id: 'profile advise', match: /teamwain\.mjs profile advise /, fill: (c) => c.replace(/<[^>]+>/, '7'), codes: [3], out: /GH_TOKEN/ },
  { id: 'add-on check', match: /teamwain\.mjs addon check /, fill: (c) => c.replace(/'<[^>]+>'/, '"$TMP/addon"').replace(/^/, 'mkdir -p "$TMP/addon"; echo Hi | tee "$TMP/addon/SKILL.md"; '), codes: [0], out: /JEN TEXT|ONLY TEXT|NUR TEXT/ },
  // The scripts of the reviewer.
  { id: 'head derivation', match: /\/core\/merge" node -e /, fill: (c) => c.replace(/<[^>]+>/, '$(git rev-parse HEAD)'), codes: [0], out: /^\{"chain":\["[0-9a-f]{40}"/m }, { id: 'second review', match: /approval\/bin\/second-review\.mjs /, fill: (c) => c.replace('<N>', '7').replace('<head.sha>', '$(git rev-parse HEAD)').replace('<A|B>', 'B'), codes: [0], out: /"state":\s*"off"/, skip: !existsSync(join(ROOT, 'core/approval/bin/second-review.mjs')) && 'the command comes with T240 (#1534), then it runs here' },
  { id: 'review risk', match: REVIEW_RISK, fill: (c) => `FILES=src/page.js; HEAD_SHA=$(git rev-parse HEAD); BASE_SHA=$HEAD_SHA; PR_TITLE=x\n${c}`, codes: [0], out: /^\{"mode":"A",/m },
];

/**
 * Commands that run code of the library: `node` anywhere in a code span or in a line of a code block (after variables, inside `$(…)`) with a path into <dir>.
 * A script of more lines (`node -e "` … `"`) is one command. `…` on the first line = a mention, not a command.
 */
export function commandsIn(text, dir) {
  const spans = [];
  let fenced = false;
  let script = false; // inside the quotes of `node -e "`
  const prose = text.split('\n').filter((line) => {
    if (/^\s*(?:[-\d.]+\s+)?```/.test(line)) { fenced = !fenced; return false; }
    if (fenced && script) {
      spans.push(`${spans.pop()}\n${line}`);
      script = !/"\s*$/.test(line);
    } else if (fenced) {
      spans.push(line.trim());
      script = /\bnode .*-e "[^"]*$/.test(line);
    }
    return !fenced;
  }).join('\n');
  spans.push(...[...prose.matchAll(/`([^`]*)`/g)].map((m) => m[1].trim())); // an empty `` (a value that is not set) must not shift the pairs
  return spans.filter((s) => /(?:^|[\s(;&|])node\s/.test(s) && s.includes(`${dir}/`) && !/^#|^[^\n]*…/.test(s));
}

const work = mkdtempSync(join(tmpdir(), 'teamwain-routine-commands-'));
// No maintenance: a newer git starts it in the background after a commit and its lock file vanishes while `install` copies the folder (ENOENT).
const git = (cwd, ...args) => execFileSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, env: cleanGitEnv(), encoding: 'utf8' });
const envFor = (tmp) => {
  const env = { ...cleanGitEnv(), TMP: tmp, T: tmp, PATH: `${join(work, 'bin')}${delimiter}${process.env.PATH}` };
  for (const k of ['GH_TOKEN', 'GITHUB_TOKEN', 'GITHUB_REPOSITORY', 'GITHUB_WORKSPACE', 'TEAMWAIN_PROJECT_ROOT', 'TEAMWAIN_TRUSTED_ROOT']) delete env[k];
  return env;
};

/** A project installed by `teamwain init` with one commit on origin/main; `tmp` = the temporary directory the instructions tell the role to use. */
function install(lang, id = lang, ...options) {
  const dir = join(work, id);
  const tmp = join(work, `${id}-tmp`);
  mkdirSync(dir);
  git(dir, 'init', '-q', '-b', 'main');
  execFileSync(process.execPath, [join(ROOT, 'bin', 'teamwain.mjs'), 'init', '--repo', 'acme/demo', '--owner', 'acme-owner', '--language', lang, '--sessions', 'claude-routines', '--teamwain-dir', ROOT, '--dir', dir, ...options], { env: envFor(tmp), stdio: 'pipe' });
  // The checks of the project itself (npm, scanners) are not the subject here: one instant check instead of them.
  writeFileSync(join(dir, 'deploy', 'local-checks.json'), JSON.stringify({ schemaVersion: 1, checks: [{ name: 'instant', kind: 'fast', argv: ['node', '--version'] }] }));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'src', 'page.js'), 'export const title = 1;\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'first');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'second');
  git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  cpSync(dir, tmp, { recursive: true }); // the role unpacks the project data here (`git archive … | tar -x -C "$TMP"`)
  const routines = join(dir, '.claude', 'routines');
  const texts = Object.fromEntries(readdirSync(routines).map((f) => [f, readFileSync(join(routines, f), 'utf8')]));
  const queue = JSON.parse(readFileSync(join(dir, 'deploy', 'work-queue.json'), 'utf8'));
  return { lang, dir, tmp, texts, sections: queue.sections.required, readyLabel: queue.labels.state.pripraveno };
}

/** The task as the instructions of the idea role describe it: their header, their JSON shape, the required sections. */
function draftOf(p, { touches = 'src/page.js, +src/new.js', omit = null, over = {} } = {}) {
  const text = p.texts['zadavatel.md'];
  const header = /<!-- prompt-meta v1\n[\s\S]*?\n-->/.exec(text)[0]
    .replace(/^label:.*$/m, 'label: IDEA-1-1').replace(/^risk:.*$/m, 'risk: A').replace(/^touches:.*$/m, `touches: ${touches}`).replace(/^depends:.*\n/m, '').replace(/^budget:.*$/m, 'budget: 30');
  const body = [header, '', 'MODEL: sonnet', '<!-- teamwain-idea-source: #1 -->', ...p.sections.filter((s) => s !== omit).flatMap((s) => [s, '- text'])].join('\n');
  return { ...JSON.parse(/`(\{"number": 0,.*?\})`/.exec(text)[1]), body, ...over };
}

function run(p, command) {
  const r = spawnSync('bash', ['-c', command], { cwd: p.dir, env: envFor(p.tmp), encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

/** The command of the idea role with a draft; only the folder `/tmp` and the number of the draft are replaced. */
function checkDraft(p, draft) {
  const found = commandsIn(p.texts['zadavatel.md'], ROOT).filter((c) => DRAFT.test(c));
  assert.equal(found.length, 1, `${p.lang}: the idea role has exactly one command for the check of a draft`);
  assert.match(found[0], / \/tmp\/idea-<k>\.json$/);
  writeFileSync(join(p.tmp, 'idea-1.json'), JSON.stringify(draft));
  return run(p, found[0].replace('/tmp/idea-<k>.json', '"$TMP/idea-1.json"'));
}

const projects = {};
const withFirebase = {}; // the same with the Firebase adapter: `files` names data that a new project does not have yet
before(() => {
  mkdirSync(join(work, 'bin'));
  writeFileSync(join(work, 'bin', 'gh'), '#!/bin/sh\necho "[]"\n');
  chmodSync(join(work, 'bin', 'gh'), 0o755);
  writeFileSync(join(work, 'bin', 'curl'), '#!/bin/sh\nexit 7\n'); // no network
  chmodSync(join(work, 'bin', 'curl'), 0o755);
  for (const lang of LANGS) {
    projects[lang] = install(lang);
    withFirebase[lang] = install(lang, `${lang}-firebase`, '--adapter-deploy', 'firebase');
  }
});
after(() => rmSync(work, { recursive: true, force: true }));

for (const lang of LANGS) {
  describe(`${lang}: the check of a draft from the instructions of the idea role`, () => {
    const T = translator(lang);
    test('a good draft is valid and only waits for the label (exit 2, as the instructions say)', () => {
      const { code, out } = checkDraft(projects[lang], draftOf(projects[lang]));
      assert.equal(code, 2, out);
      const waits = T('queue.cmd.validNotRunnable', { n: 0, lines: `  - ${T('queue.run.missingLabel', { label: projects[lang].readyLabel })}`, warn: '' });
      assert.ok(out.includes(waits), out);
    });
    test('a draft without a required section is refused with the reason (exit 1)', () => {
      const p = projects[lang];
      const { code, out } = checkDraft(p, draftOf(p, { omit: '## STOP' }));
      assert.equal(code, 1, out);
      assert.ok(out.includes(T('queue.cmd.invalid', { n: 0, lines: '' }).trim()) && out.includes('## STOP'), out);
      assert.doesNotMatch(out, TOOL_ERROR);
    });
    test('`--repo` is applied: a draft with a file the repo does not have is refused (exit 1)', () => {
      const p = projects[lang];
      const { code, out } = checkDraft(p, draftOf(p, { touches: 'src/missing.js' }));
      assert.equal(code, 1, out);
      assert.ok(out.includes(T('queue.cmd.invalidRepo', { n: 0, lines: '' }).trim()) && out.includes('src/missing.js'), out);
      assert.doesNotMatch(out, TOOL_ERROR);
    });
  });

  test(`${lang}: every library command in the role instructions accepts the written arguments`, () => {
    const p = projects[lang];
    const issue = { ...draftOf(p), number: ISSUE, user: { login: 'acme-owner' } };
    for (const [file, data] of [['idea-1.json', draftOf(p)], ['issue.json', issue], ['raw.json', [issue]], ['issues.json', { issues: [{ ...issue, comments: [] }], dependencies: {} }]]) writeFileSync(join(p.tmp, file), JSON.stringify(data));
    writeFileSync(join(p.tmp, 'table.csv'), 'item,quantity\nscrew,3\n');
    const files = '<!-- teamwain-handover v1 1111-aaaa -->\n\n<!-- teamwain-files v1 2 -->\n\ntext';
    for (const [file, data] of [['idea-5.json', { ...issue, body: files }], ['idea-comments-5.json', []], ['draft.json', { ...JSON.parse(/`(\{"links":.*?\]\})`/.exec(p.texts['zadavatel.md'])[1]), ...JSON.parse(`{${/`("plan":\{"does":.*?\})`/.exec(p.texts['zadavatel.md'])[1]}}`) }]]) writeFileSync(join(p.tmp, file), JSON.stringify(data)); // T100g, T102: the draft and the plan as the instructions show them
    const walk = /^<!-- walk -->\n([\s\S]*?)^<!-- \/walk -->/m.exec(readFileSync(join(ROOT, 'templates', lang, 'routines', 'hodinova.md'), 'utf8'))[1].replaceAll('{{teamwainDir}}', ROOT).replaceAll('{{defaultBranch}}', 'main'); // T196: a step only for a project with the weekly walk (core/init/app-walk.mjs), this one has none
    const commands = [...new Set([...Object.values(p.texts), walk].flatMap((t) => commandsIn(t, ROOT)))], used = new Set();
    for (const command of commands) {
      const rows = CASES.filter((c) => c.match.test(command));
      assert.equal(rows.length, 1, `a new command in the instructions needs a row in CASES: ${command}`);
      const [c] = rows;
      used.add(c.id);
      if (c.skip) continue;
      const shell = (c.fill?.(command) ?? command).replace('/tmp/idea-<k>.json', '"$TMP/idea-1.json"');
      assert.doesNotMatch(shell.replace(/ -e "[^"]*"/, ''), /[<>[\]]/, `an unfilled placeholder: ${shell}`);
      const { code, out } = run(p, shell);
      assert.ok(c.codes.includes(code) && !TOOL_ERROR.test(out), `${shell}\nexit ${code}\n${out}`);
      if (c.out) assert.match(out, c.out, shell);
    }
    assert.deepEqual(CASES.filter((c) => !used.has(c.id)).map((c) => c.id), [], 'no command disappeared from the instructions (or from the search for them)');
  });
}

test('a file of a numbered issue does not pass as a draft, and a draft does not pass as an issue', () => {
  const p = projects.cs;
  assert.match(checkDraft(p, draftOf(p, { over: { number: 7 } })).out, /soubor je pro issue #7, ne #0/);
  writeFileSync(join(p.tmp, 'idea-1.json'), JSON.stringify(draftOf(p)));
  assert.match(run(p, `node ${ROOT}/core/queue/bin/prompt-queue.mjs check 7 --issue-json "$TMP/idea-1.json"`).out, /soubor je pro issue #0, ne #7/);
});

/** Runs the risk script of the installed reviewer for a PR (`files`: path -> text) on a branch from origin/main, with the PR checked out (the worst case: the working copy is the PR). */
function reviewRisk(p, files, { title = 'small change', list } = {}) {
  const [command, ...rest] = commandsIn(p.texts['recenzent.md'], ROOT).filter((c) => REVIEW_RISK.test(c));
  assert.ok(command && rest.length === 0, `${p.lang}: the reviewer has exactly one risk script`);
  git(p.dir, 'checkout', '-q', '-f', '-B', 'pr', 'origin/main');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(p.dir, path)), { recursive: true });
    writeFileSync(join(p.dir, path), text);
  }
  git(p.dir, 'add', '-A', '-f');
  git(p.dir, 'commit', '-q', '--allow-empty', '-m', 'pr');
  const sha = (ref) => git(p.dir, 'rev-parse', ref).trim();
  const env = { ...envFor(p.tmp), FILES: list ?? git(p.dir, 'diff', '--name-only', '--no-renames', 'origin/main...HEAD'), HEAD_SHA: sha('HEAD'), BASE_SHA: sha('origin/main'), PR_TITLE: title };
  const r = spawnSync('bash', ['-c', command], { cwd: p.dir, env, encoding: 'utf8', timeout: 60_000 });
  git(p.dir, 'checkout', '-q', '-f', 'main');
  return { code: r.status, err: r.stderr, ...(r.status === 0 ? JSON.parse(r.stdout) : { mode: 'B', reasons: [] }) }; // the instructions: a failed computation = B
}
/** Commits `change` on main of the project (= the default branch the reviewer reads), runs `body` and puts main back. */
function withMain(p, change, body) {
  const before = git(p.dir, 'rev-parse', 'main').trim();
  try {
    change();
    git(p.dir, 'add', '-A');
    git(p.dir, 'commit', '-q', '-m', 'main change');
    git(p.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    return body();
  } finally {
    git(p.dir, 'checkout', '-q', '-f', 'main');
    git(p.dir, 'reset', '-q', '--hard', before);
    git(p.dir, 'update-ref', 'refs/remotes/origin/main', before);
  }
}

/** A small change is A and each of `paths` makes it B by a rule (exit 0), not by a crash. */
function assertJudged(p, paths) {
  const small = reviewRisk(p, SMALL);
  assert.deepEqual([small.code, small.mode], [0, 'A'], `${small.reasons} ${small.err}`);
  for (const path of paths) {
    const r = reviewRisk(p, { ...SMALL, [path]: 'x\n' });
    assert.deepEqual([r.code, r.mode], [0, 'B'], `${path}: ${r.err}`);
  }
}
/** Sets `hooksPaths` of the project and lets `teamwain sync` rewrite the instructions. */
function setHooks(p, hooksPaths) {
  const varsFile = join(p.dir, 'teamwain.templates.json');
  const data = JSON.parse(readFileSync(varsFile, 'utf8'));
  writeFileSync(varsFile, JSON.stringify({ ...data, vars: { ...data.vars, hooksPaths } }));
  execFileSync(process.execPath, [join(ROOT, 'bin', 'teamwain.mjs'), 'sync', '--dir', p.dir], { env: envFor(p.tmp), stdio: 'pipe' });
}
/** The project with the reviewer's instruction for other `hooksPaths`; the project itself stays as it was. */
const withHooks = (p, hooksPaths) => withMain(p, () => setHooks(p, hooksPaths), () => ({ ...p, texts: { 'recenzent.md': readFileSync(join(p.dir, '.claude', 'routines', 'recenzent.md'), 'utf8') } }));

for (const lang of LANGS) {
  describe(`${lang}: the risk script of the reviewer (T98e, #1019)`, () => {
    test('a small change is A', () => {
      const r = reviewRisk(projects[lang], SMALL);
      assert.deepEqual([r.code, r.mode], [0, 'A'], r.err);
    });
    test('a protected path, .claude/**, CLAUDE.md, a hook and [shared] are B because of the rule, not because of a crash', () => {
      const p = projects[lang];
      for (const path of ['.github/workflows/x.yml', 'src/auth/login.js', '.claude/x.md', 'CLAUDE.md', 'src/CLAUDE.md', '.husky/pre-push']) {
        const r = reviewRisk(p, { ...SMALL, [path]: 'x\n' });
        assert.deepEqual([r.code, r.mode], [0, 'B'], `${path}: ${r.err}`);
        assert.ok(r.reasons.some((x) => x.includes(path) || x.includes(`${path.split('/')[0]}/**`)), `${path}: ${r.reasons}`);
      }
      const shared = reviewRisk(p, SMALL, { title: '[shared] small change' });
      assert.deepEqual([shared.code, shared.mode], [0, 'B'], shared.err);
      assert.ok(shared.reasons.some((x) => x.startsWith('[shared]')), String(shared.reasons));
    });
    test('a PR that softens risk.json is judged by the risk.json of the default branch', () => {
      const p = projects[lang];
      const soft = JSON.stringify({ schemaVersion: 1, b: { paths: ['nothing/**'], accounts: [] } });
      const r = reviewRisk(p, { 'deploy/risk.json': soft, 'src/auth/login.js': 'x\n' });
      assert.deepEqual([r.code, r.mode], [0, 'B'], r.err);
      assert.ok(r.reasons.some((x) => x.startsWith('src/auth/login.js ')), `the rule of main applies: ${r.reasons}`);
    });
    test('unreadable data on the default branch or an empty list of files = B', () => {
      const p = projects[lang];
      const empty = reviewRisk(p, {}, { list: '' });
      assert.deepEqual([empty.code, empty.mode], [0, 'B'], empty.err);
      for (const file of ['deploy/risk.json', 'teamwain.config.json']) {
        const r = withMain(p, () => writeFileSync(join(p.dir, file), '{ broken'), () => reviewRisk(p, SMALL));
        assert.notEqual(r.code, 0, file);
        assert.match(r.err, /is not valid JSON/, file);
      }
    });
    test('a missing risk.json or teamwain.config.json on the default branch = B, also when a PR adds it', () => {
      const p = projects[lang];
      for (const file of ['deploy/risk.json', 'teamwain.config.json']) {
        const text = readFileSync(join(p.dir, file), 'utf8');
        const r = withMain(p, () => rmSync(join(p.dir, file)), () => reviewRisk(p, { ...SMALL, [file]: text }));
        assert.notEqual(r.code, 0, file);
        assert.match(r.err, /not found/, file);
      }
    });
    test('a new Firebase project (its data folders do not exist yet): a small change is A, a protected path is B', () => {
      const p = withFirebase[lang];
      const { files } = JSON.parse(readFileSync(join(p.dir, 'teamwain.config.json'), 'utf8'));
      assert.ok(!existsSync(join(p.dir, files.fingerprintsDir)), 'the case this test is about');
      assertJudged(p, ['src/auth/login.js', `${files.fingerprintsDir}/default.json`, '.husky/pre-push']);
    });
    test('hook paths of any shape protect the hooks, in any letter case', () => {
      for (const [hooksPaths, hooks] of [
        ['.husky/**', ['.husky/pre-push', '.Husky/x', '.husky']],
        ['**/.husky/**', ['.husky/pre-push', 'app/.husky/pre-push']],
        ['scripts/hooks/*.sh', ['scripts/hooks/check.sh', 'scripts/Hooks/check.SH']],
        ['lefthook.yml', ['lefthook.yml']],
      ]) assertJudged(withHooks(projects[lang], hooksPaths), hooks);
      const odd = reviewRisk(withHooks(projects[lang], '.{husky,githooks}/**'), SMALL);
      assert.deepEqual([odd.code, odd.mode], [0, 'B'], `a shape we cannot compare = B for every change: ${odd.err}`);
    });
    test('hook paths are never run by the shell and come out as written', () => {
      const p = projects[lang];
      const mark = join(p.tmp, 'executed');
      const odd = `a"b/** $(touch\${IFS}${mark})/** \`touch\${IFS}${mark}\`/**`;
      const r = reviewRisk(withHooks(p, odd), { '.claude/x.md': 'x\n' });
      assert.ok(!existsSync(mark), 'the shell ran a part of the path');
      assert.deepEqual([r.code, r.mode], [0, 'B'], r.err);
      assert.ok(r.reasons.some((x) => x.endsWith(odd)), String(r.reasons));
    });
    for (const [kind, all] of [['plain', projects], ['Firebase', withFirebase]]) test(`an installed ${kind} project gets the repair by \`teamwain sync\`, also with its own hook folders`, () => {
      const p = all[lang];
      const file = join(p.dir, '.claude', 'routines', 'recenzent.md');
      withMain(p, () => {
        // The instruction as the older version wrote it, recorded in the manifest as ours.
        const old = readFileSync(file, 'utf8').replace('loadRisk(dir)', "loadRisk(dir + '/deploy/risk.json')").replace(/\.\.\.\[[^\]]*\]\]\.some/, '...[".husky/**"]].some');
        assert.match(old, /loadRisk\(dir \+ '/);
        assert.ok(old.includes('...[".husky/**"]'));
        writeFileSync(file, old);
        const manifestFile = join(p.dir, MANIFEST_FILE);
        const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
        manifest.files['.claude/routines/recenzent.md'] = entryOf(old, true);
        writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
      }, () => {
        const before = reviewRisk({ ...p, texts: { 'recenzent.md': readFileSync(file, 'utf8') } }, SMALL);
        assert.notEqual(before.code, 0, 'the old instruction crashes');
        setHooks(p, '.husky/** .githooks/**');
        git(p.dir, 'add', '-A');
        git(p.dir, 'commit', '-q', '-m', 'sync');
        git(p.dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
        assertJudged({ ...p, texts: { 'recenzent.md': readFileSync(file, 'utf8') } }, ['src/auth/login.js', '.husky/pre-push', '.githooks/pre-push']);
      });
    });
  });
}
