// T24q (#1076): RUNS the bash of the agent job of teamwain-lib-agent-session.yml: the isolation of opencode / gemini / aider and the search of the result for the agent's own credentials.
// Fake values are made at run time; nothing token-looking rests in this file.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';
import { START_BEGIN, START_END, WORKFLOW, isToken, loginBlockOf, renderInlineLoginScan, renderInlineLoginStart, renderLoginBlock, renderStartBlock, tokensOf } from '../login-scan.mjs';
import { REPO } from './wf-helpers.mjs';

const text = readFileSync(join(REPO, WORKFLOW), 'utf8');
const steps = parse(text).jobs.agent.steps;
const stepOf = (name) => steps.find((s) => s.name?.startsWith(name));
const ISOLATE = stepOf('Check the isolation'); const RUN = stepOf('Run the agent'); const PATCH = stepOf('Make the patch'); const WITHHOLD = stepOf('Withhold the result');
const secret = () => `v1.${randomBytes(30).toString('base64url')}-A1`;
const sh = (step, box, env = {}) => {
  const r = spawnSync('bash', ['-c', step.run], { cwd: box.ws, encoding: 'utf8', env: { ...box.env, ...env } });
  return { status: r.status, out: r.stdout + r.stderr };
};

/** A runner in a temporary folder: home > work folder > workspace + temp, like on a real machine. `bin` = programs put first on PATH. `root` = where it lies. */
function runner(t, { bin = {}, root = tmpdir() } = {}) {
  const base = realpathSync(mkdtempSync(join(root, '.agent-iso-')));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const home = join(base, 'home'); const ws = join(home, 'work', 'repo', 'repo'); const tmp = join(home, 'work', '_temp'); const agentHome = join(base, 'agent-home'); const binDir = join(base, 'bin');
  for (const d of [join(ws, 'in'), join(ws, 'work'), tmp, agentHome, binDir]) mkdirSync(d, { recursive: true });
  writeFileSync(join(ws, 'in', 'prompt.md'), 'do it');
  writeFileSync(join(ws, 'work', 'a.txt'), 'old\n');
  const git = (...a) => execFileSync('git', a, { cwd: join(ws, 'work'), stdio: 'pipe' });
  git('init', '-q'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'x');
  execFileSync('mv', [join(ws, 'work', '.git'), join(tmp, 'gitdir')]);
  for (const [n, body] of Object.entries(bin)) { writeFileSync(join(binDir, n), `#!/bin/bash\n${body}\n`); chmodSync(join(binDir, n), 0o755); }
  const file = (n) => join(tmp, n);
  for (const n of ['out', 'env']) writeFileSync(file(n), '');
  const env = { PATH: `${binDir}:${dirname(process.execPath)}:${process.env.PATH}`, HOME: home, RUNNER_TEMP: tmp, RUNNER_WORKSPACE: dirname(ws), GITHUB_WORKSPACE: ws, GITHUB_OUTPUT: file('out'), GITHUB_ENV: file('env'), AGENT_HOME_IN: agentHome };
  return { base, home, ws, tmp, agentHome, env, read: (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null) };
}
const login = (box, rel, body) => { const p = join(box.agentHome, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, body, { mode: 0o600 }); return p; };
const USER = { id: 'if [ "$1" = -u ]; then echo 1000; else exec /usr/bin/id "$@"; fi' };
const refused = (box) => { assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=false/); return box.read(join(box.ws, 'result', 'not-started.md')); };

const SETTINGS = 'model: anthropic/claude-sonnet-4-5\n';

