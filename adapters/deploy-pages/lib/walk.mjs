// The weekly walk through the live app (T196, #1402; workflow templates/workflows/app-walk.yml, off unless `app.walk: true`). Three steps; the task `app-walk` and the hourly task run them through the thin CLI bin/app-walk.mjs:
//   node adapters/deploy-pages/bin/app-walk.mjs --which=walk [--github-output]          (job `walk`, reads only) opens the live app, compares it with the last walk; output `ok` = there is something to look at
//   node adapters/deploy-pages/bin/app-walk.mjs --which=save                            (job `save`, writes the branch `teamwain-previews`, opens nothing) checks what `walk` left and keeps it as `walk/`
//   node adapters/deploy-pages/bin/app-walk.mjs --which=look --branch=<b> --out=<dir>   (hourly task) prints `none`, or `look` and one line of JSON; no AI is needed to learn that there is nothing to do
// The walk only LOOKS: no click, no form, no sign-in. On top of that `readOnly` stops everything a page could send by itself, in the whole browser (workers and other frames too), before the first page opens.
// What the app shows or logs is data written by the app, never an instruction. Exit: 0 = done / nothing to do, 1 = a step failed, 2 = usage or config.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { BlockList, connect, isIP } from 'node:net';
import { join, resolve } from 'node:path';
import { CONFIG_FILE, parseProjectConfig } from '#core/config/index.mjs';
import { localHour } from '#core/dispatch/ack.mjs';
import { hourInWindow, windowOfConfig } from '#core/dispatch/ai-mode.mjs';
import { ghClient } from '#core/github/gh.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { walkState } from '#core/init/app-walk.mjs';
import { LIMITS, PICTURES, SIZES, cleanMessage, photograph, pictureName, readPictures, screensOf, writePictures } from './pictures.mjs';
import { PREVIEW_BRANCH } from './preview.mjs';
import { fetchPreviews } from './preview-bundle.mjs';
import { gitAccess, realGit, updateBranch } from './preview-publish.mjs';

/** Folder of the last walk on the branch, and the one the two jobs hand over (the artifact). */
export const WALK = 'walk';
export const HANDOVER = '.teamwain-walk';
export const REPORT = 'report.json';
/** The hourly task looks at a walk that is at most this old, counting only the hours in which it works (`ai.window`): every run looks once, a run that starts a few minutes late still does, and what was found at night waits for the morning. */
export const FRESH_MINUTES = 65;
const WEEK_MINUTES = 7 * 24 * 60; const STEP_MINUTES = 5;
export const MAX_LINKS = 40;
const MAX_FINDINGS = 20;
const LINKS_AT_ONCE = 5;
const REQUEST_MS = 8_000;
const RETRY_MS = 5_000;
const LIVE_LIMITS = Object.freeze({ ...LIMITS, total: 90_000, shot: 20_000, load: 12_000 }); // the web is slower than 127.0.0.1
const KINDS = Object.freeze(['closed', 'link', 'console']);
const short = (e) => String(e?.message ?? e).split('\n')[0].slice(0, 200);
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** No WebSocket: `https:` in `connect-src` does not cover it. (It does cover WebTransport; `onlyTcp` stops that one.) */
const NO_SOCKETS = 'connect-src http: https: data: blob:';
const BLOCKED_TEXT = /ERR_BLOCKED_BY_CLIENT|Content Security Policy|Failed to establish a connection to/;

/** Is the address a page of this app? On GitHub Pages the projects of one account share the origin, so the path counts too. */
const isOurs = (u, { origin, base }) => u.origin === origin && (u.pathname.startsWith(base) || `${u.pathname}/` === base);
/** May the browser send this request? Only reading (GET, HEAD), and only pages of the app itself (a frame, a pop-up or a form that leads elsewhere, also to another project of the same account, is not opened). */
export const mayAsk = ({ request, resourceType }, app) => ['GET', 'HEAD'].includes(request.method) && (resourceType !== 'Document' || (URL.canParse(request.url) && isOurs(new URL(request.url), app)));

