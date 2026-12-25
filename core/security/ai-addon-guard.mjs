// core/security/ai-addon-guard.mjs - T88l (#893): an AI add-on (a folder with SKILL.md) that no person approved does not get into the project.
//
//   node core/security/bin/ai-addon-guard.mjs [--root=<project dir>]
//   node core/security/bin/ai-addon-guard.mjs --print <folder> [--source=<where it is from>] [--version=<commit>]   prints a line for the list, writes nothing
// Exit: 0 = clean, 1 = finding, 2 = tool error (no git, unreadable file, missing or invalid list) - never "clean".
//
// It only reads files of the repository: it runs none of them and uses no network. It compares with a list; it does not judge what an add-on does.
// Tracked files are read from the git index, not from the disk: the disk may lack a file (another check runs project code first) or hold other line ends (Windows).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadProjectFile, projectRoot, trustedDataRoot } from '#core/config/index.mjs';
import { cleanGitEnv } from '#core/findings/lib/clean-git-env.mjs';
import { foldName as fold, isSafePath } from '#core/gate/gate-risk.mjs';
import { AI_TOOL_DIRS, APPROVED_AI_ADDONS_PATH } from '#core/risk/risk.mjs';
import { listRepoFiles } from './files.mjs';

const segments = (p) => fold(p).split('/');
const isSkillFile = (p) => segments(p).at(-1) === 'skill.md';
const inNodeModules = (p) => segments(p).includes('node_modules');
/** In a folder of an AI tool (one may have two parts: .github/skills), or standing in place of its first part. */
const inAiDir = (p) => AI_TOOL_DIRS.some((d) => `/${fold(p)}/`.includes(`/${d}/`) || d.startsWith(`${segments(p).at(-1)}/`));
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '.');
const isUnder = (p, dir) => dir === '.' || p.startsWith(`${dir}/`);
/** Git keeps `p` apart from the folder `dir`, but a Windows / macOS disk puts it into that folder or in place of it (tools/A and tools/a). The fingerprint of `dir` does not cover it. */
const collides = (p, dir) => {
  const [a, b] = [fold(p), fold(dir)];
  return !isUnder(p, dir) && (a === b || isUnder(a, b) || isUnder(b, a));
};

const ENTRY_KEYS = ['path', 'sha256', 'source', 'version'];
const isText = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 300;

/** Problems of the list; an empty array = valid. The same folder may be there twice with different fingerprints: a new version is approved before it arrives. */
export function listProblems(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.schemaVersion !== 1 || !Array.isArray(doc.addons)) return ['expected { "schemaVersion": 1, "addons": [...] }'];
  const problems = [];
  const seen = new Set();
  doc.addons.forEach((a, i) => {
    const bad = (m) => problems.push(`addons[${i}]: ${m}`);
    if (!a || typeof a !== 'object' || Object.keys(a).sort().join() !== ENTRY_KEYS.join()) { bad(`exactly the keys ${ENTRY_KEYS.join(', ')}`); return; }
    if (!isSafePath(a.path)) bad('path: a folder inside the project');
    if (!isText(a.source)) bad('source: where the add-on is from');
    if (typeof a.version !== 'string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(a.version)) bad('version: the full commit hash');
    if (typeof a.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(a.sha256)) bad('sha256: 64 hex characters (see --print)');
    const id = `${a.path}\0${a.sha256}`;
    if (seen.has(id)) bad('listed twice');
    seen.add(id);
  });
  return problems;
}

export function loadApproved(dataRoot) {
  const doc = loadProjectFile('approvedAiAddons', dataRoot);
  const problems = listProblems(doc);
  if (problems.length) throw new Error(`files.approvedAiAddons: ${problems.join('; ')}`);
  return doc.addons;
}

/** Read-only git without the network (no fetch of a missing object) and without replaced objects. */
const git = (root, args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 256 * 1024 * 1024, stdio: ['pipe', 'pipe', 'ignore'], env: { ...cleanGitEnv(), GIT_NO_LAZY_FETCH: '1', GIT_NO_REPLACE_OBJECTS: '1' } });

const INDEX_TYPES = { 100644: 'file', 100755: 'file', 120000: 'link', 160000: 'submodule' };
const typeOf = (st) => (st.isSymbolicLink() ? 'link' : st.isFile() ? 'file' : 'other');