describe('the generated login scan', () => {
  test('the workflow carries exactly the render', () => {
    assert.equal(loginBlockOf(text, START_BEGIN, START_END), renderStartBlock(), 'run: node scripts/workflows/login-scan.mjs --write');
    assert.ok(!renderInlineLoginStart().includes('${{') && !/^JS$/m.test(renderInlineLoginStart()));
    assert.equal(loginBlockOf(text), renderLoginBlock(), 'run: node scripts/workflows/login-scan.mjs --write');
    assert.ok(!renderInlineLoginScan().includes('${{') && !/^JS$/m.test(renderInlineLoginScan()));
  });
  test('tokens are picked from JSON, .env and YAML; names, dates, addresses, e-mails and names of variables are not', () => {
    const a = secret(); const b = secret(); const c = secret();
    assert.deepEqual(tokensOf('auth.json', JSON.stringify({ auth_mode: 'chatgpt', last_refresh: '2026-12-25T07:08:06.123Z', tokens: { access_token: a, list: [b] }, email: 'somebody.long@example.com', scope: 'openid profile offline_access', url: 'https://example.com/a/long/path/1' })), [a, b]);
    assert.deepEqual(tokensOf('.env', `# note\nexport GEMINI_API_KEY="${a}"\nMODE=short\n`), [a]);
    const yml = tokensOf('.aider.conf.yml', `model: provider/some-long-model-name\nopenai-api-key: ${a}\napi-key:\n  - gemini=${b}\n  - other=${c}\nenv-name: OPENAI_API_KEY\n`);
    for (const v of [a, b, c]) assert.ok(yml.includes(v));
    assert.ok(!yml.some((v) => /model-name|OPENAI_API_KEY/.test(v)));
    assert.ok(!isToken('OPENAI_API_KEY', true));
  });
  test('.env and YAML: an ordinary setting is not a token, even with a digit in it; only a value under a secret name counts', () => {
    const a = secret(); const b = secret();
    assert.deepEqual(tokensOf('.aider.conf.yml', `${SETTINGS}weak-model: gemini/gemini-2.5-flash-preview-05-20\n`), []);
    assert.deepEqual(tokensOf('.env', 'AIDER_MODEL=anthropic/claude-sonnet-4-5\nGOOGLE_CLOUD_PROJECT=my-long-project-name-123456\nGOOGLE_APPLICATION_CREDENTIALS=/srv/agent/service-account-1.json\nGEMINI_AUTH_TYPE=oauth-personal\n'), []);
    assert.deepEqual(tokensOf('.aider.conf.yml', `${SETTINGS}openai-api-key: ${a} # the-key-of-project-42-for-tests\n`), [a]);
    assert.ok(tokensOf('.aider.conf.yml', `${SETTINGS}api-key:\n  - gemini=${a}\n`).includes(a));
    assert.deepEqual(tokensOf('.aider.conf.yml', `set-env:\n  - AWS_REGION_AND_ZONE=eu-central-1-long-name\n  - SOME_API_KEY=${b}\n`), [b]);
    assert.ok(tokensOf('.env', `PRIVATE_KEY="first\n${a}\n${b}"\nMODE=x\n`).includes(b), 'a value of more lines');
  });
});

