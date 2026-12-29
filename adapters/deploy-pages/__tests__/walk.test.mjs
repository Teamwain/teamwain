// T196 (#1402): the weekly walk through the live app: when it stays silent, what it reports, what reaches the hourly task, and (with a real Chrome) that a page cannot send anything while the walk looks at it.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { connect, createServer as tcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { SIZES, pictureName } from '../lib/pictures.mjs';
import { PREVIEW_BRANCH } from '../lib/preview.mjs';
import { realGit } from '../lib/preview-publish.mjs';
import { FRESH_MINUTES, HANDOVER, REPORT, changedPictures, cleanReport, isInside, linksInside, main, mayAsk, onlyTcp, openMinutes, recentScreens, walkThrough } from '../lib/walk.mjs';

const REPO = 'acme/demo';
const tmp = () => mkdtempSync(join(tmpdir(), 'walk-'));
const git = (cwd, ...args) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const chunk = (type, data) => { const b = Buffer.concat([Buffer.alloc(4), Buffer.from(type), data, Buffer.alloc(4)]); b.writeUInt32BE(data.length); b.writeUInt32BE(crc32(b.subarray(4, -4)), b.length - 4); return b; };
function png({ width, height }, shade) {
  const head = Buffer.alloc(13); head.writeUInt32BE(width); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.alloc((width * 3 + 1) * height, shade);
  for (let y = 0; y < height; y += 1) rows[y * (width * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
const shotsOf = (shade = 200, over = {}) => SIZES.map((size) => ({ screen: '/', size, name: pictureName('/', size.width), data: png(size, shade), notes: [], errors: 0, first: '', seen: { links: [], password: false }, ...over }));
const good = (shade) => async () => ({ findings: [], screens: [{ path: '/', notes: [], error: '', stopped: false }], shots: shotsOf(shade) });
const LINK = { kind: 'link', at: '/demo/gone', text: '' };

const CONFIG = { schemaVersion: 1, project: { repo: REPO, defaultBranch: 'main', timezone: 'UTC', language: 'en' }, trust: { actors: ['acme-owner'] }, adapters: { deploy: 'pages' }, ai: { mode: 'chat-task' }, app: { profile: 'web-pwa', walk: true } };
/** A project (a clone of a bare repository) and the two jobs of the workflow over it. */
function world({ app = CONFIG.app, ai = CONFIG.ai, timezone = 'UTC', pages = { html_url: 'https://acme.github.io/demo/', public: true }, pulls = [] } = {}) {
  const bare = tmp(); git(bare, 'init', '-q', '--bare', '-b', 'main');
  const root = tmp(); git(root, 'init', '-q', '-b', 'main'); git(root, 'remote', 'add', 'origin', bare);
  writeFileSync(join(root, 'teamwain.config.json'), JSON.stringify({ ...CONFIG, app, ai, project: { ...CONFIG.project, timezone } }));
  git(root, 'add', '-A'); git(root, 'commit', '-q', '-m', 'first'); git(root, 'push', '-q', 'origin', 'main'); git(root, 'fetch', '-q', 'origin');
  const calls = []; const logs = []; let clock = new Date('2026-12-28T08:17:00Z');
  const gh = { call: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); if (path.endsWith('/pages')) { if (!pages) throw Object.assign(new Error('Not Found'), { status: 404 }); return pages; } return pulls; } };
  // the jobs talk to https://github.com/acme/demo.git: the test sends that address to the folder
  const local = (args, o) => realGit(args.map((a) => (a === `https://github.com/${REPO}.git` ? bare : a)), o);
  const env = { GH_TOKEN: 'made-up', GITHUB_REPOSITORY: REPO, GITHUB_SERVER_URL: 'https://github.com', GITHUB_OUTPUT: join(tmp(), 'out') };
  const io = { env, root, git: local, makeClient: () => gh, now: () => clock, log: (l) => logs.push(l), err: (l) => logs.push(`ERR ${l}`) };
  const w = {
    bare, root, calls, logs, pass: (min) => { clock = new Date(clock.getTime() + min * 60_000); },
    async walk(through) { writeFileSync(env.GITHUB_OUTPUT, ''); const code = await main(['--which=walk', '--github-output'], { ...io, through }); assert.equal(code, 0, logs.join('\n')); return /ok=true/.test(readFileSync(env.GITHUB_OUTPUT, 'utf8')); },
    async week(through) { const ok = await w.walk(through); if (ok) assert.equal(await main(['--which=save'], io), 0, logs.join('\n')); return ok; },
    async look() { const out = []; const to = tmp(); const code = await main(['--which=look', '--branch=main', `--out=${to}`], { root, log: (l) => out.push(l), err: (l) => out.push(l), now: () => clock }); assert.equal(code, 0, out.join('\n')); return out[0] === 'none' ? null : JSON.parse(out[0].split('\n')[1]); },
  };
  return w;
}
const forbidden = () => assert.fail('the app must not be opened');

describe('a week after a week', () => {
  test('the first walk is looked at once; a week without a change ends without a word for the AI; a change or a finding is looked at', async () => {
    const w = world();
    assert.equal(await w.look(), null, 'no walk yet');
    assert.equal(await w.week(good(200)), true);
    const first = await w.look();
    assert.deepEqual([first.findings, first.signin, first.changed.length, first.pictures.length], [[], false, 2, 2]);
    assert.ok(first.pictures.every((p) => existsSync(p)));
    w.pass(FRESH_MINUTES + 1);
    assert.equal(await w.look(), null, 'a later run of the hourly task does not look again');
    w.pass(7 * 24 * 60);
    const tip = git(w.bare, 'rev-parse', PREVIEW_BRANCH);
    assert.equal(await w.week(good(200)), false);
    assert.equal(git(w.bare, 'rev-parse', PREVIEW_BRANCH), tip, 'nothing is written');
    assert.equal(await w.look(), null, 'no AI');
    assert.equal(await w.week(good(90)), true);
    assert.deepEqual((await w.look()).changed, ['_-1280.png', '_-390.png']);
    w.pass(7 * 24 * 60);
    assert.equal(await w.week(async () => ({ ...(await good(90)()), findings: [LINK] })), true, 'the pictures are the same, a link is dead');
    const found = await w.look();
    assert.deepEqual([found.findings, found.changed], [[LINK], []]);
    assert.ok(git(w.bare, 'ls-tree', '-r', '--name-only', PREVIEW_BRANCH).split('\n').every((f) => f.startsWith('walk/')));
  });
  test('switched off, without Pages, or another kind of app: the app is not opened', async () => {
    for (const o of [{ app: { profile: 'web-pwa' } }, { app: { profile: 'web-pwa', walk: false } }, { app: { profile: 'python-data', walk: true } }, { pages: null }]) assert.equal(await world(o).walk(forbidden), false);
  });
  test('an app behind a sign-in is not walked through, and it is said once', async () => {
    for (const [o, through] of [[{ app: { profile: 'web-auth', walk: true } }, forbidden], [{ pages: { html_url: 'https://x.pages.github.io/', public: false } }, forbidden], [{}, async () => ({ signin: true })]]) {
      const w = world(o);
      assert.equal(await w.week(through), true);
      const r = await w.look();
      assert.deepEqual([r.signin, r.findings, r.pictures], [true, [], []]);
      assert.ok(w.logs.some((l) => /behind a sign-in/.test(l)));
      assert.equal(await w.week(through), false, 'the next week is silent');
    }
  });
  test('what was found while the AI does not work waits for its first hour', async () => {
    // Monday 8:17 UTC = 3:17 in New York and 9:17 in Prague
    for (const [timezone, window, wait] of [['America/New_York', { from: 7, to: 22 }, 240], ['Europe/Prague', { from: 20, to: 6 }, 690]]) {
      let w = world({ timezone, ai: { mode: 'chat-task', window } });
      await w.week(async () => ({ ...(await good(1)()), findings: [LINK] }));
      w.pass(wait); assert.deepEqual((await w.look())?.findings, [LINK], timezone);
      w.pass(FRESH_MINUTES); assert.equal(await w.look(), null, 'the next run in the window does not look again');
      w = world({ timezone, ai: { mode: 'chat-task', window } }); await w.week(async () => ({ ...(await good(1)()), findings: [LINK] })); w.pass(30); assert.equal(await w.look(), null, 'a run outside the window leaves it');
    }
    const at = Date.parse('2026-12-28T08:17:00Z'), c = { project: { timezone: 'UTC' }, ai: {} };
    assert.equal(openMinutes(c, at, at + 62 * 60_000), 62); assert.ok(openMinutes(c, at, at + 9 * 86_400_000) > FRESH_MINUTES);
  });
  test('a picture the browser did not manage is no change, this week or the next one', async () => {
    const w = world(); const [small, big] = shotsOf(200);
    assert.equal(await w.week(good(200)), true);
    assert.equal(await w.week(async () => ({ findings: [], screens: [], shots: [small, { ...big, data: undefined }] })), false);
    assert.equal(await w.week(async () => ({ findings: [LINK], screens: [], shots: [small, { ...big, data: undefined }] })), true);
    assert.equal(await w.week(good(200)), false, 'compared with the last picture that was taken');
  });
  test('no picture because of the browser is no finding and does not replace the last walk', async () => {
    const w = world();
    assert.equal(await w.walk(async () => ({ findings: [], screens: [], shots: shotsOf(1, { data: undefined, notes: ['the time ran out'] }) })), false);
  });
  test('the saving job lets no foreign file and no foreign field through; usage errors are 2', async () => {
    const w = world(); await w.walk(good(1));
    writeFileSync(join(w.root, HANDOVER, 'pictures', 'x.svg'), '<svg/>');
    const io = { root: w.root, env: { GH_TOKEN: 'x', GITHUB_REPOSITORY: REPO }, log() {}, err() {} };
    assert.equal(await main(['--which=save'], io), 1);
    assert.equal(await main(['--which=save'], { ...io, env: {} }), 2);
    assert.equal(await main(['--which=x'], io), 2);
    assert.equal(await main(['--which=look', '--branch=--upload-pack=x', '--out=y'], io), 2);
    const r = cleanReport({ at: 'x', evil: 1, findings: [{ kind: 'run', at: '/' }, { kind: 'link', at: '/a\n::error::x', text: 5, more: 1 }], pictures: { '../x': 'a'.repeat(64), 'a.png': 'a'.repeat(64) } });
    assert.deepEqual([r.at, r.evil, r.findings, Object.keys(r.pictures)], ['', undefined, [{ kind: 'link', at: '/a ::error::x', text: '5' }], ['a.png']]);
  });
});

describe('where the walk goes', () => {
  const pull = (merged_at, body, from = REPO) => ({ merged_at, body, head: { repo: { full_name: from } } });
  test('the first page and three addresses of the newest merged changes of this repository', () => {
    const pulls = [pull('2026-12-01T00:00:00Z', 'Screens: /, /old, /older'), pull('2026-12-20T00:00:00Z', 'Obrazovky: /, /new, /stock'), pull(null, 'Screens: /closed'), pull('2026-12-21T00:00:00Z', 'Screens: /fork', 'eve/demo'), pull('2026-12-22T00:00:00Z', null)];
    assert.deepEqual(recentScreens(pulls, REPO), ['/', '/new', '/stock', '/old']);
    assert.deepEqual(recentScreens([], REPO), ['/']);
  });
  test('links: only inside the app, without the question and the hash', () => {
    const at = { origin: 'https://acme.github.io', base: '/demo/' };
    assert.deepEqual(linksInside(['https://acme.github.io/demo/a?x=1#y', 'https://acme.github.io/demo/a', 'https://acme.github.io/other/', 'https://evil.test/demo/', 'mailto:a@example.com', 'x', 'https://acme.github.io/demo'], at), ['/demo', '/demo/a']);
  });
  test('the browser may only read, and only pages of the app', () => {
    const ask = (method, url, resourceType = 'Fetch') => mayAsk({ request: { method, url }, resourceType }, { origin: 'https://a.test', base: '/app/' });
    assert.deepEqual([ask('GET', 'https://b.test/x.css'), ask('HEAD', 'https://a.test/'), ask('GET', 'https://a.test/app/x', 'Document'), ask('GET', 'https://a.test/app?a=1', 'Document')], [true, true, true, true]);
    for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(ask(m, 'https://a.test/'), false, m);
    for (const url of ['https://b.test/app/', 'https://a.test.evil.test/app/', 'https://a.test/', 'https://a.test/other/', 'https://a.test/app-2/', 'https://a.test/app/../other/', 'x']) assert.equal(ask('GET', url, 'Document'), false, url); // another project of the same account is another app
  });
  test('only pictures taken both times are compared; without a walk before all of them are new', () => {
    assert.deepEqual(changedPictures({ a: '1', b: '2', c: '3' }, { a: '1', b: '9', d: '4' }), ['b']);
    assert.deepEqual(changedPictures({ a: '1', b: '2' }, undefined), ['a', 'b']);
  });
  test('the way to the network: https goes through, WebRTC, a wrong address and a place inside the network do not; nothing stays open after it is closed', async () => {
    const [echo, inside] = await Promise.all([0, 1].map(async () => { const t = tcpServer((s) => { s.on('error', () => {}); s.pipe(s); }); await new Promise((ok) => { t.listen(0, '127.0.0.1', ok); }); return t; }));
    const at = (t) => `127.0.0.1:${t.address().port}`; const net = await onlyTcp(new URL(`https://${at(echo)}/demo/`)); const door = Number(new URL(net.switches[0].split('=')[1]).port);
    const say = async (text, more) => { const s = connect(door, '127.0.0.1'); s.on('error', () => {}); s.write(text); let said = ''; for await (const d of s) { said += d; if (more && said.endsWith('\r\n\r\n')) { s.write(more); more = undefined; } else if (!said.startsWith('HTTP/1.1 200') || said.endsWith('hello')) break; } s.destroy(); return said; };
    const open = (to, ua = 'User-Agent: x\r\n') => `CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n${ua}\r\n`;
    assert.equal(await say(open(at(echo)), 'hello'), 'HTTP/1.1 200 OK\r\n\r\nhello');
    for (const [why, text] of [['WebRTC says no browser', open(at(echo), '')], ['another place in this machine', open(at(inside))], ['a wrong port', open('127.0.0.1:99999')], ['nobody there', open('127.0.0.1:1')], ['the door itself', 'GET / HTTP/1.1\r\nHost: x\r\n\r\n'], ['http inside', `GET http://${at(inside)}/ HTTP/1.1\r\nHost: x\r\n\r\n`]]) assert.match(await say(text), /^HTTP\/1\.1 502 /, why);
    for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '::ffff:169.254.169.254', 'fd00::1', undefined]) assert.equal(isInside(ip), true, ip);
    for (const ip of ['185.199.108.153', '172.32.0.1', '2606:50c0:8000::153']) assert.equal(isInside(ip), false, ip);
    const left = connect(door, '127.0.0.1'); left.on('error', () => {}); await new Promise((ok) => { left.on('connect', ok); }); const gone = new Promise((ok) => { left.on('close', ok); }); left.resume(); net.close(); await gone; echo.close(); inside.close();
  });
});