/** Tracked files as git stores them. Without git this throws (`listRepoFiles` would fall back to a folder walk that skips node_modules). */
function trackedEntries(root) {
  return git(root, ['ls-files', '-s', '-z']).toString('utf8').split('\0').filter(Boolean).map((line) => {
    const [, mode, oid, stage, path] = /^(\d+) ([0-9a-f]+) (\d)\t([^]*)$/.exec(line);
    if (stage !== '0') throw new Error(`an unfinished merge: ${JSON.stringify(path)}`);
    return { path, type: INDEX_TYPES[mode] ?? 'other', exec: mode === '100755', oid };
  });
}

/** Files of the project with their type; `oid` = tracked. Libraries installed next to the code (node_modules git does not track) are not part of the project. */
export function readEntries(root) {
  const entries = trackedEntries(root);
  const tracked = new Set(entries.map((e) => e.path));
  for (const path of listRepoFiles(root)) {
    if (tracked.has(path) || path.endsWith('/') || inNodeModules(path)) continue;
    const st = lstatSync(join(root, path));
    entries.push({ path, type: typeOf(st), exec: (st.mode & 0o111) !== 0 });
  }
  const bad = entries.find((e) => e.path.includes('\uFFFD'));
  if (bad) throw new Error(`a file name is not valid UTF-8: ${JSON.stringify(bad.path)}`);
  return entries;
}

/** Contents of the entries in the same order: a tracked one from git, a new one from the disk. */
function readContents(root, entries) {
  const oids = entries.filter((e) => e.oid).map((e) => e.oid);
  const out = oids.length ? git(root, ['cat-file', '--batch'], `${oids.join('\n')}\n`) : Buffer.alloc(0);
  let at = 0;
  return entries.map((e) => {
    if (!e.oid) return e.type === 'link' ? Buffer.from(readlinkSync(join(root, e.path))) : readFileSync(join(root, e.path));
    const end = out.indexOf(10, at);
    const [oid, type, size] = out.toString('utf8', at, end).split(' ');
    if (oid !== e.oid || type !== 'blob') throw new Error(`git cannot read ${JSON.stringify(e.path)}`);
    at = end + 1 + Number(size) + 1;
    return out.subarray(end + 1, at - 1);
  });
}

/** SHA-256 of a whole folder: relative paths, the executable bit and contents in a fixed order, each with its length so that two different folders cannot give the same input. */
export function folderHash(files) {
  const h = createHash('sha256');
  for (const { path, exec, content } of [...files].sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))) {
    h.update(`${exec ? 'x' : '-'}:${Buffer.byteLength(path)}:${path}:${content.length}:`);
    h.update(content);
  }
  return h.digest('hex');
}

const skillDirs = (entries) => [...new Set(entries.filter((e) => isSkillFile(e.path)).map((e) => dirOf(e.path)))].sort();
function hashOf(root, entries, dir) {
  const files = entries.filter((e) => isUnder(e.path, dir));
  const contents = readContents(root, files);
  return folderHash(files.map((e, i) => ({ path: e.path.slice(dir.length + 1), exec: e.exec, content: contents[i] })));
}

/** Where a link leads by the project files alone: a path in the project ('' = its root), or null = outside or in a circle. `links` = path -> target. */
function resolveLink(path, links, depth = 0) {
  const target = links.get(path);
  if (depth > 20 || /^(?:[\\/]|[A-Za-z]:)/.test(target)) return null;
  let at = path.split('/').slice(0, -1);
  for (const s of target.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') { if (at.length === 0) return null; at.pop(); continue; }
    at.push(s);
    if (!links.has(at.join('/'))) continue;
    const next = resolveLink(at.join('/'), links, depth + 1);
    if (next === null) return null;
    at = next.split('/').filter(Boolean);
  }
  return at.join('/');
}

/** Can this link stand in for an add-on folder or a part of one? */
function linkIsAddon(root, path, links, files, dirs) {
  if (isSkillFile(path) || dirs.some((d) => isUnder(path, d))) return true;
  const to = resolveLink(path, links);
  if (inAiDir(path)) return to === null || !files.has(to); // only a link to a file of the project is ordinary there
  if (to !== null && dirs.some((d) => to === '' || fold(d) === fold(to) || isUnder(fold(d), fold(to)) || isUnder(fold(to), fold(d)))) return true;
  try { return readdirSync(join(root, path)).some(isSkillFile); } catch { return false; } // outside the project or in installed libraries: only the disk knows
}

