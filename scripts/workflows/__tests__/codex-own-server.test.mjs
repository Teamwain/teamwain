// T59S (#1192): Codex on a server of the project. The login of ChatGPT lives there for months, so an assignment must not be able to take it, change what later runs start with, or lose a renewed one.
// The bash of the real steps with stand-ins; the real program: scripts/ai-rehearsal/run.mjs --agent codex-login --mode steal.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { join } from 'node:path';
import { parse } from 'yaml';
import { runner, sh } from './agent-harness.mjs';
import { REPO } from './wf-helpers.mjs';

const steps = parse(readFileSync(join(REPO, '.github/workflows/teamwain-lib-agent-session.yml'), 'utf8')).jobs.agent.steps;
const stepOf = (name) => steps.find((s) => s.name?.startsWith(name));
const USER = { id: 'if [ "$1" = -u ]; then echo 1000; else exec /usr/bin/id "$@"; fi', bwrap: 'while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done; shift; case "$1" in */codex) exec "$@" ;; esac' }; // only Codex itself is run; the trial of the sandbox passes
const jwt = (claims) => ['e30', Buffer.from(JSON.stringify(claims)).toString('base64url'), 'x'].join('.');
const chatgpt = (account, n, more = {}) => JSON.stringify({ auth_mode: 'chatgpt', OPENAI_API_KEY: null, tokens: { id_token: jwt({ sub: `user-${account}`, n }), access_token: jwt({ sub: `user-${account}`, 'https://api.openai.com/auth': { chatgpt_account_id: account }, n }), refresh_token: `made-up-refresh-value-${n}`, account_id: account }, last_refresh: `2026-12-2${n}T00:00:00Z`, ...more });
const machine = (t, { body = chatgpt('a', 1), mode = 0o600, bin = {} } = {}) => {
  const box = runner(t, { bin: { ...USER, ...bin } }); const stored = join(box.agentHome, 'auth.json');
  if (body !== null) { writeFileSync(stored, body); chmodSync(stored, mode); }
  return { box, stored, inside: join(box.tmp, 'codex-home') };
};
const isolate = (box) => { const r = sh(stepOf('Check the isolation'), box, { AGENT: 'codex', AUTH: 'home' }); assert.equal(r.status, 0, r.out); return box.read(join(box.ws, 'result', 'not-started.md')); };

describe('every run gets a new home with the login alone in it', () => {
  test('instructions and settings left in the stored folder, or by an earlier run, do not reach it; the stored folder is hidden', (t) => {
    const { box, inside } = machine(t); mkdirSync(inside);
    for (const d of [box.agentHome, inside]) for (const n of ['AGENTS.md', 'config.toml', '.credentials.json']) writeFileSync(join(d, n), 'left here');
    assert.equal(isolate(box), null); assert.deepEqual(readdirSync(inside), ['auth.json']);
    assert.equal(statSync(inside).mode & 0o777, 0o700); assert.equal(statSync(join(inside, 'auth.json')).mode & 0o777, 0o600);
    assert.match(box.read(box.env.GITHUB_ENV), new RegExp(`^LOGIN_HOME=${inside}$`, 'm'));
    const args = box.read(join(box.tmp, 'sandbox.nul')).split('\0'); const after = (flag) => args.flatMap((a, i) => (a === flag ? [args[i + 1]] : []));
    for (const d of [box.agentHome, '/opt', '/srv', '/home'].filter((x) => existsSync(x))) assert.ok(after('--tmpfs').includes(d), d); if (existsSync('/etc/codex')) assert.ok(after('--tmpfs').includes('/etc/codex'));
    assert.match(stepOf('Check the isolation').run, /for d in [^;]*\/etc\/codex;/); assert.ok(!['/usr', '/etc', '/bin', '/lib', '/'].some((d) => after('--tmpfs').includes(d))); assert.deepEqual(after('--bind'), [join(box.ws, 'work'), inside]);
  });
  test('a login others may read = it does not start, and the administrator reads what to do', (t) => {
    for (const mode of [0o640, 0o604, 0o644]) { const { box } = machine(t, { mode }); assert.match(isolate(box), /práva 600 \(`chmod 600 auth\.json`\)/); assert.ok(!existsSync(join(box.tmp, 'sandbox.nul'))); }
  });
  test('the other agents work in their own stored folder, as before', (t) => {
    const { box } = machine(t, { body: null }); writeFileSync(join(box.agentHome, '.env'), 'SOME_API_KEY=made-up-key-value-1\n');
    const r = sh(stepOf('Check the isolation'), box, { AGENT: 'aider', AUTH: 'home' }); assert.equal(r.status, 0, r.out);
    assert.match(box.read(box.env.GITHUB_ENV), new RegExp(`^LOGIN_HOME=${box.agentHome}$`, 'm'));
  });
});