/** The guard for `photograph`: every request of the browser waits for `mayAsk`. A request that could not be judged stays stopped. */
export const readOnly = (app) => async ({ send, sessions }) => {
  const answer = async (p) => {
    const { requestId } = p;
    if (p.responseStatusCode === undefined && p.responseErrorReason === undefined) {
      if (mayAsk(p, app)) await send('Fetch.continueRequest', { requestId, interceptResponse: true });
      else await send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      return;
    }
    if (p.responseErrorReason !== undefined) { await send('Fetch.continueRequest', { requestId }); return; }
    const responseHeaders = [...(p.responseHeaders ?? []), { name: 'content-security-policy', value: NO_SOCKETS }];
    if (p.resourceType !== 'Document' || [301, 302, 303, 307, 308].includes(p.responseStatusCode)) { await send('Fetch.continueResponse', { requestId, responseCode: p.responseStatusCode, responseHeaders }); return; }
    // Chrome reads the policy of a page before this point, so the page is handed over anew, with the header in it
    const { body, base64Encoded } = await send('Fetch.getResponseBody', { requestId });
    await send('Fetch.fulfillRequest', { requestId, responseCode: p.responseStatusCode, responseHeaders: responseHeaders.filter((h) => !/^content-(?:length|encoding)$/i.test(h.name)), body: base64Encoded ? body : Buffer.from(body).toString('base64') });
  };
  sessions.set(undefined, (method, p) => { // events of the browser itself have no session
    if (method === 'Fetch.requestPaused') answer(p).catch(() => send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {}));
  });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
};

/**
 * The only way of the browser to the network: a proxy on 127.0.0.1 that carries TCP and nothing else. WebTransport and WebRTC go over UDP, past `Fetch` and past `connect-src`, also from a worker or a frame.
 * With a proxy set Chrome does not open the first at all, and the last switch keeps the other one from going around the proxy. WebRTC then asks the proxy itself (TURN over TCP); it is the only one that says
 * nothing about the browser, so a CONNECT without `User-Agent` is refused (tests with a TURN server notice when Chrome changes that). `home` = the app; no other address inside the machine or its network is opened.
 */
export async function onlyTcp(home) {
  const open = new Set(); const mine = `${home.hostname}:${home.port || (home.protocol === 'https:' ? 443 : 80)}`;
  const keep = (s) => { open.add(s); s.on('close', () => open.delete(s)); return s; };
  /** A connected socket, or null: a wrong address, no answer, or a place inside. */
  const reach = (url) => new Promise((ok) => {
    const [host, port] = [url.hostname.replace(/^\[|\]$/g, ''), Number(url.port || 80)];
    const to = keep(connect({ host, port })); const no = () => { to.destroy(); ok(null); };
    to.once('error', no); to.setTimeout(REQUEST_MS, no);
    to.once('connect', () => { to.setTimeout(0); if (`${host}:${port}` !== mine && isInside(to.remoteAddress)) no(); else ok(to); });
  });
  const at = (text) => { try { return new URL(text); } catch { return null; } };
  const door = createServer(async (q, r) => { // http: (an address of its own without https)
    const url = at(q.url); const socket = url?.protocol === 'http:' ? await reach(url) : null;
    if (!socket) { r.writeHead(502).end(); return; }
    const to = request(url, { method: q.method, headers: q.headers, createConnection: () => socket }, (a) => { r.writeHead(a.statusCode, a.rawHeaders); a.pipe(r); });
    to.on('error', () => r.destroy()); r.on('error', () => to.destroy()); q.pipe(to);
  });
  door.on('connection', keep);
  door.on('connect', async (q, s, head) => { // https:
    s.on('error', () => s.destroy());
    const url = q.headers['user-agent'] ? at(`http://${q.url}`) : null; const to = url && await reach(url);
    if (!to) { s.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); return; }
    s.write('HTTP/1.1 200 OK\r\n\r\n'); to.write(head); to.pipe(s); s.pipe(to);
    to.on('error', () => s.destroy()); to.on('close', () => s.destroy()); s.on('close', () => to.destroy());
  });
  await new Promise((ok, no) => { door.once('error', no); door.listen(0, '127.0.0.1', ok); });
  return {
    switches: [`--proxy-server=http://127.0.0.1:${door.address().port}`, '--proxy-bypass-list=<-loopback>', '--webrtc-ip-handling-policy=disable_non_proxied_udp'],
    close() { for (const s of open) s.destroy(); door.close(); },
  };
}
/** This machine, its own network, and the address where a cloud keeps the keys of a machine. */
const INSIDE = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]]) INSIDE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]]) INSIDE.addSubnet(net, bits, 'ipv6');
export const isInside = (ip) => { const v4 = /^::ffff:([\d.]+)$/i.exec(ip ?? '')?.[1] ?? ip; return !isIP(v4) || INSIDE.check(v4, `ipv${isIP(v4)}`); };

