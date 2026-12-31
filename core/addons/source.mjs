// core/addons/source.mjs - T88r (#1196): gets the files of an AI add-on into memory so that they can be read before the AI sees them. From GitHub through git: the objects land in a temporary folder outside the project,
// nothing is checked out (no hook, filter, link or submodule of the author comes to life), and the folder is deleted. It needs no token and works also where the API of GitHub is not open to other projects (a cloud session).
import { spawn } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';

const MAX_FILE = 1024 * 1024, MAX_ALL = 64 * 1024 * 1024, MAX_ENTRIES = 5000, TIMEOUT_MS = 60_000;
/** Interrupted by a person or by the system: the temporary folder goes too. */
const STOPS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
const NAME = String.raw`[A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,38})?`, PROJECT = String.raw`[A-Za-z0-9._-]{1,100}`;
const REPO = new RegExp(`^(${NAME})/(${PROJECT}?)(?:\\.git)?(?:@([\\w.-]{1,100}))?$`);

/** An answer for a person instead of a stack: `code` = key of the message. */
export class AddonError extends Error {
  constructor(code, vars = {}) { super(code); this.code = code; this.vars = vars; }
}

const fromUrl = (text) => {
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:') return null;
  let parts;
  try { parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent); } catch { return null; }
  const host = url.hostname.replace(/^www\./, ''), repo = REPO.exec(parts.slice(0, 2).join('/'));
  if (!repo) return null;
  const base = { repo: `${repo[1]}/${repo[2]}` };
  if (host === 'skills.sh') return { ...base, ...(parts[2] ? { skill: parts[2] } : {}) };
  if (host !== 'github.com') return null;
  return ['tree', 'blob'].includes(parts[2]) && parts[3] ? { ...base, rest: parts.slice(3) } : base;
};

/**
 * What a person pasted: an address of GitHub or skills.sh, `owner/project`, or the whole command from a web page (`npx skills add owner/project --skill name`); it is only read, never run.
 * @returns {{ repo: string, skill?: string, rest?: string[] } | null} `rest` = the branch and the folder, together as in the address
 */
export function parseLink(text) {
  const words = String(text ?? '').trim().split(/\s+/);
  const flag = words.findIndex((w) => /^(?:--skill|-s)$/.test(w));
  const named = words.find((w) => w.startsWith('--skill='))?.slice(8) ?? (flag >= 0 ? words[flag + 1] : undefined);
  for (const [i, w] of words.entries()) {
    if (w.startsWith('-') || (flag >= 0 && i === flag + 1)) continue;
    const short = REPO.exec(w);
    const link = fromUrl(w) ?? (short ? { repo: `${short[1]}/${short[2]}`, ...(short[3] ? { skill: short[3] } : {}) } : null);
    if (link) return named ? { ...link, skill: named } : link;
  }
  return null;
}

const own = process.platform !== 'win32'; // git starts more programs: as a group of their own they can be ended together
const running = new Set();
let stopping = false; // from here on nothing more is started or answered, the signal ends the program
/** Ends one git with everything it started. @returns {Promise<void>} when nothing of it writes any more */
const endOf = ({ child, closed }) => {
  try { if (own) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* it has just ended */ }
  return closed;
};

