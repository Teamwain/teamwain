// T212 (#1423): a role a person starts in ChatGPT (`ai.mode: person-start`) finds the tools and reads the project. The commands are taken from the installed roles and run in a folder that looks like the environment of
// Codex cloud: no hook of Claude ran, no `origin`, a private project (without a login 404). No network: git goes to local folders, `gh` and `curl` are fakes. Not tried live.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runInit } from '../init.mjs';
import { runSync } from '../sync.mjs';
import { HOOK_FILE, HOOK_TOOLS_END, PREPARE_COMMAND, textForPerson } from '../person-text.mjs';
import { TEAMWAIN_ROOT } from '../plan.mjs';
import { LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';
import { tmp as folder, tree, read } from './helpers.mjs';

const made = [];
const tmp = () => { const d = folder(); made.push(d); return d; };
after(() => { for (const d of made) rmSync(d, { recursive: true, force: true }); });
const REPO = 'acme/demo', WEB = 'https://github.com/';
const ID = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_CONFIG_GLOBAL: '/dev/null' };
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, ...ID } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const commit = (cwd, tag) => { git(cwd, 'add', '-A', '-f'); git(cwd, 'commit', '-q', '-m', 'x', '--allow-empty'); if (tag) git(cwd, 'tag', tag); };
const install = (dir, o = {}) => { const r = runInit({ dir, repo: REPO, owner: 'acme', deploy: 'none', sessions: 'codex', aiMode: 'person-start', language: 'en', ref: 'v1', packageJson: 'create', ...o }); assert.equal(r.code, 0, r.lines.join('\n')); return dir; };
const role = (dir, name) => read(dir, `.claude/routines/${name}.md`);
/** The commands of the n-th block of a text, without the indent of the list. */
const block = (text, n = 0) => [...text.matchAll(/^ *(?:\d+\. )?```bash\n([\s\S]*?)^ *```$/gm)][n][1].replace(/^ {3}/gm, '');

