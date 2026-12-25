// T10e (#259): `teamwain ui` listens ONLY on 127.0.0.1, serves only the page files and /status.json, refuses a foreign Host and every write. Real socket on a free port, loopback only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { LOOPBACK, hostAllowed, startUi } from '../server.mjs';
import { uiFiles } from '../stage.mjs';
import { main as ui } from '#bin/commands/ui.mjs';
import { sampleStatus } from './fixture.mjs';

/** raw request to 127.0.0.1 (fetch cannot set the Host header) */
const get = (port, path, { method = 'GET', host } = {}) => new Promise((resolve, reject) => {
  const r = request({ host: LOOPBACK, port, path, method, headers: host ? { host } : {} }, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, headers: res.headers, body: b })); });
  r.on('error', reject); r.end();
});
async function withServer(getStatus, fn) {
  const { server, port } = await startUi({ getStatus, port: 0 });
  try { return await fn({ server, port }); } finally { await new Promise((r) => server.close(r)); }
}

test('it listens only on 127.0.0.1 (never on 0.0.0.0, ::, or another interface)', async () => {
  await withServer(async () => sampleStatus(), async ({ server }) => {
    const a = server.address();
    assert.equal(a.address, '127.0.0.1');
    assert.equal(a.family, 'IPv4');
  });
});

test('serves the page files with a CSP and no cache; unknown paths, traversal and package.json are 404', async () => {
  await withServer(async () => sampleStatus(), async ({ port }) => {
    for (const f of uiFiles()) { const r = await get(port, f === 'index.html' ? '/' : `/${f}`); assert.equal(r.code, 200, f); assert.ok(r.body.length > 100, f); }
    const index = await get(port, '/');
    assert.match(index.headers['content-type'], /text\/html/);
    assert.match(index.headers['content-security-policy'], /default-src 'self'/);
    assert.equal(index.headers['cache-control'], 'no-store');
    assert.equal(index.headers['x-content-type-options'], 'nosniff');
    for (const bad of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/js/../../package.json', '/js', '/nope.html', '//etc/passwd', '/%00']) assert.notEqual((await get(port, bad)).code, 200, bad);
  });
});

test('/status.json is the document of getStatus; a failing gh gives 503 with a hint, never a stack trace', async () => {
  await withServer(async () => sampleStatus(), async ({ port }) => {
    const r = await get(port, '/status.json');
    assert.equal(r.code, 200);
    assert.deepEqual(JSON.parse(r.body), sampleStatus());
  });
  await withServer(async () => { throw new Error('gh: not logged in (token ghp_abcdefghijklmnop123)'); }, async ({ port }) => {
    const r = await get(port, '/status.json');
    assert.equal(r.code, 503);
    assert.deepEqual(JSON.parse(r.body), { error: 'gh' });
  });
});

test('status is cached for a few seconds: the page may poll, gh is not asked every time', async () => {
  let calls = 0; let t = 1000;
  const { server, port } = await startUi({ getStatus: async () => { calls += 1; return sampleStatus(); }, port: 0, now: () => t });
  try {
    await get(port, '/status.json'); await get(port, '/status.json');
    assert.equal(calls, 1);
    t += 20000; await get(port, '/status.json');
    assert.equal(calls, 2);
  } finally { await new Promise((r) => server.close(r)); }
});

test('a foreign Host (DNS rebinding) and every method but GET / HEAD are refused', async () => {
  await withServer(async () => sampleStatus(), async ({ port }) => {
    assert.equal((await get(port, '/status.json', { host: 'evil.example' })).code, 403);
    assert.equal((await get(port, '/status.json', { host: `evil.example:${port}` })).code, 403);
    assert.equal((await get(port, '/', { host: `localhost:${port}` })).code, 200);
    for (const m of ['POST', 'PUT', 'DELETE', 'PATCH']) assert.equal((await get(port, '/status.json', { method: m })).code, 405, m);
  });
  assert.equal(hostAllowed('127.0.0.1:3000', 3000), true);
  assert.equal(hostAllowed('127.0.0.1:3001', 3000), false);
  assert.equal(hostAllowed(undefined, 3000), false);
});

test('the command: bad port / language / no project -> exit 2 with a usage line; a busy port is told in plain words', async () => {
  const out = []; const write = (s) => out.push(s);
  assert.equal(await ui(['--port', 'abc'], { write }), 2);
  assert.equal(await ui(['--port', '70000'], { write }), 2);
  assert.equal(await ui(['--language', 'xx', '--dir', '/nonexistent'], { write }), 2);
  assert.equal(await ui(['--dir', '/nonexistent'], { write }), 2);
  assert.ok(out.some((l) => /usage: teamwain ui/.test(l)));
});

test('the command starts the server on 127.0.0.1 with the status of gh (read only: GET) and prints the address in the language of the project', async () => {
  const { runSetup } = await import('#core/setup/run.mjs');
  const { ANSWERS, DATE, SECRET, fakeGithub, noDoctor, project } = await import('#core/setup/__tests__/fake-gh.mjs');
  const dir = project();
  const f = fakeGithub();
  await runSetup({ raw: { ...ANSWERS }, dir, skipRepoCheck: true, doctor: noDoctor, env: {}, github: { exec: f.exec, yes: true, canConfirm: false, readSecret: async () => SECRET, confirm: async () => true, date: DATE } });
  const writes = f.calls.length;
  const out = []; let started;
  const start = async (o) => { started = o; const s = await startUi({ ...o, port: 0 }); return s; };
  const code = await ui(['--dir', dir, '--language', 'cs'], { write: (s) => out.push(s), deps: { exec: f.exec, start, once: true } });
  assert.equal(code, 0);
  assert.equal(started.port, 3000);
  assert.match(out[0], /^The dashboard is running: http:\/\/localhost:\d+/); // project.language (en) wins over --language, like everywhere
  const status = await started.getStatus();
  assert.equal(status.source, 'local');
  const mutating = f.calls.slice(writes).filter((c) => c.cmd === 'gh' && /-X (POST|PUT|PATCH|DELETE)/.test(c.args.join(' ')));
  assert.deepEqual(mutating, []); // the local dashboard only reads
  assert.equal(await ui(['--port', '3001', '--dir', dir], { write: () => {}, deps: { exec: f.exec, start: async (o) => { assert.equal(o.port, 3001); return startUi({ ...o, port: 0 }); }, once: true } }), 0);
  assert.equal(await ui(['--dir', dir], { write: (s) => out.push(s), deps: { exec: f.exec, start: async () => { const e = new Error('in use'); e.code = 'EADDRINUSE'; throw e; } } }), 2);
  assert.match(out.at(-1), /ui: cannot start on port 3000 \(EADDRINUSE\)/);
});