/**
 * @returns {{ findings: { kind: 'node_modules'|'link'|'submodule'|'lookalike'|'unapproved'|'changed', path: string, count?: number }[], skills: number, unused: string[] }}
 */
export function checkAddons(root, entries, approved) {
  const findings = [];
  const modules = new Map(); // one finding per node_modules folder, not per file
  for (const { path } of entries.filter((e) => inNodeModules(e.path))) {
    const dir = path.split('/').slice(0, segments(path).indexOf('node_modules') + 1).join('/');
    modules.set(dir, (modules.get(dir) ?? 0) + 1);
  }
  for (const [path, count] of modules) findings.push({ kind: 'node_modules', path, count });
  const rest = entries.filter((e) => !inNodeModules(e.path));
  const dirs = skillDirs(rest);
  const files = new Set(rest.filter((e) => e.type === 'file').map((e) => e.path));
  const linkEntries = rest.filter((e) => e.type === 'link');
  const targets = readContents(root, linkEntries);
  const links = new Map(linkEntries.map((e, i) => [e.path, targets[i].toString('utf8')]));
  const special = [];
  const approvedDirs = dirs.filter((d) => approved.some((a) => a.path === d));
  // Of two approved folders that differ only in letter case the first one stays and the other is reported.
  const isLookalike = (p) => approvedDirs.some((d) => collides(p, d) && !approvedDirs.some((o) => o < d && fold(o) === fold(d) && isUnder(p, o)));
  for (const { path, type } of rest) {
    if (isLookalike(path)) special.push({ kind: 'lookalike', path });
    else if (type === 'link' && linkIsAddon(root, path, links, files, dirs)) special.push({ kind: 'link', path });
    else if (type !== 'link' && type !== 'file' && (inAiDir(path) || dirs.some((d) => isUnder(path, d)))) special.push({ kind: 'submodule', path });
  }
  findings.push(...special);
  for (const dir of dirs) {
    if (special.some((s) => isUnder(s.path, dir))) continue; // already stopped; there is no content to fingerprint
    const mine = approved.filter((a) => a.path === dir);
    if (mine.length === 0) findings.push({ kind: 'unapproved', path: dir });
    else if (!mine.some((a) => a.sha256 === hashOf(root, rest, dir))) findings.push({ kind: 'changed', path: dir });
  }
  return { findings, skills: dirs.length, unused: [...new Set(approved.map((a) => a.path))].filter((p) => !dirs.includes(p)) };
}

/** What was found and what to do with it, per kind: one log may hold several and the advice for one must not be used for another. */
const WHAT = {
  changed: ['an approved add-on whose content differs from the approved one', 'keep it: restore the version from the default branch'],
  unapproved: ['a folder with SKILL.md that is not on the list of approved add-ons', 'remove it from the change'],
  lookalike: ['on Windows and macOS this lands in the folder of an approved add-on (the path differs only in letter case or look-alike letters)', 'remove this file and keep the approved add-on; it cannot be approved'],
  link: ['a symbolic link in a folder of an AI tool, inside an add-on or leading to one', 'remove the link, it cannot be approved; if the default branch has something else there, restore that'],
  submodule: ['another repository in a folder of an AI tool or inside an add-on', 'remove it, it cannot be approved; if the default branch has something else there, restore that'],
  node_modules: ['installed libraries must not be stored in the project', 'remove the folder from git and add node_modules/ to .gitignore; it cannot be approved'],
};
const AT_ROOT = 'an add-on in the root of the project can never be approved; it needs its own folder';
// JSON.stringify: a file name may hold a line break and must not write its own line into the log.
export const formatFindings = (findings) => findings.map((f) => `  🔴 ${JSON.stringify(f.path)}  ${WHAT[f.kind][0]}${f.count ? ` (files: ${f.count})` : ''}\n     → ${WHAT[f.kind][1]}${f.path === '.' ? `; ${AT_ROOT}` : ''}`).join('\n');

