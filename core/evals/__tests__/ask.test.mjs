// T25b (#1168): one question to an app over the agreed command. The apps are short scripts in Node and Python: no model, no network.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { askApp } from '../ask.mjs';

const d = mkdtempSync(join(tmpdir(), 't25b-ask-'));
after(() => rmSync(d, { recursive: true, force: true }));
const Q = { id: 'a-01', question: 'Tajná otázka?\nDruhý řádek "x"', must: ['MUST'], source: 'SOURCE', critical: true, unknown: false };
const ENV = { PATH: process.env.PATH, HOME: d, LANG: 'C.UTF-8', APP_API_KEY: 'x', NODE_OPTIONS: '--no-warnings' };
const ask = (command, options = {}) => askApp(command, Q, { cwd: d, env: ENV, ms: 20_000, ...options });
const node = (code) => [process.execPath, '--input-type=module', '-e', code];
const says = (text) => node(`process.stdout.write(${JSON.stringify(text)})`);
const good = '{"id":"a-01","answer":"ano","source":"list"}';

const NODE_APP = `import { writeFileSync } from 'node:fs';
let input = '';
for await (const chunk of process.stdin) input += chunk;
writeFileSync('seen.json', JSON.stringify({ input, env: Object.keys(process.env) }));
for (const line of input.trim().split('\\n')) console.log(JSON.stringify({ id: JSON.parse(line).id, answer: 'ano', source: 'list' }));`;
const PYTHON_APP = `import json, os, sys
lines = sys.stdin.read()
json.dump({"input": lines, "env": list(os.environ)}, open("seen.json", "w"))
for line in lines.strip().split("\\n"):
    print(json.dumps({"id": json.loads(line)["id"], "answer": "ano", "source": "list"}))`;
writeFileSync(join(d, 'app.mjs'), NODE_APP);
writeFileSync(join(d, 'app.py'), PYTHON_APP);
const noPython = spawnSync('python3', ['--version']).status !== 0 && 'no python3 here';

for (const [name, command, skip] of [['Node', [process.execPath, 'app.mjs'], false], ['Python', ['python3', 'app.py'], noPython]]) {
  test(`an app in ${name} gets one line with only id and question, and no variable with a key`, { skip }, async () => {
    assert.deepEqual(await ask(command), { id: 'a-01', answer: 'ano', source: 'list' });
    const { input, env } = JSON.parse(readFileSync(join(d, 'seen.json'), 'utf8'));
    assert.equal(input, `${JSON.stringify({ id: Q.id, question: Q.question })}\n`);
    // LC_CTYPE and __CF_USER_TEXT_ENCODING are made by Python and by macOS, they do not come from us.
    assert.deepEqual(env.filter((n) => !['LC_CTYPE', '__CF_USER_TEXT_ENCODING'].includes(n)).sort(), ['HOME', 'LANG', 'PATH']);
  });
}

test('exactly PATH, HOME and LANG leave, even when every other variable exists too', async () => {
  // Each name anybody asks for has a value here, so one more name in the list (GH_TOKEN...) is seen.
  const everything = new Proxy(ENV, { get: (env, name) => (['PATH', 'HOME', 'LANG'].includes(name) ? env[name] : 'SECRET') });
  assert.ok(await ask([process.execPath, 'app.mjs'], { env: everything }));
  const { env } = JSON.parse(readFileSync(join(d, 'seen.json'), 'utf8'));
  assert.deepEqual(env.filter((n) => n !== '__CF_USER_TEXT_ENCODING').sort(), ['HOME', 'LANG', 'PATH']);
});

test('an app that does not read a big question still gives its answer', async () => {
  const app = node(`import { closeSync } from 'node:fs'; closeSync(0); setTimeout(() => process.stdout.write(${JSON.stringify(good)}), 300);`);
  assert.deepEqual(await askApp(app, { ...Q, question: 'x'.repeat(4 * 1024 * 1024) }, { cwd: d, env: ENV, ms: 20_000 }), JSON.parse(good));
});

test('a right answer: the source may be missing, an empty text is an answer', async () => {
  assert.deepEqual(await ask(says(good)), JSON.parse(good));
  assert.deepEqual(await ask(says('{"id":"a-01","answer":""}\r\n')), { id: 'a-01', answer: '' });
});

test('not measured: the command is missing or cannot start', async () => {
  assert.equal(await ask(['teamwain-no-such-program']), undefined);
  assert.equal(await ask([process.execPath, 'zero\0byte']), undefined);
  assert.equal(await ask(says(good), { cwd: join(d, 'no-folder') }), undefined);
});