describe('the result is searched for the credentials by value', () => {
  /** isolation (codex: only the login part) -> `work` = the agent -> patch -> check */
  const session = (t, { agent = 'codex', auth = 'home', before, work, final = 'done', key = '', bin }) => {
    const box = runner(t, { bin });
    if (before) for (const [rel, body] of Object.entries(before)) login(box, rel, body);
    let r = sh(ISOLATE, box, { AGENT: agent, AUTH: auth }); assert.equal(r.status, 0, r.out);
    assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/, r.out);
    const files = /^LOGIN_FILES=(.*)$/m.exec(box.read(box.env.GITHUB_ENV))?.[1] ?? '';
    work?.(box); writeFileSync(join(box.tmp, 'final.md'), final);
    r = sh(PATCH, box); assert.equal(r.status, 0, r.out);
    r = sh(WITHHOLD, box, { AUTH: auth, RESULT_KEY: key, LOGIN_FILES: files }); assert.equal(r.status, 0, r.out);
    return { found: box.read(join(box.ws, 'result', 'secret-found.md')), patch: box.read(join(box.ws, 'result', 'changes.patch')), out: r.out, box };
  };
  const put = (body, name = 'b.txt') => (box) => writeFileSync(join(box.ws, 'work', name), body);
  const auth = (v) => ({ 'auth.json': JSON.stringify({ auth_mode: 'chatgpt', tokens: { access_token: v } }) });
  const withheld = (r, v) => { assert.ok(r.found, r.out); assert.match(r.found, /^## REPORT pro Chat/); assert.equal(r.patch, null); assert.ok(!r.found.includes(v) && !r.out.includes(v)); assert.ok(!existsSync(join(r.box.tmp, 'login'))); };

  test('a clean result passes and the copy of the login is removed', (t) => {
    const r = session(t, { before: auth(secret()), work: put('plain change\n') });
    assert.equal(r.found, null); assert.match(r.patch, /plain change/); assert.ok(!existsSync(join(r.box.tmp, 'login')));
  });
  const V = secret(); const mid = Math.floor(V.length / 2);
  const forms = {
    plain: `x = "${V}"\n`, 'split over lines': `${V.slice(0, mid)}\n${V.slice(mid)}\n`, 'split string literals': `"${V.slice(0, mid)}" +\n    "${V.slice(mid)}"\n`, 'in a binary file': Buffer.concat([Buffer.alloc(9000), Buffer.from(V)]),
    ...Object.fromEntries([0, 1, 2].map((n) => [`base64, alignment ${n}`, `${Buffer.from(`${'p'.repeat(n)}${V}tail`).toString('base64')}\n`])),
    'base64 wrapped': `${Buffer.from(`{"t":"${V}"}`).toString('base64').replace(/(.{20})/g, '$1\n')}\n`,
  };
  for (const [name, body] of Object.entries(forms)) test(`home: ${name} -> the whole result is withheld, no value anywhere`, (t) => withheld(session(t, { before: auth(V), work: put(body) }), V));
  test('home: in the final message; a file NAME counts too', (t) => {
    withheld(session(t, { before: auth(V), work: put('x\n'), final: `token ${V}` }), V);
    withheld(session(t, { before: auth(V), work: put('x\n', V) }), V);
  });
  test('home: a login renewed during the run is searched for as well, the old one too', (t) => {
    const next = secret(); const renew = (leak) => (box) => { login(box, 'auth.json', auth(next)['auth.json']); put(leak)(box); };
    withheld(session(t, { before: auth(V), work: renew(next) }), next);
    withheld(session(t, { before: auth(V), work: renew(V) }), V);
  });
  test('home: a login that is gone or unreadable after the run withholds the result', (t) => {
    for (const spoil of [(p) => rmSync(p), (p) => writeFileSync(p, `not json ${V}`), (p) => writeFileSync(p, '{}') || rmSync(p) || mkdirSync(p)]) {
      const r = session(t, { before: auth(V), work: (box) => { spoil(join(box.agentHome, 'auth.json')); put('x\n')(box); } });
      withheld(r, V); assert.match(r.found, /nešlo ověřit/);
    }
  });
  test('API key: found by value, split and in base64; no key = nothing to search for', (t) => {
    for (const f of ['plain', 'split over lines', 'base64, alignment 1']) withheld(session(t, { auth: 'api-key', key: V, work: put(forms[f]) }), V);
    assert.equal(session(t, { auth: 'endpoint', work: put('x\n') }).found, null);
  });
  test('API key of more lines, all of them short: still searched for', (t) => {
    const lines = [0, 1, 2].map(() => randomBytes(6).toString('hex')); const key = lines.join('\n');
    withheld(session(t, { auth: 'api-key', key, work: put(`x\n${key}\n`) }), lines[0]);
    withheld(session(t, { auth: 'api-key', key, work: put(`only ${lines[1]} of it\n`) }), lines[1]);
    assert.equal(session(t, { auth: 'api-key', key, work: put('x\n') }).found, null);
  });
  test('aider: the name of the model in the settings and in the message does not withhold clean work; the key next to it does', (t) => {
    const opts = { agent: 'aider', bin: { ...USER, bwrap: 'exit 0' }, before: { '.aider.conf.yml': `${SETTINGS}openai-api-key: ${V}\n` }, final: 'Model: anthropic/claude-sonnet-4-5 with diff edit format' };
    assert.equal(session(t, { ...opts, work: put('x\n') }).found, null);
    withheld(session(t, { ...opts, work: put(`${V}\n`) }), V);
  });
  test('aider: settings without any token (the login lies elsewhere) = the session does not start and says why', (t) => {
    const box = runner(t, { bin: { ...USER, bwrap: 'exit 0' } }); login(box, '.aider.conf.yml', SETTINGS); login(box, '.aws/credentials', `aws_secret_access_key=${V}\n`);
    const r = sh(ISOLATE, box, { AGENT: 'aider', AUTH: 'home' }); assert.equal(r.status, 0, r.out);
    const why = refused(box); assert.match(why, /není žádný klíč ani token/); assert.match(why, /`\.aider\.conf\.yml`, `\.env`/);
    assert.ok(!existsSync(join(box.tmp, 'sandbox.nul')));
  });
  test('no node on the machine: codex starts (its action installs node later), the other agents stop with the reason', (t) => {
    const bare = (box) => { // the usual PATH without the folders that hold node; a program the step needs from such a folder is linked
      const dir = join(box.base, 'no-node'); mkdirSync(dir);
      const all = process.env.PATH.split(':').filter(Boolean); const kept = all.filter((d) => !existsSync(join(d, 'node')));
      for (const n of ['bash', 'cat', 'cp', 'dirname', 'head', 'mkdir', 'mv', 'readlink', 'realpath', 'rm', 'tr', 'uname']) {
        if (!kept.some((d) => existsSync(join(d, n)))) symlinkSync(join(all.find((d) => existsSync(join(d, n))), n), join(dir, n));
      }
      return { PATH: [join(box.base, 'bin'), ...kept, dir].join(':') };
    };
    const box = runner(t, { bin: USER }); login(box, 'auth.json', auth(V)['auth.json']);
    const path = bare(box); assert.notEqual(spawnSync('bash', ['-c', 'command -v node'], { env: path }).status, 0);
    let r = sh(ISOLATE, box, { ...path, AGENT: 'codex', AUTH: 'home' }); assert.equal(r.status, 0, r.out);
    assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/, r.out); assert.match(box.read(box.env.GITHUB_ENV), /^LOGIN_FILES=auth\.json/m);
    // the check after the run: with node it finds the leak, still without node it withholds everything
    for (const env of [{}, path]) {
      const b = runner(t, { bin: USER }); login(b, 'auth.json', auth(V)['auth.json']);
      assert.equal(sh(ISOLATE, b, { ...path, AGENT: 'codex', AUTH: 'home' }).status, 0);
      put(`${V}\n`)(b); assert.equal(sh(PATCH, b).status, 0);
      r = sh(WITHHOLD, b, { ...env, AUTH: 'home', LOGIN_FILES: 'auth.json .credentials.json' });
      assert.ok(b.read(join(b.ws, 'result', 'secret-found.md')), r.out); assert.equal(b.read(join(b.ws, 'result', 'changes.patch')), null);
    }
    for (const [agent, a, files] of [['aider', 'home', { '.env': `SOME_API_KEY=${V}\n` }], ['gemini', 'api-key', {}]]) {
      const b = runner(t, { bin: { ...USER, bwrap: 'exit 0' } }); for (const [f, body] of Object.entries(files)) login(b, f, body);
      r = sh(ISOLATE, b, { ...bare(b), AGENT: agent, AUTH: a }); assert.equal(r.status, 0, r.out); assert.match(refused(b), /chybí Node\.js/);
    }
  });
  test('a node too old for the check: codex starts (its action brings a newer one), the other agents stop and say which version is needed', (t) => {
    const old = (v) => { // the real node without what the old one lacks, telling the old version
      const box = runner(t, { bin: { ...USER, bwrap: 'exit 0', node: `exec "${process.execPath}" -r "$(dirname "$0")/old.cjs" "$@"` } });
      writeFileSync(join(box.base, 'bin', 'old.cjs'), `delete String.prototype.replaceAll; Object.defineProperty(process, 'version', { value: '${v}' });`);
      return box;
    };
    for (const v of ['v12.22.12', 'v14.21.3', 'broken']) {
      let box = old(v); login(box, 'auth.json', auth(V)['auth.json']);
      let r = sh(ISOLATE, box, { AGENT: 'codex', AUTH: 'home' }); assert.equal(r.status, 0, r.out);
      assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/, r.out); assert.match(box.read(box.env.GITHUB_ENV), /^LOGIN_FILES=auth\.json/m);
      put('x\n')(box); assert.equal(sh(PATCH, box).status, 0); // still the old one after the run: withheld, never let through
      r = sh(WITHHOLD, box, { AUTH: 'home', LOGIN_FILES: 'auth.json .credentials.json' }); assert.ok(box.read(join(box.ws, 'result', 'secret-found.md')), r.out);
      for (const a of ['home', 'api-key']) {
        box = old(v); login(box, '.env', `SOME_API_KEY=${V}\n`);
        r = sh(ISOLATE, box, { AGENT: 'aider', AUTH: a }); assert.equal(r.status, 0, r.out);
        const why = refused(box); assert.match(why, /příliš starý Node\.js/); assert.match(why, /verze 16 nebo novější/); assert.doesNotMatch(why, /poškozený/);
      }
    }
  });
  test('gemini: the MCP login is a JSON array; the session starts and its token is searched for', (t) => {
    const before = { '.gemini/mcp-oauth-tokens.json': JSON.stringify([{ serverName: 'docs', token: { accessToken: V, tokenType: 'Bearer' }, updatedAt: 1 }]) };
    const opts = { agent: 'gemini', bin: { ...USER, bwrap: 'exit 0' }, before };
    assert.equal(session(t, { ...opts, work: put('x\n') }).found, null);
    withheld(session(t, { ...opts, work: put(`${V}\n`) }), V);
  });
  test('an empty file next to a good login stops neither the session nor a clean result; empty files only do; a login emptied during the run withholds', (t) => {
    for (const empty of ['', ' \n']) {
      const before = { ...auth(V), '.credentials.json': empty };
      assert.equal(session(t, { before, work: put('x\n') }).found, null);
      withheld(session(t, { before, work: put(`${V}\n`) }), V);
      const box = runner(t); login(box, 'auth.json', empty);
      assert.equal(sh(ISOLATE, box, { AGENT: 'codex', AUTH: 'home' }).status, 0); assert.match(refused(box), /nebo je prázdný/);
    }
    for (const gone of ['', '{}']) withheld(session(t, { before: auth(V), work: (box) => { login(box, 'auth.json', gone); put('x\n')(box); } }), V);
  });
  test('the check after the run gets its variables; a missing or unknown one withholds the result', (t) => {
    assert.equal(WITHHOLD.env.AUTH, '${{ inputs.auth }}'); assert.equal(WITHHOLD.env.AGENT_HOME_IN, '${{ inputs.agent-home }}');
    assert.equal(WITHHOLD.env.RESULT_KEY, "${{ inputs.auth != 'home' && secrets.AGENT_API_KEY || '' }}");
    for (const env of [{ RESULT_KEY: V }, { AUTH: '', RESULT_KEY: V }, { AUTH: 'other', RESULT_KEY: V }, { AUTH: 'api-key' }, { AUTH: 'api-key', RESULT_KEY: '' }, { AUTH: 'endpoint' }, { AUTH: 'home' }]) {
      const box = runner(t); mkdirSync(join(box.ws, 'result')); put('x\n')(box); assert.equal(sh(PATCH, box).status, 0);
      const r = sh(WITHHOLD, box, env); assert.equal(r.status, 0, r.out);
      withheld({ found: box.read(join(box.ws, 'result', 'secret-found.md')), patch: box.read(join(box.ws, 'result', 'changes.patch')), out: r.out, box }, V);
    }
  });
  test('a broken JSON login has its own reason with the name of the file, also next to a good one; never its content', (t) => {
    for (const files of [{ 'auth.json': `{ "tokens": "${V}` }, { 'auth.json': auth(V)['auth.json'], '.credentials.json': `{ ${V}` }]) {
      const box = runner(t); for (const [f, b] of Object.entries(files)) login(box, f, b);
      const r = sh(ISOLATE, box, { AGENT: 'codex', AUTH: 'home' }); assert.equal(r.status, 0, r.out);
      const why = refused(box); assert.match(why, /není to platný JSON/); assert.ok(why.includes(`\`${Object.keys(files).at(-1)}\``)); assert.doesNotMatch(why, /žádný klíč ani token/);
      assert.ok(!why.includes(V) && !r.out.includes(V));
    }
  });
  test('no readable login = the session does not start (missing file; a store that is not JSON)', (t) => {
    for (const [agent, files] of [['codex', {}], ['gemini', { '.gemini/gemini-credentials.json': 'aa:bb:cc' }]]) {
      const box = runner(t, { bin: USER }); for (const [f, b] of Object.entries(files)) login(box, f, b);
      const r = sh(ISOLATE, box, { AGENT: agent, AUTH: 'home' }); assert.equal(r.status, 0, r.out);
      assert.match(refused(box), /nezačala/); assert.ok(!existsSync(join(box.tmp, 'sandbox.nul')));
    }
  });
});

