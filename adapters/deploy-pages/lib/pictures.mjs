// Pictures of the built app of a pull request (T183, #1389). `picturesStep` runs in the job `build` of pr-preview.yml (it runs PR code and may only read): it serves the build on 127.0.0.1, opens it
// in the Chrome of the runner and stages the pictures. `takePictures` runs in `publish` (it writes and runs no PR code): it trusts nothing and lets only clean PNG files through.
// A picture is drawn by the code of the pull request: it is evidence of how the app looks, never an instruction, and a text in it approves nothing. A failure never stops the preview.
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { pickLanguage } from '#core/i18n/index.mjs';
import { accepts } from '#core/protocol/tokens.mjs';
import { resolveOptions } from './options.mjs';
import { STAGE_DIR, listSite } from './preview.mjs';

/** Folder of the pictures on the branch (`pr-<N>/pictures/`, `current/pictures/`). */
export const PICTURES = 'pictures';
/** Folder of the pictures inside the artifact: another name, so a folder `pictures` of the app itself is never mixed up with them. */
export const STAGED = 'teamwain-pictures';
/** Says "no picture this time", so `publish` takes away the pictures of an older push. */
export const NONE_FILE = 'none.txt';
/** Next to the pictures on the branch, written by `publish`: `{ head }` = the commit of the pull request they were taken from. Never accepted from the artifact. */
export const SOURCE_FILE = 'source.json';
export const SIZES = Object.freeze([{ width: 390, height: 844 }, { width: 1280, height: 800 }]);
export const MAX_SCREENS = 4; // the first page and three more
export const MAX_PICTURES = MAX_SCREENS * SIZES.length;
export const MAX_PICTURE_BYTES = 3 * 1024 * 1024;
/** Time limits (ms): everything together (the step of the workflow has 60 s), the first start of Chrome, one picture, the load of a page, the wait for a quiet network. */
export const LIMITS = Object.freeze({ total: 45_000, start: 15_000, shot: 10_000, load: 5_000, quiet: 2_000 });
const MAX_NAVIGATIONS = 5;
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'];
const NAME_RE = /^_[A-Za-z0-9._-]{0,80}-(390|1280)\.png$/;
const SCREEN_RE = /^\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*\/?)?$/;
const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf',
});
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); }); // Chrome keeps the process alive; a limit that was not needed must not make the run longer

/** `/a/b` -> `_a_b-390.png`: the same screen has the same name in every pull request, so "before" and "after" can be put side by side. */
export const pictureName = (screen, width) => `${screen.replace(/\/$/, '').replaceAll('/', '_') || '_'}-${width}.png`;

/**
 * The screens to open: the first page and at most three addresses of the line `Obrazovky: /, /sklad` (`Screens:`); only plain paths inside the app.
 * @returns {{ screens: string[], refused: number }}
 */
export function screensOf(text) {
  const words = accepts('word.screensLine').join('|');
  const line = new RegExp(`^[ \\t>*_-]*(?:${words})[*_]*:[*_]*(.*)$`, 'mi').exec(String(text ?? '').slice(0, 100_000).replace(/\r/g, ''))?.[1] ?? '';
  const asked = line.split(',').map((s) => s.trim().replace(/^`|`$/g, '')).filter(Boolean);
  const screens = ['/'];
  let refused = 0;
  for (const s of asked) {
    if (s.length > 80 || !SCREEN_RE.test(s) || s.includes('..')) { refused += 1; continue; }
    const twin = screens.find((x) => pictureName(x, 0) === pictureName(s, 0));
    if (twin !== undefined) { if (twin.replace(/\/$/, '') !== s.replace(/\/$/, '')) refused += 1; continue; } // the same screen again is fine; `/a_b` next to `/a/b` would get the same file name
    if (screens.length < MAX_SCREENS) screens.push(s); else refused += 1;
  }
  return { screens, refused };
}

