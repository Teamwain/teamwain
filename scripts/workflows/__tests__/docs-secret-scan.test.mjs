// T234 (#1511): a proposal that changes only documentation is scanned for passwords and keys. The steps are taken from the workflow itself and run in order over a real
// git repository of a new project: the classifier of the default branch, then every step the class `docs` runs. Made-up keys only, no network.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { STARTER_DIR, STARTER_FILES, starterFilesSection } from '#core/init/starter.mjs';
import { NOT_SCANNED, SCANNED } from '#core/checks/lib/secret-checks.mjs';
import { fakeKeys } from '#core/security/secret-scan.mjs';
import { ACTIONS_DIR, REPO, WF_DIR, read } from './wf-helpers.mjs';

const KEY = fakeKeys().github;
const LIST = 'deploy/local-checks.json';
const DOCS = "steps.cls.outputs.kind == 'docs'";
const steps = parse(read(join(WF_DIR, 'teamwain-lib-pr-tests.yml'))).jobs['pr-tests'].steps;
const docsSteps = steps.filter((s) => s.if === DOCS);
const actionScript = (name) => parse(read(join(ACTIONS_DIR, name, 'action.yml'))).runs.steps[0].run;

let base;
before(() => { base = mkdtempSync(join(tmpdir(), 'docs-scan-')); });
after(() => rmSync(base, { recursive: true, force: true }));

const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GITHUB_|ACTIONS_|RUNNER_|TEAMWAIN_)/.test(k)));
const withoutChecks = (...names) => (text) => { const doc = JSON.parse(text); return JSON.stringify({ ...doc, checks: doc.checks.filter((c) => !names.includes(c.name)) }); };

/** A new project on `main` (its list of checks changed by `list`) and a branch with `files`; returns the folder of the checkout. */
function project(name, files, list = (t) => t) {
  const dir = join(base, name, 'repo');
  const put = (p, text) => { mkdirSync(dirname(join(dir, p)), { recursive: true }); writeFileSync(join(dir, p), text); };
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, env: cleanEnv(), stdio: 'ignore' });
  for (const f of STARTER_FILES) { mkdirSync(dirname(join(dir, f.path)), { recursive: true }); copyFileSync(join(REPO, 'templates', STARTER_DIR, f.template), join(dir, f.path)); }
  put(LIST, list(readFileSync(join(dir, LIST), 'utf8')));
  put('teamwain.config.json', JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/demo', defaultBranch: 'main', timezone: 'UTC' }, trust: { actors: ['a'] }, adapters: { deploy: 'none', approve: 'none', notify: 'console' }, files: starterFilesSection() }));
  put('README.md', '# Demo\n');
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'main');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-q', '-b', 'change');
  for (const [p, text] of Object.entries(files)) put(p, text);
  git('add', '-A'); git('commit', '-q', '-m', 'change');
  return dir;
}

/** The part of the job after the checkout, for the class `docs`: `{ kind, code, out, summary }`. */
function runDocsJob(dir) {
  const temp = join(dir, '..', 'temp');
  mkdirSync(temp, { recursive: true });
  const file = (n) => { const p = join(temp, n); writeFileSync(p, ''); return p; };
  const output = file('output'); const summary = file('summary');
  const env = { ...cleanEnv(), RUNNER_TEMP: temp, GITHUB_WORKSPACE: dir, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, GITHUB_ACTIONS: 'true' };
  const bash = (script, extra) => spawnSync('bash', ['-eo', 'pipefail', '-c', script], { cwd: dir, encoding: 'utf8', env: { ...env, ...extra }, timeout: 120_000 });
  const cls = bash(actionScript('trusted-classify'), { BASE_BRANCH: 'main', ACTION_ROOT: join(ACTIONS_DIR, 'trusted-classify') });
  assert.equal(cls.status, 0, cls.stdout + cls.stderr);
  const kind = /^kind=(.*)$/m.exec(readFileSync(output, 'utf8'))[1];
  const fill = (v) => String(v ?? '').replaceAll('${{ runner.temp }}', temp).replaceAll('${{ github.workspace }}', dir);
  let code = 0; let out = '';
  for (const s of kind === 'docs' ? docsSteps : []) {
    const extra = Object.fromEntries(Object.entries(s.env ?? {}).map(([k, v]) => [k, fill(v)]));
    const name = /^teamwain\/teamwain\/actions\/([a-z-]+)@/.exec(s.uses ?? '')?.[1];
    const r = name ? bash(actionScript(name), { ...extra, TASK: s.with.task, TASK_ARGS: fill(s.with.args), ALLOW_FAILURE: 'false', STDOUT_FILE: '', ACTION_ROOT: join(ACTIONS_DIR, name) }) : bash(fill(s.run), extra);
    out += r.stdout + r.stderr;
    if (r.status !== 0) { code = r.status; break; }
  }
  return { kind, code, out, summary: readFileSync(summary, 'utf8') };
}

describe('a proposal that changes only documentation (T234)', () => {
  test('a key in README.md is red, with the place and never the value', () => {
    const r = runDocsJob(project('key', { 'README.md': `# Demo\ntoken: ${KEY}\n` }));
    assert.equal(r.kind, 'docs');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /README\.md:2 {2}github/);
    assert.ok(!(r.out + r.summary).includes(KEY), 'the value must not be printed');
  });

  test('no key: green, and only the two tools that read files ran', () => {
    const r = runDocsJob(project('clean', { 'README.md': '# Demo\nmore text\n' }));
    assert.equal(r.kind, 'docs');
    assert.equal(r.code, 0, r.out);
    assert.deepEqual([...r.out.matchAll(/✅ (\S+) \(/g)].map((m) => m[1]), ['ai-addon-guard', 'secret-scan']);
    assert.match(r.summary, new RegExp(SCANNED));
  });

  test('a project without the scan in its list stays green and the summary says it in one sentence', () => {
    const r = runDocsJob(project('older', { 'README.md': `token: ${KEY}\n` }, withoutChecks('secret-scan', 'ai-addon-guard')));
    assert.equal(r.code, 0, r.out);
    assert.equal(r.summary, `### ${NOT_SCANNED}\n`);
  });

  test('the class docs installs nothing, gets no secret and adds no job', () => {
    const wf = parse(read(join(WF_DIR, 'teamwain-lib-pr-tests.yml')));
    assert.deepEqual(Object.keys(wf.jobs), ['pr-tests']);
    assert.deepEqual(wf.permissions, { contents: 'read' });
    assert.equal(docsSteps.length, 1);
    assert.doesNotMatch(JSON.stringify(docsSteps), /secrets\.|INSTALL_COMMAND|install-command|github\.token/);
    assert.equal(steps.find((s) => s.name === 'Install dependencies').if, "steps.cls.outputs.kind != 'docs'");
  });
});