describe('opencode, gemini and aider start only inside the sandbox', () => {
  const go = (box, env = {}) => sh(ISOLATE, box, { AGENT: 'aider', AUTH: 'api-key', ...env });
  test('root, a sandbox that does not work, an agent-home over the folders of the runner -> not started, with the reason', (t) => {
    let box = runner(t, { bin: { id: 'echo 0' } }); assert.equal(go(box).status, 0); assert.match(refused(box), /root/);
    box = runner(t, { bin: { ...USER, bwrap: 'echo "bwrap: setting up uid map: Permission denied" >&2; exit 1' } });
    const r = go(box); assert.equal(r.status, 0); assert.match(refused(box), /bubblewrap/); assert.match(r.out, /::error::.*uid map/);
    assert.ok(!existsSync(join(box.tmp, 'sandbox.nul')));
    box = runner(t, { bin: { ...USER, bwrap: 'exit 0' } }); login(box, '../home/.env', `API_KEY=${secret()}\n`);
    assert.equal(go(box, { AUTH: 'home', AGENT_HOME_IN: box.home }).status, 0); assert.match(refused(box), /agentHome/);
  });
  test('a self-hosted machine is never changed: sudo only behind the github-hosted check', (t) => {
    const box = runner(t, { bin: { ...USER, bwrap: 'exit 0', sudo: 'touch "$RUNNER_TEMP/sudo-called"' } });
    assert.equal(go(box, { RUNNER_ENVIRONMENT: 'self-hosted' }).status, 0); assert.ok(!existsSync(join(box.tmp, 'sudo-called')));
    assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/);
  });
  test('every later step waits for the check; the run goes through the sandbox; publish comments the reason before anything is applied', () => {
    for (const s of [RUN, PATCH, WITHHOLD, stepOf('Install the pinned agent'), stepOf('Codex (ChatGPT'), stepOf('Codex (OpenAI')]) assert.match(s.if, /steps\.isolation\.outputs\.ready == 'true'/, s.name);
    assert.ok(steps.indexOf(ISOLATE) < steps.findIndex((s) => s.uses?.startsWith('openai/')));
    const publish = parse(text).jobs.publish.steps.at(-1).run;
    assert.ok(publish.indexOf('result/not-started.md') > 0 && publish.indexOf('result/not-started.md') < publish.indexOf('git apply'));
  });

  test('the arguments of the sandbox hide every folder of the runner, /run and the other processes (runs everywhere, also as root without bubblewrap)', (t) => {
    const box = runner(t, { bin: { ...USER, bwrap: 'exit 0' } });
    const worker = join(box.base, 'runner', 'bin', 'Runner.Worker'); mkdirSync(dirname(worker), { recursive: true });
    copyFileSync(realpathSync('/bin/bash'), worker); chmodSync(worker, 0o755); // the step finds the folder of the runner through its parent process
    const r = spawnSync(worker, ['-c', '"$@"; exit $?', '_', 'bash', '-c', ISOLATE.run], { cwd: box.ws, encoding: 'utf8', env: { ...box.env, AGENT: 'aider', AUTH: 'api-key' } });
    assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/, r.stdout + r.stderr);
    const args = box.read(join(box.tmp, 'sandbox.nul')).split('\0');
    const hidden = args.flatMap((a, i) => (a === '--tmpfs' ? [args[i + 1]] : []));
    for (const d of [box.home, join(box.home, 'work'), box.tmp, box.ws, join(box.base, 'runner'), '/run', '/tmp', '/var/tmp']) assert.ok(hidden.includes(d), `not hidden: ${d}`);
    for (const a of ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--new-session', '--die-with-parent']) assert.ok(args.includes(a), a);
    assert.equal(args[args.indexOf('--cap-drop') + 1], 'ALL'); assert.deepEqual(args.slice(args.indexOf('--ro-bind'), args.indexOf('--ro-bind') + 3), ['--ro-bind', '/', '/']);
    const writable = args.flatMap((a, i) => (a === '--bind' ? [args[i + 1]] : []));
    assert.deepEqual(writable, [join(box.ws, 'work'), join(box.tmp, 'agent-home')]);
    assert.ok(args.lastIndexOf('--tmpfs') < args.indexOf('--bind'), 'a folder hidden after it was given back would hide the work');
  });

  // the real thing: needs bubblewrap, user namespaces and a normal user (the same conditions as the workflow)
  const works = process.getuid() !== 0 && spawnSync('bwrap', ['--unshare-user', '--ro-bind', '/', '/', 'true']).status === 0;
  test('REAL bubblewrap: the agent works in its folder and home, but sees no git folder, result, home or temp of the runner and gets no sudo', { skip: works ? false : 'needs a working bubblewrap and a non-root user' }, (t) => {
    // not under /tmp: the sandbox hides /tmp always, so the test would not see a missing folder
    const box = runner(t, { root: join(REPO, 'node_modules') }); writeFileSync(join(box.home, 'private'), 'x');
    let r = go(box); assert.equal(r.status, 0, r.out); assert.match(box.read(box.env.GITHUB_OUTPUT), /ready=true/, r.out);
    mkdirSync(join(box.tmp, 'agent'));
    const agent = join(box.tmp, 'agent', 'aider');
    writeFileSync(agent, `#!/bin/bash
for p in "${box.tmp}/gitdir" "${box.ws}/result" "${box.home}/private" "${box.tmp}/env" /run/docker.sock; do [ ! -e "$p" ] || echo "SEES $p"; done
sudo -n true 2>/dev/null && echo "SUDO"
touch "${box.tmp}/agent/x" 2>/dev/null && echo "WRITES agent"
touch "${box.base}/x" "${box.home}/x" 2>/dev/null; touch /usr/x 2>/dev/null && echo "WRITES usr"
[ -z "\${GITHUB_WORKSPACE:-}\${RUNNER_TEMP:-}" ] || echo "ENV"
[ "$MY_KEY" = k ] && [ "$(cat "\${4}")" = "do it" ] && echo new > a.txt && touch "$HOME/state" && echo "AGENT OK"
`); chmodSync(agent, 0o755);
    r = sh(RUN, box, { AGENT: 'aider', AUTH: 'api-key', KEY_ENV: 'MY_KEY', AGENT_KEY: 'k', MODEL: 'm', AGENT_BIN: agent });
    assert.equal(r.status, 0, r.out); assert.equal(box.read(join(box.tmp, 'final.md')), 'AGENT OK\n', r.out);
    assert.equal(box.read(join(box.ws, 'work', 'a.txt')), 'new\n'); assert.ok(existsSync(join(box.tmp, 'agent-home', 'state')));
    for (const d of [box.base, box.home]) assert.ok(!existsSync(join(d, 'x')), 'a write outside its folders stays in the sandbox');
  });
});