describe('the commands of the model run in the own sandbox of Codex, and that is tried first', () => {
  const run = (t, tried, { auth = 'home', then = 'echo "$@" > "$RUNNER_TEMP_OF_TEST/argv"; echo done; echo LOG-LINE >&2' } = {}) => {
    const { box } = machine(t); assert.equal(isolate(box), null);
    const agent = join(box.base, 'bin', 'codex'); const seen = join(box.tmp, 'argv');
    writeFileSync(agent, `#!/bin/bash\nif [ "$1" = sandbox ]; then echo "$@" | head -n 1 > "${seen}-trial"; ${tried}; exit; fi\n${then.replace('$RUNNER_TEMP_OF_TEST/argv', seen)}\n`); chmodSync(agent, 0o755);
    const r = sh(stepOf('Run the agent'), box, { AGENT: 'codex', AUTH: auth, AGENT_BIN: agent, MODEL: 'm', KEY_ENV: auth === 'home' ? '' : 'SOME_KEY', AGENT_KEY: auth === 'home' ? '' : 'k' });
    return { box, r, why: box.read(join(box.tmp, 'why')), argv: box.read(seen), trial: box.read(`${seen}-trial`) };
  };
  test('it holds: Codex starts with the login denied, no network and no question; without the switch that turns its sandbox off', (t) => {
    const { box, r, argv, trial } = run(t, 'echo works'); assert.equal(r.status, 0, r.out); const inside = join(box.tmp, 'codex-home');
    assert.equal(argv, `exec --skip-git-repo-check --color never -c default_permissions="teamwain" -c permissions.teamwain={extends=":workspace",filesystem={"${inside}/auth.json"="deny"}} -c approval_policy="never" -c shell_environment_policy.inherit="core" --model m do it\n`);
    assert.equal(trial, `sandbox ${argv.slice(argv.indexOf('-c default'), argv.indexOf(' --model'))} -P teamwain -- bash -c \n`, 'tried with exactly the rules it then works with');
    assert.doesNotMatch(stepOf('Run the agent').run, /dangerously|danger-full-access/);
  });
  test('it does not hold, or cannot be tried: Codex never starts and the reason is said', (t) => {
    for (const tried of ['echo login; echo works', 'echo home; echo works', 'echo net; echo works', 'true', 'echo broken >&2; false']) {
      const { box, r, why, argv } = run(t, tried); assert.equal(r.status, 1, tried); assert.equal(why, 'nested\n'); assert.equal(argv, null, 'the agent did not start');
      const say = sh(stepOf('Say why'), box, { AGENT: 'codex', AUTH: 'home', FINISHED: 'false', INSTALLED: 'true', BOX: 'true' }); assert.equal(say.status, 0, say.out);
      assert.match(box.read(join(box.ws, 'result', 'not-started.md')), /vlastní ochrana Codexu na tomto serveru nefunguje/);
    }
  });
  test('the trial itself sees a login it can read and a home it can write into', (t) => {
    const script = /-- bash -c '\n([\s\S]*?)' _ "\$home"/.exec(stepOf('Run the agent').run)[1];
    const { box, inside } = machine(t); isolate(box); // as root nothing is denied, so the login is taken away instead
    const seen = (home) => sh({ run: script.replaceAll('$1', home) }, { ...box, ws: join(box.ws, 'work') }).out.trim().split('\n'), net = /^ *(?!lo:)[^ :]+:/m.test(readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).join('\n')) ? ['net'] : [];
    assert.deepEqual(seen(inside), ['login', 'home', ...net, 'works']); assert.deepEqual(seen('/nowhere'), [...net, 'works']); assert.ok(!existsSync(join(box.ws, 'work', '.teamwain-probe')));
  });
  test('with a stored login nothing the program wrote gets into the log of the run; with a key it does, GitHub hides the key there', (t) => {
    const home = run(t, 'echo works'); assert.doesNotMatch(home.r.out, /LOG-LINE/); assert.match(home.r.out, /not shown/);
    assert.match(run(t, 'echo works', { auth: 'api-key' }).r.out, /LOG-LINE/);
    const say = sh(stepOf('Say why'), home.box, { AGENT: 'codex', AUTH: 'home', FINISHED: 'false', INSTALLED: 'true', BOX: 'true' }); assert.equal(say.status, 0);
    const text = home.box.read(join(home.box.ws, 'result', 'not-started.md')); assert.match(text, /nezveřejňuje/); assert.doesNotMatch(text, /jsou v záznamu běhu/);
  });
});