test('not measured: the app crashed, also when it answered before', async () => {
  assert.equal(await ask(node(`process.stdout.write(${JSON.stringify(good)}); process.exitCode = 3`)), undefined);
  assert.equal(await ask(node('throw new Error("SECRET")')), undefined);
});

test('not measured: nonsense, another question, one answer too many', async () => {
  for (const out of ['', 'ano', '[]', '{"id":"a-01"}', '{"id":"a-01","answer":7}', '{"id":"a-02","answer":"ano"}', '{"id":"a-01","answer":"ano","must":"x"}', `${good}\n${good}`, `${good},${good}`, `${good},{"id":"a-02","answer":"ano"}`, `${good}\n{"id":"a-02","answer":"ano"}`, `log\n${good}`]) assert.equal(await ask(says(out)), undefined, out);
  assert.equal(await ask(node(`process.stdout.write(Buffer.concat([Buffer.from('{"id":"a-01","answer":"'), Buffer.from([0xff]), Buffer.from('"}')]))`)), undefined, 'not UTF-8');
});

test('not measured: too much output', async () => {
  assert.equal(await ask(says(good), { outputBytes: good.length - 1 }), undefined);
  assert.deepEqual(await ask(says(good), { outputBytes: good.length }), JSON.parse(good));
});

// a process may end between the two questions: where there is /proc, a missing file there means that it is gone. Z = it has ended, X = the system is just taking it away (seen for a moment after Z).
const alive = (pid) => { try { process.kill(pid, 0); return !existsSync('/proc/self/status') || !/^State:\s+[ZXx]/m.test(readFileSync(`/proc/${pid}/status`, 'utf8')); } catch { return false; } };
async function gone(pid) {
  for (let i = 0; i < 200; i++) { if (!alive(pid)) return true; await sleep(25); } // the first "no" holds: asked again, the number may already belong to somebody else
  return false;
}
/** An app that starts a helper which holds the output open, writes its number to a file and then does `rest`. */
const withHelper = (file, rest) => node(`import { spawn } from 'node:child_process'; import { writeFileSync } from 'node:fs';
const helper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'inherit' });
writeFileSync(${JSON.stringify(join(d, file))}, String(helper.pid)); ${rest}`);

test('after the limit the app ends and so does everything it started', { skip: process.platform === 'win32' }, async () => {
  const started = Date.now();
  assert.equal(await ask(withHelper('late.pid', `process.stdout.write(${JSON.stringify(good)})`), { ms: 3000 }), undefined);
  assert.ok(Date.now() - started < 15_000);
  assert.ok(await gone(Number(readFileSync(join(d, 'late.pid'), 'utf8'))), 'the helper still runs');
});

test('a helper left behind after a right answer ends too and does not hold the answer', { skip: process.platform === 'win32' }, async () => {
  assert.deepEqual(await ask(withHelper('left.pid', `process.stdout.write(${JSON.stringify(good)}, () => process.exit(0))`)), JSON.parse(good));
  assert.ok(await gone(Number(readFileSync(join(d, 'left.pid'), 'utf8'))), 'the helper still runs');
});

// Ctrl+C, a stop from outside, a closed terminal, Ctrl+\.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']) {
  test(`${signal} ends the command, the app and what the app started`, { skip: process.platform === 'win32' }, async () => {
    const pids = [`${signal}-app.pid`, `${signal}-helper.pid`].map((file) => join(d, file));
    const app = withHelper(`${signal}-helper.pid`, `writeFileSync(${JSON.stringify(pids[0])}, String(process.pid)); setTimeout(() => {}, 60000);`);
    const runner = spawn(process.execPath, ['--input-type=module', '-e', `import { askApp } from ${JSON.stringify(new URL('../ask.mjs', import.meta.url).href)};
await askApp(${JSON.stringify(app)}, { id: 'a-01', question: 'x' }, { cwd: ${JSON.stringify(d)}, env: process.env, ms: 60000 });`], { stdio: 'ignore' });
    const ended = new Promise((resolve) => { runner.on('exit', (_code, by) => resolve(by)); });
    const read = () => pids.map((file) => (existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0));
    for (let i = 0; i < 800 && !read().every(Boolean); i++) await sleep(25);
    const started = read();
    try {
      assert.ok(started.every((pid) => pid && alive(pid)), 'the app and its helper run');
      runner.kill(signal);
      assert.equal(await ended, signal);
      for (const pid of started) assert.ok(await gone(pid), 'something still runs');
    } finally {
      runner.kill('SIGKILL');
      for (const pid of started) if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    }
  });
}

test('nothing stays behind in the process: no listener of a signal', async () => {
  const counts = () => ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT'].map((s) => process.listenerCount(s));
  const before = counts();
  await ask(says(good));
  assert.deepEqual(counts(), before);
});