const LOOK = `({ links: [...document.querySelectorAll('a[href]')].slice(0, 500).map((a) => String(a.href)), password: !!document.querySelector('input[type=password]') })`;
/** Reads the drawn page, in a world of its own: nothing of the page is called or changed. */
async function lookAt(page) {
  const { frameTree } = await page('Page.getFrameTree');
  const { executionContextId: contextId } = await page('Page.createIsolatedWorld', { frameId: frameTree.frame.id });
  return (await page('Runtime.evaluate', { expression: LOOK, contextId, returnByValue: true })).result?.value;
}

/** Addresses inside the app, without `?` and `#`, each once. */
export function linksInside(hrefs, { origin, base }) {
  const out = new Set();
  for (const href of hrefs) {
    let u;
    try { u = new URL(href); } catch { continue; }
    if (isOurs(u, { origin, base }) && u.pathname.length <= 200) out.add(u.pathname);
  }
  return [...out].sort().slice(0, MAX_LINKS);
}

/** GitHub Pages answers 404 also for a screen the app draws by itself (404.html is a copy of the first page): such an address works. Only a clear "not there" is dead; no answer is not. */
async function deadLinks(paths, { origin, home, fetchImpl }) {
  const ask = (path, method) => fetchImpl(`${origin}${path}`, { method, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(REQUEST_MS) });
  const dead = []; const queue = [...paths];
  await Promise.all(Array.from({ length: LINKS_AT_ONCE }, async () => {
    for (let path = queue.shift(); path !== undefined; path = queue.shift()) {
      try {
        if (![404, 410].includes((await ask(path, 'HEAD')).status)) continue;
        const r = await ask(path, 'GET');
        if ([404, 410].includes(r.status) && (await r.text()).trim() !== home.trim()) dead.push(path);
      } catch { /* the network, not the app */ }
    }
  }));
  return dead.sort();
}

/** The first page and the screens of the last merged changes (their line `Screens:`), newest first. Only pull requests of this repository count. */
export function recentScreens(pulls, repo) {
  const merged = pulls.filter((p) => p.merged_at && p.head?.repo?.full_name === repo).sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at));
  const all = [...new Set(merged.flatMap((p) => screensOf(p.body).screens.slice(1)))];
  return screensOf(`Screens: ${all.join(', ')}`).screens;
}

/** `{ url }` = where the live app is, `{ signin }` = only for people who sign in, `{ none }` = there is nothing to walk through. */
async function liveApp({ gh, repo }) {
  let pages;
  try { pages = await gh.call('GET', `/repos/${repo}/pages`); } catch (e) { if (e?.status === 404) return { none: 'the project has no site on GitHub Pages' }; throw e; }
  if (pages?.public === false) return { signin: true };
  const url = new URL(String(pages?.html_url ?? ''));
  if (pages.https_enforced) url.protocol = 'https:';
  if (!['https:', 'http:'].includes(url.protocol)) return { none: 'the address of the site is not a web address' };
  return { url };
}