/** `way` = the only way out git may use (https; a test has its projects on the disk). The answer of git, or an error with its `stderr`. */
const git = (dir, args, input = '', way = 'https') => new Promise((done, fail) => {
  if (stopping) return;
  const child = spawn('git', ['-C', dir, '-c', 'core.hooksPath=/dev/null', '-c', 'protocol.allow=never', '-c', `protocol.${way}.allow=always`, ...args], {
    detached: own, windowsHide: true, env: { ...cleanGitEnv(), GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1', GCM_INTERACTIVE: 'never', GIT_ASKPASS: 'true' },
  });
  const out = [], wrong = (stderr, more = {}) => Object.assign(new Error('git failed'), { stderr, ...more });
  let size = 0, stderr = '', reason = '';
  const me = { child }, end = (why) => { reason ||= why; endOf(me); };
  me.closed = new Promise((r) => { child.once('close', r); child.once('error', r); });
  if (child.pid) running.add(me);
  const clock = setTimeout(end, TIMEOUT_MS, 'timed out');
  child.stdout.on('data', (d) => { size += d.length; if (size > 2 * MAX_ALL) end('too big'); else out.push(d); });
  child.stderr.on('data', (d) => { if (stderr.length < 20_000) stderr += d; });
  child.stdin.on('error', () => {}); // git may end before it reads everything
  child.stdin.end(input);
  child.once('error', (e) => { clearTimeout(clock); fail(wrong('', { code: e.code })); });
  child.once('close', (code) => { clearTimeout(clock); running.delete(me); if (stopping) return; if (code === 0 && !reason) done(Buffer.concat(out)); else fail(wrong(reason || stderr)); });
});

/** The first name git can fetch: a branch may have a slash, so `feat/x/skills/a` is tried as `feat`, then `feat/x`… @returns {Promise<string[]>} what is left of the address = the folder */
async function fetchRef(dir, url, rest, way) {
  const names = rest ? Array.from({ length: Math.min(rest.length, 4) }, (_, i) => rest.slice(0, i + 1).join('/')) : ['HEAD'];
  let last;
  for (const [i, name] of names.entries()) {
    if (name.startsWith('-') || /[\s:^~?*[\\]|\.\./.test(name)) break;
    try { await git(dir, ['fetch', '-q', '--depth', '1', '--no-tags', `--filter=blob:limit=${MAX_FILE}`, url, name], '', way); return rest ? rest.slice(i + 1) : []; } catch (e) { last = e; }
  }
  if (last?.code === 'ENOENT') throw new AddonError('noGit');
  throw new AddonError(/could not resolve host|unable to access|timed out/i.test(String(last?.stderr)) && !/not found|403|404/i.test(String(last?.stderr)) ? 'offline' : 'notFound');
}

const TYPES = { 100644: 'file', 100755: 'file', 120000: 'link', 160000: 'submodule' };
async function treeOf(dir) {
  return (await git(dir, ['ls-tree', '-r', '-z', 'FETCH_HEAD'])).toString('utf8').split('\0').filter(Boolean).map((line) => {
    const [, mode, oid, path] = /^(\d+) \w+ ([0-9a-f]+)\t([^]*)$/.exec(line);
    return { path, oid, type: TYPES[mode] ?? 'other', exec: mode === '100755' };
  });
}

async function withBytes(dir, entries) {
  const absent = new Set((await git(dir, ['rev-list', '--objects', '--missing=print', 'FETCH_HEAD'])).toString('latin1').split('\n').filter((l) => l.startsWith('?')).map((l) => l.slice(1))); // too big, left out by the filter
  const files = entries.filter((e) => e.type === 'file' && !absent.has(e.oid));
  const out = files.length ? await git(dir, ['cat-file', '--batch'], `${files.map((e) => e.oid).join('\n')}\n`) : Buffer.alloc(0);
  let at = 0;
  return entries.map(({ oid, ...e }) => {
    if (e.type !== 'file' || absent.has(oid)) return { ...e, bytes: null };
    const end = out.indexOf(10, at);
    const [got, type, size] = out.toString('latin1', at, end).split(' ');
    if (got !== oid || type !== 'blob') throw new Error(`git cannot read ${JSON.stringify(e.path)}`);
    at = end + 1 + Number(size) + 1;
    return { ...e, bytes: out.subarray(end + 1, at - 1) };
  });
}

const isSkill = (path) => /(?:^|\/)skill\.md$/i.test(path);
const folderOf = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
const inside = (path, dir) => dir === '' || path.startsWith(`${dir}/`);

/** The folder the person means. @param {string[]} paths @param {{ folder: string, skill?: string }} want */
export function pickSkill(paths, { folder, skill }) {
  const all = [...new Set(paths.filter(isSkill).map(folderOf))].filter((d) => folder === '' || d === folder || inside(d, folder)).sort();
  const same = (d) => d.split('/').at(-1).toLowerCase() === skill?.toLowerCase();
  const found = skill && !(all.length === 1 && all[0] === '') ? all.filter(same) : all.includes(folder) ? [folder] : all;
  if (!found.length) throw new AddonError(all.length ? 'choose' : 'noSkill', { folders: all });
  if (found.length > 1) throw new AddonError('choose', { folders: found });
  return found[0];
}

const cut = (entries, dir) => entries.filter((e) => inside(e.path, dir)).map((e) => ({ ...e, path: dir ? e.path.slice(dir.length + 1) : e.path }));

/** @param {{ repo: string, skill?: string, rest?: string[] }} link @param {{ base?: string }} [o] `base` = where the projects are (tests) */
export async function readFromGitHub(link, { base = 'https://github.com' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'teamwain-addon-')), clean = () => rmSync(dir, { recursive: true, force: true }), way = base.startsWith('file://') ? 'file' : 'https';
  const stop = (signal) => { stopping = true; Promise.all([...running].map(endOf)).then(() => { clean(); process.kill(process.pid, signal); }); }; // `once` below: the second signal ends the program as usual
  for (const s of STOPS) process.once(s, stop);
  try {
    try { await git(dir, ['init', '-q', '--bare', '--template=']); } catch (e) { throw e.code === 'ENOENT' ? new AddonError('noGit') : e; }
    const rest = await fetchRef(dir, `${base}/${link.repo}`, link.rest, way);
    const commit = (await git(dir, ['rev-parse', 'FETCH_HEAD^{commit}'])).toString().trim();
    const tree = await treeOf(dir);
    const asked = rest.join('/').replace(/(?:^|\/)skill\.md$/i, '');
    const folder = pickSkill(tree.map((e) => e.path), { folder: asked, skill: link.skill });
    const entries = cut(tree, folder);
    if (entries.length > MAX_ENTRIES) throw new AddonError('tooBig');
    return { entries: await withBytes(dir, entries), folder, others: tree.length - entries.length, commit, source: `https://github.com/${link.repo}/tree/${commit}${folder ? `/${folder.split('/').map(encodeURIComponent).join('/')}` : ''}` };
  } finally { for (const s of STOPS) process.removeListener(s, stop); clean(); }
}

/** An add-on that is already on this computer. Links are named, never followed. */
export function readFolder(path) {
  const root = resolve(path), entries = [];
  const walk = (at) => {
    for (const e of readdirSync(join(root, at), { withFileTypes: true })) {
      const p = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory()) { if (p !== '.git') walk(p); continue; }
      if (entries.length >= MAX_ENTRIES) throw new AddonError('tooBig');
      const st = lstatSync(join(root, p));
      entries.push({ path: p, type: st.isSymbolicLink() ? 'link' : st.isFile() ? 'file' : 'other', exec: process.platform !== 'win32' && (st.mode & 0o111) !== 0, bytes: st.isFile() && st.size <= MAX_FILE ? readFileSync(join(root, p)) : null });
    }
  };
  walk('');
  const folder = pickSkill(entries.map((e) => e.path), { folder: '' });
  return { entries: cut(entries, folder), folder, others: 0 };
}