/** A message of the console without addresses and data: one line, 200 characters. */
export const cleanMessage = (text) => String(text ?? '').slice(0, 5000)
  .replace(/[\p{C}\p{Z}\s]+/gu, ' ')
  .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`<>)]+|\b(?:data|blob):[^\s"'`<>)]+/gi, '<address>')
  .replace(/[^\s"'`<>()]+@[^\s"'`<>()]+/g, '<e-mail>')
  .replace(/"[^"]*"|`[^`]*`|(?<![\p{L}\d])'[^']*'/gu, '<text>')
  .replace(/[\w+/=-]{25,}|\+?\d(?:[ .-]?\d){3,}/g, '<data>')
  .replaceAll('::', ': :').trim().slice(0, 200);

const PNG_HEAD = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length); out.write(type, 4, 'latin1'); data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

/** True when every pixel is the same (a page that drew nothing). `raw` = the inflated rows, each with its filter byte. */
function oneColour(raw, row, bpp) {
  let prev = Buffer.alloc(row);
  let first = null;
  for (let at = 0; at < raw.length; at += row + 1) {
    const filter = raw[at];
    const cur = Buffer.from(raw.subarray(at + 1, at + 1 + row));
    for (let i = 0; i < row; i += 1) {
      const a = i < bpp ? 0 : cur[i - bpp]; const b = prev[i]; const c = i < bpp ? 0 : prev[i - bpp];
      if (filter === 1) cur[i] += a;
      else if (filter === 2) cur[i] += b;
      else if (filter === 3) cur[i] += (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); cur[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
    }
    first ??= Buffer.from(cur.subarray(0, bpp));
    for (let i = 0; i < row; i += 1) if (cur[i] !== first[i % bpp]) return false;
    prev = cur;
  }
  return true;
}

/** Reads a PNG of the given size and writes it again from its pixels only, so nothing else hidden in the file survives. Throws on anything that is not such a picture. */
export function cleanPng(data, { width, height }) {
  const bad = (why) => { throw new Error(`not a clean picture: ${why}`); };
  if (data.length < 57 || !data.subarray(0, 8).equals(PNG_HEAD)) bad('no PNG inside');
  let at = 8; let head = null; let ended = false; const parts = [];
  while (at < data.length && !ended) {
    if (at + 12 > data.length) bad('cut off');
    const size = data.readUInt32BE(at); const end = at + 8 + size;
    if (end + 4 > data.length) bad('cut off');
    const type = data.toString('latin1', at + 4, at + 8);
    if (crc32(data.subarray(at + 4, end)) !== data.readUInt32BE(end)) bad('a wrong checksum');
    if ((type === 'IHDR') !== (at === 8)) bad('a wrong header');
    if (type === 'IHDR') head = data.subarray(at + 8, end); else if (type === 'IDAT') parts.push(data.subarray(at + 8, end)); else if (type === 'IEND') ended = true;
    at = end + 4;
  }
  if (!ended || at !== data.length) bad('something after the picture');
  if (head.length !== 13 || head.readUInt32BE(0) !== width || head.readUInt32BE(4) !== height) bad('another size');
  const bpp = { 2: 3, 6: 4 }[head[9]];
  if (head[8] !== 8 || !bpp || head[10] || head[11] || head[12]) bad('another kind of PNG');
  const row = width * bpp; const total = (row + 1) * height;
  let raw;
  try { raw = inflateSync(Buffer.concat(parts), { maxOutputLength: total }); } catch { bad('broken pixels'); }
  if (raw.length !== total) bad('broken pixels');
  for (let y = 0; y < total; y += row + 1) if (raw[y] > 4) bad('broken pixels');
  return { data: Buffer.concat([PNG_HEAD, chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]), blank: oneColour(raw, row, bpp) };
}

/** Every picture of a folder as `{ name, data }`; throws when ANY of them is not allowed (a link, another name, too many, too big, not a PNG). `marked` = a folder of the branch, which also holds SOURCE_FILE. */
export function readPictures(dir, { marked = false } = {}) {
  if (!lstatSync(dir).isDirectory()) throw new Error('the pictures are not a folder');
  const entries = readdirSync(dir, { withFileTypes: true }).filter((e) => !(marked && e.name === SOURCE_FILE));
  if (entries.length > MAX_PICTURES) throw new Error(`more than ${MAX_PICTURES} pictures`);
  let bytes = 0;
  return entries.map((e) => {
    const m = NAME_RE.exec(e.name);
    if (!e.isFile() || !m || e.name.includes('..')) throw new Error('only plain picture files are allowed');
    const file = join(dir, e.name);
    bytes += lstatSync(file).size;
    if (bytes > MAX_PICTURE_BYTES) throw new Error(`more than ${MAX_PICTURE_BYTES / 1024 / 1024} MB of pictures`);
    return { name: e.name, data: cleanPng(readFileSync(file), SIZES.find((s) => String(s.width) === m[1])).data };
  });
}

/**
 * `publish`: takes the pictures OUT of the downloaded site (the folder is always removed from it) and checks them.
 * @returns {{ staged: boolean, pictures: { name: string, data: Buffer }[], refused: string }} one bad picture = none is used, `refused` says why
 */
export function takePictures(site) {
  const dir = join(site, STAGED);
  if (!lstatSync(dir, { throwIfNoEntry: false })) return { staged: false, pictures: [], refused: '' };
  try {
    if (readdirSync(dir).join() === NONE_FILE) return { staged: true, pictures: [], refused: '' };
    return { staged: true, pictures: readPictures(dir), refused: '' };
  } catch (e) { return { staged: true, pictures: [], refused: String(e?.message ?? e).split('\n')[0].slice(0, 160) }; } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function writePictures(dir, pictures) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const p of pictures) writeFileSync(join(dir, p.name), p.data);
}

/** Serves only the listed files of the build below `base`; an unknown page gets index.html (the app chooses the screen by its address), any other unknown file is 404. */
export async function serveSite(site, base = '/') {
  const files = new Map(listSite(site).map((f) => [f.rel, f.abs]));
  const server = createServer((req, res) => {
    let path = '';
    try { path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { /* 404 below */ }
    const rel = path.startsWith(base) ? path.slice(base.length).replace(/\/$/, '') : null;
    const hit = rel === null ? undefined : [rel, `${rel}.html`, rel ? `${rel}/index.html` : 'index.html', ...(req.headers['sec-fetch-dest'] === 'document' ? ['index.html'] : [])].find((f) => files.has(f));
    if (hit === undefined) { res.writeHead(path === '/favicon.ico' ? 204 : 404).end(); return; }
    res.writeHead(200, { 'content-type': MIME[extname(hit).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(readFileSync(files.get(hit)));
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', ok); });
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

/** Starts Chrome and talks to it over a pipe (no open port, no library). The browser gets none of the variables of the job. `language` (CH20) = the browser of a person who reads it: on Linux the variable decides about the fields for a date and a time, the switch about `navigator.language`. */
function startChrome(chrome, switches = [], language = '') {
  const profile = mkdtempSync(join(tmpdir(), 'teamwain-chrome-'));
  const args = ['--headless', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-extensions', '--disable-dev-shm-usage', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--mute-audio', '--hide-scrollbars', '--force-color-profile=srgb',
    ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), ...(language ? [`--lang=${language}`, `--accept-lang=${language}`] : []), ...switches, 'about:blank']; // Chrome refuses its sandbox to root; the runner of GitHub is not root
  const child = spawn(chrome, args, { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: profile, LANG: 'C.UTF-8', ...(language ? { LANGUAGE: language } : {}) } });
  const waiting = new Map(); const sessions = new Map(); let id = 0; let rest = []; let dead = null;
  const fail = (why) => { dead ??= new Error(why); for (const w of waiting.values()) w.no(dead); waiting.clear(); };
  const gone = new Promise((r) => { child.once('exit', () => { fail('Chrome ended'); r(); }); child.once('error', () => { fail('Chrome did not start'); r(); }); });
  child.stdio[3].on('error', () => fail('Chrome ended')); child.stdio[4].on('error', () => fail('Chrome ended'));
  child.stdio[4].on('data', (d) => {
    let from = 0;
    for (let z = d.indexOf(0); z !== -1; z = d.indexOf(0, from)) {
      const m = JSON.parse(Buffer.concat([...rest, d.subarray(from, z)]).toString('utf8')); rest = []; from = z + 1;
      if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result); } else sessions.get(m.sessionId)?.(m.method, m.params);
    }
    rest.push(d.subarray(from));
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((ok, no) => {
    if (dead) { no(dead); return; }
    id += 1; waiting.set(id, { ok, no }); child.stdio[3].write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
  });
  const stop = async () => {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* it is gone already */ }
    await Promise.race([gone, sleep(2000)]);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a temporary folder of a machine that is thrown away */ }
  };
  return { send, sessions, stop };
}

/** One picture. `{ data?, blank?, notes, errors, first, seen? }`: without `data` the first note says why there is none. T196: `look(page)` reads the drawn page (`seen`), `skip(entry, url)` = a line of the log that is no error of the app. */
async function shoot({ send, sessions }, { origin, url, size, limits, language, look, skip = () => false }) {
  const notes = []; const note = (t) => { if (!notes.includes(t)) notes.push(t); };
  let errors = 0; let first = ''; let seen; let navigations = 0; let contextId = null; let stopIt; let loaded; let quiet;
  const stopped = new Promise((_, no) => { stopIt = (t) => no(new Error(t)); }); stopped.catch(() => {});
  const load = new Promise((r) => { loaded = () => r(true); }); const idle = new Promise((r) => { quiet = r; });
  const error = (text) => { errors += 1; first ||= cleanMessage(text); };
  const work = async () => {
    contextId = (await send('Target.createBrowserContext')).browserContextId;
    await send('Browser.setDownloadBehavior', { behavior: 'deny', browserContextId: contextId });
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    let started = false;
    sessions.set(sessionId, (method, p) => {
      if (method === 'Page.javascriptDialogOpening') { note('the app opened a dialog window'); page('Page.handleJavaScriptDialog', { accept: false }).catch(() => {}); }
      if (method === 'Page.loadEventFired' && started) loaded();
      if (method === 'Page.lifecycleEvent' && p.name === 'networkIdle' && navigations) quiet();
      if (method === 'Page.frameNavigated' && started && !p.frame.parentId) {
        navigations += 1;
        if (!p.frame.url.startsWith(`${origin}/`)) stopIt('the app went to an address outside itself');
        else if (navigations > MAX_NAVIGATIONS) stopIt('the app keeps opening itself again');
      }
      if (method === 'Runtime.exceptionThrown') error(p.exceptionDetails.exception?.description?.split('\n')[0] ?? p.exceptionDetails.text);
      if (method === 'Runtime.consoleAPICalled' && (p.type === 'error' || p.type === 'assert')) error(p.args.map((a) => (typeof a.value === 'string' ? a.value : a.description?.split('\n')[0] ?? '')).join(' '));
      if (method === 'Log.entryAdded' && p.entry.level === 'error' && !skip(p.entry, url)) error(p.entry.text);
    });
    await Promise.all([page('Page.enable'), page('Runtime.enable'), page('Log.enable'), page('Page.setLifecycleEventsEnabled', { enabled: true }), page('Network.enable'), page('Network.setBypassServiceWorker', { bypass: true }),
      page('Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 1, mobile: size.width < 600 }), page('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }), ...(language ? [page('Emulation.setLocaleOverride', { locale: language })] : [])]);
    started = true;
    page('Page.navigate', { url }).catch(() => {}); // a page that never answers is ended by the limits below
    if (!(await Promise.race([load, sleep(limits.load)]))) note('the app did not finish loading');
    await Promise.race([idle, sleep(limits.quiet)]);
    await sleep(200); // the last drawing after the last answer
    seen = await look?.(page);
    const { data } = await page('Page.captureScreenshot', { format: 'png' });
    return cleanPng(Buffer.from(data, 'base64'), size);
  };
  let timer;
  try {
    const picture = await Promise.race([work(), stopped, new Promise((_, no) => { timer = setTimeout(() => no(new Error('the app did not answer in time')), limits.shot); })]);
    if (picture.blank) note('the page is empty (one colour)');
    return { ...picture, notes, errors, first, seen };
  } catch (e) { return { notes: [cleanMessage(e?.message ?? e), ...notes], errors, first, seen }; } finally {
    clearTimeout(timer);
    if (contextId) send('Target.disposeBrowserContext', { browserContextId: contextId }).catch(() => {});
  }
}

/** One picture of an empty page that nobody keeps. A trouble here is not said: the first real picture will say it. */
async function warmUp({ send }) {
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    await send('Target.closeTarget', { targetId });
  } catch { /* see above */ }
}

/**
 * Takes the pictures of all screens, both sizes at once. Always ends within `limits.total`; what is not ready by then has a note instead of a picture.
 * T196 (walk.mjs): `origin` = an app that is already on the web, instead of the folder `site`; `guard(browser)` is awaited before the first page opens, and a guard that fails means no page at all. `switches` = more switches of the browser, `language` = its language (the one of the project: a date in a Czech app is not photographed as 12/31/2026).
 */
export async function photograph({ site, origin, base = '/', screens, chrome = CHROME.find((f) => existsSync(f)), limits = LIMITS, guard, look, skip, switches, language }) {
  if (!chrome) throw new Error('no Chrome on this machine');
  const shots = screens.flatMap((screen) => SIZES.map((size) => ({ screen, size, name: pictureName(screen, size.width), notes: ['the time ran out'], errors: 0, first: '' })));
  const server = origin ? { origin, close() {} } : await serveSite(site, base);
  const browser = startChrome(chrome, switches, language);
  let timer; let over = false;
  const all = (async () => {
    await guard?.(browser);
    await Promise.race([warmUp(browser), sleep(limits.start ?? 0)]); // on a new machine Chrome takes seconds to draw anything; they do not count into the first picture
    for (const screen of screens) {
      if (over) return;
      await Promise.all(shots.filter((s) => s.screen === screen).map(async (s) => { // one screen after another, both sizes at once
        const r = await shoot(browser, { origin: server.origin, url: `${server.origin}${base}${screen.slice(1)}`, size: s.size, limits, language, look, skip });
        if (!over) Object.assign(s, r);
      }));
    }
  })();
  try { await Promise.race([all, new Promise((r) => { timer = setTimeout(r, limits.total); })]); } finally { over = true; clearTimeout(timer); server.close(); await browser.stop(); }
  let bytes = 0;
  for (const s of shots.filter((x) => x.data)) {
    bytes += s.data.length;
    if (bytes > MAX_PICTURE_BYTES) { bytes -= s.data.length; delete s.data; s.notes.unshift('the pictures together are too big'); }
  }
  return shots;
}

/** The step of the workflow: pictures of the build into the folder of the preview. Output `ok` = there is something for `publish`; every finding is a warning of the run, never a red one. */
export async function picturesStep({ root, config, env, out, log, take = photograph }) {
  const started = Date.now();
  const dir = join(resolve(root, STAGE_DIR), STAGED);
  let shots = [];
  try {
    rmSync(dir, { recursive: true, force: true });
    const site = resolve(root, resolveOptions({ config }).dir);
    if (!existsSync(join(site, 'index.html')) || !lstatSync(site).isDirectory() || !realpathSync(site).startsWith(realpathSync(root) + sep)) { out({ ok: 'false' }); log('::notice::pictures: the build made no web app; no picture was taken.'); return 0; }
    const event = env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')) : {};
    const { screens, refused } = screensOf(event.pull_request?.body);
    if (refused) log(`::warning::pictures: ${refused} address(es) of the screens line were left out (only plain paths of the app, at most ${MAX_SCREENS - 1} next to the first page, no two with the same picture name, like /a_b and /a/b).`);
    const wanted = /^\/[\w./-]*\/$/.test(env.TEAMWAIN_PREVIEW_BASE ?? '') ? env.TEAMWAIN_PREVIEW_BASE : '/';
    const base = readFileSync(join(site, 'index.html'), 'utf8').includes(wanted) ? wanted : '/'; // relative addresses work at the root as well
    shots = await take({ site, base, screens, language: pickLanguage({ config }) });
  } catch (e) { log(`::warning::pictures: no picture was taken: ${cleanMessage(e?.message ?? e)}`); }
  for (const s of shots) {
    const text = [...s.notes, ...(s.errors ? [`${s.errors} error(s) in the console, the first: ${s.first}`] : [])].join('; ');
    log(`${text ? '::warning::' : ''}pictures: ${s.screen} ${s.size.width} px: ${s.data ? 'taken' : 'NO picture'}${text ? ` - ${text}` : ''}`);
  }
  const pictures = shots.filter((s) => s.data);
  try {
    writePictures(dir, pictures);
    if (!pictures.length) writeFileSync(join(dir, NONE_FILE), '');
    out({ ok: 'true' });
  } catch (e) { rmSync(dir, { recursive: true, force: true }); out({ ok: 'false' }); log(`::warning::pictures: not saved: ${cleanMessage(e?.message ?? e)}`); return 0; }
  log(`pictures: ${pictures.length} of ${shots.length} taken in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  return 0;
}