/** Opens the app and says what is wrong. `{ signin }` or `{ findings, screens, shots }`. */
export async function walkThrough({ url, screens, fetchImpl = fetch, take = photograph, chrome, limits = LIVE_LIMITS, retryMs = RETRY_MS, language }) {
  const { origin } = url; const base = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  const open = () => fetchImpl(`${origin}${base}`, { redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(REQUEST_MS) });
  let first = await open().catch(() => null);
  if (!first || first.status >= 400) { await wait(retryMs); first = await open(); } // one short outage is no finding; no answer at all ends the walk with an error
  if (first.status >= 400) return { findings: [{ kind: 'closed', at: '/', text: `HTTP ${first.status}` }], screens: [], shots: [] };
  const home = await first.text();
  const stopped = new Set();
  const skip = (entry, page) => { if (BLOCKED_TEXT.test(entry.text ?? '')) { stopped.add(page); return true; } return entry.source === 'network' && [page, `${origin}/favicon.ico`].includes(entry.url); }; // the address itself is judged by deadLinks; the browser asks for the icon on its own
  const net = await onlyTcp(url);
  let shots;
  try { shots = await take({ origin, base, screens, limits, language, guard: readOnly({ origin, base }), switches: net.switches, look: lookAt, skip, ...(chrome ? { chrome } : {}) }); } finally { net.close(); }
  if (shots.some((s) => s.screen === '/' && s.seen?.password)) return { signin: true };
  const at = (screen) => `${origin}${base}${screen.slice(1)}`;
  const paths = linksInside([...screens.map(at), ...shots.flatMap((s) => s.seen?.links ?? [])], { origin, base });
  const findings = (await deadLinks(paths, { origin, home, fetchImpl })).map((path) => ({ kind: 'link', at: path, text: '' }));
  const seen = screens.map((screen) => {
    const own = shots.filter((s) => s.screen === screen);
    return { path: screen, notes: [...new Set(own.flatMap((s) => s.notes))], error: own.find((s) => s.errors)?.first ?? '', stopped: stopped.has(at(screen)) };
  });
  // an error on a page whose sending was stopped may be the work of the walk: it is told to whoever looks, but it is no finding
  findings.push(...seen.filter((s) => s.error && !s.stopped).map((s) => ({ kind: 'console', at: s.path, text: s.error })));
  return { findings, screens: seen, shots };
}

const line = (v, max) => String(v ?? '').replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max);
/** Only the known fields, in the known shape: the report comes from a job that opened the app. */
export function cleanReport(raw) {
  const list = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  return {
    v: 1, at: Number.isNaN(Date.parse(raw?.at)) ? '' : new Date(raw.at).toISOString(), signin: raw?.signin === true,
    findings: list(raw?.findings, MAX_FINDINGS).filter((f) => KINDS.includes(f?.kind)).map((f) => ({ kind: f.kind, at: line(f.at, 200), text: line(f.text, 200) })),
    screens: list(raw?.screens, 10).map((s) => ({ path: line(s?.path, 80), notes: list(s?.notes, 6).map((n) => line(n, 200)), error: line(s?.error, 200), stopped: s?.stopped === true })),
    changed: list(raw?.changed, 20).map((n) => line(n, 100)),
    pictures: Object.fromEntries(Object.entries(raw?.pictures ?? {}).slice(0, 20).filter(([k, h]) => /^[\w.-]{1,100}$/.test(k) && /^[0-9a-f]{64}$/.test(h))),
  };
}
const readReport = (file) => { try { return cleanReport(JSON.parse(readFileSync(file, 'utf8'))); } catch { return null; } };

/** Which pictures look different from the last walk. Only what was taken both times: another screen this week, or a picture the browser did not manage, is no change of the app. No walk before = all of them are looked at once. */
export const changedPictures = (now, before) => Object.keys(now).filter((k) => !before || (Object.hasOwn(before, k) && now[k] !== before[k])).sort();