test('a cancelled run: the agent is ended, with everything it started, before the next steps touch its login', { timeout: 30_000 }, async (t) => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const { box } = machine(t); assert.equal(isolate(box), null); const place = join(box.tmp, 'agent', 'bin'), agent = join(place, 'codex'), beat = join(box.tmp, 'beat'); mkdirSync(place, { recursive: true });
    writeFileSync(agent, `#!/bin/bash\nif [ "$1" = sandbox ]; then echo works; exit; fi\ntrap '' TERM\n(trap '' TERM; while :; do date +%N > "${beat}"; sleep 0.02; done) &\nwait\nwhile :; do sleep 0.02; done\n`); chmodSync(agent, 0o755);
    const kept = Object.fromEntries(box.read(box.env.GITHUB_ENV).split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s)));
    const child = spawn('bash', ['-c', stepOf('Run the agent').run], { cwd: box.ws, stdio: 'ignore', env: { ...box.env, ...kept, AGENT: 'codex', AUTH: 'home', AGENT_BIN: agent, MODEL: 'm', KEY_ENV: '', AGENT_KEY: '' } });
    while (!box.read(beat)) await new Promise((r) => { setTimeout(r, 20); });
    child.kill(signal); const [code] = await once(child, 'exit'); assert.equal(code, 143);
    const last = box.read(beat); await new Promise((r) => { setTimeout(r, 200); }); assert.equal(box.read(beat), last, `${signal}: nothing of it runs any more`);
  }
});

