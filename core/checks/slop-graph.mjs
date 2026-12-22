// Ported from <upstream> scripts/docs-checks/slop-graph.js @ 97257f91e778c43557bf2cde9b6f7fa80e1039a5 (UPSTREAM.md) - T21a2 (#421).
// Reader graph: who reads which file. 0 tokens, reads files only (git ls-files + content), runs nothing.
// Roots of reading = `slop.readerKinds`. A file is live when a path (repo-relative, relative, one-directory glob, import without extension) leads to it
// from a root or from another live file - transitively. A candidate without a live reader = "no reader"; a weak mention (only a file name, the README of a
// directory with live files) = "uncertain" -> keep it (upstream STOP #929: rather keep than reject).
// Generalisation (rule 6, behaviour 1:1): paths and config come from `slop` of the project config; the upstream-only parts (Routines, the weekly issue
// generator, `<!-- src: -->` anchors, the upstream project path prefix) are not ported. Pure functions + `readTreeFile` (the only IO).
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { globToRegExp } from '#core/gate/gate-risk.mjs';

const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|svg|pdf|mp[34]|mov|wav|woff2?|ttf|otf|eot|zip|gz|tgz|psd|ai|sketch|fig|lock)$/i;
const TRY_EXT = ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.md', '.json', '/index.js', '/index.ts', '/index.mjs'];
const TOKEN_RE = /[\w@.\-/*[\]]+/g;
const MAX_READ_BYTES = 2e6;

/** Matcher of a glob list: true when any glob matches the path. An empty list matches nothing. */
export const matcher = (globs) => { const res = (globs ?? []).map(globToRegExp); return (p) => res.some((re) => re.test(p)); };

/** Roots of reading by `readerKinds`: { file -> kind }. The first kind that matches wins. */
function rootsOf(files, readerKinds) {
  const roots = new Map();
  for (const [kind, spec] of Object.entries(readerKinds ?? {})) {
    const isMatch = matcher(spec.globs);
    const ext = spec.ext ? new Set(spec.ext) : null;
    for (const f of files) if (!roots.has(f) && isMatch(f) && (!ext || ext.has(posix.extname(f)))) roots.set(f, kind);
  }
  return roots;
}

/** directory -> files directly in it (every parent directory is present as a key). */
function dirsOf(files) {
  const dirs = new Map();
  for (const f of files) {
    let d = posix.dirname(f);
    if (!dirs.has(d)) dirs.set(d, []);
    dirs.get(d).push(f);
    while (d !== '.') { const up = posix.dirname(d); if (!dirs.has(up)) dirs.set(up, []); d = up; }
  }
  return dirs;
}

/**
 * The graph. `files` = tracked paths, `read(f)` = text | null, `readerKinds` = roots, `ignoreReaders` = globs that read nothing, `candidates` = paths to judge.
 * Returns { live: Set, roots: Map, noReader: [{ file, reason }], uncertain: [{ file, reason }] }.
 * @param {{ files: string[], read: (f: string) => string|null, readerKinds: object, ignoreReaders?: string[], candidates: string[] }} o
 */
export function buildGraph({ files, read, readerKinds, ignoreReaders = [], candidates }) {
  const fileSet = new Set(files);
  const dirs = dirsOf(files);
  const byBase = new Map();
  for (const f of files) { const b = posix.basename(f); if (!byBase.has(b)) byBase.set(b, []); byBase.get(b).push(f); }
  const roots = rootsOf(files, readerKinds);
  const ignored = matcher(ignoreReaders);
  for (const f of [...roots.keys()]) if (ignored(f)) roots.delete(f);
  // A lock file next to a live package.json is live as well.
  for (const f of [...roots.keys()]) { const lock = f.replace(/package\.json$/, 'package-lock.json'); if (lock !== f && fileSet.has(lock)) roots.set(lock, roots.get(f)); }
  const codeExt = new Set(readerKinds?.code?.ext ?? []);
  const globCache = new Map();
  const live = new Set(roots.keys());
  const weak = new Map();
  const queue = [...live];

  const fileFor = (p) => {
    if (fileSet.has(p)) return p;
    for (const e of TRY_EXT) if (fileSet.has(p + e)) return p + e;
    return null;
  };
  const reach = (f) => { if (!live.has(f)) { live.add(f); queue.push(f); } };
  const readmeOf = (d) => ['README.md', 'index.md'].map((n) => (d === '.' ? n : `${d}/${n}`)).filter((f) => fileSet.has(f));

  function visit(from) {
    const text = ignored(from) ? null : read(from);
    if (text == null) return;
    const fromDir = posix.dirname(from);
    const isCode = codeExt.has(posix.extname(from)) || from.startsWith('.github/');
    for (const m of text.matchAll(TOKEN_RE)) {
      let t = m[0].replace(/[.,:;\]-]+$/, '').replace(/^\[+/, '');
      if (!t || t.length < 3) continue;
      const hasSlash = t.includes('/');
      // A word without a slash and an extension = a subdirectory only when quoted in code outside the root and package.json (`join(__dirname, 'fixtures')`).
      const quoted = /['"`]/.test(text[m.index - 1] || '');
      const wordDir = isCode && quoted && fromDir !== '.' && !from.endsWith('package.json') && dirs.has(posix.join(fromDir, t));
      if (!hasSlash && !/\.\w{1,8}$/.test(t) && !wordDir) continue;
      if (t.startsWith('/')) t = t.replace(/^\/+/, '');
      const rel = t.startsWith('./') || t.startsWith('../');
      const bases = rel || (!hasSlash && wordDir) ? [posix.join(fromDir, t)] : [posix.normalize(t), posix.join(fromDir, t)];
      let hit = false;
      for (const p of bases) {
        if (!p || p.startsWith('..')) continue;
        if (p.includes('*')) {
          // Only a glob inside one directory reads (`scripts/x/__tests__/*.test.mjs`). `**` and a glob without a fixed directory classify paths
          // (a risk config `docs/**`), they do not read - otherwise one mention would make the whole tree live.
          const fixed = p.slice(0, p.indexOf('*')).replace(/[^/]*$/, '').replace(/\/$/, '');
          if (p.includes('**') || !fixed || !dirs.has(fixed)) continue;
          if (!globCache.has(p)) { const re = globToRegExp(p); globCache.set(p, files.filter((f) => re.test(f))); }
          for (const f of globCache.get(p)) reach(f);
          hit = hit || globCache.get(p).length > 0;
          continue;
        }
        const f = fileFor(p);
        if (f) { reach(f); hit = true; break; }
        const d = p.replace(/\/$/, '');
        if (dirs.has(d) && d !== '.') {
          readmeOf(d).forEach(reach);
          if (isCode) for (const c of dirs.get(d)) reach(c);
          // The subtree of a directory read by code only through its name, or one without own files (`fixtures/<x>/ok.md`) = uncertain.
          const subtree = isCode && ((wordDir && !hasSlash) || dirs.get(d).length === 0);
          if (subtree) for (const f2 of files) if (f2.startsWith(`${d}/`) && !weak.has(f2)) weak.set(f2, `directory "${t}" is read by code ${from}`);
          // A human root mentions a directory: depth >= 2 -> the whole subtree is uncertain, a top-level directory only its direct files
          // (one mention must not invalidate the whole tree - upstream review #945).
          if (roots.get(from) === 'human') {
            const scope = d.split('/').length >= 2 ? files.filter((f2) => f2.startsWith(`${d}/`)) : dirs.get(d);
            for (const f2 of scope) if (!weak.has(f2)) weak.set(f2, `directory "${t}" is mentioned by ${from}`);
          }
          hit = true;
          break;
        }
      }
      if (!hit && !hasSlash && byBase.has(t)) for (const f of byBase.get(t)) if (!weak.has(f)) weak.set(f, `only the name "${t}" in ${from}`);
    }
  }
  while (queue.length) visit(queue.shift());

  const liveDirs = new Set([...live].map((f) => posix.dirname(f)));
  const noReader = [];
  const uncertain = [];
  for (const f of candidates) {
    if (live.has(f)) continue;
    if (f.includes(',')) uncertain.push({ file: f, reason: 'comma in the path (cannot go into touches)' });
    else if (weak.has(f)) uncertain.push({ file: f, reason: weak.get(f) });
    else if (/(^|\/)(README|index)\.md$/.test(f) && liveDirs.has(posix.dirname(f))) uncertain.push({ file: f, reason: 'README of a directory with live files' });
    else noReader.push({ file: f, reason: 'no root and no live file links to it' });
  }
  return { live, roots, noReader, uncertain };
}

/** Reads a tracked file of the tree as text: binary files, files over 2 MB, symlinks and missing files are null (a symlink must not lead the reader out of the tree). */
export function readTreeFile(root, f) {
  if (BINARY.test(f)) return null;
  try {
    const p = join(root, f);
    if (lstatSync(p).isSymbolicLink() || statSync(p).size > MAX_READ_BYTES) return null;
    return readFileSync(p, 'utf8');
  } catch { return null; }
}