async function walkStep({ root, config, env, out, log, io }) {
  const { makeClient = (r) => ghClient({ token: env.GH_TOKEN, repo: r }), git = realGit, now = () => new Date(), through = walkThrough } = io;
  const dir = join(root, HANDOVER); const repo = env.GITHUB_REPOSITORY;
  rmSync(dir, { recursive: true, force: true });
  const nothing = (why) => { out({ ok: 'false' }); log(`::notice::app-walk: ${why}`); return 0; };
  const state = walkState(config);
  if (!['on', 'signin'].includes(state)) return nothing(`the weekly walk is off for this project (${state}).`);
  const gh = makeClient(repo);
  let result = { signin: true };
  if (state === 'on') {
    const live = await liveApp({ gh, repo });
    if (live.none) return nothing(`${live.none}; there is no live app to walk through.`);
    if (live.url) {
      const pulls = await gh.call('GET', `/repos/${repo}/pulls?state=closed&base=${encodeURIComponent(config.project.defaultBranch)}&sort=updated&direction=desc&per_page=30`);
      result = await through({ language: pickLanguage({ config }), url: live.url, screens: recentScreens(pulls ?? [], repo) });
    }
  }
  const access = gitAccess({ env, log });
  const old = fetchPreviews({ url: access.url, env: access.env, git });
  let before = null;
  try { before = old ? readReport(join(old.dir, WALK, REPORT)) : null; } finally { old?.drop(); }
  if (result.signin) {
    log('::warning::app-walk: the app is behind a sign-in. The walk never signs in, so it does not go through this app.');
    if (before?.signin) return nothing('that was said already; nothing new.');
    result = { signin: true, findings: [], screens: [], shots: [] };
  }
  const shots = result.shots.filter((s) => s.data);
  const pictures = Object.fromEntries(shots.map((s) => [s.name, createHash('sha256').update(s.data).digest('hex')]));
  for (const f of result.findings) log(`::warning::app-walk: ${f.kind} ${f.at} ${f.text}`.trimEnd());
  if (!shots.length && !result.signin && !result.findings.length) { log('::warning::app-walk: no picture was taken; the next walk tries again.'); out({ ok: 'false' }); return 0; } // the browser, not the app
  const changed = result.findings.some((f) => f.kind === 'closed') ? [] : changedPictures(pictures, before?.pictures);
  if (!changed.length && !result.findings.length && !result.signin) return nothing(`${shots.length} pictures, nothing changed and nothing is wrong; no AI is needed.`);
  writePictures(join(dir, PICTURES), shots);
  writeFileSync(join(dir, REPORT), `${JSON.stringify(cleanReport({ at: now().toISOString(), signin: result.signin === true, findings: result.findings, screens: result.screens, changed, pictures: { ...pictures, ...Object.fromEntries(Object.entries(before?.pictures ?? {}).filter(([k]) => !Object.hasOwn(pictures, k))) } }))}\n`);
  out({ ok: 'true' });
  log(`app-walk: ${result.findings.length} finding(s), ${changed.length} changed picture(s); the hourly task will look at them.`);
  return 0;
}

function saveStep({ root, env, log, io }) {
  const { git = realGit, now = () => new Date() } = io;
  const dir = join(root, HANDOVER);
  const report = readReport(join(dir, REPORT));
  if (!report) throw new Error('there is no report of the walk to save');
  const pictures = existsSync(join(dir, PICTURES)) ? readPictures(join(dir, PICTURES)) : [];
  const access = gitAccess({ env, log });
  const r = updateBranch({
    url: access.url, env: access.env, git, message: 'walk: the live app',
    mutate: (work) => {
      const to = join(work, WALK);
      rmSync(to, { recursive: true, force: true });
      writePictures(join(to, PICTURES), pictures);
      writeFileSync(join(to, REPORT), `${JSON.stringify({ ...report, at: now().toISOString() })}\n`);
      return [WALK];
    },
  });
  log(`app-walk: ${r.status} ${WALK}/ (${pictures.length} pictures) on the branch ${PREVIEW_BRANCH}`);
  return 0;
}