describe('a login renewed during the run is kept', () => {
  const KEEP = stepOf('Keep the renewed login');
  const back = (t, spoil) => {
    const m = machine(t); assert.equal(isolate(m.box), null); spoil(join(m.inside, 'auth.json'));
    const r = sh(KEEP, m.box); assert.equal(r.status, 0, r.out); assert.doesNotMatch(r.out, /made-up-refresh/); assert.deepEqual(readdirSync(m.box.agentHome), ['auth.json'], 'nothing half-written stays');
    return { stored: readFileSync(m.stored, 'utf8'), mode: statSync(m.stored).mode & 0o777, warned: /::warning::/.test(r.out) };
  };
  test('the same account: stored, only for the user of the runner; no change = no word', (t) => {
    const next = chatgpt('a', 2); assert.deepEqual(back(t, (p) => writeFileSync(p, next)), { stored: next, mode: 0o600, warned: false });
    assert.deepEqual(back(t, () => {}), { stored: chatgpt('a', 1), mode: 0o600, warned: false });
  });
  test('two runs at once, or the administrator signs in during the run: an older login never replaces a newer one', (t) => {
    const both = (inRun, meanwhile) => { const m = machine(t); assert.equal(isolate(m.box), null); writeFileSync(m.stored, meanwhile); if (inRun) writeFileSync(join(m.inside, 'auth.json'), inRun); const r = sh(KEEP, m.box); assert.equal(r.status, 0, r.out); assert.doesNotMatch(r.out, /::warning::/); return readFileSync(m.stored, 'utf8'); };
    assert.equal(both(null, chatgpt('a', 3)), chatgpt('a', 3), 'nothing renewed here'); assert.equal(both(chatgpt('a', 2), chatgpt('a', 3)), chatgpt('a', 3)); assert.equal(both(chatgpt('a', 4), chatgpt('a', 3)), chatgpt('a', 4));
    const undated = chatgpt('a', 5).replace(/,"last_refresh":"[^"]*"/, ''); assert.equal(both(undated, chatgpt('a', 3)), chatgpt('a', 3), 'without a date nobody knows which one is newer');
  });
  test('it is put in place in one move, so another run never reads a half of it', (t) => {
    const m = machine(t); isolate(m.box); const before = statSync(m.stored).ino; writeFileSync(join(m.inside, 'auth.json'), chatgpt('a', 2)); sh(KEEP, m.box); assert.notEqual(statSync(m.stored).ino, before);
  });
  test('another account, a key instead of the login, a broken, empty, missing, linked or huge file: the old login stays and it is said', (t) => {
    const spoils = {
      'another account': (p) => writeFileSync(p, chatgpt('b', 2)), 'another account under the old number': (p) => writeFileSync(p, chatgpt('b', 2).replace('"account_id":"b"', '"account_id":"a"')),
      'a colleague of the same company account': (p) => writeFileSync(p, JSON.stringify({ ...JSON.parse(chatgpt('a', 2)), tokens: { ...JSON.parse(chatgpt('a', 2)).tokens, id_token: jwt({ sub: 'user-other' }), access_token: jwt({ sub: 'user-other', 'https://api.openai.com/auth': { chatgpt_account_id: 'a' } }) } })),
      'a key': (p) => writeFileSync(p, JSON.stringify({ OPENAI_API_KEY: 'made-up-refresh-key' })), 'a key added': (p) => writeFileSync(p, chatgpt('a', 2, { OPENAI_API_KEY: 'made-up-refresh-key' })),
      broken: (p) => writeFileSync(p, chatgpt('a', 2).slice(0, -5)), empty: (p) => writeFileSync(p, ''), missing: (p) => rmSync(p), 'no refresh': (p) => writeFileSync(p, chatgpt('a', 2).replace(/"refresh_token":"[^"]*",/, '')),
      linked: (p) => { const at = `${p}.real`; writeFileSync(at, chatgpt('a', 2)); rmSync(p); symlinkSync(at, p); }, huge: (p) => writeFileSync(p, chatgpt('a', 2, { note: 'x'.repeat(70000) })),
    };
    for (const [name, spoil] of Object.entries(spoils)) assert.deepEqual(back(t, spoil), { stored: chatgpt('a', 1), mode: 0o600, warned: true }, name);
  });
  test('it runs whatever became of the session, only for Codex with a login in the sandbox, before the copies are removed', (t) => {
    assert.equal(KEEP.if, "${{ always() && inputs.agent == 'codex' && inputs.auth == 'home' && steps.isolation.outputs.box == 'true' }}");
    const last = stepOf('Remove the copy'); assert.equal(last.if, '${{ always() }}'); assert.ok(steps.indexOf(KEEP) < steps.indexOf(last)); assert.ok(steps.indexOf(KEEP) > steps.indexOf(stepOf('Withhold the result')));
    const { box, inside } = machine(t); isolate(box); assert.equal(sh(last, box).status, 0); assert.ok(!existsSync(inside) && !existsSync(join(box.tmp, 'login')) && !existsSync(join(box.tmp, 'codex-start.json')));
  });
});