const META = 'label: X-1\nmodel: sonnet\npriority: 2\nrisk: A\ntouches: +src/a.ts\nbudget: 45';
const TASK = { number: 10, title: 'A step', state: 'open', user: { login: 'acme' }, author_association: 'OWNER', labels: [{ name: 'prompt' }, { name: 'prompt:ready' }], body: `<!-- prompt-meta v1\n${META}\n-->\nMODEL: sonnet\n\n${['CONTEXT', 'STEP 0', 'Acceptance criteria', 'Production verification', 'STOP', 'DO NOT', 'REPORT'].map((s) => `## ${s}\n- text\n`).join('\n')}` };

/** The environment: `hosts` holds the repositories "on GitHub", `target` is where the tools belong; `login` = GitHub is connected. */
function cloud({ small = false } = {}) {
  const hosts = tmp(), work = tmp(), bin = tmp(), target = join(tmp(), 'teamwain');
  const source = join(hosts, REPO), tools = join(hosts, 'teamwain', 'teamwain');
  mkdirSync(source, { recursive: true }); mkdirSync(join(tools, 'bin'), { recursive: true });
  install(source, { teamwainDir: target }); git(source, 'init', '-q', '-b', 'main'); commit(source);
  if (small) writeFileSync(join(tools, 'bin', 'teamwain.mjs'), '// v1\n');
  else for (const d of ['core', 'bin', 'locales', 'schemas', 'package.json']) cpSync(join(TEAMWAIN_ROOT, d), join(tools, d), { recursive: true, filter: (f) => !f.includes('__tests__') });
  git(tools, 'init', '-q'); commit(tools, 'v1');
  cpSync(source, work, { recursive: true }); git(work, 'checkout', '-q', '-b', 'work'); // the clone of Codex: its own branch and no `origin`
  const fake = (name, text) => { writeFileSync(join(bin, name), `#!/bin/bash\n${text}\n`); chmodSync(join(bin, name), 0o755); };
  fake('gh', `echo "gh $*" >> "${bin}/calls"\n[ -f "${bin}/login" ] || { echo '{"message":"Not Found"}'; exit 1; }\ncase "$2" in *issues?*) cat "${bin}/tasks.json";; *) echo '[]';; esac`);
  fake('curl', `echo "curl $*" >> "${bin}/calls"\necho "curl: (22) The requested URL returned error: 404" >&2; exit 22`);
  writeFileSync(join(bin, 'tasks.json'), JSON.stringify([TASK]));
  const connect = (on) => (on ? writeFileSync(join(bin, 'login'), '') : rmSync(join(bin, 'login'), { force: true }));
  connect(true);
  const env = (from) => ({ PATH: `${bin}:${process.env.PATH}`, HOME: bin, ...ID, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${from}/.insteadOf`, GIT_CONFIG_VALUE_0: WEB });
  const run = (script, { from = hosts, more = {} } = {}) => spawnSync('bash', ['-c', script], { cwd: work, encoding: 'utf8', env: { ...env(from), ...more } });
  const prepare = (o) => { const r = run(block(role(work, 'hodinova').split('PREPARATION IN CHATGPT')[1]), o); assert.equal(r.status, 0, r.stderr); return { ...r, last: r.stdout.trim().split('\n').at(-1) }; };
  return { source, tools, work, target, bin, connect, run, prepare, there: () => existsSync(join(target, 'bin', 'teamwain.mjs')), rest: () => readdirSync(join(target, '..')) };
}

describe('T212: ChatGPT without the hook of Claude', () => {
  test('the preparation brings the tools and the Implementer gets as far as `claim` with the task of a private project', () => {
    const c = cloud();
    assert.equal(c.there(), false);
    const p = c.prepare(); assert.equal(p.last, 'READY', p.stdout + p.stderr); assert.equal(c.there(), true);
    const text = role(c.work, 'implementator').split('## STEP 1 ')[1];
    const steps = [0, 1, 2].map((n) => block(text, n)).join('\n').replace(/^.*<d>.*\n/m, '').replace('<model from the Routine prompt> [N from the payload]', 'sonnet');
    const r = c.run(`${steps}\necho "exit $?"\ncat "$TMP/issues.json"`);
    assert.doesNotMatch(r.stderr, /Cannot find|No such file|curl/);
    // T214 (#1435): nobody writes a review of the task in this mode, the check by the machine stands in for it, so `claim` prints the number (a small task of risk A)
    assert.match(r.stdout, /^10$/m, r.stdout.slice(0, 600)); assert.match(r.stdout, /^exit 0$/m);
    assert.ok(r.stdout.includes('"number": 10') || r.stdout.includes('"number":10'));
  });

  test('without GitHub connected (404): one clear sentence, no work; the same for a project that cannot be fetched', () => {
    const c = cloud({ small: true }); c.connect(false);
    assert.equal(c.prepare().last, 'MISSING github');
    const text = role(c.work, 'hodinova');
    for (const k of ['project', 'tools', 'github']) assert.match(text, new RegExp(`^- \`MISSING ${k}\`: end without a write .*ChatGPT.*"$`, 'm'));
    assert.match(text, /A private project cannot be read without GitHub connected/);
    assert.match(role(c.work, 'implementator'), /with the reason "ChatGPT cannot read the tasks of the project acme\/demo\./);
    assert.equal(c.prepare({ from: join(c.bin, 'nowhere') }).last, 'MISSING project');
  });

  test('no download, another version, run twice: a clear end and never half of the tools', () => {
    const c = cloud({ small: true });
    rmSync(join(c.tools, '.git'), { recursive: true });
    const none = c.prepare(); assert.equal(none.last, 'MISSING tools'); assert.match(none.stderr, /WARNING: teamwain \(teamwain\/teamwain @ v1 of origin\/main\)/); assert.deepEqual(c.rest(), []);
    git(c.tools, 'init', '-q'); commit(c.tools, 'v1');
    for (let i = 0; i < 2; i += 1) { assert.equal(c.prepare().last, 'READY'); assert.deepEqual(c.rest(), ['teamwain']); assert.equal(read(c.target, 'bin/teamwain.mjs'), '// v1\n'); }
    const manifest = join(c.source, '.teamwain', 'manifest.json'); writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), ref: 'v2' })); commit(c.source);
    assert.equal(c.prepare().last, 'MISSING tools', 'the version of the project does not exist: neither the old one nor the newest one runs'); assert.deepEqual(c.rest(), []);
    writeFileSync(join(c.tools, 'bin', 'teamwain.mjs'), '// v2\n'); commit(c.tools, 'v2'); writeFileSync(join(c.tools, 'bin', 'teamwain.mjs'), '// newest\n'); commit(c.tools);
    assert.equal(c.prepare().last, 'READY'); assert.equal(read(c.target, 'bin/teamwain.mjs'), '// v2\n');
  });

  test('the script of a change under review never runs: the hook comes from the default branch', () => {
    const c = cloud({ small: true });
    writeFileSync(join(c.work, HOOK_FILE), `touch "${c.bin}/foreign"\n`); commit(c.work);
    assert.equal(c.prepare().last, 'READY'); assert.equal(existsSync(join(c.bin, 'foreign')), false);
  });

  test('the setup script of the environment is the same hook as it is', () => {
    const c = cloud({ small: true }); git(c.work, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    for (const cmd of ['npm']) { writeFileSync(join(c.bin, cmd), '#!/bin/bash\nexit 0\n'); chmodSync(join(c.bin, cmd), 0o755); }
    const r = c.run(PREPARE_COMMAND); assert.equal(r.status, 0, r.stderr); assert.equal(c.there(), true); assert.match(r.stdout, /Dependencies installed/);
    assert.ok(readFileSync(join(TEAMWAIN_ROOT, 'templates', 'hooks', 'session-start.sh'), 'utf8').split('\n').some((l) => l.startsWith(HOOK_TOOLS_END)), 'the line where the part with the tools ends');
  });
});