const chrome = [process.env.CHROME_BIN, '/usr/bin/google-chrome', '/usr/bin/chromium'].find((f) => f && existsSync(f));
describe('a real Chrome over a live app', { skip: chrome ? false : 'no Chrome on this machine' }, () => {
  /** A site in the folder /demo/; `hits` = every request and every WebSocket that arrived. */
  async function live(pages, { fallback = false } = {}) {
    const hits = [];
    const server = createServer((q, r) => {
      hits.push(`${q.method} ${q.url}`);
      const name = q.url.replace(/^\/demo\//, ''); const text = pages[name] ?? (fallback ? pages[''] : 'not here');
      r.writeHead(name in pages ? 200 : 404, { 'content-type': name.endsWith('.js') ? 'text/javascript' : 'text/html' }); r.end(q.method === 'HEAD' ? undefined : text);
    });
    server.on('upgrade', (q, s) => { hits.push(`WS ${q.url}`); s.destroy(); });
    await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); });
    return { hits, url: new URL(`http://127.0.0.1:${server.address().port}/demo/`), close: () => { server.closeAllConnections(); server.close(); } };
  }
  const go = async (pages, screens = ['/'], o) => { const s = await live(pages, o); try { return { ...(await walkThrough({ url: s.url, screens, chrome, retryMs: 1 })), hits: s.hits }; } finally { s.close(); } };

  test('nothing leaves the browser: fetch, beacon, a form, a click on a button, workers, frames, a WebSocket', async () => {
    const send = (n) => `fetch('/demo/${n}',{method:'POST',body:'x'}).catch(()=>{});try{new WebSocket('ws://'+location.host+'/demo/${n}')}catch{}`;
    const page = `<h1>App</h1><button id=b>Send</button><iframe name=f></iframe><script>
      ${send('page')};navigator.sendBeacon('/demo/beacon','x');fetch('/demo/put',{method:'PUT',keepalive:true}).catch(()=>{});
      new Worker('/demo/worker.js');new SharedWorker('/demo/shared.js');navigator.serviceWorker.register('/demo/sw.js').catch(()=>{});
      const u='ws://'+location.host+'/demo/blob';new Worker(URL.createObjectURL(new Blob(['try{new WebSocket('+JSON.stringify(u)+')}catch{}'])));
      const f=document.createElement('form');f.method='post';f.action='/demo/form';f.target='f';document.body.append(f);f.submit();
      b.onclick=()=>{fetch('/demo/clicked')};const i=document.createElement('iframe');i.src='/demo/frame';document.body.append(i);
    </script>`;
    const r = await go({ '': page, 'worker.js': send('worker'), 'shared.js': send('shared'), 'sw.js': send('sw'), frame: `<script>${send('frame')}</script>` });
    assert.deepEqual(r.hits.filter((h) => !/^(GET|HEAD) /.test(h)), []);
    assert.ok(r.hits.includes('GET /demo/worker.js') && r.hits.includes('GET /demo/frame'), 'reading works');
    assert.ok(!r.hits.includes('GET /demo/clicked'));
    assert.deepEqual([r.findings, r.shots.filter((s) => s.data).length], [[], 2], 'what the walk stopped is not reported as an error of the app');
  });
  test('nor past the browser: WebTransport and WebRTC of a page, a frame and a worker, over UDP and over TCP', async () => {
    const udp = createSocket('udp4'); let packets = 0; udp.on('message', () => { packets += 1; }); await new Promise((ok) => { udp.bind(0, '127.0.0.1', ok); });
    const turn = tcpServer((s) => { packets += 1; s.on('error', () => {}); s.resume(); }); await new Promise((ok) => { turn.listen(0, '127.0.0.1', ok); }); const tcp = turn.address().port;
    const { port } = udp.address(); const wt = `try{new WebTransport('https://127.0.0.1:${port}/x').ready.catch(()=>{})}catch{}`;
    const both = `${wt};try{const p=new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'},{urls:['turn:127.0.0.1:${tcp}?transport=tcp','turns:127.0.0.1:${tcp}?transport=tcp'],username:'u',credential:'c'}]});p.createDataChannel('x');p.createOffer().then((o)=>p.setLocalDescription(o))}catch{}`;
    try {
      const r = await go({ '': `<h1>App</h1><script>${both};new Worker('/demo/worker.js');const i=document.createElement('iframe');i.src='/demo/frame';document.body.append(i)</script>`, 'worker.js': wt, frame: `<script>${both}</script>` });
      assert.ok(r.hits.includes('GET /demo/worker.js') && r.hits.includes('GET /demo/frame'));
      assert.deepEqual([packets, r.findings, r.shots.filter((s) => s.data).length], [0, [], 2]);
    } finally { udp.close(); turn.close(); }
  });
  test('an app on https is reached: the browser names itself when it asks for the way', async () => {
    let hello = 0; const tls = tcpServer((s) => { s.on('error', () => {}); s.once('data', (d) => { if (d[0] === 0x16) hello += 1; s.destroy(); }); }); await new Promise((ok) => { tls.listen(0, '127.0.0.1', ok); });
    const fetchImpl = async () => new Response('<h1>App</h1>');
    try { await walkThrough({ url: new URL(`https://127.0.0.1:${tls.address().port}/demo/`), screens: ['/'], chrome, fetchImpl }); assert.ok(hello > 0); } finally { tls.close(); }
  });
  test('an error on a page whose sending was stopped is told, but it is no finding', async () => {
    const r = await go({ '': '<h1>App</h1><script>fetch("/demo/count",{method:"POST"}).catch(()=>{});console.error("Cannot count")</script>' });
    assert.deepEqual([r.findings, r.screens.map((s) => [s.stopped, s.error])], [[], [[true, 'Cannot count']]]);
  });
  test('an error in the console and a dead link are found; a link that works, one to another site and a screen the app draws itself are not', async () => {
    const page = '<h1>App</h1><a href="ok">1</a><a href="gone?x=1">2</a><a href="https://example.com/">3</a>';
    const r = await go({ '': page, ok: 'x', bad: '<h1>Bad</h1><script>console.error("Cannot read the list")</script>' }, ['/', '/bad']);
    assert.deepEqual(r.findings, [{ kind: 'link', at: '/demo/gone', text: '' }, { kind: 'console', at: '/bad', text: 'Cannot read the list' }]);
    assert.ok(!r.hits.some((h) => h.includes('?')));
    const spa = await go({ '': '<h1>App</h1><a href="stock">1</a>' }, ['/', '/stock'], { fallback: true });
    assert.deepEqual([spa.findings, spa.shots.filter((s) => s.data).length], [[], 4]);
  });
  test('a password on the first page = signed-in people only; an app that is gone is one finding', async () => {
    assert.equal((await go({ '': '<input type=password>' })).signin, true);
    assert.deepEqual((await go({})).findings, [{ kind: 'closed', at: '/', text: 'HTTP 404' }]);
  });
});