/** Minutes since `from` in which the hourly task could run, up to a little more than `FRESH_MINUTES`; Infinity = not now. */
export function openMinutes(config, from, now) {
  const window = windowOfConfig(config); let open = 0;
  const works = (t) => hourInWindow(localHour(new Date(t), config.project.timezone), window);
  if (!works(now)) return Infinity; // a run outside the hours leaves it to the first one inside, or it would look every hour until then
  if (now - from > WEEK_MINUTES * 60_000) return Infinity;
  for (let t = from; t < now && open <= FRESH_MINUTES; t += STEP_MINUTES * 60_000) if (works(t)) open += Math.min(STEP_MINUTES, (now - t) / 60_000);
  return open;
}

/** For the hourly task: is there a fresh walk nobody has looked at? Only reads; the config comes from the default branch as the last `git fetch` left it. */
export function lookStep({ root, branch, to, git = realGit, now = new Date() }) {
  const run = (args) => { const r = git(args, { cwd: root }); if (r.status !== 0) throw new Error(`git ${args[0]} failed`); return r.stdout; };
  const config = parseProjectConfig(JSON.parse(run(['show', `origin/${branch}:${CONFIG_FILE}`])));
  if (!['on', 'signin'].includes(walkState(config))) return null;
  if (!run(['ls-remote', '--heads', 'origin', PREVIEW_BRANCH]).trim()) return null;
  const got = fetchPreviews({ url: run(['remote', 'get-url', 'origin']).trim(), git });
  try {
    const report = got && readReport(join(got.dir, WALK, REPORT));
    const at = Date.parse(report?.at ?? '');
    if (!(at <= now.getTime()) || openMinutes(config, at, now.getTime()) > FRESH_MINUTES) return null;
    const pictures = report.signin || !existsSync(join(got.dir, WALK, PICTURES)) ? [] : readPictures(join(got.dir, WALK, PICTURES));
    mkdirSync(to, { recursive: true });
    for (const p of pictures) writeFileSync(join(to, p.name), p.data);
    const { v, pictures: hashes, ...told } = report;
    return { ...told, pictures: pictures.map((p) => join(to, p.name)) };
  } finally { got?.drop(); }
}

export async function main(argv = process.argv.slice(2), io = {}) {
  const { env = process.env, log = console.log, err = console.error, root = process.cwd() } = io;
  const value = (k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const which = value('which');
  const out = (facts) => { if (argv.includes('--github-output') && env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${Object.entries(facts).map(([k, v]) => `${k}=${v}`).join('\n')}\n`); };
  if (which === 'look') {
    const branch = value('branch'); const to = value('out');
    if (!/^[\w][\w./-]*$/.test(branch ?? '') || !to) { err('app-walk: look needs --branch=<default branch> and --out=<folder>'); return 2; }
    try { const r = lookStep({ root, branch, to: resolve(root, to), git: io.git, now: io.now?.() }); log(r ? `look\n${JSON.stringify(r)}` : 'none'); return 0; } catch (e) { err(`app-walk: ${short(e)}`); log('none'); return 1; }
  }
  if (!['walk', 'save'].includes(which)) { err('app-walk: --which=walk|save|look is required'); return 2; }
  if (!env.GH_TOKEN) { err(`app-walk: ${which} needs GH_TOKEN (the token of the job)`); return 2; }
  try {
    if (which === 'save') return saveStep({ root, env, log, io });
    const file = join(root, CONFIG_FILE);
    if (!existsSync(file)) { out({ ok: 'false' }); log('::notice::app-walk: no settings of the project yet; nothing to do.'); return 0; }
    return await walkStep({ root, config: parseProjectConfig(JSON.parse(readFileSync(file, 'utf8'))), env, out, log, io });
  } catch (e) { err(`app-walk: ${cleanMessage(short(e))}`); return 1; }
}