describe('T212: what is installed', () => {
  test('every language: the tools in the cloud folder, no anonymous read alone, no token, no drift', () => {
    resetMissing();
    for (const language of LANGUAGES) {
      const dir = install(tmp(), { language });
      const roles = tree(dir).filter((f) => f.startsWith('.claude/routines/')).map((f) => [f, read(dir, f)]);
      assert.match(role(dir, 'implementator'), /node \/tmp\/teamwain\/core\/dispatch\/bin\/claim-input\.mjs/);
      for (const [f, text] of roles) {
        assert.ok(!text.includes(TEAMWAIN_ROOT), `${f} names the package path`);
        assert.doesNotMatch(text, /^ *curl -fsS "https:\/\/api/m, `${language} ${f}`); assert.doesNotMatch(text, /REST[ -]API[^"]{0,40}["“”]/, `${language} ${f}`);
        assert.doesNotMatch(text, /gh auth login|GITHUB_TOKEN=|GH_TOKEN=/, f);
      }
      assert.equal(role(dir, 'hodinova').match(/MISSING github`/g).length, 1);
      assert.equal(runSync({ dir, check: true, ref: 'v1' }).code, 0);
    }
    assert.deepEqual(missingKeys(), []);
  });

  test('the other modes do not know about it', () => {
    for (const o of [{ sessions: 'claude-routines' }, { sessions: 'claude-routines', aiMode: 'chat-task' }, { sessions: 'codex' }, { sessions: 'copilot', aiMode: 'github-automation' }]) {
      const dir = install(tmp(), { aiMode: undefined, ...o });
      assert.doesNotMatch(role(dir, 'hodinova'), /MISSING github|IN CHATGPT/); assert.match(role(dir, 'implementator'), /^ *curl -fsS "https:\/\/api/m);
    }
  });

  test('a procedure without step 1 is an error, never a role without the preparation', () => {
    assert.throws(() => textForPerson('# nothing', { name: 'hodinova.md', repo: REPO, branch: 'main', teamwainDir: '/t', lang: 'en' }), /no step 1/);
  });
});