/** How a person gets an add-on approved, with the whole command (once: the caller prints only the end of a long log). A folder name with unusual characters is not put into a command somebody may run. */
export function approvalHelp(findings) {
  const paths = findings.filter((f) => (f.kind === 'unapproved' || f.kind === 'changed') && f.path !== '.').map((f) => f.path);
  if (paths.length === 0) return '';
  const folder = paths.length === 1 && /^[\p{L}\p{N}._@/ -]+$/u.test(paths[0]) ? paths[0] : '<folder>';
  return ['', 'Only a person may approve an add-on, in a separate task and before the add-on itself. In that task: put the add-on into its folder, run "git add" on it, run the command below,',
    `put the printed line into "addons" in ${APPROVED_AI_ADDONS_PATH}, take the add-on out again and send only the list; the person then confirms that change.`,
    `  node <Teamwain folder>/core/security/bin/ai-addon-guard.mjs --print='${folder}' --source='<link to where it is from>' --version=<full commit hash>`].join('\n');
}

const opt = (args, n) => args.find((a) => a.startsWith(`${n}=`))?.slice(n.length + 1);

function printLine(root, args, { out, err }) {
  const raw = opt(args, '--print') ?? args[args.indexOf('--print') + 1] ?? '';
  const path = raw.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  const entries = readEntries(root);
  if (path === '' || path === '.') throw new Error(`--print ${JSON.stringify(raw)}: ${AT_ROOT}`);
  if (!isSafePath(path) || !skillDirs(entries).includes(path)) throw new Error(`--print ${JSON.stringify(raw)}: not a folder of the project with SKILL.md`);
  if (entries.some((e) => isUnder(e.path, path) && (e.type !== 'file' || inNodeModules(e.path)))) throw new Error(`--print ${JSON.stringify(path)}: the folder holds a symbolic link, another repository or node_modules; it cannot be approved`);
  // Git may store other line ends than this disk has, so only what git holds gives the fingerprint the server will count.
  if (entries.some((e) => isUnder(e.path, path) && !e.oid)) throw new Error(`--print ${JSON.stringify(path)}: the folder holds files git does not track yet; run "git add" on it first`);
  const source = opt(args, '--source') ?? '';
  const version = opt(args, '--version') ?? '';
  out(JSON.stringify({ path, source, version, sha256: hashOf(root, entries, path) }));
  if (!source || !version) err('Fill in "source" (where it is from) and "version" (the full commit hash), or pass --source= and --version=; the check refuses the line without them.');
  return 0;
}

/** CLI body; returns the exit code (the bin file sets process.exitCode). */
export function main(args = process.argv.slice(2), { out = console.log, err = console.error, env = process.env, cwd = process.cwd() } = {}) {
  const root = opt(args, '--root') ? resolve(opt(args, '--root')) : projectRoot(env, cwd);
  try {
    if (args.some((a) => a === '--print' || a.startsWith('--print='))) return printLine(root, args, { out, err });
    // As in secret-scan (T12a3): in the gate the list comes from the trusted copy of the default branch, never from the checked change; locally = the project itself.
    const approved = loadApproved(trustedDataRoot(env, root));
    const entries = readEntries(root);
    if (entries.length === 0) throw new Error('not a single file was read');
    const { findings, skills, unused } = checkAddons(root, entries, approved);
    for (const u of unused) err(`⚠️  ai-addon-guard: approved, but not in the project: ${JSON.stringify(u)}`);
    if (findings.length > 0) {
      // The kinds in the brackets choose the message for a person (core/human/errors.mjs). The line is repeated at the very end: `local-checks` shows only the last lines of a log.
      const head = `❌ ai-addon-guard: ${findings.length} finding(s) (${[...new Set(findings.map((f) => f.kind))].join(', ')}); this check ran nothing from them`;
      err(`${head}\n${formatFindings(findings)}`);
      const help = approvalHelp(findings);
      if (help) err(help);
      err(head);
      return 1;
    }
    out(`✅ ai-addon-guard: ${entries.length} files, skills: ${skills}, all approved`);
    return 0;
  } catch (e) {
    err(`❌ ai-addon-guard: the check did not run - ${String(e.message).split('\n')[0]}`);
    return 2;
  }
}
